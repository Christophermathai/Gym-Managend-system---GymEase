import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, batchAsync } from '@/db';
import { generateId } from '@/app/lib/utils';
import { getAuthContext } from '@/app/lib/api-utils';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!auth.role || !['owner', 'trainer'].includes(auth.role)) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const db = await getDatabase();

    const [memberRes, subscriptionRes] = await batchAsync(db, [
      {
        sql: 'SELECT * FROM members WHERE id = ?',
        params: [id],
      },
      {
        sql: `SELECT s.*, f.name as plan_name, f.duration, f.monthly_fee
              FROM subscriptions s
              LEFT JOIN fee_plans f ON s.fee_plan_id = f.id
              WHERE s.member_id = ?
              ORDER BY s.created_at DESC LIMIT 1`,
        params: [id],
      },
    ]);

    const member = memberRes.rows[0];
    if (!member) {
      return NextResponse.json({ error: 'Member not found' }, { status: 404 });
    }

    return NextResponse.json({
      member,
      subscription: subscriptionRes.rows[0] || null,
    });
  } catch (error) {
    console.error('Error fetching member details:', error);
    return NextResponse.json({ error: 'Failed to fetch member details' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: routeId } = await params;
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId } = auth;

    const body = await request.json();
    const { memberId: bodyMemberId, ...updateData } = body;
    const memberId = bodyMemberId || routeId;

    if (!memberId) {
      return NextResponse.json({ error: 'memberId required' }, { status: 400 });
    }

    const db = await getDatabase();

    // Get existing member
    const member = await getAsync(db, 'SELECT * FROM members WHERE id = ?', [memberId]);
    if (!member) {
      return NextResponse.json({ error: 'Member not found' }, { status: 404 });
    }

    const normalizedPhone = typeof updateData.phone === 'string' ? updateData.phone.trim() : undefined;

    // Check if phone number already exists (if changing)
    if (normalizedPhone && normalizedPhone !== member.phone) {
      const existing = await getAsync(db, 'SELECT id FROM members WHERE phone = ? AND id != ?', [normalizedPhone, memberId]);
      if (existing) {
        return NextResponse.json({ error: 'Phone number already exists' }, { status: 400 });
      }
    }

    // Update only provided fields (updated_at uses CURRENT_TIMESTAMP for schema consistency)
    const updateFields: Record<string, any> = {};
    if (updateData.name) updateFields.name = updateData.name;
    if (normalizedPhone) updateFields.phone = normalizedPhone;
    if (updateData.email !== undefined) updateFields.email = updateData.email;
    if (updateData.gender !== undefined) updateFields.gender = updateData.gender;
    if (updateData.bloodGroup !== undefined) updateFields.blood_group = updateData.bloodGroup;
    if (updateData.isActive !== undefined) updateFields.is_active = updateData.isActive ? 1 : 0;

    const updateParams: any[] = [];
    const setClauses = Object.keys(updateFields).map(key => {
      updateParams.push(updateFields[key]);
      return `${key} = ?`;
    });
    setClauses.push('updated_at = CURRENT_TIMESTAMP');
    const updateQuery = `UPDATE members SET ${setClauses.join(', ')} WHERE id = ?`;
    updateParams.push(memberId);

    await batchAsync(db, [
      {
        sql: updateQuery,
        params: updateParams,
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'UPDATE_MEMBER', 'member', memberId, `Updated member: ${member.name}`, Date.now()],
      },
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error updating member:', error);
    return NextResponse.json({ error: 'Failed to update member' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId, role } = auth;

    if (!role || role !== 'owner') {
      return NextResponse.json({ error: 'Only owners can delete members' }, { status: 403 });
    }

    const db = await getDatabase();

    // Check if member exists
    const member = await getAsync(db, 'SELECT * FROM members WHERE id = ?', [id]);
    if (!member) {
      return NextResponse.json({ error: 'Member not found' }, { status: 404 });
    }

    // Payments & subscriptions use ON DELETE CASCADE in both SQLite and Postgres
    await batchAsync(db, [
      {
        sql: 'DELETE FROM members WHERE id = ?',
        params: [id],
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'DELETE_MEMBER', 'member', id, `Deleted member: ${member.name}`, Date.now()],
      },
    ]);

    return NextResponse.json({ success: true, message: 'Member deleted successfully' });
  } catch (error) {
    console.error('Error deleting member:', error);
    return NextResponse.json({ error: 'Failed to delete member' }, { status: 500 });
  }
}
