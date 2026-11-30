# Architecture Decisions: Dual Database (SQLite + Neon) & OpenNext Cloudflare

- **Feature**: `001-dual-database-neon-sqlite-opennext`
- **Date**: 2026-11-29

---

## ADR-001: Server-Authoritative Runtime Detection (`GYMEASE_RUNTIME`)
- **Decision**: `electron/main.js` sets `GYMEASE_RUNTIME=electron` in the Next.js server environment. All API routes check `process.env.GYMEASE_RUNTIME === 'electron'` rather than trusting a client header or browser flag.
- **Rationale**: Prevents a web client on a hosted Cloudflare deployment from spoofing Electron mode and requesting `provider: 'sqlite'` (which would fail or attempt filesystem writes).
- **Trade-offs**: In local development, running `npm run dev` directly in a browser naturally behaves as `'web'` (Neon default), while `npm run electron-dev` sets `GYMEASE_RUNTIME=electron` (both SQLite & Neon). Developers can explicitly test Electron mode in a browser by setting `GYMEASE_RUNTIME=electron` if needed.

## ADR-002: Neon Driver Strategy — HTTP for Queries, Ephemeral WebSocket `Pool` for Transactions
- **Decision**: Use `@neondatabase/serverless` `neon()` (HTTP) for `runAsync`, `getAsync`, `allAsync`, and instantiate a short-lived `Pool` inside `withTransaction()` that is always closed (`await pool.end()`) in a `finally` block.
- **Rationale**: Cloudflare Workers strictly prohibit sharing I/O handles (such as persistent WebSocket connections) across different incoming HTTP requests. HTTP queries have zero connection-leak risk and minimal latency on Workers, while per-transaction ephemeral `Pool` supports full `BEGIN`/`COMMIT`/`ROLLBACK` ACID semantics (e.g., atomic member + subscription + audit_log creation in `POST /api/members`).
- **Trade-offs**: Interactive transactions incur one WebSocket handshake (~1 RTT), which is negligible since only atomic multi-table writes use `withTransaction`. Node 20 LTS fallback uses `ws` when `globalThis.WebSocket` is absent; Node 22+ and Cloudflare Workers use native global `WebSocket`.

## ADR-003: PostgreSQL Column Mapping (`BIGINT` Timestamps & `SMALLINT` Flags)
- **Decision**: Map SQLite millisecond timestamps (`Date.now()`) to PostgreSQL `BIGINT`, and boolean flags (`is_active`, `is_personal_training`, `is_couple_package`, `show_transaction_id`) to PostgreSQL `SMALLINT` (`0`/`1`), with row-level numeric coercion for `BIGINT`/`NUMERIC` strings returned by Postgres.
- **Rationale**:
  - `Date.now()` (`~1.79e12`) exceeds Postgres 32-bit `INTEGER` max (`2.14e9`); `BIGINT` prevents immediate insert overflow.
  - Over 20 API routes compare flags with `= 1`, `= 0`, `COALESCE(is_active, 1) = 1`, and `authRow.is_active === 0`. Using `SMALLINT` (`0`/`1`) keeps SQL queries 100% portable without rewriting every query's boolean predicates or risking `operator does not exist: boolean = integer`.
- **Trade-offs**: Postgres schema uses `SMALLINT` (`CHECK (... IN (0, 1))`) rather than native Postgres `BOOLEAN`. The trade-off strongly favors zero-regression SQL parity across both engines.

## ADR-004: Hosted Config Persistence Priority (`DATABASE_URL` → Cloudflare KV → Local File)
- **Decision**: Resolve hosted/web Neon config in order: (1) `process.env.DATABASE_URL` (Cloudflare Worker Secret / env var), (2) Cloudflare Workers KV binding `GYMEASE_CONFIG` (AES-256-GCM encrypted, written via `KV.put(key, value)` with **no** `expiration` or `expirationTtl` option), (3) local `.gymease-db.json` (AES-256-GCM encrypted, for local web dev).
- **Rationale**: GymEase is single-gym per deployment (not multi-tenant SaaS) — each gym owner gets their own independent Cloudflare Worker deployment accessed from multiple browsers/devices (owner phone, desktop, trainer phones). A browser-only cookie cannot share the Neon connection string across devices, whereas Cloudflare KV (or a Worker Secret) is durable permanent storage shared across every device hitting that gym's URL. Omitting `expiration`/`expirationTtl` guarantees the stored config never auto-expires (Cloudflare KV only expires keys when an explicit TTL is passed; its 60s `cacheTtl` only controls edge read-cache refresh after an overwrite, never key deletion).
- **Trade-offs**: Deploying on Cloudflare without `DATABASE_URL` requires binding one KV namespace (`GYMEASE_CONFIG`) in `wrangler.jsonc`, and overwriting an existing connection string in KV may take up to ~60 seconds to propagate across distant edge PoPs. Setting `DATABASE_URL` via `wrangler secret put DATABASE_URL` skips even the KV requirement and takes effect immediately on deploy.

## ADR-005: AES-256-GCM Encryption via Web Crypto API (`crypto.subtle`)
- **Decision**: Encrypt stored Neon connection strings at rest using `globalThis.crypto.subtle` (AES-256-GCM with random 12-byte IV, key derived from `CONFIG_ENCRYPTION_KEY || JWT_SECRET`).
- **Rationale**: Runs identically in Electron/Node.js and Cloudflare Workers without native bindings or OS-specific APIs, and ensures connection strings stored in KV or `db-config.json` are never plaintext.
- **Trade-offs**: Rotating `JWT_SECRET` (when `CONFIG_ENCRYPTION_KEY` is not set separately) invalidates encrypted config and requires re-entering the Neon connection string; documented in `.env.example` and `implementation-notes.md`.

## ADR-006: Authorization Lock on Config Endpoints After Initial Setup
- **Decision**: Once a database configuration is persisted (`isConfigured === true`), `POST /api/database/config` and `POST /api/database/test` require an authenticated `'owner'` JWT. In `'web'` runtime, even if Neon is temporarily unreachable, unauthenticated callers cannot overwrite the stored connection string.
- **Rationale**: Prevents SSRF (via `/api/database/test`) and full database hijacking on public Cloudflare URLs if a Neon outage occurs. In Electron (single local desktop machine), local recovery when the saved Neon DB is unreachable is permitted.
- **Trade-offs**: In hosted Cloudflare mode, recovering from a rotated Neon password when no owner can sign in requires updating `DATABASE_URL` / clearing the KV key from the Cloudflare Dashboard or Wrangler CLI.

## ADR-007: Dynamic Isolation of `better-sqlite3` for Cloudflare OpenNext Compatibility
- **Decision**: Isolate all `better-sqlite3` code inside `db/drivers/sqlite.ts` and load it exclusively via dynamic runtime `require`/`import` when `provider === 'sqlite'` and `GYMEASE_RUNTIME === 'electron'`.
- **Rationale**: `better-sqlite3` is a native C++ Node addon that cannot run on Cloudflare Workers. Keeping it strictly out of static import graphs ensures `@opennextjs/cloudflare build` succeeds while preserving `extraResources` packaging for `npm run electron-build`.
- **Trade-offs**: Requires verifying both `npm run build` and `npm run cf:build` whenever `db/` imports are modified.
