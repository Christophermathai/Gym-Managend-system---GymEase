import { describe, it, expect, beforeEach, vi } from 'vitest';

const queryLog: Array<{ sql: string; params: unknown[] }> = [];
const mockPoolQueries: string[] = [];
const mockPoolRelease = vi.fn();
const mockPoolEnd = vi.fn(async () => {});
let nextQueryError: unknown = null;
let mockQueryResponder: (sql: string, params: unknown[]) => any = () => ({
  rows: [{ count: '3', ok: '1' }],
  fields: [
    { name: 'count', dataTypeID: 20 },
    { name: 'ok', dataTypeID: 23 },
  ],
  rowCount: 1,
});
let poolShouldThrow = false;

vi.mock('@neondatabase/serverless', () => {
  const neon = vi.fn(() => {
    const client = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (nextQueryError) {
          const err = nextQueryError;
          nextQueryError = null;
          throw err;
        }
        queryLog.push({ sql, params });
        return mockQueryResponder(sql, params);
      }),
      transaction: vi.fn(async (buildQueries: (tx: any) => any[]) => {
        const queued: Array<{ sql: string; params: unknown[] }> = [];
        const tx = {
          query: (sql: string, params: unknown[] = []) => {
            queued.push({ sql, params });
            return { sql, params };
          },
        };
        const items = buildQueries(tx);
        return items.map((item: any) => {
          queryLog.push({ sql: item.sql, params: item.params });
          return mockQueryResponder(item.sql, item.params);
        });
      }),
    };
    return client;
  });

  class MockPool {
    async connect() {
      return {
        query: vi.fn(async (sql: string, params: unknown[] = []) => {
          mockPoolQueries.push(sql);
          if (poolShouldThrow && sql.startsWith('INSERT')) {
            throw new Error('pg tx failed');
          }
          return mockQueryResponder(sql, params);
        }),
        release: mockPoolRelease,
      };
    }
    end = mockPoolEnd;
  }

  return {
    neon,
    Pool: MockPool,
    neonConfig: {},
  };
});

import { ensureNeonSchema, isPgMissingSchemaError, testNeonConnection, createNeonAdapter } from '@/db/drivers/neon';

describe('db/drivers/neon', () => {
  beforeEach(() => {
    queryLog.length = 0;
    mockPoolQueries.length = 0;
    mockPoolRelease.mockClear();
    mockPoolEnd.mockClear();
    nextQueryError = null;
    poolShouldThrow = false;
    mockQueryResponder = () => ({
      rows: [{ count: '3', ok: '1' }],
      fields: [
        { name: 'count', dataTypeID: 20 },
        { name: 'ok', dataTypeID: 23 },
      ],
      rowCount: 1,
    });
  });

  it('testNeonConnection validates URIs locally, runs SELECT 1 on success, and classifies errors', async () => {
    const bad = await testNeonConnection('not-a-valid-uri');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe('INVALID_URI');
    expect(queryLog).toHaveLength(0);

    const ok = await testNeonConnection('postgresql://user:pass@ep-test.neon.tech/neondb');
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.warning).toContain('sslmode=require');
      expect(ok.latencyMs).toBeGreaterThanOrEqual(0);
    }

    nextQueryError = { code: '28P01', message: 'password authentication failed' };
    const authFail = await testNeonConnection('postgresql://user:bad@ep-test.neon.tech/neondb?sslmode=require');
    expect(authFail.ok).toBe(false);
    if (!authFail.ok) expect(authFail.error.code).toBe('28P01');
  });

  it('ensureNeonSchema executes schema statements once per connection fingerprint and supports force upgrades', async () => {
    const uri = 'postgresql://schema_user:pw@ep-schema-unique.neon.tech/neondb?sslmode=require';
    await ensureNeonSchema(uri);
    const firstRunCount = queryLog.length;
    expect(firstRunCount).toBeGreaterThan(20);
    expect(queryLog.some((q) => q.sql.includes('idx_payments_member_date'))).toBe(true);
    expect(
      queryLog.some((q) => q.sql.includes('ALTER TABLE gym_settings ADD COLUMN IF NOT EXISTS auto_reminders_enabled'))
    ).toBe(true);
    expect(
      queryLog.some((q) => q.sql.includes('ALTER TABLE gym_settings ADD COLUMN IF NOT EXISTS send_post_expiry_reminders'))
    ).toBe(true);
    expect(queryLog.some((q) => q.sql.includes('CREATE TABLE IF NOT EXISTS reminder_logs'))).toBe(true);

    // Calling again without force is memoized in-process
    await ensureNeonSchema(uri);
    expect(queryLog.length).toBe(firstRunCount);

    // Calling with force re-runs the schema statements
    await ensureNeonSchema(uri, { force: true });
    expect(queryLog.length).toBe(firstRunCount * 2);
  });

  it('isPgMissingSchemaError detects Postgres 42703 and 42P01 error codes', () => {
    expect(isPgMissingSchemaError({ code: '42703' })).toBe(true);
    expect(isPgMissingSchemaError({ code: '42P01' })).toBe(true);
    expect(isPgMissingSchemaError({ sourceError: { code: '42703' } })).toBe(true);
    expect(isPgMissingSchemaError({ code: '23505' })).toBe(false);
    expect(isPgMissingSchemaError(null)).toBe(false);
    expect(isPgMissingSchemaError(new Error('other'))).toBe(false);
  });

  it('createNeonAdapter translates placeholders/params, runs batch via HTTP transaction, and manages WebSocket tx', async () => {
    const uri = 'postgresql://app_user:pw@ep-app.neon.tech/neondb?sslmode=require';
    const adapter = await createNeonAdapter(uri);
    expect(adapter.provider).toBe('neon');
    // No DDL executed during createNeonAdapter()
    expect(queryLog).toHaveLength(0);

    const runRes = await adapter.run('UPDATE users SET is_active = ? WHERE id = ?', [true, 'u1']);
    expect(runRes.changes).toBe(1);
    expect(queryLog[0]).toEqual({
      sql: 'UPDATE users SET is_active = $1 WHERE id = $2',
      params: [1, 'u1'],
    });

    const getRes = await adapter.get<{ count: number }>('SELECT COUNT(*) as count FROM users WHERE id != ?', ['x']);
    expect(getRes?.count).toBe(3);

    const allRes = await adapter.all<{ count: number }>('SELECT COUNT(*) as count FROM users', []);
    expect(allRes).toEqual([{ count: 3, ok: 1 }]);

    expect(await adapter.batch([])).toEqual([]);
    const batchRes = await adapter.batch([
      { sql: 'SELECT ? AS ok', params: [true] },
      { sql: 'DELETE FROM leads WHERE id = ?', params: ['l1'] },
    ]);
    expect(batchRes).toHaveLength(2);
    expect(batchRes[0].rows[0].ok).toBe(1);
    expect(batchRes[1].changes).toBe(1);

    // Successful transaction
    const txOut = await adapter.transaction(async (tx) => {
      await tx.run('INSERT INTO audit_log (id) VALUES (?)', ['a1']);
      const row = await tx.get<{ count: number }>('SELECT COUNT(*) AS count FROM audit_log');
      const list = await tx.all<{ count: number }>('SELECT COUNT(*) AS count FROM audit_log');
      expect(list).toHaveLength(1);
      return row?.count;
    });
    expect(txOut).toBe(3);
    expect(mockPoolQueries[0]).toBe('BEGIN');
    expect(mockPoolQueries[mockPoolQueries.length - 1]).toBe('COMMIT');
    expect(mockPoolRelease).toHaveBeenCalledTimes(1);
    expect(mockPoolEnd).toHaveBeenCalledTimes(1);

    // Rolled-back transaction still releases/ends pool
    mockPoolQueries.length = 0;
    poolShouldThrow = true;
    await expect(
      adapter.transaction(async (tx) => {
        await tx.run('INSERT INTO audit_log (id) VALUES (?)', ['a2']);
      })
    ).rejects.toThrow('pg tx failed');
    expect(mockPoolQueries).toEqual(['BEGIN', 'INSERT INTO audit_log (id) VALUES ($1)', 'ROLLBACK']);
    expect(mockPoolRelease).toHaveBeenCalledTimes(2);
    expect(mockPoolEnd).toHaveBeenCalledTimes(2);

    expect(() => adapter.close()).not.toThrow();
  });
});
