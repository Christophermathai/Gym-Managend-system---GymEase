import { NextRequest, NextResponse } from 'next/server';
import { closeDatabase, getAsync, getDatabase, type DatabaseProvider } from '@/db';
import {
  ConfigStorageUnavailableError,
  loadDatabaseConfig,
  saveDatabaseConfig,
} from '@/db/config';
import { validateNeonConnectionString } from '@/db/connectionString';
import { ensureNeonSchema, testNeonConnection } from '@/db/drivers/neon';
import { getAuthContext } from '@/app/lib/api-utils';

export async function GET() {
  try {
    const cfg = await loadDatabaseConfig();
    return NextResponse.json({
      runtime: cfg.runtime,
      isConfigured: cfg.isConfigured,
      provider: cfg.provider,
      source: cfg.source,
      isLockedByEnv: cfg.isLockedByEnv,
      maskedConnectionString: cfg.maskedConnectionString || null,
    });
  } catch (error) {
    console.error('Error reading database configuration:', error);
    return NextResponse.json({ error: 'Failed to read database configuration' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const currentConfig = await loadDatabaseConfig();
    const wasConfigured = currentConfig.isConfigured;

    // Locked by DATABASE_URL Worker Secret / env var
    if (currentConfig.isLockedByEnv) {
      return NextResponse.json(
        {
          error:
            'Database configuration is managed via the DATABASE_URL environment secret and cannot be modified from the UI.',
        },
        { status: 400 }
      );
    }

    // FR-13: Once configured, require an authenticated Owner (unless Electron is recovering from an unreachable DB)
    if (wasConfigured) {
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
              error:
                'Cannot verify owner credentials because the configured database is unreachable. Update DATABASE_URL or GYMEASE_CONFIG in your Cloudflare dashboard.',
            },
            { status: 503 }
          );
        }
      } else {
        if (!auth) {
          return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
        if (auth.role !== 'owner') {
          return NextResponse.json({ error: 'Only owners can change database configuration' }, { status: 403 });
        }
      }
    }

    const body = await request.json();
    const provider = body?.provider as DatabaseProvider | undefined;
    const rawConnectionString = typeof body?.connectionString === 'string' ? body.connectionString : '';

    if (provider !== 'sqlite' && provider !== 'neon') {
      return NextResponse.json({ error: 'Invalid database provider. Must be "sqlite" or "neon".' }, { status: 400 });
    }

    // FR-03: Enforce Neon-only in Web / Hosted deployments
    if (currentConfig.runtime === 'web' && provider !== 'neon') {
      return NextResponse.json(
        { error: 'Local SQLite is only available in the GymEase desktop Electron application.' },
        { status: 400 }
      );
    }

    let normalizedConnectionString: string | undefined;

    if (provider === 'neon') {
      const validation = validateNeonConnectionString(rawConnectionString);
      if (!validation.valid || !validation.normalized) {
        return NextResponse.json(
          { error: validation.error || 'Invalid Neon PostgreSQL connection string.' },
          { status: 400 }
        );
      }
      normalizedConnectionString = validation.normalized;

      // FR-06: Live test + idempotent schema initialization BEFORE persisting configuration
      const testResult = await testNeonConnection(normalizedConnectionString);
      if (!testResult.ok) {
        return NextResponse.json(
          {
            error: testResult.error.message,
            title: testResult.error.title,
            detail: testResult.error.detail,
          },
          { status: 422 }
        );
      }

      await ensureNeonSchema(normalizedConnectionString);
    }

    const saved = await saveDatabaseConfig({
      provider,
      connectionString: normalizedConnectionString,
    });

    // Reset singleton so the next request binds cleanly to the new database
    await closeDatabase();

    let needsSetup = false;
    try {
      const db = await getDatabase();
      const countRow = await getAsync<{ count: number | string }>(db, 'SELECT COUNT(*) as count FROM users');
      needsSetup = Number(countRow?.count ?? 0) === 0;
    } catch (initErr) {
      console.error('Post-config database readiness check failed:', initErr);
    }

    const response = NextResponse.json({
      success: true,
      runtime: saved.runtime,
      provider: saved.provider,
      source: saved.source,
      maskedConnectionString: saved.maskedConnectionString || null,
      needsSetup,
    });

    // Clear auth cookie if database configuration was updated/switched (Edge Case #9)
    if (wasConfigured) {
      response.cookies.delete('token');
    }

    return response;
  } catch (error) {
    if (error instanceof ConfigStorageUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    console.error('Error saving database configuration:', error);
    return NextResponse.json({ error: 'Failed to save database configuration' }, { status: 500 });
  }
}
