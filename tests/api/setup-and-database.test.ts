import { describe, it, expect, afterEach, vi } from 'vitest';
import { GET as checkSetupGET } from '@/app/api/check-setup/route';
import { POST as initPOST } from '@/app/api/init/route';
import { GET as dbConfigGET, POST as dbConfigPOST } from '@/app/api/database/config/route';
import { POST as dbTestPOST } from '@/app/api/database/test/route';
import { GET as restoreGET, POST as restorePOST } from '@/app/api/database/restore/route';
import * as neonDriver from '@/db/drivers/neon';
import { getAsync } from '@/db';
import { clearDatabaseConfigCache } from '@/db/config';
import { createIsolatedSqliteTestEnv, makeNextRequest, seedOwnerAndTrainer } from '../helpers/testDb';

describe('API setup & database routes', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('GET /api/check-setup & POST /api/init handle unconfigured, empty, and initialized states', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: false });
    cleanupEnv = env.cleanup;

    const unconfigured = await (await checkSetupGET()).json();
    expect(unconfigured).toMatchObject({
      runtime: 'electron',
      needsDatabaseSetup: true,
      isConfigured: false,
      needsSetup: false,
    });

    // Configure SQLite via POST /api/database/config before users exist
    const cfgRes = await dbConfigPOST(
      makeNextRequest('/api/database/config', {
        method: 'POST',
        body: { provider: 'sqlite' },
      })
    );
    expect(cfgRes.status).toBe(200);
    const cfgData = await cfgRes.json();
    expect(cfgData).toMatchObject({ success: true, provider: 'sqlite', needsSetup: true });

    const emptySetup = await (await checkSetupGET()).json();
    expect(emptySetup).toMatchObject({
      needsDatabaseSetup: false,
      isConfigured: true,
      needsSetup: true,
    });

    // POST /api/init initializes gym_settings, owner account (PBKDF2), and owner profile
    const initRes = await initPOST(
      makeNextRequest('/api/init', {
        method: 'POST',
        body: {
          gymName: 'Atlas Gym',
          adminEmail: 'boss@atlas.com',
          adminPassword: 'BossPassword1!',
          adminName: 'Boss',
          gymPhone: '9988776655',
        },
      })
    );
    expect(initRes.status).toBe(201);

    const readySetup = await (await checkSetupGET()).json();
    expect(readySetup.needsSetup).toBe(false);

    // Repeat init short-circuits idempotently
    const repeatInit = await initPOST(
      makeNextRequest('/api/init', { method: 'POST', body: { gymName: 'Other' } })
    );
    expect(repeatInit.status).toBe(200);
  });

  it('GET/POST /api/database/config and POST /api/database/test enforce owner permissions and validation', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    const readCfg = await (await dbConfigGET()).json();
    expect(readCfg).toMatchObject({ runtime: 'electron', isConfigured: true, provider: 'sqlite' });

    // Unauthorized and trainer requests blocked once configured
    expect(
      (await dbConfigPOST(makeNextRequest('/api/database/config', { method: 'POST', body: { provider: 'sqlite' } }))).status
    ).toBe(401);
    expect(
      (await dbConfigPOST(makeNextRequest('/api/database/config', { method: 'POST', token: seeded.trainerToken, body: { provider: 'sqlite' } }))).status
    ).toBe(403);

    // Invalid provider / invalid Neon URI
    expect(
      (await dbConfigPOST(makeNextRequest('/api/database/config', { method: 'POST', token: seeded.ownerToken, body: { provider: 'mysql' } }))).status
    ).toBe(400);
    expect(
      (await dbTestPOST(makeNextRequest('/api/database/test', { method: 'POST', token: seeded.ownerToken, body: { connectionString: 'bad' } }))).status
    ).toBe(400);

    // Mock Neon test success and failure without real network traffic
    vi.spyOn(neonDriver, 'testNeonConnection').mockResolvedValueOnce({ ok: true, latencyMs: 12 });
    const testOk = await dbTestPOST(
      makeNextRequest('/api/database/test', {
        method: 'POST',
        token: seeded.ownerToken,
        body: { connectionString: 'postgresql://u:p@ep-x.neon.tech/neondb?sslmode=require' },
      })
    );
    expect(testOk.status).toBe(200);
    expect((await testOk.json()).ok).toBe(true);

    vi.spyOn(neonDriver, 'testNeonConnection').mockResolvedValueOnce({
      ok: false,
      error: { code: '28P01', title: 'Authentication Failed', message: 'Bad creds' },
    });
    const testFail = await dbTestPOST(
      makeNextRequest('/api/database/test', {
        method: 'POST',
        token: seeded.ownerToken,
        body: { connectionString: 'postgresql://u:bad@ep-x.neon.tech/neondb?sslmode=require' },
      })
    );
    expect(testFail.status).toBe(422);

    // Web mode rejects sqlite (mock cwd so loadDatabaseConfig never touches real repo .gymease-db.json)
    vi.spyOn(process, 'cwd').mockReturnValue(env.tmpDir);
    process.env.GYMEASE_RUNTIME = 'web';
    clearDatabaseConfigCache();
    const webSqlite = await dbConfigPOST(
      makeNextRequest('/api/database/config', {
        method: 'POST',
        token: seeded.ownerToken,
        body: { provider: 'sqlite' },
      })
    );
    expect(webSqlite.status).toBe(400);
    process.env.GYMEASE_RUNTIME = 'electron';
  });

  it('GET/POST /api/database/restore enforce auth, owner role, Neon guard, and validation', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;
    const seeded = await seedOwnerAndTrainer(env.db);

    expect((await restoreGET(makeNextRequest('/api/database/restore'))).status).toBe(401);
    expect((await restoreGET(makeNextRequest('/api/database/restore', { token: seeded.trainerToken }))).status).toBe(403);

    const missingFile = await restorePOST(
      makeNextRequest('/api/database/restore', {
        method: 'POST',
        token: seeded.ownerToken,
        body: {},
      })
    );
    expect(missingFile.status).toBe(400);

    const notFound = await restorePOST(
      makeNextRequest('/api/database/restore', {
        method: 'POST',
        token: seeded.ownerToken,
        body: { filename: 'nonexistent-vitest-backup-99999.db' },
      })
    );
    expect(notFound.status).toBe(404);

    // Verify seeded user table stayed intact
    const userRow = await getAsync(env.db, 'SELECT id FROM users WHERE id = ?', [seeded.ownerId]);
    expect(userRow?.id).toBe(seeded.ownerId);
  });
});
