import {
  getSqliteDatabasePath,
  loadDatabaseConfig,
  type ResolvedDatabaseConfig,
} from './config';
import {
  DatabaseNotConfiguredError,
  type BatchStatement,
  type BatchStatementResult,
  type DatabaseAdapter,
  type DatabaseProvider,
  type RunResult,
  type TransactionClient,
} from './types';

export { DatabaseNotConfiguredError };
export type { BatchStatement, BatchStatementResult, DatabaseAdapter, DatabaseProvider, RunResult, TransactionClient };

let dbInstance: DatabaseAdapter | null = null;
let activeFingerprint: string | null = null;
let dbGeneration = 0;

export function getDatabaseGeneration(): number {
  return dbGeneration;
}

function computeConfigFingerprint(cfg: ResolvedDatabaseConfig): string {
  if (cfg.provider === 'sqlite') {
    return `sqlite:${getSqliteDatabasePath()}`;
  }
  // Hash or compare masked+length without storing raw secret in module globals unnecessarily
  return `neon:${cfg.connectionString || ''}`;
}

export function getDatabasePath(): string {
  return getSqliteDatabasePath();
}

export async function getActiveProvider(): Promise<DatabaseProvider | null> {
  const cfg = await loadDatabaseConfig();
  return cfg.provider;
}

export async function initializeDatabase(): Promise<DatabaseAdapter> {
  const cfg = await loadDatabaseConfig();
  if (!cfg.isConfigured || !cfg.provider) {
    throw new DatabaseNotConfiguredError();
  }

  if (cfg.provider === 'sqlite') {
    const { createSqliteAdapter } = await import('./drivers/sqlite');
    return createSqliteAdapter(getSqliteDatabasePath());
  }

  if (!cfg.connectionString) {
    throw new DatabaseNotConfiguredError('Neon PostgreSQL connection string is missing.');
  }

  const { createNeonAdapter } = await import('./drivers/neon');
  return createNeonAdapter(cfg.connectionString);
}

export async function getDatabase(): Promise<DatabaseAdapter> {
  const cfg = await loadDatabaseConfig();
  if (!cfg.isConfigured || !cfg.provider) {
    throw new DatabaseNotConfiguredError();
  }

  const fingerprint = computeConfigFingerprint(cfg);
  if (dbInstance && activeFingerprint === fingerprint) {
    return dbInstance;
  }

  if (dbInstance) {
    await closeDatabase();
  }

  dbInstance =
    cfg.provider === 'sqlite'
      ? await (await import('./drivers/sqlite')).createSqliteAdapter(getSqliteDatabasePath())
      : await (await import('./drivers/neon')).createNeonAdapter(cfg.connectionString!);
  activeFingerprint = fingerprint;
  dbGeneration++;
  return dbInstance;
}

export async function closeDatabase(): Promise<void> {
  if (dbInstance) {
    try {
      await dbInstance.close();
    } catch (error) {
      console.error('Error closing database:', error);
    } finally {
      dbInstance = null;
      activeFingerprint = null;
      dbGeneration++;
    }
  }
}

export function runAsync(
  db: DatabaseAdapter,
  sql: string,
  params: unknown[] = []
): Promise<RunResult> {
  return db.run(sql, params);
}

export function getAsync<T = any>(
  db: DatabaseAdapter,
  sql: string,
  params: unknown[] = []
): Promise<T | undefined> {
  return db.get<T>(sql, params);
}

export function allAsync<T = any>(
  db: DatabaseAdapter,
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  return db.all<T>(sql, params);
}

export function batchAsync(
  db: DatabaseAdapter,
  statements: BatchStatement[]
): Promise<BatchStatementResult[]> {
  return db.batch(statements);
}

export function withTransaction<T>(
  db: DatabaseAdapter,
  fn: (tx: TransactionClient) => Promise<T>
): Promise<T> {
  return db.transaction(fn);
}
