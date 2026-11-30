import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  ConfigStorageUnavailableError,
  clearDatabaseConfigCache,
  getRuntimeMode,
  getSqliteDatabasePath,
  loadDatabaseConfig,
  saveDatabaseConfig,
} from '@/db/config';

describe('db/config', () => {
  let tmpDir: string;
  const origEnv = {
    GYMEASE_RUNTIME: process.env.GYMEASE_RUNTIME,
    DB_PATH: process.env.DB_PATH,
    GYMEASE_CONFIG_DIR: process.env.GYMEASE_CONFIG_DIR,
    DATABASE_URL: process.env.DATABASE_URL,
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymease-cfg-'));
    clearDatabaseConfigCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    clearDatabaseConfigCache();

    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('resolves runtime mode and SQLite database path from environment', () => {
    delete process.env.GYMEASE_RUNTIME;
    expect(getRuntimeMode()).toBe('web');

    process.env.GYMEASE_RUNTIME = 'electron';
    expect(getRuntimeMode()).toBe('electron');

    delete process.env.DB_PATH;
    vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);
    expect(getSqliteDatabasePath()).toBe(path.join(tmpDir, 'gym_ease.db'));

    process.env.DB_PATH = path.join(tmpDir, 'custom.db');
    expect(getSqliteDatabasePath()).toBe(path.join(tmpDir, 'custom.db'));
  });

  it('prefers DATABASE_URL env secret in web mode and marks config locked by env', async () => {
    delete process.env.GYMEASE_RUNTIME;
    process.env.DATABASE_URL = "psql 'postgresql://u:secret@ep.neon.tech/neondb?sslmode=require'";

    const cfg = await loadDatabaseConfig();
    expect(cfg).toMatchObject({
      runtime: 'web',
      isConfigured: true,
      provider: 'neon',
      source: 'env',
      isLockedByEnv: true,
      connectionString: 'postgresql://u:secret@ep.neon.tech/neondb?sslmode=require',
      maskedConnectionString: 'postgresql://u:****@ep.neon.tech/neondb',
    });

    // Cached call still returns configured state even if env temporarily cleared within 60s TTL
    delete process.env.DATABASE_URL;
    expect((await loadDatabaseConfig()).source).toBe('env');

    // Clearing cache re-resolves from environment
    clearDatabaseConfigCache();
    vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);
    expect((await loadDatabaseConfig()).isConfigured).toBe(false);
  });

  it('rejects saving sqlite in web mode and persists encrypted neon config to isolated cwd file', async () => {
    delete process.env.GYMEASE_RUNTIME;
    delete process.env.DATABASE_URL;
    vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);

    await expect(saveDatabaseConfig({ provider: 'sqlite' })).rejects.toThrow(
      'Local SQLite is only available inside the GymEase Electron desktop app'
    );

    const saved = await saveDatabaseConfig({
      provider: 'neon',
      connectionString: 'postgresql://admin:pass123@ep.neon.tech/gym?sslmode=require',
    });
    expect(saved.source).toBe('local-file');
    expect(saved.isConfigured).toBe(true);

    const rawFile = fs.readFileSync(path.join(tmpDir, '.gymease-db.json'), 'utf8');
    expect(rawFile).not.toContain('pass123');

    clearDatabaseConfigCache();
    const loaded = await loadDatabaseConfig();
    expect(loaded.connectionString).toBe('postgresql://admin:pass123@ep.neon.tech/gym?sslmode=require');
  });

  it('supports Electron mode sqlite/neon config files and legacy gym_ease.db auto-migration', async () => {
    process.env.GYMEASE_RUNTIME = 'electron';
    process.env.GYMEASE_CONFIG_DIR = tmpDir;
    const legacyDbPath = path.join(tmpDir, 'gym_ease.db');
    process.env.DB_PATH = legacyDbPath;

    // 1. Legacy populated SQLite database without db-config.json auto-migrates
    fs.writeFileSync(legacyDbPath, 'SQLite format 3\0stub');
    const migrated = await loadDatabaseConfig();
    expect(migrated).toMatchObject({
      runtime: 'electron',
      isConfigured: true,
      provider: 'sqlite',
      source: 'electron-file',
    });
    expect(fs.existsSync(path.join(tmpDir, 'db-config.json'))).toBe(true);

    // 2. Switching to Neon encrypts connection string inside Electron config file
    const savedNeon = await saveDatabaseConfig({
      provider: 'neon',
      connectionString: 'postgresql://owner:pw@ep.neon.tech/db?sslmode=require',
    });
    expect(savedNeon.provider).toBe('neon');
    clearDatabaseConfigCache();
    const loadedNeon = await loadDatabaseConfig();
    expect(loadedNeon.provider).toBe('neon');
    expect(loadedNeon.connectionString).toBe('postgresql://owner:pw@ep.neon.tech/db?sslmode=require');
  });

  it('exposes ConfigStorageUnavailableError metadata cleanly', () => {
    const err = new ConfigStorageUnavailableError();
    expect(err.code).toBe('CONFIG_STORAGE_UNAVAILABLE');
    expect(err.name).toBe('ConfigStorageUnavailableError');
    expect(err.message).toContain('GYMEASE_CONFIG');
  });
});
