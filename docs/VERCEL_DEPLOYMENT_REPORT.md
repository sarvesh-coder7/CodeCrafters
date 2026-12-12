# BriefReady — Vercel Release & Deployment Verification Report

**Report Date:** 2026-12-12  
**Release Engineer Audit Target:** CrowdCrafters Round 3 Final Evaluation  
**Release Gate Status:** **HOLD — BLOCKED ON PRODUCTION DATABASE & ENV VERIFICATION**

> Per release policy (*"Only deploy after the build, required tests and database configuration are verified"*), Round 3 (`round3-final`, commit `922983c`) was **not** deployed because `MYSQL_URL` is not configured in Vercel or locally (`npm run test:mysql` is blocked). Deploying `round3-final` without `MYSQL_URL` would cause `backend/src/config/database.js` to fail closed with `503 PERSISTENT_DB_UNCONFIGURED`, breaking the currently live deployment (`bc85b24`).

---

## 1. Deployment Identification (Vercel MCP)

| Field | Verified Value |
| :--- | :--- |
| **Vercel Team** | `PEGASUS` (`team_aBOWfZzKCxSymtR1N0YmZtYu`, slug `pegasus-4650`, plan `hobby`) |
| **Vercel Project** | `briefready` (`prj_WPL95ghux6A0BSMrjQfNiu4ltFeC`, framework `services`, Node.js `26.x`) |
| **Connected GitHub Repository** | `sarvesh-coder7/CodeCrafters` |
| **Production Branch** | `main` |
| **Current Production Domain** | `https://briefready-ai.vercel.app` (verified) |
| **Other Project Aliases** | `briefready-pegasus-4650.vercel.app`, `briefready-git-main-pegasus-4650.vercel.app` |
| **Latest Production Deployment** | `dpl_HMNZpfJbJ7PfhseqHxFsQNqfgkps` (`READY`, `production`, region `iad1`, created `2026-12-07T12:14:09.417Z`) |
| **Deployment Preview URL** | `https://briefready-bl4fa0pus-pegasus-4650.vercel.app` |
| **Deployed Git Commit SHA** | `bc85b248cb94f7d010f9aec6e2898d7cd9ce7ac1` (`bc85b24`, `"Updated project"`, branch `main`) |
| **Intended Round 3 Local Commit** | `922983c` (`"Complete BriefReady Round 3 improvements"`, local branch `round3-final`) |
| **Commit Alignment Status** | **OUT OF DATE (110 files changed ahead on `round3-final`; `origin/main` is still at `bc85b24`)** |

---

## 2. Build Verification (Vercel Logs + Local Source Build)

### 2.1 Vercel Production Build (`dpl_HMNZpfJbJ7PfhseqHxFsQNqfgkps` / `bld_7spv048gb`)
- **Build Machine:** 2 cores, 8 GB (`iad1`)
- **Install & Build Flow:** `vercel build` ran 2 install/build scopes (`frontend/` and `backend/` per [vercel.json](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/vercel.json)):
  - Frontend: `briefready-frontend@1.0.0 build` -> `vite build` (`vite v8.4.1`, 213 modules transformed, built in `1.07s` to `dist/`).
  - Backend: Express service (`Using src/app.js as the root entrypoint`).
- **Build Errors:** `0` (`Build Completed in /vercel/output [16s]`, `Deployment completed`). Only standard npm warnings (`cache-dir`, `core-js`/`tesseract.js` install scripts).

### 2.2 Local Round 3 Build & Dependency Verification (`round3-final`)
- `npm run lint`: **PASS** (`node --check` passed on `frontend/js/script.js`, `frontend/js/services/brief-report-export.js`, [server.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/server.js), [app.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/app.js)).
- `npm run build` (root): **PASS** (`vite v8.4.1`, 213 modules transformed in `423ms` -> `dist/`).
- `npm --prefix frontend run build` (matches Vercel `frontend/` root): **PASS** (`vite v8.4.1`, 213 modules transformed in `293ms` -> `frontend/dist/`).
- **Package Completeness Check:** Verified all third-party imports in `frontend/js/` (`jspdf`, `jspdf-autotable`) exist in [frontend/package.json](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/package.json), and all third-party `require(...)` packages in `backend/src/` exist in [backend/package.json](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/package.json).

---

## 3. Environment Configuration Audit (Names Only — No Values Exposed)

Inspected via Vercel `filter_project_envs` (`prj_WPL95ghux6A0BSMrjQfNiu4ltFeC`, `hiddenProductionEnvCount: 0`):

| Category | Required / Expected Variable Names | Configured in Vercel (`production`, `preview`) | Status |
| :--- | :--- | :--- | :--- |
| **Gemini / AI** | `GEMINI_API_KEY`, `GROQ_API_KEY`, `ASTRA_API_KEY` | `GEMINI_API_KEY`, `GROQ_API_KEY`, `ASTRA_API_KEY` | **Present** *(note: local `.env` `GEMINI_API_KEY` flagged invalid in [ROUND3_CURRENT_STATUS.md](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/ROUND3_CURRENT_STATUS.md); verify Vercel key)* |
| **AI Routing / Grok** | `AI_PRIMARY_PROVIDER`, `AI_FALLBACK_PROVIDERS`, `AI_TIMEOUT_MS`, `AI_TOTAL_DEADLINE_MS`, `AI_MAX_RETRIES`, `GEMINI_MODEL`, `GROQ_BASE_URL`, `GROQ_MODEL`, `ASTRA_BASE_URL`, `ASTRA_MODEL`, `GROK_API_KEY`, `GROK_BASE_URL`, `GROK_MODEL` | None | **Optional** (defaults apply; `GROK_API_KEY` inactive) |
| **Supabase Auth** | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL` | All 4 present | **Configured** |
| **MySQL (Critical)** | `MYSQL_URL` | **Missing** | **CRITICAL BLOCKER** (Round 3 fails closed with `503 PERSISTENT_DB_UNCONFIGURED`) |
| **MySQL Tuning** | `MYSQL_SSL`, `MYSQL_SSL_CA`, `MYSQL_POOL_LIMIT`, `MYSQL_CONNECT_TIMEOUT_MS`, `MYSQL_QUERY_TIMEOUT_MS` | None | **Optional** (auto-TLS `v1.2` enabled for remote hosts) |
| **SMTP (Email OTP)** | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SENDER_EMAIL`, `SENDER_NAME` | All 6 present | **Configured** |
| **Session Security** | `OTP_ENCRYPTION_KEY` | **Missing** | **Recommended** (currently falls back to `SUPABASE_SECRET_KEY` / `SMTP_PASSWORD`) |
| **Frontend / CORS** | `FRONTEND_URL`, `CORS_ORIGIN` | **Missing** | **Recommended** (`env.js` supplements CORS with `VERCEL_URL` / `VERCEL_PROJECT_PRODUCTION_URL`, but `FRONTEND_URL` defaults to `http://localhost:5173`) |
| **Judge Demo Account** | `DEMO_LOGIN_ENABLED`, `DEMO_ACCOUNT_EMAIL`, `DEMO_ACCOUNT_PASSWORD` | **Missing** | **Conditional** (required if Judge Demo button is enabled on `login.html`) |

---

## 4. Runtime Verification (Vercel MCP + Live HTTP Smoke Check)

### 4.1 Vercel Runtime Errors & Logs
- **`get_runtime_errors` (`since: "7d"`):** **1 error group** observed:
  - `[Server Error] AI output failed schema validation: projectTitle: String must contain at least 1 character(s)`
  - Count: `2` occurrences (`1` user), route `/index`, `2026-12-07T05:27:00.000Z` – `2026-12-07T05:27:14.000Z`, deployment `dpl_A1Z9cGP6ochwmkFqhtyogdgeb8f7` (prior to `bc85b24`).
- **`get_runtime_logs` (`since: "30m"`):** No logs returned in the last 30 minutes (Vercel Hobby plan retains 1 hour of MCP runtime logs).

### 4.2 Live Production HTTP Smoke Check (`https://briefready-ai.vercel.app`)
Executed against the currently live deployment (`bc85b24`) on 2026-12-12:
- `HEAD https://briefready-ai.vercel.app/` -> **`200`**
- `GET https://briefready-ai.vercel.app/api/health` -> **`200`** `{"success":true,"message":"BriefReady backend is running","status":"healthy","supabase":{"connected":true},"smtp":{"connected":true},"timestamp":"2026-12-12T09:18:58.506Z"}`
- **Finding:** Confirms live production is still serving the Round 2 `bc85b24` build (uses `/tmp/briefready.db` SQLite + Supabase Postgres, rather than Round 3's `databaseMode`/`mysql`/`auth` health payload and MySQL persistence).

---

## 5. Deployment Reliability & Serverless Compatibility Review (`round3-final`)

| Check | Status | Notes |
| :--- | :--- | :--- |
| **HTTPS & Cookies** | **Ready** | `app.set("trust proxy", 1)` in [app.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/app.js) enables `req.headers["x-forwarded-proto"] === "https"` so [auth.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/auth.middleware.js) sets `HttpOnly`, `Secure`, `SameSite=Lax` cookies on HTTPS. |
| **Domain & CORS** | **Ready (Set `FRONTEND_URL`)** | [env.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/env.js) automatically appends `https://${VERCEL_URL}` and `https://${VERCEL_PROJECT_PRODUCTION_URL}`, and [csrf.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/csrf.middleware.js) allows same-host origins. Set `FRONTEND_URL=https://briefready-ai.vercel.app` in Vercel. |
| **Rewrites & Routing** | **Ready** | [vercel.json](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/vercel.json) routes `/api/(.*)` -> `backend` (`services` Express entrypoint `src/app.js`) and `/(.*)` -> `frontend` (Vite `dist/`). |
| **Health Endpoints** | **Ready** | Round 3 provides `/api/health/live`, `/api/health/ready` (`503` if MySQL missing/unmigrated), `/api/health`, and `/api/ai/health`. |
| **Persistent Storage** | **Blocked (`MYSQL_URL` missing)** | [database.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/database.js) explicitly prohibits temporary `/tmp` SQLite on Vercel (`503 SQLITE_DISALLOWED_IN_PRODUCTION`). Remote MySQL 8.0+ (`MYSQL_URL`) with TLS `v1.2` is mandatory. |
| **Serverless Platform Limits** | **Advisory** | Vercel Serverless Functions enforce a `4.5 MB` request payload limit on Hobby/Pro (Express allows up to `30 MB` locally), and per-instance memory resets `express-rate-limit` counters across cold starts. |

---

## 6. Test Results Summary (Pre-Release Verification)

- `npm test`: **PASS (`94/94`)** — mocked Auth/SMTP/AI + test `node:sqlite`.
- `npm run test:auth`: **PASS (`1/1`)** — live Supabase Auth lifecycle against `wqkccgbycoxgzwinqjtu`.
- `npm run test:mysql`: **FAIL / BLOCKED (exit `1`)** — `MYSQL_URL is not configured`.

---

## 7. Required Steps Before Production Release Can Proceed

1. **Provision Managed MySQL 8.0+** (remotely accessible with TLS) and set `MYSQL_URL` in `.env` (for migration/verification) and in Vercel (`production` & `preview`).
2. **Run MySQL Migrations & Live Integration Tests:**
   - `npm run migrate` (applies `backend/migrations/001_initial_mysql_schema.sql`)
   - `npm run test:mysql` (must pass against the live MySQL instance)
3. **Complete Vercel Environment Variables:**
   - Add `MYSQL_URL`, `OTP_ENCRYPTION_KEY`, `FRONTEND_URL=https://briefready-ai.vercel.app`.
   - Verify `GEMINI_API_KEY` (and fallback keys) are valid against live providers.
   - If Judge Demo is enabled: apply the null-safe fix to Supabase `public.handle_new_user()`, set `DEMO_LOGIN_ENABLED=true`, `DEMO_ACCOUNT_EMAIL`, `DEMO_ACCOUNT_PASSWORD` in Vercel, and run `npm run provision:demo`.
4. **Merge & Push `round3-final` -> `origin/main`:**
   - Trigger Vercel production build from `main` (existing project `prj_WPL95ghux6A0BSMrjQfNiu4ltFeC` — do not delete or recreate).
5. **Post-Release Verification (After Deployment Completes):**
   - Confirm `open_deployments` / `get_deployment` shows `READY` on the Round 3 commit SHA.
   - Verify `GET https://briefready-ai.vercel.app/api/health/live` (`200`), `GET https://briefready-ai.vercel.app/api/health/ready` (`200`, `database.mode: "mysql"`, `schemaReady: true`), and `GET https://briefready-ai.vercel.app/api/ai/health`.
   - Re-check `get_runtime_errors` and `get_runtime_logs` after smoke testing the full judge journey.
