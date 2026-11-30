import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, batchAsync } from '@/db';
import { generateId } from '@/app/lib/utils';
import { getAuthContext, invalidateAuthCacheForUser } from '@/app/lib/api-utils';
import { hashPassword, verifyPassword } from '@/app/lib/auth';

export async function POST(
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
      return NextResponse.json({ error: 'Access denied: Owner role required' }, { status: 403 });
    }

    const body = await request.json();
    const { adminPassword, action, newPassword } = body;

    // action: 'reset' | 'revoke'
    if (!adminPassword || !action) {
      return NextResponse.json({ error: 'adminPassword and action are required' }, { status: 400 });
    }
    if (action === 'reset' && !newPassword) {
      return NextResponse.json({ error: 'newPassword is required for reset action' }, { status: 400 });
    }

    const db = await getDatabase();

    // ── 1 & 2. Fetch admin password hash & target staff record in 1 batch ─────
    const [adminRes, staffRes] = await batchAsync(db, [
      { sql: 'SELECT password FROM users WHERE id = ?', params: [userId] },
      { sql: 'SELECT * FROM staff WHERE id = ?', params: [id] },
    ]);

    const adminUser = adminRes.rows[0];
    if (!adminUser) {
      return NextResponse.json({ error: 'Admin account not found' }, { status: 404 });
    }
    const passwordValid = await verifyPassword(adminPassword, adminUser.password);
    if (!passwordValid) {
      return NextResponse.json({ error: 'Incorrect admin password' }, { status: 401 });
    }

    const staffMember = staffRes.rows[0];
    if (!staffMember) {
      return NextResponse.json({ error: 'Staff member not found' }, { status: 404 });
    }
    if (staffMember.role !== 'trainer') {
      return NextResponse.json({ error: 'This action is only available for trainers' }, { status: 400 });
    }
    if (!staffMember.email) {
      return NextResponse.json({ error: 'This trainer has no login account' }, { status: 400 });
    }

    // ── 3. Find the trainer's user account ───────────────────────────────────
    const trainerUser = await getAsync(db, 'SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [staffMember.email]);
    if (!trainerUser) {
      return NextResponse.json({ error: 'Trainer login account not found' }, { status: 404 });
    }

    if (action === 'reset') {
      const hashed = await hashPassword(newPassword);
      await batchAsync(db, [
        { sql: 'UPDATE users SET password = ? WHERE id = ?', params: [hashed, trainerUser.id] },
        {
          sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [generateId('log_'), userId, 'RESET_TRAINER_PASSWORD', 'staff', id,
            `Admin reset password for trainer: ${staffMember.name}`, Date.now()],
        },
      ]);
      invalidateAuthCacheForUser(trainerUser.id);

      return NextResponse.json({ success: true, message: `Password reset for ${staffMember.name}` });
    }

    if (action === 'revoke') {
      await batchAsync(db, [
        { sql: 'DELETE FROM user_profiles WHERE user_id = ?', params: [trainerUser.id] },
        { sql: 'DELETE FROM users WHERE id = ?', params: [trainerUser.id] },
        { sql: 'UPDATE staff SET is_active = 0 WHERE id = ?', params: [id] },
        {
          sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          params: [generateId('log_'), userId, 'REVOKE_TRAINER_ACCESS', 'staff', id,
            `Admin revoked login access for trainer: ${staffMember.name}`, Date.now()],
        },
      ]);
      invalidateAuthCacheForUser(trainerUser.id);

      return NextResponse.json({ success: true, message: `Login access revoked for ${staffMember.name}` });
    }

    return NextResponse.json({ error: 'Invalid action. Use "reset" or "revoke"' }, { status: 400 });

  } catch (error) {
    console.error('Error in reset-password:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
