/**
 * SQL translation & type normalization helpers shared across SQLite and Neon PostgreSQL drivers.
 */

const NUMERIC_COLUMNS = new Set([
  'count',
  'totalAmount',
  'totalamount',
  'unpaid_amount',
  'admission_date',
  'start_date',
  'end_date',
  'payment_date',
  'expense_date',
  'bill_date',
  'joining_date',
  'follow_up_date',
  'timestamp',
  'amount',
  'amount_due',
  'balance',
  'monthly_fee',
  'admission_fee',
  'registration_fee',
  'security_deposit',
  'salary',
  'is_active',
  'is_personal_training',
  'is_couple_package',
  'show_transaction_id',
  'available_credits',
  'duration',
  'is_invalidated',
  'ok',
]);

// Postgres OIDs: 20 = int8 (BIGINT), 1700 = numeric, 700 = float4, 701 = float8, 21 = int2, 23 = int4
const NUMERIC_PG_OIDS = new Set([20, 21, 23, 700, 701, 1700]);

/**
 * Converts positional SQLite `?` placeholders to PostgreSQL `$1, $2, ...` placeholders
 * while leaving `?` characters inside single-quoted literals and SQL comments untouched.
 */
export function convertPlaceholdersToPostgres(sql: string): string {
  let out = '';
  let paramIndex = 1;
  let inSingleQuote = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = i + 1 < sql.length ? sql[i + 1] : '';

    if (inLineComment) {
      out += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }

    if (inBlockComment) {
      out += ch;
      if (ch === '*' && next === '/') {
        out += '/';
        i++;
        inBlockComment = false;
      }
      continue;
    }

    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && next === "'") {
        // Escaped single quote '' inside string literal
        out += "'";
        i++;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      out += '--';
      i++;
      inLineComment = true;
      continue;
    }

    if (ch === '/' && next === '*') {
      out += '/*';
      i++;
      inBlockComment = true;
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      continue;
    }

    if (ch === '?') {
      out += `$${paramIndex++}`;
      continue;
    }

    out += ch;
  }

  return out;
}

/**
 * Normalizes JS parameters so both SQLite and Postgres SMALLINT columns receive 1/0 for booleans and null for undefined.
 */
export function normalizeSqlParams(params: unknown[] = []): unknown[] {
  return params.map((value) => {
    if (value === undefined) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    return value;
  });
}

function tryCoerceNumericString(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed || !/^-?\d+(\.\d+)?$/.test(trimmed)) return value;
  const num = Number(trimmed);
  if (Number.isFinite(num)) {
    if (!trimmed.includes('.') && !Number.isSafeInteger(num)) {
      return value;
    }
    return num;
  }
  return value;
}

/**
 * Coerces Postgres string-encoded BIGINT / NUMERIC values (like epoch ms timestamps & COUNT(*))
 * into JavaScript numbers so `new Date(row.end_date)` and arithmetic behave identically to SQLite.
 */
export function coercePostgresRow<T = Record<string, unknown>>(
  row: Record<string, unknown>,
  fields?: Array<{ name: string; dataTypeID?: number }>
): T {
  const oidMap = new Map<string, number>();
  if (fields) {
    for (const f of fields) {
      if (typeof f.dataTypeID === 'number') {
        oidMap.set(f.name, f.dataTypeID);
      }
    }
  }

  const normalized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(row)) {
    const oid = oidMap.get(key);
    if (
      typeof val === 'string' &&
      ((oid !== undefined && NUMERIC_PG_OIDS.has(oid)) || NUMERIC_COLUMNS.has(key))
    ) {
      normalized[key] = tryCoerceNumericString(val);
    } else {
      normalized[key] = val;
    }
  }

  return normalized as T;
}
