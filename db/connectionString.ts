export interface ValidationResult {
  valid: boolean;
  normalized?: string;
  error?: string;
  warning?: string;
}

export interface ClassifiedNeonError {
  code: string;
  title: string;
  message: string;
  detail?: string;
}

/**
 * Trims whitespace and strips an optional Neon Console `psql '...'` wrapper.
 */
export function normalizeNeonConnectionString(raw: string): string {
  let value = (raw || '').trim();
  if (!value) return '';

  // Handle `psql 'postgresql://...'` or `psql "postgresql://..."`
  const psqlMatch = value.match(/^psql\s+(['"]?)([\s\S]+?)\1$/i);
  if (psqlMatch && psqlMatch[2]) {
    value = psqlMatch[2].trim();
  }

  // Strip stray matching quotes if pasted directly
  if (
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('"') && value.endsWith('"'))
  ) {
    value = value.slice(1, -1).trim();
  }

  return value;
}

/**
 * Validates a PostgreSQL / Neon connection string format cleanly before any network request.
 */
export function validateNeonConnectionString(raw: string): ValidationResult {
  const normalized = normalizeNeonConnectionString(raw);
  if (!normalized) {
    return { valid: false, error: 'Please enter a Neon PostgreSQL connection string.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return {
      valid: false,
      error: 'Invalid connection string format. Expected postgresql://user:password@host/database?sslmode=require',
    };
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    return {
      valid: false,
      error: `Unsupported protocol "${parsed.protocol.replace(':', '')}". Must start with postgresql:// or postgres://.`,
    };
  }

  if (!parsed.hostname) {
    return { valid: false, error: 'Connection string is missing a database host.' };
  }

  if (!parsed.username) {
    return { valid: false, error: 'Connection string is missing a database username.' };
  }

  const dbName = parsed.pathname.replace(/^\/+/, '');
  if (!dbName) {
    return {
      valid: false,
      error: 'Connection string is missing a database name (e.g., /neondb at the end of the URL).',
    };
  }

  let warning: string | undefined;
  if (parsed.hostname.endsWith('.neon.tech') && !parsed.searchParams.get('sslmode')) {
    warning = 'Neon connections require SSL. Consider keeping ?sslmode=require in your connection string.';
  }

  return {
    valid: true,
    normalized,
    warning,
  };
}

/**
 * Masks credentials in a Postgres URI for safe UI display and API responses.
 */
export function maskConnectionString(raw: string): string {
  const normalized = normalizeNeonConnectionString(raw);
  try {
    const parsed = new URL(normalized);
    const user = parsed.username ? decodeURIComponent(parsed.username) : 'user';
    const port = parsed.port ? `:${parsed.port}` : '';
    const db = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    return `${parsed.protocol}//${user}:****@${parsed.hostname}${port}${db}`;
  } catch {
    return 'postgresql://****';
  }
}

function sanitizeCredentials(text: string): string {
  return text.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)([^@\s]+)(@)/gi, '$1****$3');
}

/**
 * Maps raw PostgreSQL / Neon network & driver errors into gym-owner-friendly messages.
 */
export function classifyNeonError(err: unknown): ClassifiedNeonError {
  const errObj = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } } | null;
  const rawCode = String(errObj?.code || errObj?.cause?.code || '').trim();
  const rawMessage = sanitizeCredentials(
    err instanceof Error
      ? err.message
      : String(errObj?.message || errObj?.cause?.message || err || 'Unknown connection error')
  );
  const lower = rawMessage.toLowerCase();

  if (rawCode === '28P01' || rawCode === '28000' || /password authentication failed|authentication failed/i.test(lower)) {
    return {
      code: rawCode || '28P01',
      title: 'Authentication Failed',
      message: 'Authentication failed — check the username and password in your Neon connection string.',
      detail: rawMessage,
    };
  }

  if (rawCode === '3D000' || /database .* does not exist/i.test(lower)) {
    return {
      code: rawCode || '3D000',
      title: 'Database Not Found',
      message: 'Database not found — verify the database name at the end of your Neon connection string.',
      detail: rawMessage,
    };
  }

  if (
    rawCode === 'ENOTFOUND' ||
    rawCode === 'EAI_AGAIN' ||
    rawCode === 'ECONNREFUSED' ||
    /getaddrinfo|enotfound|fetch failed|econnrefused/i.test(lower)
  ) {
    return {
      code: rawCode || 'ENOTFOUND',
      title: 'Host Unreachable',
      message: 'Host not found or unreachable — check your Neon endpoint hostname and internet connection.',
      detail: rawMessage,
    };
  }

  if (
    rawCode === 'ETIMEDOUT' ||
    rawCode === 'ABORT_ERR' ||
    /timed out|timeout|aborted/i.test(lower)
  ) {
    return {
      code: rawCode || 'ETIMEDOUT',
      title: 'Connection Timed Out',
      message: 'Connection timed out — your Neon database may still be waking up or blocked by a firewall. Please retry.',
      detail: rawMessage,
    };
  }

  if (/ssl|certificate|sslmode|tls/i.test(lower)) {
    return {
      code: rawCode || 'SSL_ERROR',
      title: 'SSL Connection Error',
      message: 'SSL connection error — ensure ?sslmode=require is included in your Neon connection string.',
      detail: rawMessage,
    };
  }

  return {
    code: rawCode || 'CONNECTION_FAILED',
    title: 'Database Connection Failed',
    message: rawMessage || 'Could not connect to Neon PostgreSQL. Please verify your connection string.',
    detail: rawMessage,
  };
}
