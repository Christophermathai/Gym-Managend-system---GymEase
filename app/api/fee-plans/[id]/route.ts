import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, batchAsync } from '@/db';
import { generateId } from '@/app/lib/utils';
import { getAuthContext } from '@/app/lib/api-utils';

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
    const {
      name,
      description,
      duration,
      monthlyFee,
      monthly_fee,
      admissionFee,
      admission_fee,
      registrationFee,
      registration_fee,
      securityDeposit,
      security_deposit,
      is_personal_training,
      is_couple_package,
      is_active
    } = body;

    const finalMonthlyFee = monthlyFee ?? monthly_fee;
    const finalAdmissionFee = admissionFee ?? admission_fee;
    const finalRegistrationFee = registrationFee ?? registration_fee;
    const finalSecurityDeposit = securityDeposit ?? security_deposit;

    if (!name || !duration || finalMonthlyFee === undefined) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const db = await getDatabase();
    const plan = await getAsync(db, 'SELECT * FROM fee_plans WHERE id = ?', [id]);
    if (!plan) {
      return NextResponse.json({ error: 'Fee plan not found' }, { status: 404 });
    }

    await batchAsync(db, [
      {
        sql: `UPDATE fee_plans SET name = ?, description = ?, duration = ?, monthly_fee = ?, 
              admission_fee = ?, registration_fee = ?, security_deposit = ?, is_personal_training = ?, is_couple_package = ?, is_active = ?
              WHERE id = ?`,
        params: [name, description || null, duration, finalMonthlyFee, finalAdmissionFee || 0, finalRegistrationFee || 0, finalSecurityDeposit || 0, is_personal_training ? 1 : 0, is_couple_package ? 1 : 0, is_active !== undefined ? (is_active ? 1 : 0) : plan.is_active, id],
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'UPDATE_PLAN', 'fee_plan', id, `Updated plan: ${name}`, Date.now()],
      },
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error updating fee plan:', error);
    return NextResponse.json({ error: 'Failed to update fee plan' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId, role: userRole } = auth;

    if (userRole !== 'owner') {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const db = await getDatabase();
    const plan = await getAsync(db, 'SELECT * FROM fee_plans WHERE id = ?', [id]);
    if (!plan) {
      return NextResponse.json({ error: 'Fee plan not found' }, { status: 404 });
    }

    // Soft delete: Mark as inactive + log in 1 batch
    await batchAsync(db, [
      {
        sql: 'UPDATE fee_plans SET is_active = ? WHERE id = ?',
        params: [0, id],
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'DELETE_PLAN', 'fee_plan', id, `Deleted plan: ${plan.name}`, Date.now()],
      },
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting fee plan:', error);
    return NextResponse.json({ error: 'Failed to delete fee plan' }, { status: 500 });
  }
}
