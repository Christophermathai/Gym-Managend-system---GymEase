import { NextRequest, NextResponse } from 'next/server';
import { getDatabase, runAsync } from '@/db';
import { extractToken } from '@/app/lib/auth';
import { invalidateAuthCache } from '@/app/lib/api-utils';

export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get('authorization');
    let token = extractToken(authHeader);

    if (!token) {
      token = request.cookies.get('token')?.value || null;
    }

    if (token) {
      invalidateAuthCache(token);
      const db = await getDatabase();
      await runAsync(
        db,
        'INSERT INTO invalidated_tokens (token) VALUES (?) ON CONFLICT (token) DO NOTHING',
        [token]
      );
    }
  } catch (error) {
    console.error('Logout error:', error);
  }

  const response = NextResponse.json({ success: true });
  response.cookies.delete('token');
  return response;
}
