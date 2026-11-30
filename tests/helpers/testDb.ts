import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import {
  closeDatabase,
  getDatabase,
  batchAsync,
  type DatabaseAdapter,
} from '@/db';
import { clearDatabaseConfigCache, saveDatabaseConfig } from '@/db/config';
import { clearAuthCache } from '@/app/lib/api-utils';
import { createToken, hashPassword } from '@/app/lib/auth';

export interface IsolatedTestEnv {
  tmpDir: string;
  db: DatabaseAdapter;
  cleanup: () => Promise<void>;
}

export async function createIsolatedSqliteTestEnv(options?: {
  configureDb?: boolean;
}): Promise<IsolatedTestEnv> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymease-test-'));
  const prevEnv = {
    GYMEASE_RUNTIME: process.env.GYMEASE_RUNTIME,
    DB_PATH: process.env.DB_PATH,
    GYMEASE_CONFIG_DIR: process.env.GYMEASE_CONFIG_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
  };

  process.env.GYMEASE_RUNTIME = 'electron';
  process.env.DB_PATH = path.join(tmpDir, 'gym_ease.db');
  process.env.GYMEASE_CONFIG_DIR = tmpDir;
  delete process.env.DATABASE_URL;

  await closeDatabase();
  clearDatabaseConfigCache();
  clearAuthCache();

  if (options?.configureDb !== false) {
    await saveDatabaseConfig({ provider: 'sqlite' });
  }

  const db =
    options?.configureDb !== false
      ? await getDatabase()
      : (null as unknown as DatabaseAdapter);

  const cleanup = async () => {
    await closeDatabase();
    clearDatabaseConfigCache();
    clearAuthCache();

    if (prevEnv.GYMEASE_RUNTIME === undefined) delete process.env.GYMEASE_RUNTIME;
    else process.env.GYMEASE_RUNTIME = prevEnv.GYMEASE_RUNTIME;

    if (prevEnv.DB_PATH === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = prevEnv.DB_PATH;

    if (prevEnv.GYMEASE_CONFIG_DIR === undefined) delete process.env.GYMEASE_CONFIG_DIR;
    else process.env.GYMEASE_CONFIG_DIR = prevEnv.GYMEASE_CONFIG_DIR;

    if (prevEnv.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevEnv.DATABASE_URL;

    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  return { tmpDir, db, cleanup };
}

export async function seedOwnerAndTrainer(db: DatabaseAdapter) {
  const ownerId = 'user_owner_1';
  const ownerEmail = 'owner@gym.test';
  const ownerPassword = 'OwnerPass123!';
  const ownerHash = await hashPassword(ownerPassword);

  const trainerId = 'user_trainer_1';
  const trainerEmail = 'trainer@gym.test';
  const trainerPassword = 'TrainerPass123!';
  const trainerHash = await hashPassword(trainerPassword);

  await batchAsync(db, [
    {
      sql: 'INSERT INTO users (id, email, password) VALUES (?, ?, ?)',
      params: [ownerId, ownerEmail, ownerHash],
    },
    {
      sql: 'INSERT INTO user_profiles (id, user_id, role, name, phone, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      params: ['prof_owner_1', ownerId, 'owner', 'Gym Owner', '9000000001', 1],
    },
    {
      sql: 'INSERT INTO users (id, email, password) VALUES (?, ?, ?)',
      params: [trainerId, trainerEmail, trainerHash],
    },
    {
      sql: 'INSERT INTO user_profiles (id, user_id, role, name, phone, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      params: ['prof_trainer_1', trainerId, 'trainer', 'Head Trainer', '9000000002', 1],
    },
  ]);

  const ownerToken = createToken(ownerId, ownerEmail, 'owner');
  const trainerToken = createToken(trainerId, trainerEmail, 'trainer');

  return {
    ownerId,
    ownerEmail,
    ownerPassword,
    ownerToken,
    trainerId,
    trainerEmail,
    trainerPassword,
    trainerToken,
  };
}

export function makeNextRequest(
  pathOrUrl: string,
  options?: {
    method?: string;
    token?: string;
    cookieToken?: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): NextRequest {
  const url = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `http://localhost:3000${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`;

  const headers = new Headers(options?.headers || {});
  if (options?.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  if (options?.cookieToken) {
    headers.set('cookie', `token=${options.cookieToken}`);
  }

  let bodyStr: string | undefined;
  if (options?.body !== undefined) {
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    bodyStr = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }

  return new NextRequest(url, {
    method: options?.method || 'GET',
    headers,
    body: bodyStr,
  });
}
