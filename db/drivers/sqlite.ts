import type { BatchStatement, BatchStatementResult, DatabaseAdapter, RunResult, TransactionClient } from '../types';
import { normalizeSqlParams } from '../sql-utils';
import { getSqliteDatabasePath } from '../config';

function createIndexes(db: any) {
  db.exec(`CREATE INDEX IF NOT EXISTS idx_members_active_created ON members(is_active, created_at)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_members_admission_date ON members(admission_date)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_members_phone ON members(phone)`);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_subscriptions_member_id ON subscriptions(member_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_subscriptions_member_created ON subscriptions(member_id, created_at DESC)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_subscriptions_member_end ON subscriptions(member_id, end_date DESC)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_subscriptions_status_expiry ON subscriptions(status, end_date)`);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_payments_member_id ON payments(member_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_payments_member_date ON payments(member_id, payment_date DESC)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_payments_status_date ON payments(status, payment_date)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_payments_receipt ON payments(receipt_no)`);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_leads_assigned_status ON leads(assigned_to, status)`);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_expenses_category_date ON expenses(category, expense_date)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date DESC)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_expenses_recorded_date ON expenses(recorded_by, expense_date DESC)`);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email))`);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log(timestamp)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_audit_log_user ON audit_log(user_id)`);
}

function createTables(db: any) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_profiles (
      id TEXT PRIMARY KEY,
      user_id TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner', 'trainer')),
      name TEXT NOT NULL,
      phone TEXT,
      is_active BOOLEAN DEFAULT TRUE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS fee_plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      duration INTEGER NOT NULL CHECK(duration IN (1, 3, 6, 12)),
      monthly_fee REAL NOT NULL,
      admission_fee REAL,
      registration_fee REAL,
      security_deposit REAL,
      is_personal_training BOOLEAN DEFAULT FALSE,
      is_couple_package BOOLEAN DEFAULT FALSE,
      is_active BOOLEAN DEFAULT TRUE,
      created_by TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      member_id TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      email TEXT,
      phone TEXT NOT NULL UNIQUE,
      gender TEXT CHECK(gender IN ('male', 'female', 'other')),
      blood_group TEXT,
      admission_date INTEGER NOT NULL,
      is_active BOOLEAN DEFAULT TRUE,
      created_by TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      fee_plan_id TEXT NOT NULL,
      start_date INTEGER NOT NULL,
      end_date INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('active', 'expired', 'cancelled')),
      created_by TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE,
      FOREIGN KEY (fee_plan_id) REFERENCES fee_plans(id) ON DELETE RESTRICT,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      subscription_id TEXT,
      amount REAL NOT NULL,
      amount_due REAL DEFAULT 0,
      balance REAL DEFAULT 0,
      payment_type TEXT NOT NULL CHECK(payment_type IN ('membership', 'admission', 'registration', 'personal_training', 'other')),
      payment_mode TEXT NOT NULL CHECK(payment_mode IN ('cash', 'card', 'upi', 'bank_transfer', 'cheque')),
      transaction_id TEXT,
      receipt_no TEXT,
      payment_date INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('completed', 'pending', 'partial', 'failed')),
      notes TEXT,
      recorded_by TEXT NOT NULL,
      is_active BOOLEAN DEFAULT TRUE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE,
      FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL,
      FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE RESTRICT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL CHECK(category IN ('rent', 'utilities', 'equipment', 'salaries', 'marketing', 'miscellaneous')),
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      expense_date INTEGER NOT NULL,
      payment_mode TEXT NOT NULL CHECK(payment_mode IN ('cash', 'card', 'upi', 'bank_transfer', 'cheque')),
      receipt_number TEXT,
      notes TEXT,
      recorded_by TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE RESTRICT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS utilities (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK(type IN ('electricity', 'water', 'gas', 'internet')),
      bill_date INTEGER NOT NULL,
      amount REAL NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('paid', 'pending', 'overdue')),
      notes TEXT,
      recorded_by TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE RESTRICT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS staff (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('trainer', 'receptionist', 'maintenance', 'cleaning')),
      email TEXT,
      phone TEXT NOT NULL,
      salary REAL NOT NULL,
      joining_date INTEGER NOT NULL,
      is_active BOOLEAN DEFAULT TRUE,
      notes TEXT,
      created_by TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      source TEXT NOT NULL CHECK(source IN ('walk_in', 'referral', 'online', 'phone')),
      interest_level TEXT NOT NULL CHECK(interest_level IN ('hot', 'warm', 'cold')),
      preferred_plan_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('new', 'contacted', 'interested', 'converted', 'lost')),
      notes TEXT,
      follow_up_date INTEGER,
      converted_to_member_id TEXT,
      assigned_to TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (preferred_plan_id) REFERENCES fee_plans(id) ON DELETE SET NULL,
      FOREIGN KEY (converted_to_member_id) REFERENCES members(id) ON DELETE SET NULL,
      FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS gym_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      gym_name TEXT NOT NULL DEFAULT 'Gym Ease',
      gym_address TEXT,
      gym_phone TEXT,
      gym_email TEXT,
      whatsapp_message_template TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.exec(`INSERT OR IGNORE INTO gym_settings (id, gym_name) VALUES (1, 'Gym Ease')`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS invalidated_tokens (
      token TEXT PRIMARY KEY,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS reminder_logs (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      subscription_id TEXT,
      stage_key TEXT NOT NULL,
      template_type TEXT NOT NULL,
      sent_date TEXT NOT NULL,
      sent_at INTEGER NOT NULL,
      FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_reminder_logs_member_stage ON reminder_logs(member_id, subscription_id, stage_key);
    CREATE INDEX IF NOT EXISTS idx_reminder_logs_sent_date ON reminder_logs(sent_date);
  `);

  // Legacy migrations for existing SQLite files
  try {
    const settingsCols = db.prepare("PRAGMA table_info(gym_settings)").all() as Array<{ name: string }>;
    const migrations: Array<[string, string]> = [
      ['gym_address', 'ALTER TABLE gym_settings ADD COLUMN gym_address TEXT'],
      ['gym_phone', 'ALTER TABLE gym_settings ADD COLUMN gym_phone TEXT'],
      ['gym_email', 'ALTER TABLE gym_settings ADD COLUMN gym_email TEXT'],
      ['whatsapp_message_template', 'ALTER TABLE gym_settings ADD COLUMN whatsapp_message_template TEXT'],
      ['whatsapp_mode', "ALTER TABLE gym_settings ADD COLUMN whatsapp_mode TEXT DEFAULT 'manual'"],
      ['api_key', 'ALTER TABLE gym_settings ADD COLUMN api_key TEXT'],
      ['available_credits', 'ALTER TABLE gym_settings ADD COLUMN available_credits INTEGER DEFAULT 0'],
      ['show_transaction_id', 'ALTER TABLE gym_settings ADD COLUMN show_transaction_id BOOLEAN DEFAULT 1'],
      ['auto_reminders_enabled', 'ALTER TABLE gym_settings ADD COLUMN auto_reminders_enabled INTEGER DEFAULT 0'],
      ['last_auto_reminder_date', 'ALTER TABLE gym_settings ADD COLUMN last_auto_reminder_date TEXT'],
      ['last_reminder_summary', 'ALTER TABLE gym_settings ADD COLUMN last_reminder_summary TEXT'],
      ['send_pre_expiry_reminders', 'ALTER TABLE gym_settings ADD COLUMN send_pre_expiry_reminders INTEGER DEFAULT 1'],
      ['send_post_expiry_reminders', 'ALTER TABLE gym_settings ADD COLUMN send_post_expiry_reminders INTEGER DEFAULT 1'],
    ];
    for (const [colName, sql] of migrations) {
      if (!settingsCols.some((c) => c.name === colName)) {
        db.exec(sql);
      }
    }
  } catch (error) {
    console.error('Migration error (gym_settings col):', error);
  }

  try {
    const tableInfo = db.prepare("PRAGMA table_info(fee_plans)").all() as Array<{ name: string }>;
    if (!tableInfo.some((col) => col.name === 'is_personal_training')) {
      db.exec(`ALTER TABLE fee_plans ADD COLUMN is_personal_training BOOLEAN DEFAULT FALSE`);
    }
    if (!tableInfo.some((col) => col.name === 'is_couple_package')) {
      db.exec(`ALTER TABLE fee_plans ADD COLUMN is_couple_package BOOLEAN DEFAULT FALSE`);
    }
  } catch (error) {
    console.error('Migration error:', error);
  }

  try {
    const paymentCols = db.prepare("PRAGMA table_info(payments)").all() as Array<{ name: string }>;
    if (!paymentCols.some((col) => col.name === 'amount_due')) {
      db.exec(`ALTER TABLE payments ADD COLUMN amount_due REAL DEFAULT 0`);
    }
    if (!paymentCols.some((col) => col.name === 'balance')) {
      db.exec(`ALTER TABLE payments ADD COLUMN balance REAL DEFAULT 0`);
    }
    if (!paymentCols.some((col) => col.name === 'receipt_no')) {
      db.exec(`ALTER TABLE payments ADD COLUMN receipt_no TEXT`);
    }
  } catch (error) {
    console.error('Migration error (payments balance/receipt):', error);
  }

  try {
    const tableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='payments'").get() as any;
    const needsMigration = tableInfo?.sql && !tableInfo.sql.includes("'partial'");
    if (needsMigration) {
      db.pragma('foreign_keys = OFF');
      db.exec(`
        CREATE TABLE payments_v2 (
          id TEXT PRIMARY KEY,
          member_id TEXT NOT NULL,
          subscription_id TEXT,
          amount REAL NOT NULL,
          amount_due REAL DEFAULT 0,
          balance REAL DEFAULT 0,
          payment_type TEXT NOT NULL,
          payment_mode TEXT NOT NULL,
          transaction_id TEXT,
          receipt_no TEXT,
          payment_date INTEGER NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('completed', 'pending', 'partial', 'failed')),
          notes TEXT,
          recorded_by TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE,
          FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL,
          FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE RESTRICT
        );
        INSERT INTO payments_v2
          SELECT id, member_id, subscription_id, amount,
                 COALESCE(amount_due, amount, 0),
                 COALESCE(balance, 0),
                 payment_type, payment_mode, transaction_id, receipt_no, payment_date,
                 status, notes, recorded_by, created_at
          FROM payments;
        DROP TABLE payments;
        ALTER TABLE payments_v2 RENAME TO payments;
      `);
      db.pragma('foreign_keys = ON');
    }
  } catch (error) {
    console.error('Migration error (payments status partial):', error);
    try { db.pragma('foreign_keys = ON'); } catch { /* ignore */ }
  }

  try {
    const tableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='expenses'").get() as any;
    const needsUpi = tableInfo?.sql && !tableInfo.sql.includes("'upi'");
    const hasLegacyCheck = tableInfo?.sql && tableInfo.sql.includes("'check'");
    if (needsUpi || hasLegacyCheck) {
      db.pragma('foreign_keys = OFF');
      db.exec(`
        CREATE TABLE expenses_v4 (
          id TEXT PRIMARY KEY,
          category TEXT NOT NULL CHECK(category IN ('rent', 'utilities', 'equipment', 'salaries', 'marketing', 'miscellaneous')),
          description TEXT NOT NULL,
          amount REAL NOT NULL,
          expense_date INTEGER NOT NULL,
          payment_mode TEXT NOT NULL CHECK(payment_mode IN ('cash', 'card', 'upi', 'bank_transfer', 'cheque')),
          receipt_number TEXT,
          notes TEXT,
          recorded_by TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE RESTRICT
        );
        INSERT INTO expenses_v4 (id, category, description, amount, expense_date, payment_mode, receipt_number, notes, recorded_by, created_at)
          SELECT id, category, description, amount, expense_date,
                 CASE WHEN payment_mode = 'check' THEN 'cheque' ELSE payment_mode END,
                 receipt_number, notes, recorded_by, created_at
          FROM expenses;
        DROP TABLE expenses;
        ALTER TABLE expenses_v4 RENAME TO expenses;
      `);
      db.pragma('foreign_keys = ON');
    }
  } catch (error) {
    console.error('Migration error (expenses recreation):', error);
    try { db.pragma('foreign_keys = ON'); } catch { /* ignore */ }
  }

  try {
    db.exec('ALTER TABLE payments ADD COLUMN is_active BOOLEAN DEFAULT TRUE');
  } catch {
    /* column already exists */
  }

  for (const table of ['members', 'expenses', 'leads']) {
    try {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (!cols.some((col) => col.name === 'updated_at')) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN updated_at DATETIME`);
        db.exec(`UPDATE ${table} SET updated_at = created_at WHERE updated_at IS NULL`);
      }
    } catch (error) {
      console.error(`Migration error (${table}.updated_at):`, error);
    }
  }
}

export async function createSqliteAdapter(customPath?: string): Promise<DatabaseAdapter> {
  const fs = await import('fs');
  const path = await import('path');
  const moduleNs = (await import('module')) as any;
  const dbPath = customPath || getSqliteDatabasePath();

  let BetterSqlite3: any;
  try {
    const dbDir = path.dirname(dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    console.log('Initializing SQLite Database at:', dbPath);
    const createRequireFn =
      moduleNs.createRequire ||
      moduleNs.default?.createRequire ||
      (process as any).getBuiltinModule?.('module')?.createRequire;
    if (typeof createRequireFn !== 'function') {
      throw new Error('Node module.createRequire is unavailable in this runtime.');
    }
    const requireFn = createRequireFn(path.join(process.cwd(), 'package.json'));
    const sqlitePkg = 'better-sqlite3';
    BetterSqlite3 = requireFn(sqlitePkg);
  } catch (e: any) {
    console.error('FAILED TO INITIALIZE SQLITE DATABASE:', e?.message);
    throw new Error('SQLite database initialization failed: ' + e?.message);
  }

  const rawDb = new BetterSqlite3(dbPath);
  rawDb.pragma('foreign_keys = ON');
  createTables(rawDb);
  createIndexes(rawDb);

  // Serialize async transactions on the single SQLite connection
  let txQueue = Promise.resolve();

  const clientOps: TransactionClient = {
    async run(sql: string, params: unknown[] = []): Promise<RunResult> {
      const info = rawDb.prepare(sql).run(...normalizeSqlParams(params));
      return {
        lastID: info.lastInsertRowid as number,
        changes: info.changes,
      };
    },
    async get<T = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      return rawDb.prepare(sql).get(...normalizeSqlParams(params)) as T | undefined;
    },
    async all<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
      return rawDb.prepare(sql).all(...normalizeSqlParams(params)) as T[];
    },
  };

  return {
    provider: 'sqlite',
    run: clientOps.run,
    get: clientOps.get,
    all: clientOps.all,
    batch(statements: BatchStatement[]): Promise<BatchStatementResult[]> {
      if (statements.length === 0) return Promise.resolve([]);
      const next = txQueue.then(async () => {
        rawDb.exec('BEGIN IMMEDIATE');
        try {
          const results: BatchStatementResult[] = [];
          for (const stmt of statements) {
            const prepared = rawDb.prepare(stmt.sql);
            const normalized = normalizeSqlParams(stmt.params ?? []);
            if (prepared.reader) {
              results.push({ rows: prepared.all(...normalized), changes: 0 });
            } else {
              const info = prepared.run(...normalized);
              results.push({ rows: [], changes: info.changes });
            }
          }
          rawDb.exec('COMMIT');
          return results;
        } catch (err) {
          try {
            rawDb.exec('ROLLBACK');
          } catch {
            // ignore rollback error
          }
          throw err;
        }
      });
      txQueue = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
    transaction<T>(fn: (tx: TransactionClient) => Promise<T>): Promise<T> {
      const next = txQueue.then(async () => {
        rawDb.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(clientOps);
          rawDb.exec('COMMIT');
          return result;
        } catch (err) {
          try {
            rawDb.exec('ROLLBACK');
          } catch {
            // ignore rollback error
          }
          throw err;
        }
      });
      txQueue = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
    close() {
      rawDb.close();
    },
  };
}
