import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, allAsync, getAsync, batchAsync, type BatchStatement } from '@/db';
import { generateId, parseDateToTimestamp } from '@/app/lib/utils';
import { getAuthContext } from '@/app/lib/api-utils';
import { hashPassword } from '@/app/lib/auth';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (auth.role !== 'owner') {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    const db = await getDatabase();
    const staff = await allAsync(db, 'SELECT * FROM staff ORDER BY joining_date DESC');
    return NextResponse.json(staff);
  } catch (error) {
    console.error('Error fetching staff:', error);
    return NextResponse.json({ error: 'Failed to fetch staff' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId, role: userRole } = auth;

    if (userRole !== 'owner') {
      return NextResponse.json({ error: 'Access denied: Owner role required' }, { status: 403 });
    }

    const body = await request.json();
    const {
      name,
      role,
      email,
      phone,
      salary,
      joiningDate,
      joining_date,
      password,
      notes,
    } = body;

    const joiningDateMs = parseDateToTimestamp(joiningDate ?? joining_date);
    const salaryNum = Number(salary);

    if (
      !name?.toString().trim() ||
      !role ||
      !phone?.toString().trim() ||
      salary === undefined ||
      salary === null ||
      salary === '' ||
      Number.isNaN(salaryNum) ||
      salaryNum < 0 ||
      joiningDateMs === null
    ) {
      return NextResponse.json(
        { error: 'Missing or invalid required fields' },
        { status: 400 }
      );
    }

    // Additional validation for trainers
    if (role === 'trainer' && (!email || !password)) {
      return NextResponse.json(
        { error: 'Email and password are required for trainers' },
        { status: 400 }
      );
    }

    const db = await getDatabase();
    const staffId = generateId('staff_');
    const writeStatements: BatchStatement[] = [];

    // If role is trainer, create user account
    if (role === 'trainer' && email && password) {
      // Check if email already exists
      const existingUser = await getAsync(db, 'SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [email]);
      if (existingUser) {
        return NextResponse.json({ error: 'Email already in use' }, { status: 400 });
      }

      const hashedPassword = await hashPassword(password);
      const trainerUserId = generateId('user_');
      const profileId = generateId('profile_');

      writeStatements.push(
        {
          sql: 'INSERT INTO users (id, email, password, created_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)',
          params: [trainerUserId, email, hashedPassword],
        },
        {
          sql: 'INSERT INTO user_profiles (id, user_id, role, name, phone, created_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)',
          params: [profileId, trainerUserId, 'trainer', name, phone],
        }
      );
    }

    writeStatements.push(
      {
        sql: `INSERT INTO staff (id, name, role, email, phone, salary, joining_date, is_active, notes, created_by, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        params: [staffId, name, role, email || null, phone, salaryNum, joiningDateMs, 1, notes || null, userId],
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'ADD_STAFF', 'staff', staffId, `Added staff: ${name}${role === 'trainer' ? ' (with login account)' : ''}`, Date.now()],
      }
    );

    await batchAsync(db, writeStatements);

    return NextResponse.json({ id: staffId }, { status: 201 });
  } catch (error) {
    console.error('Error adding staff:', error);
    return NextResponse.json({ error: 'Failed to add staff' }, { status: 500 });
  }
}
