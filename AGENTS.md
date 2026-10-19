# GymEase Main Application (Next.js + Electron) — Agent Guidelines

## 1. Project Overview & Architecture
This repository is the primary Gym Management desktop and web application for GymEase.

- **Frontend & App Server**: Next.js 15 (React 19) in `standalone` output mode
- **Desktop Packaging**: Electron 28 (`electron/main.js`) with NSIS Windows Installer (`electron-builder`)
- **Database**: Local SQLite 3 via `better-sqlite3` (`gym_ease.db` auto-created by `db/index.ts`)
- **Styling**: Tailwind CSS v3, Lucide React icons, Framer Motion
- **Authentication**: JWT-based session tokens with `bcryptjs` password hashing
- **Cloud Backend Integration**: Connects to `GymEase--Backend` for SMS/WhatsApp messaging and credit recharges

---

## 2. Port & Running Instructions
> [!IMPORTANT]
> The frontend runs on port **`3000`** by default (`http://localhost:3000`).

### Commands:
```bash
# Web Development (Port 3000)
npm run dev

# Desktop App Development (Launches Electron after Next.js is ready)
npm run electron-dev

# Production Next.js Standalone Build
npm run build

# Build Windows NSIS Desktop Installer (.exe)
npm run electron-build

# Code Verification
npm run lint          # ESLint check
npx tsc --noEmit      # TypeScript typecheck
```

---

## 3. Database & Persistence Rules (`db/index.ts`)
- The application uses **SQLite 3** (`gym_ease.db` in project root, or path specified by `DB_PATH`).
- Foreign keys are enforced on startup (`db.pragma('foreign_keys = ON')`).
- Database initialization occurs automatically on first call to `getDatabase()`.
- **Query Execution Helpers**:
  - `getDatabase()`: Returns or initializes the singleton `better-sqlite3` instance.
  - `runAsync(db, sql, params)`: For `INSERT`, `UPDATE`, `DELETE`. Returns `{ lastID, changes }`.
  - `getAsync(db, sql, params)`: For single-record queries (`SELECT * ... LIMIT 1`).
  - `allAsync(db, sql, params)`: For multi-record queries (`SELECT * ...`).
- **Core Tables**:
  - `users`, `user_profiles`: System users, staff, roles (`owner`, `trainer`).
  - `members`: Gym members, contact info, admission dates, status.
  - `fee_plans`, `subscriptions`: Membership fee plans and active subscriptions.
  - `payments`: Member payment logs, receipts, partial payment balances.
  - `attendance`: Member check-in/check-out logs.
  - `leads`: Prospective member inquiries and pipeline status.
  - `expenses`: Gym expense tracking.
  - `gym_settings`: Gym business metadata and configuration.
  - `audit_log`, `invalidated_tokens`: Security and audit trails.

---

## 4. Environment Variables (`.env.local`)
Create `.env.local` using the template below:
```env
# JWT Secret for Session & User Authentication
JWT_SECRET=gym-ease-dev-jwt-secret-key-2026

# Backend URL for SMS / WhatsApp messaging and credit sync
# Local development backend runs on port 3001:
NEXT_PUBLIC_MESSAGE_BACKEND_URL=http://localhost:3001
# Production backend fallback:
# NEXT_PUBLIC_MESSAGE_BACKEND_URL=https://gymease-backend.vercel.app

# Optional custom SQLite database path (defaults to gym_ease.db in the project root)
# DB_PATH=gym_ease.db

# Node Environment
NODE_ENV=development
```

---

## 5. Electron & Native Addon Conventions
1. **Node & Compiler Environment**:
   - `better-sqlite3` is a native C++ Node addon.
   - Recommended Node LTS: **v20** or **v22**.
   - Build Tools required: Python 3.11, Windows 10/11 SDK, Visual Studio Build Tools 2022 (`GYP_MSVS_VERSION=2022`).
2. **Rebuilding Native Addons for Electron**:
   - Whenever dependencies are modified or clean installed, run:
     ```bash
     npx electron-builder install-app-deps
     ```
3. **Packaging Configuration (`package.json`)**:
   - `next.config.ts` has `output: 'standalone'` enabled.
   - Electron bundles `.next/standalone`, `.next/static`, and `public` inside `extraResources`.
   - Native modules `better-sqlite3` and `bcryptjs` are copied into `standalone/node_modules/`.

---

## 6. CI/CD & GitHub Actions Pipelines
Workflow definitions live in `.github/workflows/`:
1. **`ci.yml`**:
   - Runs on Pull Requests to `main` and `develop`.
   - Enforces typecheck (`npx tsc --noEmit`), lint (`npm run lint`), Next.js production build, bundle smoke test, and Windows native packaging dry run.
   - Concurrency cancels superseded PR runs (`cancel-in-progress: true`).
2. **`deploy.yml`**:
   - **Unified pipeline for BOTH UAT and Production** (do not create separate files).
   - Triggered on tag push (`v*`) or manual `workflow_dispatch` with environment selection (`uat` or `production`).
   - Smoke tests installer `.exe` presence and verifies size threshold (> 30 MB).
   - Generates SHA256 checksums (`dist/checksums.txt`).
   - Dual distribution: uploads Actions Artifacts (14-day retention) and publishes GitHub Releases.

---

## 7. Critical Code Rules & Gotchas
- **Route Handlers**:
  - Always extract query params safely: `const { searchParams } = new URL(request.url);`.
  - Always return structured `NextResponse.json(...)` with appropriate HTTP status codes.
- **ESLint & TypeScript**:
  - Use `const` instead of `let` when variables are not reassigned.
  - Do not use unnecessary escape characters in string literals (e.g. use `</script>` instead of `<\/script>`).
- **Electron Security**:
  - Local API requests use HTTP localhost (`http://localhost:3000`), so auth cookies have `secure: false` for local Electron context.
