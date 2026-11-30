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
    const { category, description, amount, expenseDate, paymentMode, receiptNumber, notes } = body;

    const db = await getDatabase();
    const expense = await getAsync(db, 'SELECT * FROM expenses WHERE id = ?', [id]);
    if (!expense) {
      return NextResponse.json({ error: 'Expense not found' }, { status: 404 });
    }

    const updateQuery = `
      UPDATE expenses SET 
        category = COALESCE(?, category),
        description = COALESCE(?, description),
        amount = COALESCE(?, amount),
        expense_date = COALESCE(?, expense_date),
        payment_mode = COALESCE(?, payment_mode),
        receipt_number = COALESCE(?, receipt_number),
        notes = COALESCE(?, notes),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `;

    await batchAsync(db, [
      {
        sql: updateQuery,
        params: [category, description, amount, expenseDate, paymentMode, receiptNumber, notes, id],
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'UPDATE_EXPENSE', 'expense', id, `Updated expense: ${description}`, Date.now()],
      },
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error updating expense:', error);
    return NextResponse.json({ error: 'Failed to update expense' }, { status: 500 });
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
    const expense = await getAsync(db, 'SELECT * FROM expenses WHERE id = ?', [id]);
    if (!expense) {
      return NextResponse.json({ error: 'Expense not found' }, { status: 404 });
    }

    await batchAsync(db, [
      {
        sql: 'DELETE FROM expenses WHERE id = ?',
        params: [id],
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'DELETE_EXPENSE', 'expense', id, `Deleted expense: ${expense.description}`, Date.now()],
      },
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting expense:', error);
    return NextResponse.json({ error: 'Failed to delete expense' }, { status: 500 });
  }
}
