import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, batchAsync } from '@/db';
import { generateId } from '@/app/lib/utils';
import { getAuthContext, invalidateAuthCacheForUser, isSecureRequest } from '@/app/lib/api-utils';
import { createToken } from '@/app/lib/auth';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId } = auth;

    const db = await getDatabase();

    // Get user with profile in a single JOIN query
    const row = await getAsync(
      db,
      `SELECT u.id, u.email,
              up.id AS profile_id, up.user_id AS profile_user_id, up.role AS profile_role,
              up.name AS profile_name, up.phone AS profile_phone, up.is_active AS profile_is_active,
              up.created_at AS profile_created_at
       FROM users u
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id = ?`,
      [userId]
    );
    if (!row) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const profile = row.profile_id
      ? {
          id: row.profile_id,
          user_id: row.profile_user_id,
          role: row.profile_role,
          name: row.profile_name,
          phone: row.profile_phone,
          is_active: row.profile_is_active,
          created_at: row.profile_created_at,
        }
      : null;

    return NextResponse.json({
      id: row.id,
      email: row.email,
      profile,
    });
  } catch (error) {
    console.error('Error fetching user:', error);
    return NextResponse.json({ error: 'Failed to fetch user' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId } = auth;

    const { name, role, phone } = await request.json();

    if (!name || !role) {
      return NextResponse.json({ error: 'Name and role required' }, { status: 400 });
    }

    if (!['owner', 'trainer'].includes(role)) {
      return NextResponse.json({ error: 'Invalid role' }, { status: 400 });
    }

    const db = await getDatabase();

    // Check existing profile + user email in a single JOIN query
    const existingRow = await getAsync(
      db,
      `SELECT u.email, up.id AS existing_profile_id
       FROM users u
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id = ?`,
      [userId]
    );

    if (existingRow?.existing_profile_id) {
      return NextResponse.json({ error: 'Profile already exists' }, { status: 400 });
    }

    const profileId = generateId('profile_');
    await batchAsync(db, [
      {
        sql: `INSERT INTO user_profiles (id, user_id, role, name, phone, is_active, created_at)
              VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        params: [profileId, userId, role, name, phone || null, 1],
      },
      {
        sql: `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [generateId('log_'), userId, 'CREATE_USER_PROFILE', 'userProfile', profileId, `Created profile for ${name}`, Date.now()],
      },
    ]);

    invalidateAuthCacheForUser(userId);

    const response = NextResponse.json({
      id: profileId,
      userId,
      name,
      role,
      phone,
    }, { status: 201 });

    // Refresh HttpOnly JWT cookie so token role matches the newly created profile
    if (existingRow?.email) {
      const refreshedToken = createToken(userId, existingRow.email, role);
      response.cookies.set('token', refreshedToken, {
        httpOnly: true,
        secure: isSecureRequest(request),
        sameSite: 'strict',
        maxAge: 7 * 24 * 60 * 60,
      });
    }

    return response;
  } catch (error) {
    console.error('Error creating profile:', error);
    return NextResponse.json({ error: 'Failed to create profile' }, { status: 500 });
  }
}
