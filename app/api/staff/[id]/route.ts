import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, batchAsync, type BatchStatement } from '@/db';
import { generateId, parseDateToTimestamp } from '@/app/lib/utils';
import { getAuthContext, invalidateAuthCacheForUser } from '@/app/lib/api-utils';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId, role: userRole } = auth;

    if (userRole !== 'owner') {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const body = await request.json();
    const { name, role, salary, email, phone, joiningDate, joining_date, notes, isActive } = body;

    const rawJoiningDate = joiningDate ?? joining_date;
    let joiningDateMs: number | null = null;
    if (rawJoiningDate !== undefined && rawJoiningDate !== null && rawJoiningDate !== '') {
      joiningDateMs = parseDateToTimestamp(rawJoiningDate);
      if (joiningDateMs === null) {
        return NextResponse.json({ error: 'Invalid joining date' }, { status: 400 });
      }
    }

    let salaryValue: number | null = null;
    if (salary !== undefined && salary !== null && salary !== '') {
      const parsedSalary = Number(salary);
      if (Number.isNaN(parsedSalary) || parsedSalary < 0) {
        return NextResponse.json({ error: 'Invalid salary' }, { status: 400 });
      }
      salaryValue = parsedSalary;
    }

    const db = await getDatabase();
    const staff = await getAsync(db, 'SELECT * FROM staff WHERE id = ?', [id]);
    if (!staff) {
      return NextResponse.json({ error: 'Staff member not found' }, { status: 404 });
    }

    const writeStatements: BatchStatement[] = [];
    let trainerUserIdToInvalidate: string | null = null;

    // Sync credentials and profile if they are a trainer
    if (staff.role === 'trainer' && staff.email) {
      const trainerUser = await getAsync(db, 'SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [staff.email]);
      if (trainerUser) {
        trainerUserIdToInvalidate = trainerUser.id;
        // If email has changed, verify the new email is not already in use
        if (email && email.toLowerCase() !== staff.email.toLowerCase()) {
          const existingUser = await getAsync(
            db,
            'SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?',
            [email, trainerUser.id]
          );
          if (existingUser) {
            return NextResponse.json({ error: 'New email is already in use by another user account' }, { status: 400 });
          }
          writeStatements.push({
            sql: 'UPDATE users SET email = ? WHERE id = ?',
            params: [email, trainerUser.id],
          });
        }

        // Update user profile details
        writeStatements.push({
          sql: `UPDATE user_profiles SET 
                  name = COALESCE(?, name),
                  phone = COALESCE(?, phone),
                  is_active = COALESCE(?, is_active)
                WHERE user_id = ?`,
          params: [
            name !== undefined ? name : null,
            phone !== undefined ? phone : null,
            isActive !== undefined ? (isActive ? 1 : 0) : null,
            trainerUser.id
          ],
        });
      }
    }

    const updateQuery = `
      UPDATE staff SET 
        name = COALESCE(?, name),
        role = COALESCE(?, role),
        email = COALESCE(?, email),
        phone = COALESCE(?, phone),
        salary = COALESCE(?, salary),
        joining_date = COALESCE(?, joining_date),
        is_active = COALESCE(?, is_active),
        notes = COALESCE(?, notes)
      WHERE id = ?
    `;

    writeStatements.push(
      {
        sql: updateQuery,
        params: [
          name, role, email, phone, salaryValue, joiningDateMs,
          isActive !== undefined ? (isActive ? 1 : 0) : null, notes, id
        ],
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'UPDATE_STAFF', 'staff', id, `Updated staff: ${staff.name}`, Date.now()],
      }
    );

    await batchAsync(db, writeStatements);
    if (trainerUserIdToInvalidate) {
      invalidateAuthCacheForUser(trainerUserIdToInvalidate);
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error updating staff:', error);
    return NextResponse.json({ error: error.message || 'Failed to update staff' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId, role: userRole } = auth;

    if (userRole !== 'owner') {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const db = await getDatabase();
    const staff = await getAsync(db, 'SELECT * FROM staff WHERE id = ?', [id]);
    if (!staff) {
      return NextResponse.json({ error: 'Staff member not found' }, { status: 404 });
    }

    const writeStatements: BatchStatement[] = [];
    let trainerUserIdToInvalidate: string | null = null;

    if (staff.is_active === 0) {
      // Inactive staff is deleted permanently from the system
      if (staff.role === 'trainer' && staff.email) {
        const trainerUser = await getAsync(db, 'SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [staff.email]);
        if (trainerUser) {
          trainerUserIdToInvalidate = trainerUser.id;
          writeStatements.push(
            { sql: 'DELETE FROM user_profiles WHERE user_id = ?', params: [trainerUser.id] },
            { sql: 'DELETE FROM users WHERE id = ?', params: [trainerUser.id] }
          );
        }
      }

      writeStatements.push(
        { sql: 'DELETE FROM staff WHERE id = ?', params: [id] },
        {
          sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [generateId('log_'), userId, 'HARD_DELETE_STAFF', 'staff', id, `Permanently deleted inactive staff: ${staff.name}`, Date.now()],
        }
      );
    } else {
      // Soft delete: deactivate
      writeStatements.push(
        { sql: 'UPDATE staff SET is_active = ? WHERE id = ?', params: [0, id] },
        {
          sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [generateId('log_'), userId, 'DELETE_STAFF', 'staff', id, `Deactivated staff: ${staff.name}`, Date.now()],
        }
      );
    }

    await batchAsync(db, writeStatements);
    if (trainerUserIdToInvalidate) {
      invalidateAuthCacheForUser(trainerUserIdToInvalidate);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting staff:', error);
    return NextResponse.json({ error: 'Failed to delete staff' }, { status: 500 });
  }
}
