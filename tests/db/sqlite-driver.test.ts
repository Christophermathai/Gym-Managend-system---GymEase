import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { describe, it, expect, afterEach } from 'vitest';
import { createSqliteAdapter } from '@/db/drivers/sqlite';

describe('db/drivers/sqlite', () => {
  const dirs: string[] = [];

  function makeTempDbPath(name = 'test.db') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymease-sqlite-'));
    dirs.push(dir);
    return path.join(dir, name);
  }

  afterEach(() => {
    while (dirs.length > 0) {
      const dir = dirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('creates schema, v2 indexes, and executes run/get/all/batch/transaction accurately', async () => {
    const dbPath = makeTempDbPath();
    const adapter = await createSqliteAdapter(dbPath);

    try {
      expect(adapter.provider).toBe('sqlite');

      // Empty batch
      expect(await adapter.batch([])).toEqual([]);

      // Verify v2 indexes exist
      const idx = await adapter.get<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_payments_member_date'"
      );
      expect(idx?.name).toBe('idx_payments_member_date');

      // Seed via batch (mix DML + SELECT)
      const batchRes = await adapter.batch([
        {
          sql: 'INSERT INTO users (id, email, password) VALUES (?, ?, ?)',
          params: ['u1', 'u1@test.com', 'hash1'],
        },
        {
          sql: 'INSERT INTO members (id, member_id, name, phone, admission_date, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
          params: ['m1', 'GM001', 'John Doe', '9876543210', Date.now(), true, 'u1'],
        },
        {
          sql: 'SELECT id, name, is_active FROM members WHERE id = ?',
          params: ['m1'],
        },
      ]);

      expect(batchRes[0].changes).toBe(1);
      expect(batchRes[1].changes).toBe(1);
      expect(batchRes[2].rows[0]).toMatchObject({ id: 'm1', name: 'John Doe', is_active: 1 });

      // Atomic rollback on failing batch statement
      await expect(
        adapter.batch([
          { sql: 'UPDATE members SET name = ? WHERE id = ?', params: ['RolledBack', 'm1'] },
          { sql: 'INSERT INTO non_existent (id) VALUES (?)', params: ['x'] },
        ])
      ).rejects.toThrow();

      const memberAfterFail = await adapter.get<{ name: string }>('SELECT name FROM members WHERE id = ?', ['m1']);
      expect(memberAfterFail?.name).toBe('John Doe');

      // transaction commit & rollback
      await adapter.transaction(async (tx) => {
        await tx.run('UPDATE members SET name = ? WHERE id = ?', ['Jane Doe', 'm1']);
        const inside = await tx.all<{ name: string }>('SELECT name FROM members WHERE id = ?', ['m1']);
        expect(inside[0].name).toBe('Jane Doe');
      });

      await expect(
        adapter.transaction(async (tx) => {
          await tx.run('UPDATE members SET name = ? WHERE id = ?', ['Bad Name', 'm1']);
          throw new Error('force rollback');
        })
      ).rejects.toThrow('force rollback');

      const finalMember = await adapter.get<{ name: string }>('SELECT name FROM members WHERE id = ?', ['m1']);
      expect(finalMember?.name).toBe('Jane Doe');
    } finally {
      await adapter.close();
    }
  });

  it('migrates legacy SQLite schemas (old gym_settings, fee_plans, payments without partial, expenses with check)', async () => {
    const dbPath = makeTempDbPath('legacy.db');
    const raw = new Database(dbPath);
    raw.exec(`
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE gym_settings (id INTEGER PRIMARY KEY CHECK (id = 1), gym_name TEXT NOT NULL DEFAULT 'Old Gym', created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE fee_plans (id TEXT PRIMARY KEY, name TEXT NOT NULL, duration INTEGER NOT NULL, monthly_fee REAL NOT NULL, created_by TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE members (id TEXT PRIMARY KEY, member_id TEXT UNIQUE NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, admission_date INTEGER NOT NULL, is_active BOOLEAN DEFAULT TRUE, created_by TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE subscriptions (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, fee_plan_id TEXT NOT NULL, start_date INTEGER NOT NULL, end_date INTEGER NOT NULL, status TEXT NOT NULL, created_by TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE payments (
        id TEXT PRIMARY KEY, member_id TEXT NOT NULL, subscription_id TEXT, amount REAL NOT NULL,
        payment_type TEXT NOT NULL, payment_mode TEXT NOT NULL, transaction_id TEXT, payment_date INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('completed', 'pending', 'failed')), notes TEXT, recorded_by TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE expenses (
        id TEXT PRIMARY KEY, category TEXT NOT NULL, description TEXT NOT NULL, amount REAL NOT NULL,
        expense_date INTEGER NOT NULL, payment_mode TEXT NOT NULL CHECK(payment_mode IN ('cash', 'card', 'bank_transfer', 'check')),
        receipt_number TEXT, notes TEXT, recorded_by TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE leads (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT, source TEXT NOT NULL, interest_level TEXT NOT NULL, status TEXT NOT NULL, assigned_to TEXT NOT NULL, created_by TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
      INSERT INTO users (id, email, password) VALUES ('u1', 'o@test.com', 'p');
      INSERT INTO expenses (id, category, description, amount, expense_date, payment_mode, recorded_by) VALUES ('e1', 'utilities', 'Old bill', 100, 1000, 'check', 'u1');
    `);
    raw.close();

    const adapter = await createSqliteAdapter(dbPath);
    try {
      const migratedExp = await adapter.get<{ payment_mode: string; updated_at: string }>(
        'SELECT payment_mode, updated_at FROM expenses WHERE id = ?',
        ['e1']
      );
      expect(migratedExp?.payment_mode).toBe('cheque');

      const settingsCols = await adapter.all<{ name: string }>('PRAGMA table_info(gym_settings)');
      expect(settingsCols.map((c) => c.name)).toContain('available_credits');
      expect(settingsCols.map((c) => c.name)).toContain('show_transaction_id');

      const paymentCols = await adapter.all<{ name: string }>('PRAGMA table_info(payments)');
      expect(paymentCols.map((c) => c.name)).toContain('balance');
      expect(paymentCols.map((c) => c.name)).toContain('is_active');
    } finally {
      await adapter.close();
    }
  });
});
