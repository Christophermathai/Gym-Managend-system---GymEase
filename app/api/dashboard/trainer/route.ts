import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, batchAsync } from '@/db';
import { getAuthContext } from '@/app/lib/api-utils';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId, role: userRole } = auth;

    if (userRole !== 'trainer') {
      return NextResponse.json({ error: 'Access denied: Trainer role required' }, { status: 403 });
    }

    const db = await getDatabase();

    const now = Date.now();
    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    const sevenDaysFromNow = now + (7 * 24 * 60 * 60 * 1000);
    const monthWindowEnd = startOfMonth + (30 * 24 * 60 * 60 * 1000);

    const [
      memberCountsRes,
      expiringCountRes,
      partialCountRes,
      paidCountRes,
      pendingMembersRes,
      expiringMembersRes,
      recentLeadsRes,
    ] = await batchAsync(db, [
      // 0. Active members & new admissions this month
      {
        sql: `SELECT
                COUNT(*) AS active_members,
                COALESCE(SUM(CASE WHEN admission_date >= ? AND admission_date < ? THEN 1 ELSE 0 END), 0) AS new_admissions_month
              FROM members
              WHERE is_active = 1`,
        params: [startOfMonth, monthWindowEnd],
      },
      // 1. Expiring memberships count
      {
        sql: 'SELECT COUNT(*) AS count FROM subscriptions WHERE end_date >= ? AND end_date <= ? AND status = ?',
        params: [now, sevenDaysFromNow, 'active'],
      },
      // 2. Partial members count
      {
        sql: `SELECT COUNT(DISTINCT m.id) AS count
              FROM members m
              INNER JOIN payments p ON m.id = p.member_id
              WHERE m.is_active = 1 AND p.status = 'partial' AND p.balance > 0 AND COALESCE(p.is_active, 1) = 1`,
      },
      // 3. Paid members count
      {
        sql: `SELECT COUNT(DISTINCT m.id) AS count
              FROM members m
              INNER JOIN subscriptions s ON m.id = s.member_id
              WHERE m.is_active = 1
                AND s.end_date >= ?
                AND s.status = 'active'
                AND NOT EXISTS (
                  SELECT 1 FROM payments p
                  WHERE p.member_id = m.id
                    AND p.status = 'partial'
                    AND p.balance > 0
                    AND COALESCE(p.is_active, 1) = 1
                )`,
        params: [now],
      },
      // 4. Pending / unpaid active members (deduplicated ids, names, phones in one query)
      {
        sql: `SELECT DISTINCT m.id, m.name, m.phone
              FROM members m
              LEFT JOIN payments p ON m.id = p.member_id
                AND p.status IN ('pending', 'partial')
                AND (p.balance > 0 OR p.status = 'pending')
                AND COALESCE(p.is_active, 1) = 1
              WHERE m.is_active = 1
                AND (
                  p.id IS NOT NULL
                  OR NOT EXISTS (
                    SELECT 1 FROM subscriptions s
                    WHERE s.member_id = m.id AND s.end_date >= ? AND s.status = 'active'
                  )
                )`,
        params: [now],
      },
      // 5. Expiring members
      {
        sql: `SELECT m.*, s.end_date
              FROM members m
              LEFT JOIN subscriptions s ON m.id = s.member_id
              WHERE s.end_date >= ? AND s.end_date <= ? AND s.status = ? AND m.is_active = ?
              ORDER BY s.end_date ASC
              LIMIT 10`,
        params: [now, sevenDaysFromNow, 'active', 1],
      },
      // 6. Leads assigned to this trainer
      {
        sql: 'SELECT * FROM leads WHERE assigned_to = ? ORDER BY created_at DESC LIMIT 10',
        params: [userId],
      },
    ]);

    const memberCounts = memberCountsRes.rows[0] || {};
    const pendingRows = pendingMembersRes.rows;

    return NextResponse.json({
      overview: {
        totalActiveMembers: Number(memberCounts.active_members ?? 0),
        pendingPaymentsCount: pendingRows.length,
        paidMembersCount: Number(paidCountRes.rows[0]?.count ?? 0),
        partialMembersCount: Number(partialCountRes.rows[0]?.count ?? 0),
        newAdmissionsMonth: Number(memberCounts.new_admissions_month ?? 0),
        expiringMemberships: Number(expiringCountRes.rows[0]?.count ?? 0),
      },
      pendingMembers: pendingRows.slice(0, 10),
      expiringMembers: expiringMembersRes.rows,
      recentLeads: recentLeadsRes.rows,
    });
  } catch (error) {
    console.error('Error fetching trainer dashboard:', error);
    return NextResponse.json({ error: 'Failed to fetch trainer dashboard' }, { status: 500 });
  }
}
