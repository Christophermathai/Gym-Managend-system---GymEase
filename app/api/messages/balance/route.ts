import { NextRequest, NextResponse } from 'next/server';
import { getAuthContext } from '@/app/lib/api-utils';
import { forwardToMessageBackend, resolveMessagingApiKey } from '@/app/lib/messageProxy';

export async function GET(request: NextRequest) {
  const auth = await getAuthContext(request);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const apiKey = await resolveMessagingApiKey(auth);
  if (!apiKey) {
    return NextResponse.json(
      {
        success: false,
        code: 'INVALID_API_KEY',
        error: 'WhatsApp API key is not configured.',
      },
      { status: 400 }
    );
  }

  return forwardToMessageBackend({
    path: '/api/messages/balance',
    method: 'GET',
    apiKey,
  });
}

export async function POST(request: NextRequest) {
  const auth = await getAuthContext(request);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { apiKey?: unknown };
  const apiKey = await resolveMessagingApiKey(auth, body?.apiKey);
  if (!apiKey) {
    return NextResponse.json(
      {
        success: false,
        code: 'INVALID_API_KEY',
        error: 'WhatsApp API key is not configured.',
      },
      { status: 400 }
    );
  }

  return forwardToMessageBackend({
    path: '/api/messages/balance',
    method: 'GET',
    apiKey,
  });
}
