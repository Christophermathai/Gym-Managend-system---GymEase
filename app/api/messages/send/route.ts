import { NextRequest, NextResponse } from 'next/server';
import { getAuthContext } from '@/app/lib/api-utils';
import { forwardToMessageBackend, resolveMessagingApiKey } from '@/app/lib/messageProxy';

export async function POST(request: NextRequest) {
  const auth = await getAuthContext(request);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    phone?: unknown;
    parameters?: unknown;
  };
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  const parameters = body?.parameters;

  if (!phone || !Array.isArray(parameters)) {
    return NextResponse.json(
      { success: false, error: 'phone and parameters are required' },
      { status: 400 }
    );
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
    path: '/api/messages/send',
    method: 'POST',
    apiKey,
    body: { phone, parameters },
  });
}
