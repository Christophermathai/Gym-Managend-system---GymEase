import { NextResponse } from 'next/server';
import { getDatabase, getAsync } from '@/db';
import { normalizeMessageBackendUrl } from './messageBackend';

export function getMessageBackendBaseUrl(): string {
  return normalizeMessageBackendUrl(
    process.env.MESSAGE_BACKEND_URL || process.env.NEXT_PUBLIC_MESSAGE_BACKEND_URL
  );
}

export async function resolveMessagingApiKey(
  auth: { role: string },
  overrideKey?: unknown
): Promise<string | null> {
  if (auth.role === 'owner' && typeof overrideKey === 'string' && overrideKey.trim()) {
    return overrideKey.trim();
  }

  const db = await getDatabase();
  const row = await getAsync<{ api_key?: string | null }>(
    db,
    'SELECT api_key FROM gym_settings WHERE id = 1'
  );
  const storedKey = typeof row?.api_key === 'string' ? row.api_key.trim() : '';
  return storedKey || null;
}

export async function forwardToMessageBackend(options: {
  path: string;
  method: 'GET' | 'POST';
  apiKey: string;
  body?: unknown;
  transformSuccessJson?: (
    data: Record<string, unknown>,
    baseUrl: string
  ) => Record<string, unknown>;
}): Promise<NextResponse> {
  const baseUrl = getMessageBackendBaseUrl();
  const normalizedPath = options.path.startsWith('/') ? options.path : `/${options.path}`;
  const targetUrl = `${baseUrl}${normalizedPath}`;

  try {
    const res = await fetch(targetUrl, {
      method: options.method,
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
    });

    const rawText = await res.text();
    let parsed: Record<string, unknown> | null = null;
    if (rawText) {
      try {
        const candidate = JSON.parse(rawText);
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          parsed = candidate as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
    }

    if (parsed !== null) {
      const payload =
        res.ok && options.transformSuccessJson
          ? options.transformSuccessJson(parsed, baseUrl)
          : parsed;
      return NextResponse.json(payload, { status: res.status });
    }

    return new NextResponse(rawText, {
      status: res.status,
      headers: {
        'Content-Type': res.headers.get('content-type') || 'text/plain; charset=utf-8',
      },
    });
  } catch (error) {
    console.error('Messaging proxy fetch error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to reach messaging backend',
        detail: error instanceof Error ? error.message : undefined,
      },
      { status: 502 }
    );
  }
}
