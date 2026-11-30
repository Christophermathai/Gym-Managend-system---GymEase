import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, batchAsync } from '@/db';
import { generateId } from '@/app/lib/utils';
import { getAuthContext } from '@/app/lib/api-utils';

async function updateLeadHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId } = auth;

    const body = await request.json();
    const { name, phone, email, source, interestLevel, interest_level, status, assignedTo, notes } = body;

    const db = await getDatabase();
    const lead = await getAsync(db, 'SELECT * FROM leads WHERE id = ?', [id]);
    if (!lead) {
      return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    }

    // Build dynamic update query with aligned placeholder and value order
    const updates: string[] = [];
    const values: any[] = [];

    if (name !== undefined) {
      updates.push('name = ?');
      values.push(name);
    }
    if (phone !== undefined) {
      updates.push('phone = ?');
      values.push(phone);
    }
    if (email !== undefined) {
      updates.push('email = ?');
      values.push(email);
    }
    if (source !== undefined) {
      updates.push('source = ?');
      values.push(source);
    }
    if (interestLevel !== undefined || interest_level !== undefined) {
      updates.push('interest_level = ?');
      values.push(interestLevel ?? interest_level);
    }
    if (status !== undefined) {
      updates.push('status = ?');
      values.push(status);
    }
    if (assignedTo !== undefined) {
      updates.push('assigned_to = ?');
      values.push(assignedTo);
    }
    if (notes !== undefined) {
      updates.push('notes = ?');
      values.push(notes);
    }

    updates.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);

    const updateQuery = `UPDATE leads SET ${updates.join(', ')} WHERE id = ?`;

    await batchAsync(db, [
      {
        sql: updateQuery,
        params: values,
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'UPDATE_LEAD', 'lead', id, `Updated lead: ${lead.name} - Status: ${status || lead.status}`, Date.now()],
      },
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error updating lead:', error);
    return NextResponse.json({ error: 'Failed to update lead' }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return updateLeadHandler(request, context);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return updateLeadHandler(request, context);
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
    const { userId } = auth;

    const db = await getDatabase();
    const lead = await getAsync(db, 'SELECT * FROM leads WHERE id = ?', [id]);
    if (!lead) {
      return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    }

    await batchAsync(db, [
      {
        sql: 'DELETE FROM leads WHERE id = ?',
        params: [id],
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'DELETE_LEAD', 'lead', id, `Deleted lead: ${lead.name}`, Date.now()],
      },
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting lead:', error);
    return NextResponse.json({ error: 'Failed to delete lead' }, { status: 500 });
  }
}
