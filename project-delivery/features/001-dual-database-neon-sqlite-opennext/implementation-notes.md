# Implementation Notes: Dual Database (SQLite + Neon) & OpenNext Cloudflare

- **Feature**: `001-dual-database-neon-sqlite-opennext`
- **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

---

## 1. Exact SQLite-Specific Touchpoints Discovered in Codebase

| File | Current SQLite-Specific Pattern | Target Portable Replacement |
|---|---|---|
| `app/api/check-setup/route.ts:9` | `db.prepare('SELECT COUNT(*) as count FROM users').get()` | `getAsync(db, 'SELECT COUNT(*) as count FROM users')` + `Number(result?.count ?? 0)` |
| `app/api/init/route.ts:13` | `db.prepare('SELECT COUNT(*) as count FROM users').get()` | `getAsync(db, 'SELECT COUNT(*) as count FROM users')` + `Number(result?.count ?? 0)` |
| `app/api/members/bulk-import/route.ts:62` | `db.prepare('SELECT id FROM members WHERE phone = ?').get(member.phone)` | `getAsync(db, 'SELECT id FROM members WHERE phone = ?', [member.phone])` |
| `app/api/members/route.ts:165-188` | Synchronous `db.transaction(() => { db.prepare(...).run(...); })()` | `await withTransaction(db, async (tx) => { await tx.run(...); })` |
| `app/api/auth/sign-in/route.ts:18,48` | `WHERE email = ? COLLATE NOCASE` | `WHERE LOWER(email) = LOWER(?)` |
| `app/api/staff/route.ts` (email lookup) | `WHERE email = ? COLLATE NOCASE` | `WHERE LOWER(email) = LOWER(?)` |
| `app/api/auth/sign-out/route.ts:16` | `INSERT OR IGNORE INTO invalidated_tokens (token) VALUES (?)` | `INSERT INTO invalidated_tokens (token) VALUES (?) ON CONFLICT (token) DO NOTHING` |
| `app/api/auth/sign-in/route.ts:40,66` | `secure: false` hardcoded | `secure: isSecureRequest(request)` |
| `app/api/users/current-user/route.ts:102` | `secure: false` hardcoded | `secure: isSecureRequest(request)` |
| `app/api/database/restore/route.ts` | Assumes local SQLite file always active | Guard with `getActiveProvider() === 'neon'` → `GET` returns `{ managedBy: 'neon', backups: [] }`, `POST` returns `400` |

*(During Phase 3, re-run a full regex scan across `app/api/` and `app/lib/` to catch any additional `COLLATE`, `INSERT OR`, or `db.prepare` calls in routes not yet opened.)*

---

## 2. Placeholder & Type Translation Pitfalls (`db/sql-utils.ts` & `db/drivers/neon.ts`)

1. **String-Aware `?` → `$N` Replacement**:
   - Walk the SQL string character-by-character tracking single-quoted literals (`'...'`, handling escaped `''`) and `--` / `/* ... */` comments so a `?` inside a string literal (e.g., notes or URLs) is NEVER turned into `$1`.
2. **PostgreSQL `BIGINT` & `NUMERIC` String Coercion**:
   - `@neondatabase/serverless` (like `pg`) returns PostgreSQL `int8` / `BIGINT` (OID `20`) and `numeric` (OID `1700`) as JS strings by default.
   - In `db/drivers/neon.ts`, convert known numeric/epoch fields or parse OID `20` / `1700` safely (`Number(val)` when within `Number.MIN_SAFE_INTEGER..Number.MAX_SAFE_INTEGER`), ensuring `new Date(row.end_date)` (which fails with `Invalid Date` if passed a numeric string like `"1795896755000"`!) works seamlessly!
   - **CRITICAL CHECK**: In JS, `new Date("1795896755000")` is **`Invalid Date`**, whereas `new Date(1795896755000)` is a valid Date! Coercing `BIGINT` OID `20` to `number` in the Neon driver prevents this subtle bug across EVERY dashboard, report, payment, and member screen!
3. **Boolean Parameter Normalization**:
   - Normalize `true` → `1` and `false` → `0` in `normalizeParams()` before sending to either SQLite or Neon (`SMALLINT` columns), since `better-sqlite3` also rejects raw JS booleans and Postgres `SMALLINT` expects `0`/`1`.
4. **Node.js `ws` Fallback for Neon `Pool`**:
   - In `withTransaction`, before constructing `new Pool({ connectionString })`:
     ```ts
     if (typeof globalThis.WebSocket === 'undefined') {
       const ws = (await import('ws')).default;
       neonConfig.webSocketConstructor = ws;
     }
     ```
   - On Cloudflare Workers and Node 22+, `globalThis.WebSocket` already exists, so `ws` is never loaded.

---

## 3. Cloudflare OpenNext Gotchas

1. **`better-sqlite3` Webpack/esbuild Exclusion**:
   - In `db/drivers/sqlite.ts`, prevent static bundler resolution using `eval('require')('better-sqlite3')` (or `createRequire`) inside the runtime-guarded Electron branch AND keep `serverExternalPackages: ['better-sqlite3', 'bcryptjs']` in `next.config.ts`.
   - Verify `npm run cf:build` produces `.open-next/worker.js` with zero unresolved `better-sqlite3` errors.
2. **`getCloudflareContext` Outside Cloudflare & Durable KV Writes**:
   - Wrap `import('@opennextjs/cloudflare')` / `getCloudflareContext({ async: true })` inside a `try/catch` helper in `db/config.ts` so Electron standalone and plain `next dev` / `next start` work with zero errors when no Cloudflare context exists.
   - Always write to KV via `await kv.put('db_config', encrypted)` with **no** `expiration` / `expirationTtl` option so the config is persisted permanently and never expires.
3. **`initOpenNextCloudflareForDev()`**:
   - Only call `initOpenNextCloudflareForDev()` in `next.config.ts` when `process.env.GYMEASE_RUNTIME !== 'electron'` and `process.env.OPENNEXT_DEV === '1'` (or non-Electron dev), so `npm run electron-dev` and standard `npm run dev` stay fast and conflict-free.
4. **Dev Server vs Build Safety**:
   - Never run `npm run build` or `npm run cf:build` while `npm run dev` is actively serving port `3000` (overwriting `.next/` corrupts the running dev server). Stop any running dev server first.

---

## 4. Electron Lifecycle Details

- `electron/main.js` sets:
  ```js
  GYMEASE_RUNTIME: 'electron',
  GYMEASE_CONFIG_DIR: userDataPath,
  DB_PATH: dbPath,
  ```
- On startup, `electron/main.js` inspects `path.join(userDataPath, 'db-config.json')`:
  - If present and `provider === 'neon'` → do **not** call `startAutoBackup()`.
  - If present and `provider === 'sqlite'` → call `ensureDatabase()` + `startAutoBackup()`.
  - If absent and `fs.existsSync(dbPath)` with `size > 0` → legacy SQLite install; run `ensureDatabase()` + `startAutoBackup()`.
  - If absent and no `dbPath` → wait for `ipcMain.on('database-mode-changed', (_, provider) => ...)` from the renderer after the user completes `<DatabaseSetup />`.

---

## 5. Neon Connection String UX Details

- Accepted input examples:
  - `postgresql://neondb_owner:npg_xxx@ep-cool-sky-123456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require`
  - `postgres://user:pass@host/db`
  - `psql 'postgresql://user:pass@host/db?sslmode=require'` (auto-stripped cleanly to the inner URI)
- Display masked format in `GET /api/database/config` and Settings:
  - `postgresql://neondb_owner:****@ep-cool-sky-123456-pooler.us-east-2.aws.neon.tech/neondb`
- Actionable error mapping in `db/connectionString.ts`:
  - `28P01` / `password authentication failed` → *"Authentication failed — check the username and password in your Neon connection string."*
  - `3D000` / `database ... does not exist` → *"Database not found — verify the database name at the end of your Neon connection string."*
  - `ENOTFOUND` / `getaddrinfo` → *"Host not found — check the Neon endpoint hostname and your internet connection."*
  - `ETIMEDOUT` / abort after 15s → *"Connection timed out — Neon may still be waking up or blocked by a firewall. Please retry."*
  - `SSL` / `certificate` / `sslmode` → *"SSL connection error — ensure `?sslmode=require` is included in your Neon connection string."*
