# Review Stages: Dual Database (SQLite + Neon) & OpenNext Cloudflare

- **Feature**: `001-dual-database-neon-sqlite-opennext`
- **Workflow**: Aligned with `/review-task` and `/implement-task`
- **Final Deliverable**: `audit.md` (produced at Review Stage R4)

Each review stage acts as a hard quality gate between implementation phases. No phase proceeds past a review gate while any **Critical** or **High** finding remains unresolved.

---

## Review Stage R1 — Data, Security & Driver Foundation Gate (After Phases 1 & 2)

**Scope**: `package.json`, `db/crypto.ts`, `db/connectionString.ts`, `db/config.ts`, `db/types.ts`, `db/sql-utils.ts`, `db/drivers/sqlite.ts`, `db/drivers/neon.ts`, `db/index.ts`.

### Mechanical Checks
- [ ] `npx tsc --noEmit` exits `0`.
- [ ] Crypto unit tests pass: AES-256-GCM round-trip, unique IV per call, invalid/tampered payload rejection.
- [ ] Connection string unit tests pass: `psql '...'` strip, invalid URI rejection, SSL warning, `****` masking, Postgres error code classification.
- [ ] SQL utils unit tests pass: `?` → `$N` conversion preserves `?` inside single-quoted literals and comments; boolean params normalized to `0`/`1`.
- [ ] Neon coercion check: Postgres `BIGINT` / `NUMERIC` strings convert cleanly to JS numbers (`new Date(ms)` valid).
- [ ] SQLite parity smoke test: local SQLite initialization, 13 tables, indexes, and basic CRUD/transactions pass without regression.

### Spec & Security Audit
- [ ] **ADR-002**: Neon uses stateless HTTP (`neon()`) for standard queries and per-call ephemeral `Pool` (closed in `finally`) for `withTransaction()` — zero global WebSocket pools.
- [ ] **ADR-003**: Postgres schema uses `BIGINT` for millisecond timestamps and `SMALLINT` (`0`/`1`) for boolean flags.
- [ ] **ADR-004 / FR-12**: Cloudflare KV `put(key, value)` passes **no** `expiration` or `expirationTtl`.
- [ ] **ADR-005 / FR-07**: No plaintext Neon connection strings are logged or persisted unencrypted.
- [ ] **ADR-007 / FR-24**: `better-sqlite3` is isolated inside `db/drivers/sqlite.ts` and never statically imported into shared/Cloudflare modules.

---

## Review Stage R2 — SQL Dialect & API Parity Gate (After Phase 3)

**Scope**: All `app/api/**` and `app/lib/**` routes and helpers.

### Mechanical Checks
- [ ] `npx tsc --noEmit` exits `0`.
- [ ] `npm run lint` exits `0` with no new warnings or errors.
- [ ] Static grep across `app/api/` and `app/lib/` returns **0 matches** for `db.prepare`, `db.transaction`, `COLLATE NOCASE`, and `INSERT OR IGNORE`.

### Spec & Security Audit
- [ ] **FR-08**: `GET /api/check-setup` handles `DatabaseNotConfiguredError` and unreachable DB gracefully without unhandled 500 crashes.
- [ ] **FR-18**: All `COUNT(*)` / `SUM(*)` checks coerce numeric values via `Number(...)` and quote camelCase aliases where needed.
- [ ] **FR-21**: `/api/database/restore` returns `{ managedBy: 'neon', backups: [] }` on `GET` and HTTP `400` on `POST` when Neon is active.
- [ ] **FR-23**: Auth cookies derive `secure` from request protocol (`true` on HTTPS, `false` on local HTTP/Electron).

---

## Review Stage R3 — UI Flows, Access Control & Electron IPC Gate (After Phases 4 & 5)

**Scope**: `app/api/database/test/route.ts`, `app/api/database/config/route.ts`, `app/components/ui/NeonConnectionInput.tsx`, `app/components/DatabaseSetup.tsx`, `app/components/App.tsx`, `app/components/GymSettings.tsx`, `app/components/DatabaseRestore.tsx`, `electron/main.js`, `electron/preload.js`.

### Mechanical Checks
- [ ] `npx tsc --noEmit` exits `0`.
- [ ] `npm run lint` exits `0` with no new warnings or errors.
- [ ] API security & runtime contract tests:
  - Web runtime rejects `provider: 'sqlite'` with HTTP `400` (`FR-03`).
  - Once configured, unauthenticated `POST /api/database/config` and `POST /api/database/test` return HTTP `401` (`FR-13`).
  - `GET /api/database/config` returns masked URI only (`FR-07`).

### Spec & UX Audit
- [ ] **FR-01–FR-04**: Electron exposes both SQLite & Neon; Web defaults to Neon with no SQLite option; `preload.js` exposes `isElectron` and `notifyDatabaseModeChanged`.
- [ ] **FR-05–FR-06**: `NeonConnectionInput` handles show/hide, `psql '...'` strip, client validation, live Test Connection (with cold-start copy), and never overwrites valid config on failed test.
- [ ] **FR-09–FR-11**: Dedicated first-run `<DatabaseSetup />` gate routes cleanly to `<WelcomeSetup />` (0 users) or `<SignInForm />` (>=1 users), and legacy Electron `gym_ease.db` auto-migrates without blocking.
- [ ] **FR-14–FR-15**: Owner Settings DB panel supports switching/updating with explicit no-migration confirmation dialog, env-lock badge when `DATABASE_URL` is set, and clean sign-out on switch.
- [ ] **FR-20–FR-21**: Electron 30-min auto-backup disabled in Neon mode and toggled via IPC; `DatabaseRestore` renders "Backups Managed by Neon".
- [ ] Light & dark mode contrast verified on all new UI components (`obsidian-*` / `industrial-*` semantic tokens).

---

## Review Stage R4 — Final `/review-task` Pre-Merge Audit (After Phase 6)

**Scope**: Full feature surface including OpenNext Cloudflare scaffolding (`open-next.config.ts`, `wrangler.jsonc`, `cloudflare-env.d.ts`, `next.config.ts`, `package.json`, `.env.example`, `.gitignore`).

### Mechanical Checks
- [ ] `npx tsc --noEmit` exits `0`.
- [ ] `npm run lint` exits `0`.
- [ ] `npm run build` (Electron standalone build) exits `0`.
- [ ] `npm run cf:build` (`opennextjs-cloudflare build`) exits `0` with zero `better-sqlite3` bundling errors.
- [ ] Live end-to-end smoke checks pass for both **Electron/SQLite** and **Web/Neon-unconfigured** runtime flows.

### Audit Artifact (`audit.md`)
- [ ] Complete FR-01..FR-24 compliance matrix.
- [ ] Complete Edge Case #1–#11 audit table.
- [ ] Complete AC-01..AC-11 verification table.
- [ ] Findings classified by severity (`Critical` / `High` / `Medium` / `Low`) with explicit verdict (**PASS** / **PASS WITH NOTES** / **FAIL**).
- [ ] `status.md` updated with all phases and acceptance criteria verified.
