import { NextRequest, NextResponse } from 'next/server';
import { getAuthContext } from '@/app/lib/api-utils';
import { loadDatabaseConfig } from '@/db/config';
import { maskConnectionString, validateNeonConnectionString } from '@/db/connectionString';
import { testNeonConnection } from '@/db/drivers/neon';

export async function POST(request: NextRequest) {
  try {
    const currentConfig = await loadDatabaseConfig();

    // FR-13: Once configured, require an authenticated Owner (unless Electron is recovering from a dead DB)
    if (currentConfig.isConfigured) {
      let auth: { userId: string; role: string } | null = null;
      let dbAuthError = false;
      try {
        auth = await getAuthContext(request);
      } catch {
        dbAuthError = true;
      }

      if (dbAuthError) {
        if (currentConfig.runtime !== 'electron') {
          return NextResponse.json(
            {
              ok: false,
              error: {
                code: 'DB_UNREACHABLE',
                title: 'Database Unreachable',
                message:
                  'Cannot verify owner session while the configured database is unreachable. Update DATABASE_URL or Cloudflare KV in your hosting dashboard.',
              },
            },
            { status: 503 }
          );
        }
        // Electron physical-machine recovery allows testing a replacement connection string locally
      } else {
        if (!auth) {
          return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
        if (auth.role !== 'owner') {
          return NextResponse.json({ error: 'Only owners can test database connections' }, { status: 403 });
        }
      }
    }

    const body = await request.json();
    const rawConnectionString = typeof body?.connectionString === 'string' ? body.connectionString : '';

    const validation = validateNeonConnectionString(rawConnectionString);
    if (!validation.valid || !validation.normalized) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: 'INVALID_URI',
            title: 'Invalid Connection String',
            message: validation.error || 'Please enter a valid Neon PostgreSQL connection string.',
          },
        },
        { status: 400 }
      );
    }

    const testResult = await testNeonConnection(validation.normalized);
    if (!testResult.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: testResult.error,
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      ok: true,
      latencyMs: testResult.latencyMs,
      warning: testResult.warning,
      maskedConnectionString: maskConnectionString(validation.normalized),
    });
  } catch (error) {
    console.error('Error testing Neon connection:', error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'TEST_FAILED',
          title: 'Connection Test Failed',
          message: 'Failed to run connection test. Please check your input and try again.',
        },
      },
      { status: 500 }
    );
  }
}
