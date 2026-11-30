import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, runAsync, getAsync } from '@/db';
import { generateId } from '@/app/lib/utils';
import { hashPassword, createToken, verifyPassword, needsPasswordRehash } from '@/app/lib/auth';
import { isSecureRequest } from '@/app/lib/api-utils';

export async function POST(request: NextRequest) {
  try {
    const { email, password, flow } = await request.json();

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password required' }, { status: 400 });
    }

    const db = await getDatabase();
    const secureCookie = isSecureRequest(request);

    if (flow === 'signUp') {
      // Check if user exists
      const existing = await getAsync(db, 'SELECT id FROM users WHERE LOWER(email) = LOWER(?)', [email]);
      if (existing) {
        return NextResponse.json({ error: 'User already exists' }, { status: 400 });
      }

      // Create new user (profile not created yet, default to trainer role)
      const userId = generateId('user_');
      const hashedPassword = await hashPassword(password);
      await runAsync(
        db,
        'INSERT INTO users (id, email, password) VALUES (?, ?, ?)',
        [userId, email, hashedPassword]
      );

      const role = 'trainer';
      const token = createToken(userId, email, role);
      const response = NextResponse.json({
        token,
        userId,
        user: { id: userId, email, profile: null },
      });
      response.cookies.set('token', token, {
        httpOnly: true,
        secure: secureCookie,
        sameSite: 'strict',
        maxAge: 7 * 24 * 60 * 60,
      });

      return response;
    } else {
      // Sign in with single JOIN query for user + profile
      const userRow = await getAsync(
        db,
        `SELECT u.id, u.email, u.password,
                up.id AS profile_id, up.user_id AS profile_user_id, up.role AS profile_role,
                up.name AS profile_name, up.phone AS profile_phone, up.is_active AS profile_is_active
         FROM users u
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE LOWER(u.email) = LOWER(?)`,
        [email]
      );
      if (!userRow) {
        return NextResponse.json({ error: 'Invalid password' }, { status: 401 });
      }

      const validPassword = await verifyPassword(password, userRow.password);
      if (!validPassword) {
        return NextResponse.json({ error: 'Invalid password' }, { status: 401 });
      }

      if (userRow.profile_is_active === 0) {
        return NextResponse.json({ error: 'Account is deactivated' }, { status: 403 });
      }

      // Transparently upgrade legacy bcrypt hashes to WebCrypto PBKDF2-SHA256
      if (needsPasswordRehash(userRow.password)) {
        const upgradedHash = await hashPassword(password);
        await runAsync(db, 'UPDATE users SET password = ? WHERE id = ?', [upgradedHash, userRow.id]);
      }

      const profile = userRow.profile_id
        ? {
            id: userRow.profile_id,
            user_id: userRow.profile_user_id,
            userId: userRow.profile_user_id,
            role: userRow.profile_role,
            name: userRow.profile_name,
            phone: userRow.profile_phone,
            is_active: userRow.profile_is_active,
          }
        : null;

      const role = userRow.profile_role || 'trainer';
      const token = createToken(userRow.id, userRow.email || email, role);
      const response = NextResponse.json({
        token,
        userId: userRow.id,
        user: {
          id: userRow.id,
          email: userRow.email,
          profile,
        },
      });
      response.cookies.set('token', token, {
        httpOnly: true,
        secure: secureCookie,
        sameSite: 'strict',
        maxAge: 7 * 24 * 60 * 60,
      });

      return response;
    }
  } catch (error) {
    console.error('Auth error:', error);
    return NextResponse.json({ error: 'Authentication failed' }, { status: 500 });
  }
}
