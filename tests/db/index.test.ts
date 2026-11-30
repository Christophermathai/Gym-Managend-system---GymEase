import path from 'path';
import { describe, it, expect, afterEach } from 'vitest';
import {
  DatabaseNotConfiguredError,
  getActiveProvider,
  getDatabasePath,
  getDatabaseGeneration,
  initializeDatabase,
  getDatabase,
  closeDatabase,
  runAsync,
  getAsync,
  allAsync,
  batchAsync,
  withTransaction,
} from '@/db';
import { clearDatabaseConfigCache, saveDatabaseConfig } from '@/db/config';
import { createIsolatedSqliteTestEnv } from '../helpers/testDb';

describe('db/index', () => {
  let cleanupEnv: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (cleanupEnv) {
      await cleanupEnv();
      cleanupEnv = null;
    }
  });

  it('throws DatabaseNotConfiguredError when database setup has not run', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: false });
    cleanupEnv = env.cleanup;

    const err = new DatabaseNotConfiguredError();
    expect(err.code).toBe('DB_NOT_CONFIGURED');

    expect(await getActiveProvider()).toBeNull();
    await expect(initializeDatabase()).rejects.toBeInstanceOf(DatabaseNotConfiguredError);
    await expect(getDatabase()).rejects.toBeInstanceOf(DatabaseNotConfiguredError);
  });

  it('manages singleton lifecycle, generation counter, and CRUD/batch/transaction wrappers', async () => {
    const env = await createIsolatedSqliteTestEnv({ configureDb: true });
    cleanupEnv = env.cleanup;

    expect(getDatabasePath()).toBe(path.join(env.tmpDir, 'gym_ease.db'));
    expect(await getActiveProvider()).toBe('sqlite');

    const gen1 = getDatabaseGeneration();
    const db1 = await getDatabase();
    const db2 = await getDatabase();
    expect(db1).toBe(db2);
    expect(getDatabaseGeneration()).toBe(gen1);

    await runAsync(db1, 'INSERT INTO users (id, email, password) VALUES (?, ?, ?)', [
      'u_idx',
      'idx@test.com',
      'hash',
    ]);
    const user = await getAsync<{ email: string }>(db1, 'SELECT email FROM users WHERE id = ?', ['u_idx']);
    expect(user?.email).toBe('idx@test.com');

    const users = await allAsync<{ id: string }>(db1, 'SELECT id FROM users');
    expect(users.map((u) => u.id)).toContain('u_idx');

    const batchRes = await batchAsync(db1, [
      {
        sql: 'INSERT INTO leads (id, name, phone, source, interest_level, status, assigned_to, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        params: ['l_1', 'Sam', '1112223334', 'walk_in', 'hot', 'new', 'u_idx', 'u_idx'],
      },
      { sql: 'SELECT name FROM leads WHERE id = ?', params: ['l_1'] },
    ]);
    expect(batchRes[0].changes).toBe(1);
    expect(batchRes[1].rows[0].name).toBe('Sam');

    await withTransaction(db1, async (tx) => {
      await tx.run('UPDATE leads SET status = ? WHERE id = ?', ['contacted', 'l_1']);
    });
    const updatedLead = await getAsync<{ status: string }>(db1, 'SELECT status FROM leads WHERE id = ?', ['l_1']);
    expect(updatedLead?.status).toBe('contacted');

    // Separate adapter instance via initializeDatabase()
    const standalone = await initializeDatabase();
    await standalone.close();

    // Closing singleton increments database generation
    await closeDatabase();
    expect(getDatabaseGeneration()).toBeGreaterThan(gen1);

    // Switching DB path creates new adapter and increments generation
    clearDatabaseConfigCache();
    await saveDatabaseConfig({ provider: 'sqlite' });
    const db3 = await getDatabase();
    expect(db3).not.toBe(db1);
  });
});
