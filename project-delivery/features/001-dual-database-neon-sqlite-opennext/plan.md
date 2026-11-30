# Phased Implementation Plan: Dual Database (SQLite + Neon) & OpenNext Cloudflare

- **Feature**: `001-dual-database-neon-sqlite-opennext`
- **Spec**: [spec.md](./spec.md) *(Approved)*
- **Review Gates**: [review-stages.md](./review-stages.md) *(R1 after Phase 2, R2 after Phase 3, R3 after Phase 5, R4 final `/review-task` audit after Phase 6)*
- **Status**: Approved — Executing via `/implement-task`

---

## Architecture Overview

```mermaid
flowchart TD
    subgraph Runtimes
        E["Electron Desktop App (GYMEASE_RUNTIME=electron)"]
        W["Hosted Browser / Cloudflare Worker (OpenNext)"]
    end

    subgraph ConfigLayer["db/config.ts (AES-256-GCM Encrypted)"]
        ENV["process.env.DATABASE_URL (Highest Priority in Web)"]
        KV["Cloudflare KV: GYMEASE_CONFIG (via getCloudflareContext)"]
        FILE["userData/db-config.json (Electron) or .gymease-db.json (Local Web)"]
    end

    subgraph AdapterLayer["db/index.ts (DatabaseAdapter Interface)"]
        SQLITE["db/drivers/sqlite.ts (Dynamic require better-sqlite3 — Electron only)"]
        NEON["db/drivers/neon.ts (@neondatabase/serverless HTTP + ephemeral Pool tx)"]
    end

    E --> FILE
    W --> ENV --> KV --> FILE
    ConfigLayer --> AdapterLayer
    AdapterLayer --> SQLITE
    AdapterLayer --> NEON
```

### Critical Path & Risk Profile
- **Critical Path**: Phase 1 (Dependencies & Config Store) → Phase 2 (Dual DB Adapter & Postgres Schema) → Phase 3 (SQL Dialect Normalization across API Routes) → Phase 4 (Database Setup APIs & First-Run Gate UI) → Phase 5 (Settings Switching, Electron IPC & Backup Guard) → Phase 6 (OpenNext Cloudflare Scaffolding & End-to-End Verification).
- **Riskiest Phase**: **Phase 2 & Phase 3** (Dual-DB Adapter & SQL Dialect Normalization) — because subtle PostgreSQL type differences (`BIGINT` timestamps serialized as strings, `COUNT(*)` strings, `SMALLINT` flags vs JS booleans, placeholder translation `?` → `$N`, and Cloudflare Worker ephemeral WebSocket pool rules) affect every single API route.
- **Project Constraints (from `AGENTS.md`)**:
  - `better-sqlite3` is a native C++ addon required for Electron builds (`npm run electron-build`), bundled via `extraResources` into `standalone/node_modules/`. Must NOT break Electron packaging.
  - Local Electron HTTP auth cookies require `secure: false` on `http://localhost:3000`, while hosted HTTPS needs `secure: true`.
  - Keep `output: 'standalone'` in `next.config.ts` (compatible with both Electron and OpenNext Cloudflare).
  - Enforce `npx tsc --noEmit`, `npm run lint`, and `npm run build` at phase boundaries (avoiding running `npm run build` over an active `npm run dev` without restarting dev).

---

## Phase 1: Dependencies, Encryption & Persistent Database Config Layer

- **Goal**: Install required packages (`@neondatabase/serverless`, `ws`, `@types/ws`, `@opennextjs/cloudflare`, `wrangler`) and build runtime detection + encrypted configuration persistence (`db/config.ts`, `db/crypto.ts`, `db/connectionString.ts`).
- **Risk**: Low–Medium (encryption key derivation & Cloudflare `getCloudflareContext` optional import safety when running outside Cloudflare).
- **Dependencies**: None.
- **Files to Create / Modify**:
  - `package.json` — add `@neondatabase/serverless`, `ws` (dependencies), `@types/ws`, `@opennextjs/cloudflare`, `wrangler` (devDependencies).
  - `db/crypto.ts` *(new)* — Web Crypto API (`globalThis.crypto.subtle`) AES-256-GCM `encryptSecret()` / `decryptSecret()` using key derived from `CONFIG_ENCRYPTION_KEY || JWT_SECRET`.
  - `db/connectionString.ts` *(new)* — `normalizeNeonConnectionString()` (trims whitespace, strips `psql '...'` wrapper), `validateNeonConnectionString()`, `maskConnectionString()`, and actionable Neon error classifier (`classifyPostgresError()`).
  - `db/config.ts` *(new)* — `getRuntimeMode()`, `loadDatabaseConfig()`, `saveDatabaseConfig()`, `clearDatabaseConfigCache()`, including Electron legacy `gym_ease.db` auto-detection (FR-11) and Cloudflare KV (`GYMEASE_CONFIG`) + local file persistence.
- **Implementation Steps**:
  1. Install dependencies via `npm install`.
  2. Implement `db/crypto.ts` using pure Web Crypto (`crypto.subtle`) with random 12-byte IV + base64url payload (`v1:<iv>:<ciphertext>`).
  3. Implement `db/connectionString.ts` with URL parsing (`postgres:` / `postgresql:`), `psql` command stripping, SSL notice check, masking (`****`), and friendly error classification for `28P01` (bad password), `3D000` (bad DB), `ENOTFOUND` (bad host), TLS/SSL errors, and timeouts.
  4. Implement `db/config.ts` with safe dynamic `getCloudflareContext({ async: true })` lookup wrapped in try/catch (so Electron/Node runs never crash when Cloudflare context isn't active).
- **Anti-Patterns to Avoid**:
  - Do NOT import `node:fs` at top level in ways that fail in Cloudflare Workers if file fallback is unused; guard filesystem access behind runtime checks (`typeof process !== 'undefined'` + `try { await import('fs') }`).
  - Do NOT log plaintext connection strings in `console.log` or error traces.
- **Verification Strategy**:
  - Unit tests (Node script) verifying AES-256-GCM round-trip, `psql '...'` stripping, masking, invalid URI rejection, and Electron legacy `.db` auto-detection.
  - `npx tsc --noEmit`.

---

## Phase 2: Dual Database Adapter & PostgreSQL Schema (`db/`)

- **Goal**: Refactor `db/index.ts` into a provider-agnostic adapter layer supporting both isolated Local SQLite (`db/drivers/sqlite.ts`) and Neon PostgreSQL (`db/drivers/neon.ts`), with full 13-table Postgres schema & type coercion parity.
- **Risk**: **High** (core data layer; must maintain 100% SQLite backwards compatibility while making Neon/Cloudflare Workers rock-solid).
- **Dependencies**: Phase 1.
- **Files to Create / Modify**:
  - `db/types.ts` *(new)* — `DatabaseProvider`, `DatabaseAdapter`, `QueryResult`, `TransactionClient`.
  - `db/sql-utils.ts` *(new)* — SQLite-to-Postgres placeholder converter (`?` → `$1, $2, ...`, respecting single-quoted string literals!), parameter normalizer (JS `boolean` → `1`/`0`), and `INSERT OR IGNORE` translator if needed.
  - `db/drivers/sqlite.ts` *(new)* — Extracted existing `better-sqlite3` initialization, tables, indexes, and migrations behind `DatabaseAdapter` (lazy `require('better-sqlite3')` inside function body only).
  - `db/drivers/neon.ts` *(new)* — Neon PostgreSQL driver using `@neondatabase/serverless`:
    - `neon(connectionString, { fullResults: true })` for `runAsync` / `getAsync` / `allAsync` (stateless HTTP — safe on Cloudflare Workers).
    - Custom type/row coercion for Postgres `BIGINT` (timestamps/counts) and `DOUBLE PRECISION`/`NUMERIC` strings → JS `number`.
    - `withTransaction(fn)` using a per-call ephemeral `new Pool({ connectionString })` with `BEGIN` / `COMMIT` / `ROLLBACK` and guaranteed `await pool.end()` in `finally` (attaching `ws` constructor only when `typeof globalThis.WebSocket === 'undefined'`).
    - Idempotent PostgreSQL `CREATE TABLE IF NOT EXISTS` (13 tables, `BIGINT` timestamps, `SMALLINT` flags, `DOUBLE PRECISION` currency, `TIMESTAMPTZ` audit dates) + `CREATE INDEX IF NOT EXISTS` + `INSERT INTO gym_settings (id, gym_name) VALUES (1, 'Gym Ease') ON CONFLICT (id) DO NOTHING`.
    - `testNeonConnection(connectionString)` helper (`SELECT 1` with 15s timeout).
  - `db/index.ts` *(modify)* — Delegates `getDatabase()`, `closeDatabase()`, `getDatabasePath()`, `runAsync()`, `getAsync()`, `allAsync()`, `withTransaction()`, `getActiveProvider()` to the configured driver. Tracks initialized Neon schema per connection fingerprint so DDL runs once per cold start/switch.
- **Implementation Steps**:
  1. Create `db/types.ts` and `db/sql-utils.ts` (ensure `?` inside `'...'` string literals is never replaced).
  2. Move existing SQLite code from `db/index.ts` into `db/drivers/sqlite.ts` implementing `DatabaseAdapter`.
  3. Implement `db/drivers/neon.ts` with complete 13-table Postgres schema matching every column in SQLite (including all migrated columns: `gym_settings.*`, `fee_plans.is_personal_training`, `fee_plans.is_couple_package`, `payments.amount_due/balance/receipt_no/is_active`, `*.updated_at`).
  4. Wire `db/index.ts` to resolve config via `loadDatabaseConfig()` and throw a typed `DatabaseNotConfiguredError` when unconfigured.
- **Anti-Patterns to Avoid**:
  - Do NOT hold a global `@neondatabase/serverless` `Pool` across HTTP requests (breaks Cloudflare Workers isolates).
  - Do NOT use 32-bit `INTEGER` for millisecond epoch columns in Postgres (causes overflow on `Date.now()`).
  - Do NOT use top-level `import Database from 'better-sqlite3'` anywhere in shared files.
- **Verification Strategy**:
  - Unit tests for `?` → `$N` converter (including quoted `?`, escaped `''`, multi-line SQL) and Postgres row numeric normalization.
  - Run SQLite regression test proving all existing SQLite tables/queries still work identically.
  - `npx tsc --noEmit`.

---

## Phase 3: SQL Dialect Normalization & API Route Migration

- **Goal**: Remove every direct `db.prepare(...)`, synchronous `db.transaction(...)`, and SQLite-only syntax from `app/api/**` and `app/lib/**`, plus make auth cookies HTTPS-aware.
- **Risk**: Medium–High (touches core API endpoints; must not alter response shapes or break existing functionality).
- **Dependencies**: Phase 2.
- **Files to Modify**:
  - `app/api/check-setup/route.ts` — replace `db.prepare(...).get()` with `getAsync` + `Number(result?.count ?? 0)`, and integrate `needsDatabaseSetup` / `runtime` / `provider` / `configError` (FR-08).
  - `app/api/init/route.ts` — replace `db.prepare(...).get()` with `getAsync` + `Number(...)`.
  - `app/api/members/route.ts` — replace `db.transaction(() => { db.prepare(...) })` with `await withTransaction(db, async (tx) => { ... })`.
  - `app/api/members/bulk-import/route.ts` — replace `db.prepare('SELECT id FROM members WHERE phone = ?').get(...)` with `await getAsync(...)`.
  - `app/api/auth/sign-in/route.ts` — replace `WHERE email = ? COLLATE NOCASE` with `WHERE LOWER(email) = LOWER(?)`, and set cookie `secure: isSecureRequest(request)` (FR-23).
  - `app/api/auth/sign-out/route.ts` — replace `INSERT OR IGNORE INTO invalidated_tokens (token) VALUES (?)` with `INSERT INTO invalidated_tokens (token) VALUES (?) ON CONFLICT (token) DO NOTHING` (supported in both SQLite 3.24+ and PostgreSQL!).
  - `app/api/staff/route.ts` (and any other `COLLATE NOCASE` occurrences found during audit) — replace `COLLATE NOCASE` with `LOWER(...) = LOWER(?)`.
  - `app/api/users/current-user/route.ts` — set cookie `secure: isSecureRequest(request)`.
  - `app/api/database/restore/route.ts` — guard `GET` & `POST` when active provider is `'neon'`, returning `{ managedBy: 'neon', backups: [] }` on `GET` and HTTP `400` on `POST` (FR-21).
  - `app/lib/server-auth.ts` / `app/lib/api-utils.ts` — add `isSecureRequest(request)` helper and ensure `authRow.is_active === 0` handles coerced numeric values cleanly.
- **Implementation Steps**:
  1. Run a full grep for `COLLATE`, `INSERT OR`, `db.prepare`, `db.transaction`, `db.exec`, `PRAGMA`, `COUNT(`, `SUM(` across `app/api/` and `app/lib/` to ensure zero stragglers.
  2. Update each identified route to use `getAsync`/`runAsync`/`allAsync`/`withTransaction` and portable ANSI SQL (`LOWER()`, `ON CONFLICT DO NOTHING`).
  3. Update `GET /api/check-setup` to handle `DatabaseNotConfiguredError` and Neon connection failures gracefully (never crashing with raw 500 when unconfigured).
- **Anti-Patterns to Avoid**:
  - Do NOT forget `Number(...)` around `COUNT(*)` / `SUM(...)` aggregates when checking `=== 0` or `> 0`.
  - Do NOT set `secure: true` unconditionally on cookies — Electron runs on `http://127.0.0.1:3000`.
- **Verification Strategy**:
  - Re-run SQLite-only pattern grep across `app/api/` and `app/lib/` (expect 0 matches for `db.prepare`, `db.transaction`, `COLLATE NOCASE`, `INSERT OR IGNORE`).
  - Run `npx tsc --noEmit` and `npm run lint`.

---

## Phase 4: Database Setup APIs & First-Run Setup Gate UI

- **Goal**: Build the `/api/database/config` and `/api/database/test` endpoints and the dedicated `<DatabaseSetup />` first-run UI gate with the Neon connection string input handler.
- **Risk**: Medium (auth security gate FR-13 + smooth UX transitions between DatabaseSetup → WelcomeSetup / SignInForm).
- **Dependencies**: Phase 3.
- **Files to Create / Modify**:
  - `app/api/database/test/route.ts` *(new)* — `POST` endpoint that validates & live-tests a Neon connection string (enforcing FR-13 auth rule once configured).
  - `app/api/database/config/route.ts` *(new)* — `GET` (returns runtime, provider, source, masked Neon connection string, `isLockedByEnv`, `isConfigured`) and `POST` (validates runtime rules FR-02/FR-03, enforces owner auth FR-13 when already configured, tests Neon connection + initializes schema FR-06, persists encrypted config, resets DB singleton, and clears auth cookie when switching).
  - `app/components/ui/NeonConnectionInput.tsx` *(new)* — Reusable Neon connection string input handler: masked input with Show/Hide toggle, `psql '...'` auto-strip on paste/blur, real-time format validation feedback, **Test Connection** button with cold-start loading state and actionable error/success cards.
  - `app/components/DatabaseSetup.tsx` *(new)* — Dedicated first-run gate UI:
    - Electron: selectable cards for **Local SQLite (Offline Desktop)** vs **Neon PostgreSQL (Cloud Sync)** + `<NeonConnectionInput />` when Neon is chosen.
    - Web: defaults directly to **Neon PostgreSQL** (no SQLite card) + `<NeonConnectionInput />`.
    - Handles hosted unreachable recovery view (retry button + env/admin instructions, without exposing unauthenticated overwrite).
    - Includes `<ThemeToggle />` for dark/light mode consistency.
  - `app/components/App.tsx` *(modify)* — Extend `/api/check-setup` state to render `<DatabaseSetup />` when `needsDatabaseSetup === true`, and re-check setup upon completion to route into `<WelcomeSetup />` or `<SignInForm />`.
- **Implementation Steps**:
  1. Implement `POST /api/database/test` and `GET`/`POST /api/database/config` with strict authorization and error handling.
  2. Build `NeonConnectionInput.tsx` following the existing `obsidian-*` / `industrial-*` / `electric-*` design tokens (light & dark mode compatible).
  3. Build `DatabaseSetup.tsx` and wire it into `App.tsx` ahead of `<WelcomeSetup />` and `<SignInForm />`.
- **Anti-Patterns to Avoid**:
  - Do NOT allow unauthenticated `POST /api/database/config` or `POST /api/database/test` in `'web'` runtime once a database is already configured (prevents SSRF / DB hijacking).
  - Do NOT leave stale `AuthContext` state after switching databases.
- **Verification Strategy**:
  - Verify Electron vs Web UI rendering, `400` rejection of `sqlite` in Web runtime, `401` rejection on configured `POST /api/database/config` without Owner JWT, and `psql '...'` paste stripping.
  - `npx tsc --noEmit` and `npm run lint`.

---

## Phase 5: Owner Settings DB Switching, Electron IPC & Backup Guards

- **Goal**: Enable post-setup database switching/updating in Owner Settings (`GymSettings.tsx`), make Electron auto-backups conditional on SQLite mode, and update `DatabaseRestore.tsx` for Neon mode.
- **Risk**: Medium (Electron main-process startup env & IPC wiring; keeping Electron packaged mode working cleanly).
- **Dependencies**: Phase 4.
- **Files to Modify**:
  - `electron/main.js` —
    - Pass `GYMEASE_RUNTIME: 'electron'` and `GYMEASE_CONFIG_DIR: userDataPath` to spawned Next.js server env.
    - Read `userData/db-config.json` (or legacy `gym_ease.db` presence) before deciding whether to run `startAutoBackup()`.
    - Add `ipcMain.on('database-mode-changed', (_, provider) => ...)` to start/stop the 30-min SQLite auto-backup timer dynamically when switched in Settings.
  - `electron/preload.js` — expose `isElectron: true` and `notifyDatabaseModeChanged: (provider) => ipcRenderer.send('database-mode-changed', provider)`.
  - `app/components/GymSettings.tsx` — add **Database Configuration** panel showing current provider, config source, masked Neon host/DB, `<NeonConnectionInput />` (or Electron provider toggle + Neon input), read-only env-lock notice when `DATABASE_URL` is set, and a `<ConfirmDialog />` warning that data is not migrated before applying a switch and signing out.
  - `app/components/DatabaseRestore.tsx` — fetch active provider / backup response; when `managedBy === 'neon'`, render a clean **"Backups Managed by Neon"** card instead of local `.db` restore controls.
- **Implementation Steps**:
  1. Update `electron/main.js` and `electron/preload.js` (also extend `Window['electronAPI']` type declarations).
  2. Add the **Database Configuration** card to `GymSettings.tsx` reusing `NeonConnectionInput` and `ConfirmDialog`, calling `window.electronAPI?.notifyDatabaseModeChanged(provider)` + `signOut()` + reload on switch.
  3. Update `DatabaseRestore.tsx` to render the Neon-managed backup state cleanly in both light and dark modes.
- **Anti-Patterns to Avoid**:
  - Do NOT crash if `window.electronAPI` is undefined (browser mode) or if an older Electron shell doesn't expose `notifyDatabaseModeChanged`.
  - Do NOT leak plaintext Neon connection strings into Settings component state on initial load (only show masked string; owner enters a new string to update).
- **Verification Strategy**:
  - Verify Settings DB panel renders cleanly in Web (Neon-only) and Electron (SQLite + Neon), confirms before switching, and signs out cleanly.
  - Verify `DatabaseRestore.tsx` shows Neon-managed state when provider is `'neon'`.

---

## Phase 6: OpenNext Cloudflare Scaffolding & End-to-End Verification

- **Goal**: Add OpenNext Cloudflare configuration, Worker compatibility adjustments, npm scripts, and verify both Electron (`npm run build`) and Cloudflare (`npm run cf:build`) builds plus live flows.
- **Risk**: Medium (bundling native modules like `better-sqlite3` when running `@opennextjs/cloudflare build`; ensuring `next.config.ts` works for both Electron standalone and OpenNext Cloudflare).
- **Dependencies**: Phase 5.
- **Files to Create / Modify**:
  - `open-next.config.ts` *(new)* — `defineCloudflareConfig({})` (clean baseline ready for Cloudflare Workers).
  - `wrangler.jsonc` *(new)* — Worker configuration (`main: ".open-next/worker.js"`, `compatibility_date`, `compatibility_flags: ["nodejs_compat"]`, `ASSETS` binding, `GYMEASE_CONFIG` KV namespace placeholder).
  - `cloudflare-env.d.ts` *(new)* — Typed `CloudflareEnv` declaring `GYMEASE_CONFIG?: KVNamespace` and `DATABASE_URL?: string`, `JWT_SECRET?: string`.
  - `next.config.ts` *(modify)* — Keep `output: 'standalone'`, call `initOpenNextCloudflareForDev()` only when not in Electron (`process.env.GYMEASE_RUNTIME !== 'electron'`), and ensure `better-sqlite3` is never bundled into edge/Cloudflare chunks (webpack externals / conditional dynamic loading).
  - `package.json` *(modify)* — add scripts:
    - `"cf:build": "opennextjs-cloudflare build"`
    - `"cf:preview": "opennextjs-cloudflare preview"`
    - `"cf:deploy": "opennextjs-cloudflare deploy"`
    - Ensure `.open-next` and `.wrangler` are added to `.gitignore`.
  - `.env.example` *(modify)* — document `DATABASE_URL`, `CONFIG_ENCRYPTION_KEY`, and `GYMEASE_RUNTIME`.
- **Implementation Steps**:
  1. Create `open-next.config.ts`, `wrangler.jsonc`, and `cloudflare-env.d.ts`, and update `.gitignore` + `.env.example`.
  2. Update `next.config.ts` so both Electron standalone and OpenNext Cloudflare builds succeed cleanly without bundling `better-sqlite3` into Cloudflare Workers.
  3. Run full verification suite:
     - `npx tsc --noEmit`
     - `npm run lint`
     - `npm run build` (verifies Electron standalone output)
     - `npm run cf:build` (verifies OpenNext Cloudflare Worker bundle)
     - Smoke test both SQLite mode (Electron-simulated env) and Web/Neon-unconfigured mode (asserting `needsDatabaseSetup: true`, `runtime: 'web'`, `sqlite` rejected with `400`).
- **Anti-Patterns to Avoid**:
  - Do NOT invoke `initOpenNextCloudflareForDev()` unconditionally during `electron-dev` (could interfere with Electron's local Node server startup).
  - Do NOT commit real Cloudflare KV namespace IDs or real Neon connection strings into `wrangler.jsonc` or `.env.example`.
- **Verification Strategy**:
  - All 4 build/check commands (`tsc`, `lint`, `next build`, `cf:build`) pass with exit code 0.
  - All 11 Acceptance Criteria (AC-01 through AC-11) verified and recorded in `status.md`.
