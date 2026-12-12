# BriefReady — MCP Infrastructure Audit Report (Read-Only)

**Audit Date:** 2026-12-12  
**Auditor Role:** Principal DevOps Engineer  
**Evaluation Target:** CrowdCrafters Round 3 Final Evaluation  
**Audit Mode:** Strictly Read-Only (no destructive MCP calls, no schema/env mutations, no application code changes)

---

## Executive Summary

A cross-system read-only audit across **GitHub (`sarvesh-coder7/CodeCrafters`)**, **Vercel (`briefready`)**, **Supabase (`CodeCrafters`)**, and the **local repository (`round3-final`)** identified **critical deployment and database blockers** preventing Round 3 evaluation from functioning in production:

1. **Production Deployment Lag (CRITICAL):** Vercel production (`https://briefready-ai.vercel.app`) is running commit `bc85b24` from branch `main` (deployed `2026-12-07T12:14:09Z`). The Round 3 implementation (`922983c`, local branch `round3-final`) has **not been pushed to `origin/main` or `origin/round3-final`** and is **not deployed** to Vercel.
2. **Missing MySQL Database Configuration in Production (CRITICAL):** Round 3 replaces ephemeral `/tmp` SQLite and Supabase Postgres app tables with **MySQL 8.0+** (`MYSQL_URL`). Currently, `MYSQL_URL` is **missing** from Vercel environment variables and local `.env` files, and no production MySQL migration (`001_initial_mysql_schema.sql`) has been applied. Deploying `round3-final` without `MYSQL_URL` will fail closed with `503 PERSISTENT_DB_UNCONFIGURED`.
3. **Production Data Persistence Mismatch (CRITICAL):** The currently deployed `bc85b24` build uses ephemeral `/tmp/briefready.db` SQLite on Vercel serverless functions for `analyses`, `otp_challenges`, and legacy `users`, meaning saved analyses and OTP challenges are lost across cold starts.
4. **Supabase Trigger / Schema Risk for Demo Provisioning (HIGH):** In Supabase `CodeCrafters`, the `auth.users` trigger `on_auth_user_created` (`public.handle_new_user()`) inserts `(id, full_name, phone)` into `public.profiles`, where `phone` is `NOT NULL` with no default. Creating a user without `user_metadata.phone` (such as [provision-demo.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/scripts/provision-demo.js)) will fail with a PostgreSQL `NOT NULL` violation unless fixed or retired.
5. **Supabase Security & Performance Advisors (MEDIUM):** 3 security warnings (`SECURITY DEFINER` RPC exposure on `public.handle_new_user()` to `anon` and `authenticated`, plus disabled Leaked Password Protection) and 10 performance notices (`auth_rls_initplan` across 9 policies and 1 unindexed foreign key).

---

## Part A — Supabase MCP Audit

### 1. Organization & Project Selection

| Field | Value |
| :--- | :--- |
| **Organization** | `Sarvesh` (`id: qhvnnadfsqtxvnjzrkyj`, `slug: qhvnnadfsqtxvnjzrkyj`) |
| **Projects Found** | 2 (`CodeCrafters`, `VSBEC-24hrs-Hackathon`) |
| **Selected Project** | **`CodeCrafters`** |
| **Project ID / Ref** | `wqkccgbycoxgzwinqjtu` |
| **Project API URL** | `https://wqkccgbycoxgzwinqjtu.supabase.co` |
| **Region** | `ap-southeast-2` |
| **Status** | `ACTIVE_HEALTHY` |
| **PostgreSQL Engine** | `17.12.0.002` (Release channel: `ga`) |
| **Created At** | `2026-11-29T13:31:28.58875Z` |

**Project Identification Confidence:** High.
- Local `.env` and `backend/.env` configure `SUPABASE_URL=https://wqkccgbycoxgzwinqjtu.supabase.co`.
- Project name (`CodeCrafters`) matches the GitHub repository (`sarvesh-coder7/CodeCrafters`).
- Database contains BriefReady tables (`public.profiles`, `public.chat_conversations`, `public.chat_messages`) and 16 `auth.users`.
- The second project (`VSBEC-24hrs-Hackathon`, `qjjewofsqjusfkwioquf`, `ap-south-1`, created `2026-10-14`) contains unrelated loan/lender hackathon tables (`lender_organizations`, `loan_applications`, `borrower_profiles`, `email_otp_verifications`, etc.) with 0 rows.

> **Note:** Vercel environment variable `SUPABASE_URL` is marked `sensitive` (`decrypted: false`) and was not decrypted during this read-only audit; alignment with Vercel is inferred from project metadata, deployment history (`4e4a31b Add persistent chat history with Supabase`), and local `.env` configuration.

### 2. Authentication Dependency

- **Application Auth Dependency:** **Yes.** Both the currently deployed `bc85b24` build and Round 3 (`922983c`) depend on this Supabase project for **Supabase Auth** (`supabase.auth.getUser`, `signInWithPassword`, `refreshSession`, and `supabaseAdmin.auth.admin.*`).
- **Active Auth Records:** `auth.users` has **16** rows, `auth.identities` has **16** rows, `auth.sessions` has **27** rows, and `auth.refresh_tokens` has **27** rows.
- **Edge Functions:** `0` deployed (`list_edge_functions` returned `[]`).
- **Installed Extensions:** `plpgsql` (`1.0`), `pgcrypto` (`1.3`), `uuid-ossp` (`1.1`), `supabase_vault` (`0.3.2`), `pg_stat_statements` (`1.11`).

### 3. Database Tables, Row Counts & RLS Status (`public` Schema)

| Table | Rows | RLS Enabled | RLS Forced | Policies | Notes |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `public.profiles` | 3 | `true` | `false` | 2 (`SELECT`, `UPDATE` for `authenticated` where `auth.uid() = id`) | `full_name` and `phone` are `NOT NULL` with no default; lacks `INSERT`/`DELETE` policies for `authenticated` |
| `public.chat_conversations` | 2 | `true` | `false` | 4 (`SELECT`, `INSERT`, `UPDATE`, `DELETE` for `public` where `auth.uid() = user_id`) | Legacy Round 2 table |
| `public.chat_messages` | 6 | `true` | `false` | 3 (`SELECT`, `INSERT`, `DELETE` for `public` checking `auth.uid() = user_id` + parent ownership) | Legacy Round 2 table |

- **Missing Tables vs. Round 3 Repository:** Round 3 ([001_initial_mysql_schema.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/migrations/001_initial_mysql_schema.sql)) expects **7 MySQL tables**: `profiles`, `otp_challenges`, `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, and `analysis_idempotency`. None of `otp_challenges`, `brief_analyses`, `checklist_items`, or `analysis_idempotency` exist in Supabase Postgres (by design in Round 3, where Postgres is replaced by MySQL for app data).
- **Duplicate / Obsolete Tables:** `public.profiles`, `public.chat_conversations`, and `public.chat_messages` in Supabase Postgres are **legacy Round 2 tables** superseded by the Round 3 MySQL architecture ([DATABASE.md](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/DATABASE.md)). They are still actively used by the currently deployed `bc85b24` build on `main` and must not be removed before deploying Round 3 and migrating any required records.
- **Trigger & Function Finding:** Trigger `on_auth_user_created` on `auth.users` invokes `public.handle_new_user()` (`SECURITY DEFINER`, `SET search_path TO ''`), inserting `(NEW.id, NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'phone')` into `public.profiles`. Because `public.profiles.phone` is `NOT NULL` without a default, any user creation omitting `phone` (e.g., [provision-demo.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/scripts/provision-demo.js)) will fail at `auth.users` insertion.

### 4. Migration Status

- **Supabase Tracked Migrations (`list_migrations`):** `[]` (0 tracked migrations). The existing `public` schema was applied manually outside `supabase_migrations`.
- **Repository Migration State:**
  - Legacy Postgres schema was archived to [LEGACY_SUPABASE_POSTGRES_SCHEMA.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/archive/LEGACY_SUPABASE_POSTGRES_SCHEMA.sql) (`INACTIVE / DO NOT APPLY IN PRODUCTION`).
  - Active Round 3 schema is [001_initial_mysql_schema.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/migrations/001_initial_mysql_schema.sql) for MySQL 8.0+ via [migrator.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/db/migrator.js), which has **not** been executed against a live production MySQL instance.

### 5. Supabase Security & Performance Advisor Findings

| Type | Severity | Lint / ID | Resource | Finding | Remediation Reference |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Security | `WARN` | `anon_security_definer_function_executable` (`0028`) | `public.handle_new_user()` | Executable by `anon` role via `/rest/v1/rpc/handle_new_user` as `SECURITY DEFINER` | [Database Linter 0028](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable) |
| Security | `WARN` | `authenticated_security_definer_function_executable` (`0029`) | `public.handle_new_user()` | Executable by `authenticated` role via `/rest/v1/rpc/handle_new_user` as `SECURITY DEFINER` | [Database Linter 0029](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable) |
| Security | `WARN` | `auth_leaked_password_protection` | Supabase Auth | Leaked password protection (HaveIBeenPwned check) is disabled | [Auth Password Security](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection) |
| Performance | `WARN` | `auth_rls_initplan` (`0003`) | `public.profiles` (2), `public.chat_conversations` (4), `public.chat_messages` (3) | 9 RLS policies call `auth.uid()` directly instead of `(select auth.uid())` | [RLS Performance Docs](https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select) |
| Performance | `INFO` | `unindexed_foreign_keys` (`0001`) | `public.chat_messages` | Foreign key `chat_messages_user_id_fkey` has no covering index | [Database Linter 0001](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys) |
| Health | — | — | Project | `0` health lints reported | — |

---

## Part B — Vercel MCP Audit

### 1. Team, Project & Repository Connection

| Field | Value |
| :--- | :--- |
| **Authenticated User** | `sarveshsarveshsaru-1864` (`M0GBoeSQJzC07FJHIjxVYxYp`) |
| **Team** | `PEGASUS` (`id: team_aBOWfZzKCxSymtR1N0YmZtYu`, `slug: pegasus-4650`, plan: `hobby`) |
| **Project** | `briefready` (`id: prj_WPL95ghux6A0BSMrjQfNiu4ltFeC`) |
| **Framework / Runtime** | `services` (Node.js `26.x`, configured via [vercel.json](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/vercel.json)) |
| **Connected GitHub Repo** | `sarvesh-coder7/CodeCrafters` |
| **Production Branch** | `main` (observed across all 5 production deployments) |
| **Production Domains** | `briefready-ai.vercel.app` (verified custom production domain), `briefready-pegasus-4650.vercel.app`, `briefready-git-main-pegasus-4650.vercel.app` |
| **Protection Settings** | Password Protection: disabled; Trusted IPs: disabled; SSO Protection: `all_except_custom_domains` (preview/deployment URLs protected, `briefready-ai.vercel.app` accessible) |

### 2. Deployment Status & Git Commit Alignment

| Metric | Observed State |
| :--- | :--- |
| **Latest Production Deployment** | `dpl_HMNZpfJbJ7PfhseqHxFsQNqfgkps` (`READY`, `production`, region `iad1`, created `2026-12-07T12:14:09.417Z`) |
| **Deployment URL** | `https://briefready-bl4fa0pus-pegasus-4650.vercel.app` (aliased to `briefready-ai.vercel.app`) |
| **Deployed Git Branch / Commit** | `main` @ `bc85b248cb94f7d010f9aec6e2898d7cd9ce7ac1` (`"Updated project"`) |
| **Build Errors** | None (`bld_7spv048gb` completed in 16s; Vite built 213 modules; only standard npm warnings for `cache-dir` and `core-js`/`tesseract.js` install scripts) |
| **Contains Round 3 Implementation?** | **NO.** Local `round3-final` is at commit `922983c` (`"Complete BriefReady Round 3 improvements"`), which is **110 files changed (+21,961 / -5,569 lines)** ahead of `bc85b24`. Remote `origin` only has `refs/heads/main` at `bc85b24`. |

Recent Vercel deployments (all `READY`, `production`, `main`):
1. `dpl_HMNZpfJbJ7PfhseqHxFsQNqfgkps` — `bc85b24` (`"Updated project"`)
2. `dpl_8wFHy6BsFJhGcTknLUDu3rgDHePs` — `8987d38` (`"Analyzer bug fixed"`)
3. `dpl_A1Z9cGP6ochwmkFqhtyogdgeb8f7` — `5d39e5e` (`"Fixed login bug"`)
4. `dpl_CEeXVKyXak1F82RRiQEFpN4FkuFc` — `5d39e5e` (`"Fixed login bug"`)
5. `dpl_Bu7EkMiRzA6CzkBqmv5SBKgV4cUf` — `4e4a31b` (`"Add persistent chat history with Supabase"`)

### 3. Runtime Errors, Logs & Security Findings

- **Runtime Errors (`get_runtime_errors`, 7d window):** **1 error group** observed:
  - `[Server Error] AI output failed schema validation: projectTitle: String must contain at least 1 character(s)`
  - Occurrences: `count=2`, `users=1`, `routes=/index`, `first=2026-12-07T05:27:00.000Z`, `last=2026-12-07T05:27:14.000Z`, `lastDeployment=dpl_A1Z9cGP6ochwmkFqhtyogdgeb8f7`.
- **Runtime Logs (`get_runtime_logs`, `since: "30m"`):** No logs found in the last 30 minutes (Vercel Hobby plan limits MCP runtime-log retention to 1 hour; querying `since: "1h"` failed with `400 bad_request` due to retention boundary).
- **Security Vulnerabilities (`list_security_vulnerabilities`):** Returned `404` (`list_security_findings` not found / Security Review not active on this Hobby team/project).

### 4. Environment Configuration Audit (Variable NAMES Only)

**Configured on Vercel (`production` and `preview`, 13 variables, `hiddenProductionEnvCount: 0`):**
- `ASTRA_API_KEY`
- `GEMINI_API_KEY`
- `GROQ_API_KEY`
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY`
- `SUPABASE_JWKS_URL`
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_USER`
- `SMTP_PASSWORD`
- `SENDER_EMAIL`
- `SENDER_NAME`

**Missing Variable NAMES Required / Expected by Round 3 ([env.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/env.js), [.env.example](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/.env.example)):**

| Category | Missing Variable Names | Impact if Unset in Round 3 |
| :--- | :--- | :--- |
| **Persistent Database (Critical)** | `MYSQL_URL` | **Production outage:** `requirePersistentDatabase()` fails closed with `503 PERSISTENT_DB_UNCONFIGURED`; `/api/health/ready` returns `503`. |
| **MySQL TLS / Pool (Optional)** | `MYSQL_SSL`, `MYSQL_SSL_CA`, `MYSQL_POOL_LIMIT`, `MYSQL_CONNECT_TIMEOUT_MS`, `MYSQL_QUERY_TIMEOUT_MS` | Remote MySQL hosts auto-enable TLS `v1.2`, but custom CA or timeout tuning is unavailable without these. |
| **OTP / Cookie Sealing (Recommended)** | `OTP_ENCRYPTION_KEY` | Falls back to `SUPABASE_SECRET_KEY` or `SMTP_PASSWORD`; rotating those keys would invalidate active refresh cookies/OTP sessions. |
| **CORS / App URL (Recommended)** | `FRONTEND_URL`, `CORS_ORIGIN` | `FRONTEND_URL` defaults to `http://localhost:5173`; `env.js` supplements with `VERCEL_URL` and `VERCEL_PROJECT_PRODUCTION_URL`. |
| **AI Routing & Fallback (Optional)** | `AI_PRIMARY_PROVIDER`, `AI_FALLBACK_PROVIDERS`, `AI_TIMEOUT_MS`, `AI_TOTAL_DEADLINE_MS`, `AI_MAX_RETRIES`, `GEMINI_MODEL`, `GROQ_BASE_URL`, `GROQ_MODEL`, `ASTRA_BASE_URL`, `ASTRA_MODEL`, `GROK_API_KEY`, `GROK_BASE_URL`, `GROK_MODEL` | Uses hardcoded defaults (`gemini` primary, `groq,astra,grok` fallbacks); `GROK_API_KEY` absent so Grok fallback is inactive. |
| **Judge Demo Account (Conditional)** | `DEMO_LOGIN_ENABLED`, `DEMO_ACCOUNT_EMAIL`, `DEMO_ACCOUNT_PASSWORD` | Demo login panel and `/api/auth/demo-login` remain disabled (`false`) until provisioned and set. |

---

## Part C — Cross-System Verification Matrix

| Layer | Expected for Round 3 Evaluation | Actual Observed State | Status |
| :--- | :--- | :--- | :--- |
| **GitHub (`sarvesh-coder7/CodeCrafters`)** | `main` contains Round 3 (`922983c`) | `origin/main` is at `bc85b24` (Round 2); `round3-final` (`922983c`) is local-only | **MISMATCH (Critical)** |
| **Vercel (`briefready`)** | Latest production deployment runs `922983c` with Round 3 env vars | Running `bc85b24` (`dpl_HMNZpfJbJ7PfhseqHxFsQNqfgkps`, Dec 7); missing `MYSQL_URL` & Round 3 env vars | **MISMATCH (Critical)** |
| **Backend Runtime** | MySQL 8.0+ persistence + Supabase Auth identity + Round 3 Zod/checklist/export APIs | Deployed `bc85b24` uses `/tmp/briefready.db` SQLite + Supabase Postgres (`profiles`, `chat_*`) | **MISMATCH (Critical)** |
| **Primary App Database** | Provisioned MySQL 8.0+ with `001_initial_mysql_schema.sql` (7 tables) | No `MYSQL_URL` provisioned anywhere (local `.env` or Vercel) | **BLOCKED (Critical)** |
| **Supabase (`CodeCrafters` / `wqkccgbycoxgzwinqjtu`)** | Auth identity service (`auth.users`) | `ACTIVE_HEALTHY`, 16 `auth.users`, 3 legacy `public` tables with RLS enabled, 0 tracked migrations, 3 security lints, `handle_new_user()` `NOT NULL` phone trap | **ALIGNED WITH CAVEATS** |

---

## Part D — Critical Blockers Summary

1. **Round 3 Code Not Pushed or Deployed:** `round3-final` (`922983c`) is absent from GitHub `origin/main` and Vercel production (`briefready-ai.vercel.app` is serving `bc85b24`).
2. **Missing Production MySQL Database (`MYSQL_URL`):** Round 3 cannot boot into a ready state without a live MySQL 8.0+ database and `npm run migrate` applied (`001_initial_mysql_schema.sql`).
3. **Supabase `on_auth_user_created` Trigger Incompatible with `provision-demo.js`:** `public.handle_new_user()` inserts `NULL` into `public.profiles.phone` (`NOT NULL`) whenever `user_metadata.phone` is omitted, blocking Judge Demo user creation in Supabase Auth.
4. **Live Gemini API Key Validation (Per Repo Status):** As recorded in [ROUND3_CURRENT_STATUS.md](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/ROUND3_CURRENT_STATUS.md), the configured `GEMINI_API_KEY` in local `.env` previously failed Google `v1beta` validation (`HTTP 400: API key not valid`) and must be verified/rotated in both local `.env` and Vercel before Round 3 evaluation.

---

## Part E — Recommended Corrective Actions (Prioritized)

1. **Provision Managed MySQL 8.0+ & Run Migrations:**
   - Provision a production MySQL 8.0+ database (TLS enabled), set `MYSQL_URL` in Vercel (`production` & `preview`), and run `npm run migrate` + `npm run test:mysql` against it.
2. **Fix or Retire Legacy Supabase `handle_new_user()` Trigger & Advisors Before Demo Provisioning:**
   - Either drop/disable the legacy `on_auth_user_created` trigger on `auth.users` (once `bc85b24` is retired and Round 3 uses MySQL `profiles`), or update `public.handle_new_user()` to `COALESCE(NEW.raw_user_meta_data ->> 'phone', '')` and `COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')`.
   - Revoke `EXECUTE` on `public.handle_new_user()` from `anon` and `authenticated` (or convert/remove it) to resolve Supabase Security Advisories `0028` and `0029`.
   - Enable **Leaked Password Protection** in Supabase Auth settings.
3. **Complete Vercel Environment Variables & Verify AI Provider Keys:**
   - Add `MYSQL_URL`, `OTP_ENCRYPTION_KEY`, `FRONTEND_URL=https://briefready-ai.vercel.app`, and (if enabled for judges) `DEMO_LOGIN_ENABLED`, `DEMO_ACCOUNT_EMAIL`, `DEMO_ACCOUNT_PASSWORD` in Vercel.
   - Verify/rotate `GEMINI_API_KEY` (and fallback `GROQ_API_KEY` / `ASTRA_API_KEY`) so live AI analysis succeeds without schema validation or auth errors.
4. **Provision Judge Demo Account & Seed Data (If Required):**
   - After fixing the `handle_new_user()` trigger and configuring `MYSQL_URL`, run `npm run provision:demo` and verify `/api/auth/demo-login`.
5. **Merge & Deploy `round3-final` to `origin/main`:**
   - Merge `round3-final` (`922983c`) into `main`, push to `origin/main` so Vercel builds and deploys Round 3 to `https://briefready-ai.vercel.app`, then verify `GET /api/health/live` and `GET /api/health/ready` (`200 OK`, `database.mode: "mysql"`, `schemaReady: true`).
6. **Post-Cutover Cleanup (After `round3-final` Is Live):**
   - Back up any needed records from Supabase `public.profiles`, `public.chat_conversations`, and `public.chat_messages`, then archive/retire the legacy `public` tables if no longer needed (or wrap `auth.uid()` in `(select auth.uid())` if retained).
