import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, batchAsync } from '@/db';
import { getAuthContext } from '@/app/lib/api-utils';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (auth.role !== 'owner') {
      return NextResponse.json({ error: 'Access denied: Owner role required' }, { status: 403 });
    }

    const db = await getDatabase();

    const now = Date.now();
    const todayStart = new Date().setHours(0, 0, 0, 0);
    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    const startOfYear = new Date(new Date().getFullYear(), 0, 1).getTime();
    const sevenDaysFromNow = now + (7 * 24 * 60 * 60 * 1000);
    const monthWindowEnd = startOfMonth + (30 * 24 * 60 * 60 * 1000);

    const [
      memberCountsRes,
      paymentStatsRes,
      expenseStatsRes,
      expiringCountRes,
      partialCountRes,
      paidCountRes,
      recentPaymentsRes,
      expiringMembersRes,
      expiredMembersRes,
    ] = await batchAsync(db, [
      // 0. Active members & new admissions this month
      {
        sql: `SELECT
                COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active_members,
                COALESCE(SUM(CASE WHEN admission_date >= ? AND admission_date < ? THEN 1 ELSE 0 END), 0) AS new_admissions_month
              FROM members`,
        params: [startOfMonth, monthWindowEnd],
      },
      // 1. Revenue (today / month / year) + pending/partial totals (bounded to current year or pending/partial)
      {
        sql: `SELECT
                COALESCE(SUM(CASE WHEN status = 'completed' AND payment_date >= ? THEN amount ELSE 0 END), 0) AS today_revenue,
                COALESCE(SUM(CASE WHEN status = 'completed' AND payment_date >= ? THEN amount ELSE 0 END), 0) AS month_revenue,
                COALESCE(SUM(CASE WHEN status = 'completed' AND payment_date >= ? THEN amount ELSE 0 END), 0) AS year_revenue,
                COALESCE(SUM(CASE WHEN status = 'pending' THEN COALESCE(amount, 0) WHEN status = 'partial' AND balance > 0 THEN balance ELSE 0 END), 0) AS pending_amount,
                COALESCE(SUM(CASE WHEN status = 'pending' OR (status = 'partial' AND balance > 0) THEN 1 ELSE 0 END), 0) AS pending_count
              FROM payments
              WHERE COALESCE(is_active, 1) = 1
                AND (payment_date >= ? OR status IN ('pending', 'partial'))`,
        params: [todayStart, startOfMonth, startOfYear, startOfYear],
      },
      // 2. Expense totals (bounded to current year)
      {
        sql: `SELECT
                COALESCE(SUM(CASE WHEN expense_date >= ? THEN amount ELSE 0 END), 0) AS month_expenses,
                COALESCE(SUM(CASE WHEN expense_date >= ? THEN amount ELSE 0 END), 0) AS year_expenses
              FROM expenses
              WHERE expense_date >= ?`,
        params: [startOfMonth, startOfYear, startOfYear],
      },
      // 3. Expiring memberships count in next 7 days
      {
        sql: 'SELECT COUNT(*) AS count FROM subscriptions WHERE end_date >= ? AND end_date <= ? AND status = ?',
        params: [now, sevenDaysFromNow, 'active'],
      },
      // 4. Partial members count
      {
        sql: `SELECT COUNT(DISTINCT m.id) AS count
              FROM members m
              INNER JOIN payments p ON m.id = p.member_id
              WHERE m.is_active = 1 AND p.status = 'partial' AND p.balance > 0 AND COALESCE(p.is_active, 1) = 1`,
      },
      // 5. Paid members count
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
      // 6. Recent payments
      {
        sql: `SELECT p.*, m.name as member_name, m.member_id
              FROM payments p
              LEFT JOIN members m ON p.member_id = m.id
              WHERE p.status = ? AND COALESCE(p.is_active, 1) = 1
              ORDER BY p.payment_date DESC
              LIMIT 10`,
        params: ['completed'],
      },
      // 7. Expiring members (in next 7 days)
      {
        sql: `SELECT m.*, s.end_date
              FROM members m
              LEFT JOIN subscriptions s ON m.id = s.member_id
              WHERE s.end_date >= ? AND s.end_date <= ? AND s.status = ? AND m.is_active = ?
              ORDER BY s.end_date ASC
              LIMIT 10`,
        params: [now, sevenDaysFromNow, 'active', 1],
      },
      // 8. Expired/Cancelled Members
      {
        sql: `SELECT m.id, m.name, m.phone,
                     MAX(s.end_date) as end_date,
                     CASE WHEN MAX(CASE WHEN s.status = 'cancelled' THEN 1 ELSE 0 END) = 1 THEN 'cancelled' ELSE MAX(s.status) END as sub_status,
                     COALESCE((
                       SELECT SUM(p.balance)
                       FROM payments p
                       WHERE p.member_id = m.id
                         AND p.status = 'partial'
                         AND p.balance > 0
                         AND COALESCE(p.is_active, 1) = 1
                     ), 0) as unpaid_amount
              FROM members m
              INNER JOIN subscriptions s ON m.id = s.member_id
              WHERE m.is_active = 1
                AND (s.end_date < ? OR s.status = 'cancelled')
              GROUP BY m.id, m.name, m.phone
              ORDER BY MAX(s.end_date) DESC
              LIMIT 15`,
        params: [now],
      },
    ]);

    const memberCounts = memberCountsRes.rows[0] || {};
    const paymentStats = paymentStatsRes.rows[0] || {};
    const expenseStats = expenseStatsRes.rows[0] || {};

    const totalActiveMembers = Number(memberCounts.active_members ?? 0);
    const newAdmissionsMonth = Number(memberCounts.new_admissions_month ?? 0);
    const todayRevenue = Number(paymentStats.today_revenue ?? 0);
    const monthRevenue = Number(paymentStats.month_revenue ?? 0);
    const yearRevenue = Number(paymentStats.year_revenue ?? 0);
    const pendingPaymentsAmount = Number(paymentStats.pending_amount ?? 0);
    const pendingPaymentsCount = Number(paymentStats.pending_count ?? 0);
    const monthExpenses = Number(expenseStats.month_expenses ?? 0);
    const yearExpenses = Number(expenseStats.year_expenses ?? 0);
    const expiringMemberships = Number(expiringCountRes.rows[0]?.count ?? 0);
    const partialMembersCount = Number(partialCountRes.rows[0]?.count ?? 0);
    const paidMembersCount = Number(paidCountRes.rows[0]?.count ?? 0);

    return NextResponse.json({
      overview: {
        totalActiveMembers,
        todayRevenue,
        monthRevenue,
        yearRevenue,
        monthExpenses,
        yearExpenses,
        netProfitMonth: Math.round(((monthRevenue - monthExpenses) + Number.EPSILON) * 100) / 100,
        netProfitYear: Math.round(((yearRevenue - yearExpenses) + Number.EPSILON) * 100) / 100,
        pendingPaymentsAmount,
        pendingPaymentsCount,
        paidMembersCount,
        partialMembersCount,
        newAdmissionsMonth,
        expiringMemberships,
      },
      recentPayments: recentPaymentsRes.rows,
      expiringMembers: expiringMembersRes.rows,
      expiredMembersWithUnpaid: expiredMembersRes.rows,
    });
  } catch (error) {
    console.error('Error fetching dashboard:', error);
    return NextResponse.json({ error: 'Failed to fetch dashboard data' }, { status: 500 });
  }
}
