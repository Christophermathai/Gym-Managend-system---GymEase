# Feature Specification: Dual Database Support (Local SQLite & Neon PostgreSQL) + OpenNext Cloudflare Compatibility

- **Feature ID**: `001-dual-database-neon-sqlite-opennext`
- **Status**: Approved
- **Date**: 2026-11-29
- **Owner**: GymEase Core Engineering

---

## 1. Overview

GymEase currently runs exclusively against a local SQLite 3 database (`better-sqlite3`). To support both offline desktop gyms (Windows Electron app) and cloud-hosted per-gym deployments (web browsers hosted on Cloudflare Workers via OpenNext), GymEase must support two database providers:

1. **Local SQLite (`better-sqlite3`)** — available **only** when running inside the Electron desktop application.
2. **Neon PostgreSQL (`@neondatabase/serverless`)** — available in **both** Electron (optional cloud sync) and hosted/browser deployments (mandatory default).

On first startup (before Welcome Setup or Sign-In), when no database is configured yet, the application presents a dedicated **Database Setup** gate:
- In **Electron**, the user chooses between **Local SQLite** and **Neon PostgreSQL**. Choosing Neon reveals a Neon connection string input handler with validation and live connection testing.
- In **Hosted / Browser** mode, the application defaults directly to **Neon PostgreSQL** (never presenting SQLite) and displays the Neon connection string input handler unless a server-level `DATABASE_URL` secret/environment variable is already configured.

In hosted/Cloudflare deployments (one independent deployment per gym owner), any connection string entered through the Database Setup gate is encrypted (AES-256-GCM) and persisted permanently in **Cloudflare Workers KV** — written **without** any `expiration` or `expirationTtl` parameter so it never expires — with a local encrypted file fallback in local web dev. That way every browser, trainer, and mobile device accessing that gym's hosted URL shares the same Neon database.

---

## 2. What Exists Today

- **Database Layer (`db/index.ts`)**:
  - Singleton `better-sqlite3` connection opening `process.env.DB_PATH || path.join(process.cwd(), 'gym_ease.db')`.
  - Exports `getDatabase()`, `closeDatabase()`, `getDatabasePath()`, `runAsync()`, `getAsync()`, `allAsync()`.
  - Auto-creates 13 SQLite tables (`users`, `user_profiles`, `fee_plans`, `members`, `subscriptions`, `payments`, `expenses`, `utilities`, `staff`, `leads`, `audit_log`, `gym_settings`, `invalidated_tokens`), indexes, and legacy SQLite `PRAGMA table_info` migrations.
- **Direct SQLite API Calls & Dialect Couplings**:
  - `app/api/check-setup/route.ts` and `app/api/init/route.ts` call `db.prepare(...).get()` directly.
  - `app/api/members/bulk-import/route.ts` calls `db.prepare(...).get()` directly.
  - `app/api/members/route.ts` uses synchronous `db.transaction(() => { db.prepare(...).run(...); })`.
  - `app/api/auth/sign-in/route.ts` uses SQLite-specific `COLLATE NOCASE`.
  - `app/api/auth/sign-out/route.ts` and `db/index.ts` use SQLite-specific `INSERT OR IGNORE`.
  - All API routes use `?` positional placeholders, `1`/`0` integer comparisons for boolean flags (`is_active`, `is_personal_training`, `is_couple_package`, `show_transaction_id`), and JavaScript `Date.now()` millisecond epoch timestamps stored in `INTEGER` columns.
- **Startup & Auth UI (`app/components/App.tsx`, `app/components/WelcomeSetup.tsx`, `app/components/SignInForm.tsx`)**:
  - `App.tsx` calls `GET /api/check-setup`, which returns `{ needsSetup: boolean }`.
  - If `needsSetup` is `true`, renders `<WelcomeSetup />`; otherwise renders `<SignInForm />` or `<Dashboard />`.
  - Auth cookies in `app/api/auth/sign-in/route.ts` and `app/api/users/current-user/route.ts` hardcode `secure: false`.
- **Electron Lifecycle (`electron/main.js`, `electron/preload.js`)**:
  - `main.js` spawns Next.js with `DB_PATH` inside `app.getPath('userData')` and unconditionally starts a 30-minute SQLite `.db` file auto-backup into `~/Documents/GymEase_Backups`.
  - `preload.js` exposes `window.electronAPI` with update-check IPC helpers only.
  - `app/components/DatabaseRestore.tsx` and `app/api/database/restore/route.ts` read/restore `.db` files from `~/Documents/GymEase_Backups`.
- **Deployment Config (`next.config.ts`, `package.json`)**:
  - Configured with `output: 'standalone'` and `serverExternalPackages: ['better-sqlite3', 'bcryptjs']` for Electron packaging. No `@opennextjs/cloudflare`, `open-next.config.ts`, or `wrangler.jsonc` exists yet.

---

## 3. What Changes

1. **Dependencies & Runtime Isolation**:
   - Add `@neondatabase/serverless` (production dependency) and `@opennextjs/cloudflare` + `wrangler` (dev dependencies for OpenNext Cloudflare builds/deploys).
   - Isolate `better-sqlite3` into a dynamically loaded Node/Electron-only driver module (`db/drivers/sqlite.ts`) so Cloudflare Workers bundles never import or load native SQLite bindings.
2. **Unified Database Abstraction Layer (`db/`)**:
   - Introduce a `DatabaseAdapter` interface supporting both **SQLite** and **Neon PostgreSQL** drivers behind the existing `getDatabase()`, `runAsync()`, `getAsync()`, `allAsync()`, `closeDatabase()`, plus a new async `withTransaction(db, fn)` helper.
   - Translate `?` placeholders to `$1, $2, ...` and run PostgreSQL DDL (`BIGINT` for millisecond timestamps, `SMALLINT` for `0`/`1` flags, `DOUBLE PRECISION` for amounts, `TIMESTAMPTZ` for `created_at`/`updated_at`, `ON CONFLICT DO NOTHING` for idempotent inserts).
   - Remove all direct `db.prepare(...)` / synchronous `db.transaction(...)` calls in API routes and normalize SQLite-only syntax (`COLLATE NOCASE` -> `LOWER(...)`, `INSERT OR IGNORE` -> portable helper/syntax).
3. **Runtime Detection & Persistent Database Configuration (`db/config.ts`)**:
   - Detect runtime authoritatively on the server (`GYMEASE_RUNTIME=electron` injected by `electron/main.js`; otherwise `web`).
   - Persist database config encrypted at rest (Web Crypto AES-256-GCM keyed via `CONFIG_ENCRYPTION_KEY || JWT_SECRET`):
     - **Electron**: `db-config.json` in `app.getPath('userData')` (passed via `GYMEASE_CONFIG_DIR`).
     - **Hosted / Cloudflare (OpenNext)**: Priority `process.env.DATABASE_URL` (Worker Secret/env) -> Cloudflare KV binding `GYMEASE_CONFIG` -> local `.gymease-db.json` (in local web dev).
4. **First-Run Database Setup Gate & Owner Settings Switching**:
   - New API endpoints: `GET /api/database/config`, `POST /api/database/test`, `POST /api/database/config`.
   - Extend `GET /api/check-setup` to report `{ runtime, needsDatabaseSetup, provider, needsSetup, configError }`.
   - Add `<DatabaseSetup />` gate component in `App.tsx` (rendered before `<WelcomeSetup />` and `<SignInForm />` whenever `needsDatabaseSetup === true`).
   - Add **Database Configuration** section in `GymSettings.tsx` (Owner-only) to view active provider/masked host and switch DB mode (Electron) or update the Neon connection string after setup.
5. **Neon-Aware Backups & Electron Integration**:
   - Update `electron/main.js` and `electron/preload.js` so 30-minute local `.db` auto-backup runs **only** when `provider === 'sqlite'` and toggles dynamically via IPC when switched in Settings.
   - Update `DatabaseRestore.tsx` and `/api/database/restore` to display a clear **"Managed by Neon"** status when Neon is active and reject local `.db` file restore attempts in Neon mode.
6. **OpenNext Cloudflare Scaffolding**:
   - Add `open-next.config.ts`, `wrangler.jsonc` (with `nodejs_compat`, `ASSETS`, and `GYMEASE_CONFIG` KV binding), Cloudflare env type definitions, `cf:build` / `cf:preview` / `cf:deploy` npm scripts, and HTTPS-aware auth cookies (`secure` derived from request protocol).

---

## 4. Functional Requirements

### Runtime Detection & Provider Enforcement
- **FR-01**: The server MUST determine execution runtime authoritatively via `process.env.GYMEASE_RUNTIME === 'electron'` (set by `electron/main.js` when spawning Next.js) and default to `'web'` in all non-Electron environments.
- **FR-02**: In `'electron'` runtime, both `'sqlite'` and `'neon'` database providers MUST be selectable.
- **FR-03**: In `'web'` runtime, `'neon'` MUST be the only allowed provider; any request attempting to select `'sqlite'` MUST be rejected with HTTP `400`.
- **FR-04**: `electron/preload.js` MUST expose `isElectron: true` and `notifyDatabaseModeChanged(provider)` on `window.electronAPI`.

### Neon Connection String Input Handler & Validation
- **FR-05**: Whenever Neon is selected (either chosen in Electron or defaulted in Web), the UI MUST provide a dedicated Neon Connection String input handler supporting:
  - Masked password-style display with a Show/Hide toggle (reusing `PasswordInput` conventions).
  - Automatic whitespace trimming and pasting of full `postgresql://...` or `postgres://...` URIs (including optional `psql '...'` wrapper stripping if pasted directly from the Neon Console).
  - Client- and server-side URI format validation (scheme `postgres://` or `postgresql://`, non-empty host, database name, credentials, and SSL parameter validation/auto-warning if missing `sslmode=require` on `*.neon.tech`).
  - A **"Test Connection"** action (`POST /api/database/test`) that connects to Neon, runs `SELECT 1`, verifies connectivity/authentication, and returns clear, actionable error messages (invalid credentials, unreachable host, TLS/SSL error, malformed URI, non-existent database).
- **FR-06**: Saving a Neon configuration (`POST /api/database/config`) MUST perform a live connection test and idempotent schema initialization before persisting the configuration. If the test fails, the previous configuration MUST remain unchanged.
- **FR-07**: Plaintext Neon connection strings MUST NEVER be returned by any `GET` API endpoint or rendered back from storage; `GET /api/database/config` MUST return only a masked representation (e.g., `postgresql://user:****@ep-example.us-east-2.aws.neon.tech/neondb`).

### Startup Flow & Dedicated First-Run Gate
- **FR-08**: `GET /api/check-setup` MUST inspect database configuration before querying `users` and return `{ runtime, needsDatabaseSetup, provider, needsSetup, configError }`.
- **FR-09**: When `needsDatabaseSetup === true`, `App.tsx` MUST render the dedicated `<DatabaseSetup />` gate before `<WelcomeSetup />` or `<SignInForm />`:
  - In **Electron**, `<DatabaseSetup />` presents two clear selectable cards: **Local Database (SQLite)** and **Cloud Database (Neon PostgreSQL)**. Selecting SQLite requires no connection string; selecting Neon expands the Neon connection string input handler.
  - In **Web**, `<DatabaseSetup />` defaults directly to **Neon PostgreSQL** without showing the SQLite option and displays the Neon connection string input handler.
- **FR-10**: After completing `<DatabaseSetup />`, `App.tsx` MUST re-run `/api/check-setup`:
  - If the connected database has `0` users, navigate to `<WelcomeSetup />`.
  - If the connected database already has `>= 1` users (e.g., connecting a new device or fresh Electron install to an existing gym's Neon database), skip `<WelcomeSetup />` and proceed directly to `<SignInForm />`.
- **FR-11**: **Existing Electron Upgrade Compatibility**: When running in `'electron'` runtime with no saved `db-config.json`, if a non-empty legacy `gym_ease.db` file already exists at `DB_PATH`, the server MUST automatically treat it as configured (`provider: 'sqlite'`) and persist `db-config.json` so existing desktop installations are not interrupted by the first-run gate.

### Configuration Persistence & Security
- **FR-12**: Configuration resolution order MUST be:
  - In **Web**: (1) `process.env.DATABASE_URL` (Cloudflare Worker Secret / env var — read-only from UI, skips first-run gate), (2) Cloudflare Workers KV namespace `GYMEASE_CONFIG` (encrypted AES-256-GCM, written via `put(key, value)` with **no** `expiration` or `expirationTtl` so entries are stored permanently and never auto-expire), (3) local `.gymease-db.json` file (encrypted AES-256-GCM, for local Node/dev web server when KV is unavailable).
  - In **Electron**: `db-config.json` inside `GYMEASE_CONFIG_DIR` (`app.getPath('userData')`), with Neon connection strings encrypted using Web Crypto AES-256-GCM.
- **FR-13**: **Authorization Gate**:
  - `POST /api/database/config` and `POST /api/database/test` are accessible without a session **only** while the system is unconfigured (`!isConfigured`).
  - Once a database configuration is persisted (`isConfigured === true`), both endpoints MUST require an authenticated `'owner'` role (`401`/`403` otherwise), preventing unauthenticated visitors on a hosted URL from overwriting or probing the database configuration.
  - Exception for Electron physical-machine recovery only: if `runtime === 'electron'` AND the persisted Neon database is unreachable (`configError`), Electron allows re-entering Database Setup locally to recover. In `'web'` runtime, an unreachable configured database MUST NOT allow unauthenticated reconfiguration; it shows a retry/admin recovery notice instead.

### Post-Setup Database Switching (Owner Settings)
- **FR-14**: Authenticated Owners MUST have a **Database Configuration** section in `GymSettings.tsx` displaying:
  - Active provider (`Local SQLite` or `Neon PostgreSQL`), configuration source (`Environment Secret`, `Cloudflare KV`, `Local Config`), and masked host/database (when Neon).
  - Ability to test and update the Neon connection string (unless locked by `DATABASE_URL` env/secret, in which case display a clear read-only `"Managed via Environment Variable"` badge).
  - In Electron only, ability to switch between `Local SQLite` and `Neon PostgreSQL`.
- **FR-15**: Switching database mode or Neon connection string from Settings MUST require explicit confirmation informing the owner that existing data is **not** automatically migrated between databases, close/reset the active DB connection singleton, clear the current auth session (signing out cleanly), and reload the app against the target database.

### Unified Database Engine & Schema Parity
- **FR-16**: All 13 tables, constraints, indexes, and default `gym_settings` row (`id = 1`) MUST initialize idempotently on both SQLite and Neon PostgreSQL upon first connection.
- **FR-17**: PostgreSQL schema MUST map SQLite types losslessly for existing application logic:
  - Millisecond timestamps (`admission_date`, `start_date`, `end_date`, `payment_date`, `expense_date`, `bill_date`, `joining_date`, `follow_up_date`, `timestamp`) -> `BIGINT`.
  - Boolean/flag columns (`is_active`, `is_personal_training`, `is_couple_package`, `show_transaction_id`) -> `SMALLINT` (`0`/`1`).
  - Monetary amounts (`monthly_fee`, `admission_fee`, `registration_fee`, `security_deposit`, `amount`, `amount_due`, `balance`, `salary`) -> `DOUBLE PRECISION`.
  - Timestamps (`created_at`, `updated_at`) -> `TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP`.
- **FR-18**: All API routes MUST use the unified adapter (`runAsync`, `getAsync`, `allAsync`, `withTransaction`) with zero direct `db.prepare(...)` or synchronous `db.transaction(...)` calls, and all queries MUST execute identically on SQLite and Neon (case-insensitive email lookup via `LOWER(email) = LOWER(?)`, idempotent token invalidation via `ON CONFLICT DO NOTHING`, numeric coercion on `COUNT(*)` / `SUM(*)` results).
- **FR-19**: Neon driver MUST use `@neondatabase/serverless` HTTP (`neon()`) for standard queries and per-call ephemeral WebSocket `Pool` (opened and closed within `withTransaction`) for multi-statement transactions, avoiding global cross-request WebSocket handles incompatible with Cloudflare Workers.

### Backups & Electron Integration
- **FR-20**: When Neon is the active provider in Electron, `electron/main.js` MUST NOT run the 30-minute local `.db` auto-backup timer. Switching back to SQLite in Settings MUST re-enable the auto-backup timer via IPC.
- **FR-21**: When Neon is active, `DatabaseRestore.tsx` MUST display a **"Backups Managed by Neon"** informational state (referencing Neon's point-in-time restore/branching) instead of local `.db` restore controls, and `/api/database/restore` MUST return HTTP `400` (`Local file restore is only available when using Local SQLite`) if called in Neon mode.

### OpenNext Cloudflare Compatibility
- **FR-22**: The repository MUST include OpenNext Cloudflare scaffolding: `open-next.config.ts`, `wrangler.jsonc` (configured with `nodejs_compat`, `ASSETS`, and `GYMEASE_CONFIG` KV binding placeholder), Cloudflare ambient types, and `cf:build` / `cf:preview` / `cf:deploy` scripts in `package.json`.
- **FR-23**: Auth cookies (`token`) MUST set `secure: true` on HTTPS requests (Cloudflare Workers / production web) and `secure: false` on local HTTP (`http://localhost:3000` / Electron `127.0.0.1`).
- **FR-24**: `better-sqlite3` MUST remain strictly excluded from Cloudflare Workers runtime code paths and Electron packaging (`npm run build` and `npm run electron-build`) MUST continue to work without regression.

---

## 5. Edge Cases

1. **Pasting Neon `psql` CLI snippet**: Users often copy `psql 'postgresql://user:pass@host/db?sslmode=require'` from the Neon dashboard. The input handler strips leading `psql ` and surrounding single/double quotes automatically before validating.
2. **Existing Electron user upgrading**: Already has `userData/gym_ease.db` without `db-config.json`. Auto-detected as `sqlite` (FR-11) — zero disruption.
3. **Connecting to a pre-populated Neon DB**: Fresh Electron install or new Cloudflare Worker connects to a Neon DB that already has an owner & members. `/api/check-setup` sees `users > 0`, skips `<WelcomeSetup />`, and shows `<SignInForm />`.
4. **Neon cold start / wake-up latency**: Neon free/scale-to-zero computes can take 2–5 seconds to wake on first connection. The "Test Connection" and "Save & Continue" buttons MUST show a clear `"Connecting to Neon (may take a few seconds if waking up)..."` loading state with a reasonable timeout (15s).
5. **Cloudflare Worker deployed without `DATABASE_URL` AND without `GYMEASE_CONFIG` KV bound**: Attempting to save a Neon connection string in the Database Setup UI MUST return a clear, actionable `503` error telling the deployer to either set the `DATABASE_URL` secret or bind the `GYMEASE_CONFIG` KV namespace in `wrangler.jsonc`.
6. **Hosted Neon DB temporarily unreachable after setup**: Must NOT drop into an unauthenticated config-overwrite screen (FR-13). Displays a retry screen with a clear connection error; in Electron only, allows local reconfiguration.
7. **Postgres numeric string returns**: `COUNT(*)` and `BIGINT` columns (such as epoch timestamps `admission_date`, `end_date`, `payment_date`) are returned as strings by `pg`/`@neondatabase/serverless`. The Neon driver MUST normalize `BIGINT` (OID 20) and `NUMERIC` (OID 1700) values to JavaScript `number` (safe up to `Number.MAX_SAFE_INTEGER`, covering epoch ms through year 287,396) so `new Date(row.end_date)` and arithmetic across all routes work identically to SQLite!
8. **Empty/whitespace connection string or wrong password**: Returns a clear `400`/`422` validation or authentication failure without crashing the server or overwriting existing config.
9. **Switching DB while authenticated**: Clears the HttpOnly auth cookie (invalidating session locally) so a JWT from SQLite cannot accidentally reference a non-existent `userId` in Neon (or vice versa).
10. **Windows Electron standalone bundling**: `@neondatabase/serverless` must be resolvable inside `.next/standalone` (pure JS, bundled/traced automatically by Next.js standalone output, unlike native `better-sqlite3`).
11. **Cloudflare KV durability vs. edge read cache**: Cloudflare Workers KV keys persisted without `expiration`/`expirationTtl` **never expire** (permanent storage). Note that KV's edge read cache is eventually consistent (up to ~60s propagation across distant edge PoPs when overwriting an existing key), so Settings should inform the owner if they immediately update an existing Neon connection string on Cloudflare.

---

## 6. Out of Scope

- Automated bidirectional data migration or sync between Local SQLite and Neon PostgreSQL (users connect to the target database as-is in v1).
- Multi-tenant SaaS architecture (this application is strictly single-gym per independent Cloudflare/Electron deployment, never a shared multi-tenant SaaS).

- Neon logical `pg_dump` / SQL restore UI inside the app (Neon's own Console handles backups/PITR).
- Supporting arbitrary non-PostgreSQL databases (MySQL, Turso, MongoDB) or Cloudflare D1 as the primary gym data store.
- Automating Cloudflare account provisioning or Wrangler authentication in CI/CD.

---

## 7. Dependencies

- **New Production Dependency**: `@neondatabase/serverless`
- **Optional/Conditional Node WebSocket Polyfill**: `ws` + `@types/ws` (only if running transactions on Node < 22; Node 22+ and Cloudflare Workers have native global `WebSocket`, though bundling `ws` as a fallback for Node 20 LTS per `AGENTS.md` is recommended).
- **New Dev Dependencies**: `@opennextjs/cloudflare`, `wrangler`
- **Environment / Bindings**:
  - `JWT_SECRET` (already required; also derives AES-256-GCM config encryption key unless `CONFIG_ENCRYPTION_KEY` is provided).
  - Optional `DATABASE_URL` (Worker Secret / env var for zero-prompt hosted deployments).
  - Optional `GYMEASE_CONFIG` (Cloudflare KV namespace binding for UI-configured hosted deployments).
  - `GYMEASE_RUNTIME=electron` & `GYMEASE_CONFIG_DIR` (automatically set by `electron/main.js`).

---

## 8. Acceptance Criteria

- **AC-01 (Electron First-Run Choice)**: Launching a fresh Electron instance (no `db-config.json`, no existing `gym_ease.db`) displays the `<DatabaseSetup />` gate offering **Local SQLite** and **Neon PostgreSQL**.
- **AC-02 (Electron Local SQLite Flow)**: Selecting **Local SQLite** in Electron saves encrypted/local config, initializes `gym_ease.db`, starts the 30-min auto-backup, and advances to `<WelcomeSetup />`.
- **AC-03 (Electron Upgrade Compatibility)**: Launching Electron with an existing populated `gym_ease.db` and no `db-config.json` skips `<DatabaseSetup />` and goes directly to `<SignInForm />`.
- **AC-04 (Browser/Hosted Default to Neon)**: Opening the app in a web browser (non-Electron, no `DATABASE_URL` set) displays `<DatabaseSetup />` defaulted to **Neon PostgreSQL** with **no SQLite option**, and `POST /api/database/config` with `provider: 'sqlite'` returns HTTP `400`.
- **AC-05 (Neon Connection String Handler)**: The Neon input supports show/hide toggle, strips `psql '...'` wrappers, rejects invalid URIs before hitting the network, runs a live **Test Connection**, and displays actionable errors on wrong password / bad host / SSL errors.
- **AC-06 (Shared Hosted Persistence)**: After configuring Neon via `<DatabaseSetup />` in hosted mode (KV or local web config), opening the app in a **different browser / incognito window** does NOT prompt for the connection string again and connects to the same Neon database.
- **AC-07 (Env Secret Override)**: When `DATABASE_URL` is set in the hosted environment, `<DatabaseSetup />` is skipped automatically and Settings displays `"Managed via Environment Variable"`.
- **AC-08 (Full Feature Parity on Neon)**: Core flows (WelcomeSetup/init, Sign-In with mixed-case email, Sign-Out token invalidation, Add Member with Fee Plan transaction, Bulk Import, Record Payment, Expenses, Leads, Staff, Owner/Trainer Dashboards, Reports, Gym Settings) execute cleanly against Neon PostgreSQL with no SQLite syntax or integer-overflow errors.
- **AC-09 (Owner Settings DB Switching)**: An authenticated Owner can update the Neon connection string (and switch between SQLite and Neon in Electron) from Settings, sees a no-migration confirmation dialog, is signed out on switch, and lands cleanly on the target DB's setup/login screen. Unauthenticated callers receive `401` on `POST /api/database/config` once configured.
- **AC-10 (Backup Behavior in Neon Mode)**: When Neon is active, Electron stops local `.db` auto-backups, `DatabaseRestore.tsx` renders the "Managed by Neon" view, and `/api/database/restore` rejects restore requests with `400`.
- **AC-11 (OpenNext Cloudflare Build & Electron Build)**: `npx tsc --noEmit`, `npm run lint`, `npm run build` (Electron standalone), and `npm run cf:build` (`opennextjs-cloudflare build`) all succeed with zero errors and no `better-sqlite3` bundling errors on Cloudflare.

---

## 9. Glossary

- **Electron Runtime (`electron`)**: Desktop execution where `electron/main.js` spawns the local Next.js server with `GYMEASE_RUNTIME=electron` and loads it inside a `BrowserWindow`.
- **Web / Hosted Runtime (`web`)**: Any non-Electron execution (Cloudflare Workers via OpenNext, local `npm run dev` in a browser, or standalone Node web hosting).
- **Neon Connection String**: Standard PostgreSQL connection URI provided by Neon (e.g., `postgresql://<user>:<password>@<endpoint>.neon.tech/<dbname>?sslmode=require`).
- **OpenNext (`@opennextjs/cloudflare`)**: Adapter that compiles a Next.js 15 App Router project into a Cloudflare Worker bundle (`.open-next/worker.js` + `.open-next/assets`).
- **GYMEASE_CONFIG KV**: Cloudflare Workers KV namespace binding used to persist the AES-256-GCM encrypted database configuration across all browsers/devices for a gym's Worker deployment.
