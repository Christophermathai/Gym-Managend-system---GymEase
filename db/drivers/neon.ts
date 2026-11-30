import { neon, Pool, neonConfig } from '@neondatabase/serverless';
import type { BatchStatement, BatchStatementResult, DatabaseAdapter, RunResult, TransactionClient } from '../types';
import { coercePostgresRow, convertPlaceholdersToPostgres, normalizeSqlParams } from '../sql-utils';
import { classifyNeonError, maskConnectionString, validateNeonConnectionString, type ClassifiedNeonError } from '../connectionString';

const initializedFingerprints = new Set<string>();

async function ensureWebSocketConstructor() {
  if (typeof globalThis.WebSocket === 'undefined') {
    try {
      const path = await import('path');
      const moduleNs = (await import('module')) as any;
      const createRequireFn =
        moduleNs.createRequire ||
        moduleNs.default?.createRequire ||
        (process as any).getBuiltinModule?.('module')?.createRequire;
      if (typeof createRequireFn === 'function') {
        const requireFn = createRequireFn(path.join(process.cwd(), 'package.json'));
        const wsPkg = 'ws';
        const wsMod = requireFn(wsPkg);
        neonConfig.webSocketConstructor = wsMod.default || wsMod;
      }
    } catch {
      // Native WebSocket available in Node 22+ and Cloudflare Workers
    }
  }
}

const POSTGRES_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS user_profiles (
    id TEXT PRIMARY KEY,
    user_id TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('owner', 'trainer')),
    name TEXT NOT NULL,
    phone TEXT,
    is_active SMALLINT DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS fee_plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    duration INTEGER NOT NULL CHECK(duration IN (1, 3, 6, 12)),
    monthly_fee DOUBLE PRECISION NOT NULL,
    admission_fee DOUBLE PRECISION,
    registration_fee DOUBLE PRECISION,
    security_deposit DOUBLE PRECISION,
    is_personal_training SMALLINT DEFAULT 0,
    is_couple_package SMALLINT DEFAULT 0,
    is_active SMALLINT DEFAULT 1,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY,
    member_id TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT NOT NULL UNIQUE,
    gender TEXT CHECK(gender IN ('male', 'female', 'other')),
    blood_group TEXT,
    admission_date BIGINT NOT NULL,
    is_active SMALLINT DEFAULT 1,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    fee_plan_id TEXT NOT NULL REFERENCES fee_plans(id) ON DELETE RESTRICT,
    start_date BIGINT NOT NULL,
    end_date BIGINT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('active', 'expired', 'cancelled')),
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
    amount DOUBLE PRECISION NOT NULL,
    amount_due DOUBLE PRECISION DEFAULT 0,
    balance DOUBLE PRECISION DEFAULT 0,
    payment_type TEXT NOT NULL,
    payment_mode TEXT NOT NULL,
    transaction_id TEXT,
    receipt_no TEXT,
    payment_date BIGINT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('completed', 'pending', 'partial', 'failed')),
    notes TEXT,
    recorded_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    is_active SMALLINT DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL CHECK(category IN ('rent', 'utilities', 'equipment', 'salaries', 'marketing', 'miscellaneous')),
    description TEXT NOT NULL,
    amount DOUBLE PRECISION NOT NULL,
    expense_date BIGINT NOT NULL,
    payment_mode TEXT NOT NULL CHECK(payment_mode IN ('cash', 'card', 'upi', 'bank_transfer', 'cheque')),
    receipt_number TEXT,
    notes TEXT,
    recorded_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS utilities (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK(type IN ('electricity', 'water', 'gas', 'internet')),
    bill_date BIGINT NOT NULL,
    amount DOUBLE PRECISION NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('paid', 'pending', 'overdue')),
    notes TEXT,
    recorded_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS staff (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('trainer', 'receptionist', 'maintenance', 'cleaning')),
    email TEXT,
    phone TEXT NOT NULL,
    salary DOUBLE PRECISION NOT NULL,
    joining_date BIGINT NOT NULL,
    is_active SMALLINT DEFAULT 1,
    notes TEXT,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    source TEXT NOT NULL CHECK(source IN ('walk_in', 'referral', 'online', 'phone')),
    interest_level TEXT NOT NULL CHECK(interest_level IN ('hot', 'warm', 'cold')),
    preferred_plan_id TEXT REFERENCES fee_plans(id) ON DELETE SET NULL,
    status TEXT NOT NULL CHECK(status IN ('new', 'contacted', 'interested', 'converted', 'lost')),
    notes TEXT,
    follow_up_date BIGINT,
    converted_to_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
    assigned_to TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details TEXT,
    timestamp BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS gym_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    gym_name TEXT NOT NULL DEFAULT 'Gym Ease',
    gym_address TEXT,
    gym_phone TEXT,
    gym_email TEXT,
    whatsapp_message_template TEXT,
    whatsapp_mode TEXT DEFAULT 'manual',
    api_key TEXT,
    available_credits INTEGER DEFAULT 0,
    show_transaction_id SMALLINT DEFAULT 1,
    auto_reminders_enabled SMALLINT DEFAULT 0,
    last_auto_reminder_date TEXT,
    last_reminder_summary TEXT,
    send_pre_expiry_reminders SMALLINT DEFAULT 1,
    send_post_expiry_reminders SMALLINT DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `ALTER TABLE gym_settings ADD COLUMN IF NOT EXISTS auto_reminders_enabled SMALLINT DEFAULT 0`,
  `ALTER TABLE gym_settings ADD COLUMN IF NOT EXISTS last_auto_reminder_date TEXT`,
  `ALTER TABLE gym_settings ADD COLUMN IF NOT EXISTS last_reminder_summary TEXT`,
  `ALTER TABLE gym_settings ADD COLUMN IF NOT EXISTS send_pre_expiry_reminders SMALLINT DEFAULT 1`,
  `ALTER TABLE gym_settings ADD COLUMN IF NOT EXISTS send_post_expiry_reminders SMALLINT DEFAULT 1`,
  `INSERT INTO gym_settings (id, gym_name) VALUES (1, 'Gym Ease') ON CONFLICT (id) DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS invalidated_tokens (
    token TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS reminder_logs (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    subscription_id TEXT,
    stage_key TEXT NOT NULL,
    template_type TEXT NOT NULL,
    sent_date TEXT NOT NULL,
    sent_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_reminder_logs_member_stage ON reminder_logs(member_id, subscription_id, stage_key)`,
  `CREATE INDEX IF NOT EXISTS idx_reminder_logs_sent_date ON reminder_logs(sent_date)`,
  // Indexes
  `CREATE INDEX IF NOT EXISTS idx_members_active_created ON members(is_active, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_members_admission_date ON members(admission_date)`,
  `CREATE INDEX IF NOT EXISTS idx_subscriptions_member_id ON subscriptions(member_id)`,
  `CREATE INDEX IF NOT EXISTS idx_subscriptions_member_created ON subscriptions(member_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_subscriptions_member_end ON subscriptions(member_id, end_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_subscriptions_status_expiry ON subscriptions(status, end_date)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_member_id ON payments(member_id)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_member_date ON payments(member_id, payment_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_status_date ON payments(status, payment_date)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_receipt ON payments(receipt_no)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_assigned_status ON leads(assigned_to, status)`,
  `CREATE INDEX IF NOT EXISTS idx_expenses_category_date ON expenses(category, expense_date)`,
  `CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_expenses_recorded_date ON expenses(recorded_by, expense_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email))`,
  `CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log(timestamp)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_log_user ON audit_log(user_id)`,
];

export async function ensureNeonSchema(
  connectionString: string,
  options?: { force?: boolean }
): Promise<void> {
  const fingerprint = maskConnectionString(connectionString);
  if (!options?.force && initializedFingerprints.has(fingerprint)) {
    return;
  }

  const sqlClient = neon(connectionString, { fullResults: true });
  await sqlClient.transaction((tx) =>
    POSTGRES_SCHEMA_STATEMENTS.map((stmt) => tx.query(stmt))
  );
  initializedFingerprints.add(fingerprint);
}

/**
 * Returns true if a Postgres error indicates a missing column (42703) or missing relation (42P01).
 */
export function isPgMissingSchemaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: unknown; sourceError?: { code?: unknown } };
  const code =
    typeof err.code === 'string'
      ? err.code
      : typeof err.sourceError?.code === 'string'
        ? err.sourceError.code
        : null;
  return code === '42703' || code === '42P01';
}

export async function testNeonConnection(
  rawConnectionString: string,
  timeoutMs = 15000
): Promise<{ ok: true; latencyMs: number; warning?: string } | { ok: false; error: ClassifiedNeonError }> {
  const validation = validateNeonConnectionString(rawConnectionString);
  if (!validation.valid || !validation.normalized) {
    return {
      ok: false,
      error: {
        code: 'INVALID_URI',
        title: 'Invalid Connection String',
        message: validation.error || 'Invalid Neon PostgreSQL connection string.',
      },
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();

  try {
    const sqlClient = neon(validation.normalized, { fullResults: true });
    await sqlClient.query('SELECT 1 AS ok', [], {
      fetchOptions: { signal: controller.signal },
    });
    return {
      ok: true,
      latencyMs: Date.now() - start,
      warning: validation.warning,
    };
  } catch (err) {
    return {
      ok: false,
      error: classifyNeonError(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function createNeonAdapter(connectionString: string): Promise<DatabaseAdapter> {
  return {
    provider: 'neon',
    async run(sql: string, params: unknown[] = []): Promise<RunResult> {
      const sqlClient = neon(connectionString, { fullResults: true });
      const pgSql = convertPlaceholdersToPostgres(sql);
      const result = await sqlClient.query(pgSql, normalizeSqlParams(params));
      return {
        changes: typeof result.rowCount === 'number' ? result.rowCount : 0,
      };
    },
    async get<T = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      const sqlClient = neon(connectionString, { fullResults: true });
      const pgSql = convertPlaceholdersToPostgres(sql);
      const result = await sqlClient.query(pgSql, normalizeSqlParams(params));
      const row = result.rows?.[0];
      if (!row) return undefined;
      return coercePostgresRow<T>(row, result.fields);
    },
    async all<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
      const sqlClient = neon(connectionString, { fullResults: true });
      const pgSql = convertPlaceholdersToPostgres(sql);
      const result = await sqlClient.query(pgSql, normalizeSqlParams(params));
      return (result.rows || []).map((row) => coercePostgresRow<T>(row, result.fields));
    },
    async batch(statements: BatchStatement[]): Promise<BatchStatementResult[]> {
      if (statements.length === 0) return [];
      const sqlClient = neon(connectionString, { fullResults: true });
      const results = await sqlClient.transaction((tx) =>
        statements.map((stmt) =>
          tx.query(convertPlaceholdersToPostgres(stmt.sql), normalizeSqlParams(stmt.params ?? []))
        )
      );
      return results.map((res: any) => ({
        rows: (res.rows || []).map((row: any) => coercePostgresRow(row, res.fields)),
        changes: typeof res.rowCount === 'number' ? res.rowCount : 0,
      }));
    },
    async transaction<T>(fn: (tx: TransactionClient) => Promise<T>): Promise<T> {
      await ensureWebSocketConstructor();
      // Ephemeral Pool created & closed per transaction for Cloudflare Workers isolate safety (ADR-002)
      const pool = new Pool({ connectionString });
      const client = await pool.connect();

      const txClient: TransactionClient = {
        async run(sql: string, params: unknown[] = []): Promise<RunResult> {
          const pgSql = convertPlaceholdersToPostgres(sql);
          const result = await client.query(pgSql, normalizeSqlParams(params));
          return {
            changes: typeof result.rowCount === 'number' ? result.rowCount : 0,
          };
        },
        async get<R = any>(sql: string, params: unknown[] = []): Promise<R | undefined> {
          const pgSql = convertPlaceholdersToPostgres(sql);
          const result = await client.query(pgSql, normalizeSqlParams(params));
          const row = result.rows?.[0];
          if (!row) return undefined;
          return coercePostgresRow<R>(row, result.fields);
        },
        async all<R = any>(sql: string, params: unknown[] = []): Promise<R[]> {
          const pgSql = convertPlaceholdersToPostgres(sql);
          const result = await client.query(pgSql, normalizeSqlParams(params));
          return (result.rows || []).map((row) => coercePostgresRow<R>(row, result.fields));
        },
      };

      try {
        await client.query('BEGIN');
        const result = await fn(txClient);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      } finally {
        client.release();
        await pool.end();
      }
    },
    close() {
      // Stateless HTTP queries require no persistent socket teardown
    },
  };
}
