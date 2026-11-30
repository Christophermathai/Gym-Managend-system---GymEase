# Audit Report: Dual Database (SQLite + Neon) & OpenNext Cloudflare Compatibility

- **Feature**: `001-dual-database-neon-sqlite-opennext`
- **Audit Gate**: Review Stage R4 (`/review-task`)
- **Date**: 2026-11-29
- **Verdict**: **PASS WITH NOTES**
  *(All local mechanical builds — `tsc`, `lint`, `npm run build`, `npm run cf:build` — unit suites, and live standalone API E2E checks for Web/Electron/SQLite/Auth-Lock/Legacy-Migration passed. Live remote Neon PostgreSQL E2E against a real provisioned cloud endpoint was not executed because no live `DATABASE_URL` secret was present in this local workspace; Neon driver SQL translation, ephemeral transaction `Pool`, OID `20`/`1700` numeric coercion, URI validation/masking, and Postgres error classification are all verified by unit assertions and compilation.)*

---

## 1. Mechanical Check Results

| Check | Command / Scope | Outcome | Notes |
|---|---|---|---|
| TypeScript Typecheck | `npx tsc --noEmit` | **PASS** (exit `0`) | Zero type errors across `app/`, `db/`, and OpenNext scaffolding |
| ESLint | `npm run lint` | **PASS** (exit `0`) | Zero errors; zero new warnings |
| SQL Dialect Grep | `db\.prepare\|db\.transaction\|COLLATE NOCASE\|INSERT OR IGNORE` in `app/api`, `app/lib` | **PASS** (`0` hits) | All routes normalized to unified async adapter |
| R1 Foundation Unit Suite | AES-256-GCM crypto, URI normalization/masking/errors, `?`→`$N`, BIGINT coercion, SQLite tx/rollback, legacy config | **PASS** | `REVIEW STAGE R1 VERIFICATION PASSED` |
| Next.js Standalone Build | `npm run build` | **PASS** (exit `0`) | `30/30` static & API routes built for Electron standalone |
| Live Standalone E2E Smoke Suite | Web unconfigured, Web `DATABASE_URL` env-locked, Electron fresh SQLite, `/api/init`, `/api/auth/sign-in`, `/api/members` tx, `/api/auth/sign-out`, FR-13 `401` lock, FR-11 legacy `.db` migration | **PASS** (exit `0`) | `ALL LIVE STANDALONE SMOKE CHECKS PASSED` |
| OpenNext Cloudflare Build | `npm run cf:build` | **PASS** (exit `0`) | Produced `.open-next/worker.js` with zero `better-sqlite3` bundling failures |

---

## 2. Functional Requirements Compliance (`FR-01` – `FR-24`)

| ID | Requirement | Status | Implementation Evidence |
|---|---|---|---|
| FR-01 | Server-authoritative runtime detection (`GYMEASE_RUNTIME=electron` vs `'web'`) | **PASS** | `db/config.ts#getRuntimeMode`, `electron/main.js` env injection |
| FR-02 | Both `'sqlite'` and `'neon'` selectable in Electron | **PASS** | `app/components/DatabaseSetup.tsx`, `app/components/GymSettings.tsx`, `app/api/database/config/route.ts` |
| FR-03 | Web enforces `'neon'` only; `'sqlite'` returns `400` | **PASS** | Verified live in smoke test (`POST /api/database/config` → `400`) & `DatabaseSetup.tsx` |
| FR-04 | `electron/preload.js` exposes `isElectron` & `notifyDatabaseModeChanged` | **PASS** | `electron/preload.js`, `electron/main.js` IPC listener |
| FR-05 | Neon connection input (show/hide, `psql '...'` strip, format validation, live test, errors) | **PASS** | `app/components/ui/NeonConnectionInput.tsx`, `db/connectionString.ts`, `app/api/database/test/route.ts` |
| FR-06 | Saving Neon runs live test + idempotent schema init before persisting | **PASS** | `app/api/database/config/route.ts` calls `testNeonConnection` + `ensureNeonSchema` prior to `saveDatabaseConfig` |
| FR-07 | Plaintext Neon URIs never returned in GET APIs or stored unencrypted | **PASS** | Verified encrypted `db-config.json` in R1 and masked `GET /api/database/config` in smoke tests |
| FR-08 | `GET /api/check-setup` returns `{ runtime, needsDatabaseSetup, provider, needsSetup, configError }` | **PASS** | `app/api/check-setup/route.ts` |
| FR-09 | Dedicated `<DatabaseSetup />` gate rendered before `<WelcomeSetup />` / `<SignInForm />` | **PASS** | `app/components/App.tsx` |
| FR-10 | Post-setup routes cleanly to `<WelcomeSetup />` (`0` users) or `<SignInForm />` (`>=1` users) | **PASS** | `App.tsx#checkSetup` re-check after `<DatabaseSetup onComplete />` |
| FR-11 | Legacy Electron `gym_ease.db` auto-detected and migrated into `db-config.json` | **PASS** | Verified live in R1 & Standalone Smoke Test #4 |
| FR-12 | Config resolution: `DATABASE_URL` → Cloudflare KV (`GYMEASE_CONFIG`, no TTL) → file / Electron `userData` | **PASS** | `db/config.ts` calls `kv.put(KV_CONFIG_KEY, ...)` with zero `expiration`/`expirationTtl` |
| FR-13 | Auth lock (`401`/`403`) once configured; Web never allows unauthenticated overwrite on DB outage | **PASS** | Verified `401` on `/api/database/config` & `/api/database/test` in smoke tests; `DatabaseSetup.tsx` recovery-only mode in Web |
| FR-14 | Owner Settings Database Configuration card (provider, source, masked URI, env-lock badge, Electron toggle) | **PASS** | `app/components/GymSettings.tsx` |
| FR-15 | DB switch confirmation (no auto-migration warning), closes singleton, signs out, reloads | **PASS** | `GymSettings.tsx` `<ConfirmDialog />` + `await closeDatabase()` + cookie delete + `signOut()` |
| FR-16 | All 13 tables, constraints, indexes & default settings idempotent on SQLite & Neon | **PASS** | `db/drivers/sqlite.ts`, `db/drivers/neon.ts#POSTGRES_SCHEMA_STATEMENTS` |
| FR-17 | Postgres schema maps ms timestamps to `BIGINT`, flags to `SMALLINT`, money to `DOUBLE PRECISION` | **PASS** | `db/drivers/neon.ts` |
| FR-18 | All API routes use unified adapter (`runAsync`, `getAsync`, `allAsync`, `withTransaction`) | **PASS** | Zero `db.prepare`/`db.transaction`/`COLLATE NOCASE`/`INSERT OR IGNORE` hits |
| FR-19 | Neon uses stateless HTTP `neon()` for queries and per-call ephemeral `Pool` (closed in `finally`) for transactions | **PASS** | `db/drivers/neon.ts` |
| FR-20 | Electron 30-min auto-backup skipped in Neon mode and toggled via IPC | **PASS** | `electron/main.js` `readSavedDatabaseProvider()` + `ipcMain.on('database-mode-changed')` |
| FR-21 | `DatabaseRestore.tsx` shows "Backups Managed by Neon"; `/api/database/restore` rejects `400` in Neon mode | **PASS** | `app/components/DatabaseRestore.tsx`, `app/api/database/restore/route.ts` |
| FR-22 | OpenNext Cloudflare scaffolding (`open-next.config.ts`, `wrangler.jsonc`, `cloudflare-env.d.ts`, `cf:*` scripts) | **PASS** | `npm run cf:build` succeeded |
| FR-23 | Auth cookies set `secure` dynamically from request protocol | **PASS** | `app/lib/api-utils.ts#isSecureRequest` used in `sign-in` and `current-user` |
| FR-24 | `better-sqlite3` isolated from Cloudflare bundle; Electron standalone build preserved | **PASS** | `npm run build` and `npm run cf:build` both passed cleanly |

---

## 3. Edge Cases & Acceptance Criteria Coverage

- **Edge Cases #1–#11**: Addressed across `db/connectionString.ts` (`psql '...'` strip, credential redaction), `db/config.ts` (FR-11 legacy Electron migration, permanent `kv.put` without TTL, `ConfigStorageUnavailableError` `503`), `db/sql-utils.ts` (`BIGINT` OID `20` coercion so `new Date(ms)` never yields `Invalid Date`), `DatabaseSetup.tsx` (cold-start loading text, Web recovery-only screen), and `api/database/config/route.ts` (cookie invalidation on DB switch).
- **Acceptance Criteria `AC-01` – `AC-11`**:
  - `AC-01`, `AC-02`, `AC-03`, `AC-04`, `AC-05`, `AC-07`, `AC-09` (code & auth lock), `AC-11`: **Verified via unit & live standalone integration checks + builds**.
  - `AC-06` (real Cloudflare KV persistence across browsers), `AC-08` (live remote Neon query parity), `AC-10` (Electron window/tray IPC live test): Code-verified; runtime smoke verification pending live Neon connection string & Cloudflare Wrangler deployment.

---

## 4. Findings by Severity

### Fixed During Verification
1. **[High — Fixed]** `getDynamicRequire()` using `(0, eval)('require')` failed inside Next.js standalone Webpack chunks (`require is not defined`), and `const { createRequire } = await import('module')` failed under Webpack CJS namespace interop (`h is not a function`).
   - **Resolution**: Replaced with standard `await import('fs')` in `db/config.ts` and `moduleNs.createRequire || moduleNs.default?.createRequire || process.getBuiltinModule?.('module')?.createRequire` inside `db/drivers/sqlite.ts` and `db/drivers/neon.ts`. Verified via full rebuild and `ALL LIVE STANDALONE SMOKE CHECKS PASSED`.

### Informational / Low Notes
1. **[Low — Note]** Pre-existing `@typescript-eslint/no-explicit-any` and `react-hooks/exhaustive-deps` warnings remain in unrelated legacy API/component files (0 errors, 0 new warnings introduced).
2. **[Low — Note]** OpenNext printed its standard Windows advisory (`compatibility_date: 2024-12-30` and WSL recommendation for production deploys); `.open-next/worker.js` compiled cleanly on Windows with exit code `0`.

---

## 5. Next Steps for User
1. Set your Neon PostgreSQL secret on Cloudflare (`npx wrangler secret put DATABASE_URL`) **or** create and bind the `GYMEASE_CONFIG` KV namespace ID in `wrangler.jsonc` before running `npm run cf:deploy`.
2. Verify `npm run electron-dev` in the Windows desktop window with both **Local SQLite** and a real **Neon PostgreSQL** connection string.
