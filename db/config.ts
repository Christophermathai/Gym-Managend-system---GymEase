import path from 'path';
import type { DatabaseProvider, RuntimeMode } from './types';
import { encryptSecret, decryptSecret } from './crypto';
import { maskConnectionString, normalizeNeonConnectionString } from './connectionString';

export type ConfigSource = 'env' | 'cloudflare-kv' | 'local-file' | 'electron-file' | 'none';

export interface ResolvedDatabaseConfig {
  runtime: RuntimeMode;
  isConfigured: boolean;
  provider: DatabaseProvider | null;
  connectionString?: string;
  maskedConnectionString?: string;
  source: ConfigSource;
  isLockedByEnv: boolean;
}

interface PersistedConfigFile {
  provider: DatabaseProvider;
  encryptedConnectionString?: string;
  autoMigrated?: boolean;
  updatedAt: number;
}

interface CloudflareKVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

interface CloudflareEnvLike {
  DATABASE_URL?: string;
  GYMEASE_CONFIG?: CloudflareKVLike;
}

export class ConfigStorageUnavailableError extends Error {
  readonly code = 'CONFIG_STORAGE_UNAVAILABLE';

  constructor(
    message = 'No persistent configuration storage is bound for this Cloudflare deployment. Set the DATABASE_URL secret or bind the GYMEASE_CONFIG KV namespace in wrangler.jsonc.'
  ) {
    super(message);
    this.name = 'ConfigStorageUnavailableError';
  }
}

const KV_CONFIG_KEY = 'db_config';
const CONFIG_CACHE_TTL_MS = 60_000;

let cachedConfig: { value: ResolvedDatabaseConfig; expiresAt: number } | null = null;

export function clearDatabaseConfigCache(): void {
  cachedConfig = null;
}

export function getRuntimeMode(): RuntimeMode {
  return process.env.GYMEASE_RUNTIME === 'electron' ? 'electron' : 'web';
}

export function getSqliteDatabasePath(): string {
  if (process.env.DB_PATH) return process.env.DB_PATH;
  return path.join(process.cwd(), 'gym_ease.db');
}

function getConfigFilePath(runtime: RuntimeMode): string {
  if (runtime === 'electron') {
    const baseDir = process.env.GYMEASE_CONFIG_DIR || path.dirname(getSqliteDatabasePath());
    return path.join(baseDir, 'db-config.json');
  }
  return path.join(process.cwd(), '.gymease-db.json');
}

async function getCloudflareEnv(): Promise<CloudflareEnvLike | null> {
  try {
    const mod = await import('@opennextjs/cloudflare');
    if (typeof mod.getCloudflareContext === 'function') {
      const ctx = await mod.getCloudflareContext({ async: true });
      return (ctx?.env as CloudflareEnvLike | undefined) ?? null;
    }
  } catch {
    // Not running under OpenNext Cloudflare (local dev / Electron / standalone Node)
  }
  return null;
}

async function readLocalConfigFile(filePath: string): Promise<PersistedConfigFile | null> {
  try {
    const fs = await import('fs');
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as PersistedConfigFile;
    if (parsed && (parsed.provider === 'sqlite' || parsed.provider === 'neon')) {
      return parsed;
    }
  } catch {
    // Ignore unreadable or unavailable filesystem (e.g. Cloudflare Workers)
  }
  return null;
}

async function writeLocalConfigFile(filePath: string, payload: PersistedConfigFile): Promise<boolean> {
  try {
    const fs = await import('fs');
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    return true;
  } catch (err) {
    console.error('Failed writing local config file:', filePath, err);
    return false;
  }
}

async function resolvePersistedPayload(
  runtime: RuntimeMode,
  source: Exclude<ConfigSource, 'env' | 'none'>,
  payload: PersistedConfigFile
): Promise<ResolvedDatabaseConfig> {
  if (payload.provider === 'sqlite') {
    if (runtime !== 'electron') {
      return {
        runtime,
        isConfigured: false,
        provider: null,
        source: 'none',
        isLockedByEnv: false,
      };
    }
    return {
      runtime,
      isConfigured: true,
      provider: 'sqlite',
      source,
      isLockedByEnv: false,
    };
  }

  if (!payload.encryptedConnectionString) {
    return {
      runtime,
      isConfigured: false,
      provider: null,
      source: 'none',
      isLockedByEnv: false,
    };
  }

  const connectionString = await decryptSecret(payload.encryptedConnectionString);
  return {
    runtime,
    isConfigured: true,
    provider: 'neon',
    connectionString,
    maskedConnectionString: maskConnectionString(connectionString),
    source,
    isLockedByEnv: false,
  };
}

/**
 * Loads the active database configuration without ever exposing plaintext credentials to clients.
 */
async function resolveDatabaseConfigUncached(): Promise<ResolvedDatabaseConfig> {
  const runtime = getRuntimeMode();

  if (runtime === 'web') {
    const cfEnv = await getCloudflareEnv();

    // 1. Worker Secret / process.env.DATABASE_URL takes highest priority
    const envDatabaseUrl = (process.env.DATABASE_URL || cfEnv?.DATABASE_URL || '').trim();
    if (envDatabaseUrl) {
      const normalized = normalizeNeonConnectionString(envDatabaseUrl);
      return {
        runtime: 'web',
        isConfigured: true,
        provider: 'neon',
        connectionString: normalized,
        maskedConnectionString: maskConnectionString(normalized),
        source: 'env',
        isLockedByEnv: true,
      };
    }

    // 2. Cloudflare Workers KV (permanent storage, no TTL)
    if (cfEnv?.GYMEASE_CONFIG) {
      try {
        const kvRaw = await cfEnv.GYMEASE_CONFIG.get(KV_CONFIG_KEY);
        if (kvRaw) {
          const parsed = JSON.parse(kvRaw) as PersistedConfigFile;
          return await resolvePersistedPayload('web', 'cloudflare-kv', parsed);
        }
      } catch (err) {
        console.error('Failed to read GYMEASE_CONFIG from Cloudflare KV:', err);
      }
    }

    // 3. Local encrypted web config file fallback (npm run dev / standalone web server)
    const localFile = await readLocalConfigFile(getConfigFilePath('web'));
    if (localFile) {
      return resolvePersistedPayload('web', 'local-file', localFile);
    }

    return {
      runtime: 'web',
      isConfigured: false,
      provider: null,
      source: 'none',
      isLockedByEnv: false,
    };
  }

  // Electron runtime
  const electronConfigPath = getConfigFilePath('electron');
  const existingConfig = await readLocalConfigFile(electronConfigPath);
  if (existingConfig) {
    return resolvePersistedPayload('electron', 'electron-file', existingConfig);
  }

  // FR-11: Existing Electron upgrade compatibility — auto-detect populated legacy gym_ease.db
  try {
    const fs = await import('fs');
    const legacyDbPath = getSqliteDatabasePath();
    if (fs.existsSync(legacyDbPath) && fs.statSync(legacyDbPath).size > 0) {
      const migratedPayload: PersistedConfigFile = {
        provider: 'sqlite',
        autoMigrated: true,
        updatedAt: Date.now(),
      };
      await writeLocalConfigFile(electronConfigPath, migratedPayload);
      return {
        runtime: 'electron',
        isConfigured: true,
        provider: 'sqlite',
        source: 'electron-file',
        isLockedByEnv: false,
      };
    }
  } catch {
    // Ignore fs detection issues
  }

  return {
    runtime: 'electron',
    isConfigured: false,
    provider: null,
    source: 'none',
    isLockedByEnv: false,
  };
}

export async function loadDatabaseConfig(): Promise<ResolvedDatabaseConfig> {
  if (cachedConfig && Date.now() < cachedConfig.expiresAt) {
    return cachedConfig.value;
  }

  const resolved = await resolveDatabaseConfigUncached();
  if (resolved.isConfigured) {
    cachedConfig = { value: resolved, expiresAt: Date.now() + CONFIG_CACHE_TTL_MS };
  }
  return resolved;
}

/**
 * Encrypts and persists database configuration across devices (KV) or desktop (Electron userData).
 */
export async function saveDatabaseConfig(input: {
  provider: DatabaseProvider;
  connectionString?: string;
}): Promise<ResolvedDatabaseConfig> {
  clearDatabaseConfigCache();
  const runtime = getRuntimeMode();

  if (runtime === 'web' && input.provider !== 'neon') {
    throw new Error('Local SQLite is only available inside the GymEase Electron desktop app.');
  }

  const normalizedUri =
    input.provider === 'neon' ? normalizeNeonConnectionString(input.connectionString || '') : undefined;

  if (input.provider === 'neon' && !normalizedUri) {
    throw new Error('A Neon PostgreSQL connection string is required.');
  }

  const payload: PersistedConfigFile = {
    provider: input.provider,
    updatedAt: Date.now(),
  };

  if (normalizedUri) {
    payload.encryptedConnectionString = await encryptSecret(normalizedUri);
  }

  if (runtime === 'web') {
    const cfEnv = await getCloudflareEnv();
    if (cfEnv?.GYMEASE_CONFIG) {
      // Persist without expiration / expirationTtl so configuration never auto-expires
      await cfEnv.GYMEASE_CONFIG.put(KV_CONFIG_KEY, JSON.stringify(payload));
      return {
        runtime: 'web',
        isConfigured: true,
        provider: 'neon',
        connectionString: normalizedUri,
        maskedConnectionString: maskConnectionString(normalizedUri!),
        source: 'cloudflare-kv',
        isLockedByEnv: false,
      };
    }

    const filePath = getConfigFilePath('web');
    const wrote = await writeLocalConfigFile(filePath, payload);
    if (!wrote) {
      throw new ConfigStorageUnavailableError();
    }

    return {
      runtime: 'web',
      isConfigured: true,
      provider: 'neon',
      connectionString: normalizedUri,
      maskedConnectionString: maskConnectionString(normalizedUri!),
      source: 'local-file',
      isLockedByEnv: false,
    };
  }

  // Electron runtime
  const electronConfigPath = getConfigFilePath('electron');
  const wrote = await writeLocalConfigFile(electronConfigPath, payload);
  if (!wrote) {
    throw new Error('Failed to write Electron database configuration file.');
  }

  return {
    runtime: 'electron',
    isConfigured: true,
    provider: input.provider,
    connectionString: normalizedUri,
    maskedConnectionString: normalizedUri ? maskConnectionString(normalizedUri) : undefined,
    source: 'electron-file',
    isLockedByEnv: false,
  };
}
