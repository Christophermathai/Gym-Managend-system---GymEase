import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, getAsync, runAsync } from '@/db';
import { generateId } from '@/app/lib/utils';
import { getAuthContext } from '@/app/lib/api-utils';
import { createToken } from '@/app/lib/auth';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request);
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { userId } = auth;

    const db = await getDatabase();

    // Get user with profile
    const user = await getAsync(db, 'SELECT * FROM users WHERE id = ?', [userId]);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    const profile = await getAsync(
      db,
      'SELECT * FROM user_profiles WHERE user_id = ?',
      [userId]
    );

    return NextResponse.json({
      id: user.id,
      email: user.email,
      profile: profile || null,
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

    // Check if profile already exists
    const existing = await getAsync(
      db,
      'SELECT id FROM user_profiles WHERE user_id = ?',
      [userId]
    );

    if (existing) {
      return NextResponse.json({ error: 'Profile already exists' }, { status: 400 });
    }

    const user = await getAsync(db, 'SELECT email FROM users WHERE id = ?', [userId]);

    const profileId = generateId('profile_');
    await runAsync(
      db,
      `INSERT INTO user_profiles (id, user_id, role, name, phone, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      [profileId, userId, role, name, phone || null, 1]
    );

    // Log action
    await runAsync(
      db,
      `INSERT INTO audit_log (id, user_id, action, entity_type, entity_id, details, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [generateId('log_'), userId, 'CREATE_USER_PROFILE', 'userProfile', profileId, `Created profile for ${name}`, Date.now()]
    );

    const response = NextResponse.json({
      id: profileId,
      userId,
      name,
      role,
      phone,
    }, { status: 201 });

    // Refresh HttpOnly JWT cookie so token role matches the newly created profile
    if (user?.email) {
      const refreshedToken = createToken(userId, user.email, role);
      response.cookies.set('token', refreshedToken, {
        httpOnly: true,
        secure: false, // Must be false for local HTTP (Electron 127.0.0.1)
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
