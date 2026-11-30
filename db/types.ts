export type DatabaseProvider = 'sqlite' | 'neon';
export type RuntimeMode = 'electron' | 'web';

export interface RunResult {
  lastID?: number;
  changes?: number;
}

export interface BatchStatement {
  sql: string;
  params?: unknown[];
}

export interface BatchStatementResult<T = any> {
  rows: T[];
  changes: number;
}

export interface TransactionClient {
  run(sql: string, params?: unknown[]): Promise<RunResult>;
  get<T = any>(sql: string, params?: unknown[]): Promise<T | undefined>;
  all<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface DatabaseAdapter {
  readonly provider: DatabaseProvider;
  run(sql: string, params?: unknown[]): Promise<RunResult>;
  get<T = any>(sql: string, params?: unknown[]): Promise<T | undefined>;
  all<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  batch(statements: BatchStatement[]): Promise<BatchStatementResult[]>;
  transaction<T>(fn: (tx: TransactionClient) => Promise<T>): Promise<T>;
  close(): Promise<void> | void;
}

export class DatabaseNotConfiguredError extends Error {
  readonly code = 'DB_NOT_CONFIGURED';

  constructor(message = 'Database is not configured. Complete initial Database Setup.') {
    super(message);
    this.name = 'DatabaseNotConfiguredError';
  }
}
