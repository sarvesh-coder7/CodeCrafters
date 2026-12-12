# BriefReady — Supabase-Only Migration Plan (Read-Only Audit Report)

**Audit Date:** 2026-12-12  
**Audit Mode:** Read-Only (no production data, schema, or Vercel environment modified)  
**Target Architecture:** Supabase-Only (Supabase Auth + Supabase PostgreSQL via `@supabase/supabase-js`)  
**Root Cause of Live Error:**  
PR #1 merged `round3-final` (`19a1ed4b368222103410f3e60eeb3f28fde4735c`) onto `main`, creating Vercel production deployment `dpl_Cdcz2r1U7XTNHE6fBjP31K84aXmR` (`briefready-ai.vercel.app`). That build enforces MySQL via `backend/src/config/database.js` (`PERSISTENT_DB_UNCONFIGURED`), while Vercel only has Supabase and SMTP/AI environment variables configured (no `MYSQL_URL`).

---

## Executive Summary & Live Environment Verification

### Connected Supabase Project (`wqkccgbycoxgzwinqjtu`)
- **Connected Projects Found via Supabase MCP:**
  1. `wqkccgbycoxgzwinqjtu` — **CodeCrafters** (`ap-southeast-2`, Postgres `17.12.0.002`, `ACTIVE_HEALTHY`) -> **Active BriefReady project**, verified against `backend/.env` (`SUPABASE_URL=https://wqkccgbycoxgzwinqjtu.supabase.co`) and `docs/DATABASE.md`.
  2. `qjjewofsqjusfkwioquf` — `VSBEC-24hrs-Hackathon` (`ap-south-1`, `ACTIVE_HEALTHY`) -> Unrelated loan-application project.
- **Tracked Supabase Migrations (`list_migrations`):** `[]` (none recorded).
- **Repository Schema File Check:** `supabase/migrations/001_initial_schema.sql` does **not** exist in the current repository. The prior PostgreSQL schema was moved to `docs/archive/LEGACY_SUPABASE_POSTGRES_SCHEMA.sql` (which also predates Round 3 additions such as `checklist_items`, `original_snapshot`, `brief_edited`, `chat_messages.attachment_names`, `chat_messages.analysis_id`, and extended `profiles` fields).
- **Live Data Footprint on `wqkccgbycoxgzwinqjtu` (Must Be Preserved):**
  - `auth.users`: **16 rows**
  - `public.profiles`: **3 rows**
  - `public.chat_conversations`: **2 rows**
  - `public.chat_messages`: **6 rows**

### Vercel Deployment Configuration (`prj_WPL95ghux6A0BSMrjQfNiu4ltFeC` / `briefready`)
- **Team:** `team_aBOWfZzKCxSymtR1N0YmZtYu` (`pegasus-4650`)
- **Domains:** `briefready-ai.vercel.app`, `briefready-pegasus-4650.vercel.app`, `briefready-git-main-pegasus-4650.vercel.app`
- **Latest Production Deployment:** `dpl_Cdcz2r1U7XTNHE6fBjP31K84aXmR` (`READY`, `production`, commit `19a1ed4b368222103410f3e60eeb3f28fde4735c`)
- **Configured Vercel Env Vars (`production` & `preview`, 13 total):**
  - AI: `ASTRA_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`
  - Supabase: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`
  - SMTP: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SENDER_EMAIL`, `SENDER_NAME`
- **Missing / Optional Non-MySQL Env Vars in Vercel:** `OTP_ENCRYPTION_KEY`, `FRONTEND_URL`, `DEMO_LOGIN_ENABLED`, `DEMO_ACCOUNT_EMAIL`, `DEMO_ACCOUNT_PASSWORD`. (`MYSQL_URL` is intentionally absent and must **not** be added.)

---

## 1. Existing MySQL Dependencies

Every MySQL-dependent component in the repository is listed below:

### 1.1 Packages, Scripts & Config
- **`backend/package.json` & `backend/package-lock.json`:** Depends on `mysql2` (`^3.26.6`) and defines `"migrate": "node scripts/migrate.js"` and `"test:mysql": "node --test tests/mysqlIntegration.test.js"`.
- **`package.json` (root):** Defines `"test:mysql"` and `"migrate"` delegating to MySQL scripts.
- **`backend/.env.example` & `.env.example`:** Document `MYSQL_URL`, `MYSQL_SSL`, `MYSQL_SSL_CA`, `MYSQL_POOL_LIMIT`, `MYSQL_CONNECT_TIMEOUT_MS`, `MYSQL_QUERY_TIMEOUT_MS`.
- **`backend/src/config/env.js`:** Warns on startup if `MYSQL_URL` is missing (`nodeEnv !== "test"`), exposes `env.mysql` (`url`, `poolLimit`, `connectTimeoutMs`, `queryTimeoutMs`, `ssl`, `sslCa`).
- **`backend/src/config/mysql.js`:** Full `mysql2/promise` pool, `MYSQL_URL` parser, TLS setup, `query()`, `withTransaction()`, `classifyMysqlError()`, `checkMysqlHealth()`, `REQUIRED_TABLES`.
- **`backend/src/config/database.js`:**
  - `getDatabaseMode()` returns `"mysql"` or `"unconfigured"` in production/development (blocks SQLite with `503 SQLITE_DISALLOWED_IN_PRODUCTION`).
  - `createUnconfiguredDbError()` throws `503 PERSISTENT_DB_UNCONFIGURED`: `"Persistent MySQL database configuration is missing. Set MYSQL_URL in backend environment variables."`
  - Re-exports `mysqlConfig` helpers (`query`, `withTransaction`, `getMysqlPool`, `closeMysqlPool`, `checkMysqlHealth`, `classifyMysqlError`, `parseJsonColumn`).
  - Also maintains a test-only `node:sqlite` schema whose `analyses` table diverges from Round 3 (`INTEGER PRIMARY KEY AUTOINCREMENT`, no `original_snapshot` or `brief_edited` columns).
- **`backend/src/config/supabase.js`:** Currently restricts `checkSupabaseHealth()` to `supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1 })` with `role: "auth_identity"`; does not verify Supabase Postgres table/RPC readiness.
- **`backend/src/db/migrator.js`, `backend/scripts/migrate.js`, `backend/migrations/001_initial_mysql_schema.sql`:** MySQL-only migration runner and DDL.
- **`backend/src/utils/logger.js`:** Redacts `mysqlUrl`/`MYSQL_URL` and `mysqls?://` patterns (can be retained as defensive redaction, while adding `postgres(ql)?://` redaction if needed).

### 1.2 Backend Services & Controllers
- **`backend/src/app.js`:**
  - `GET /api/health/ready` calls `db.getDatabaseMode()` and `db.checkMysqlHealth()`, returning `503 not_ready` with `"MYSQL_URL is not configured."` when `MYSQL_URL` is absent.
  - `GET /api/health` exposes `databaseMode` and `mysql` health payload (`sanitizeDbHealthPayload`).
- **`backend/src/services/otpService.js`:**
  - `createChallenge()` -> `createMysqlChallenge()` uses `db.withTransaction()` with `SELECT COUNT(*)`, `UPDATE otp_challenges`, `INSERT INTO otp_challenges` using MySQL `BIGINT` epoch ms timestamps (`expires_at`, `last_sent_at`, `consumed_at`, `created_at`) and `TINYINT(1)` `invalidated`.
  - `verifyChallenge()` -> `verifyMysqlChallenge()` uses `SELECT ... FOR UPDATE`, attempt increments, and single-use `UPDATE`.
  - `resendChallenge()` queries `otp_challenges` and delegates to `createChallenge()`.
  - `invalidateChallenge()` runs `UPDATE otp_challenges SET invalidated = 1 WHERE id = ?`.
- **`backend/src/services/profileService.js`:**
  - `getProfileByUserId()` queries MySQL `profiles` (`id, email, full_name, phone, dob, gender, college, department, year_of_study, address, photo, created_at, updated_at`).
  - `upsertProfile()` uses MySQL `INSERT ... ON DUPLICATE KEY UPDATE`.
  - `deleteProfileByUserId()` runs `DELETE FROM profiles WHERE id = ?`.
- **`backend/src/services/chatService.js`:**
  - `listConversations()`, `createConversation()`, `getConversationWithMessages()`, `renameConversation()`, `deleteConversation()` query MySQL `chat_conversations` and `chat_messages`.
  - `saveChatExchange()` uses `db.withTransaction()` with `SELECT ... FOR UPDATE` on `chat_conversations`, inserts user + assistant rows into `chat_messages` (including `attachment_names` JSON and `analysis_id`), and updates `chat_conversations.updated_at`.
  - `syncEditedBriefToConversation()` queries and updates assistant messages in `chat_messages` (accepts optional MySQL `tx`).
- **`backend/src/services/developerBriefService.js`:**
  - `saveAnalysis()`, `saveAnalysisWithChatExchange()`, `linkAnalysisToConversation()`, `getUserAnalyses()`, `getUserAnalysisById()`, `getLatestAnalysisByConversation()`, `persistUpdatedAnalysisResult()`, `deleteUserAnalysis()`, `deleteAllUserRecords()` all branch on `mode === "mysql"` and use `db.query()` / `db.withTransaction()`.
  - **Checklist persistence (`syncChecklistRowsMysql`, `mapChecklistDbRow`, `hydrateAnalysisWithChecklist`, `addChecklistItem`, `updateChecklistItem`, `deleteChecklistItem`):** Reads/writes relational `checklist_items` (`PRIMARY KEY (analysis_id, id)`) inside `db.withTransaction()`, while keeping `brief_analyses.result_json` and linked `chat_messages.content` synchronized.
- **`backend/src/services/idempotencyService.js`:**
  - `beginRequest()` uses `db.withTransaction()` + `SELECT ... FOR UPDATE` on `analysis_idempotency`, handling `in_progress`, `completed` replay, `24h` expiry, `2m` stale lock takeover, and `422 IDEMPOTENCY_CONFLICT`.
  - `completeRequest()` and `abortRequest()` update/delete rows in `analysis_idempotency`.
- **`backend/src/services/demoService.js`:**
  - `seedDemoWorkspaceForUser()` branches on `db.getDatabaseMode() === "mysql"` to call `developerBriefService.saveAnalysisWithChatExchange()`.
  - `deleteDemoWorkspaceDataOnly()` runs a MySQL transaction deleting across `checklist_items`, `brief_analyses`, `chat_messages`, `chat_conversations`, `analysis_idempotency`.
- **`backend/src/controllers/analysis.controller.js`:**
  - Branches on `db.getDatabaseMode() === "mysql"` to call `saveAnalysisWithChatExchange()` instead of sequential `saveAnalysis()` + `chatService.saveChatExchange()` + `linkAnalysisToConversation()`.
- **`backend/src/controllers/history.controller.js`:**
  - `parseAnalysisId()` accepts integer IDs only when `db.getDatabaseMode() === "sqlite"`; otherwise requires UUID. All controller methods pass `accessToken` and `userId` to `developerBriefService` and `chatService` (which currently ignore `accessToken` in MySQL mode).
- **`backend/src/controllers/auth.controller.js`:**
  - Calls `otpService`, `profileService`, `demoService`; logs `[mysql]` prefix warnings on profile sync failures.
- **`backend/src/controllers/user.controller.js`:**
  - Calls `profileService` and `deleteAllUserRecords(req.user.id)`.

---

## 2. Existing Supabase Tables (`wqkccgbycoxgzwinqjtu`)

Inspected directly via `list_tables` and `execute_sql` (`information_schema.columns`, `information_schema.table_constraints`, `pg_indexes`):

| Table | Exists? | RLS Enabled? | Row Count | Existing Columns & Constraints |
| :--- | :--- | :--- | :--- | :--- |
| `public.profiles` | **Yes** | Yes | 3 | `id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE`<br>`full_name text NOT NULL` *(no default)*<br>`phone text NOT NULL` *(no default)*<br>`created_at timestamptz NULL DEFAULT now()`<br>`updated_at timestamptz NULL DEFAULT now()` |
| `public.chat_conversations` | **Yes** | Yes | 2 | `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`<br>`user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`<br>`title text NOT NULL DEFAULT 'New Chat'`<br>`created_at timestamptz NOT NULL DEFAULT now()`<br>`updated_at timestamptz NOT NULL DEFAULT now()`<br>Index: `idx_chat_conversations_user (user_id)` |
| `public.chat_messages` | **Yes** | Yes | 6 | `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`<br>`conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE`<br>`user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`<br>`role text NOT NULL CHECK (role IN ('user', 'assistant'))`<br>`content text NOT NULL`<br>`created_at timestamptz NOT NULL DEFAULT now()`<br>Index: `idx_chat_messages_conversation (conversation_id, created_at)` |
| `public.brief_analyses` | **No** | — | — | Missing on live Supabase |
| `public.checklist_items` | **No** | — | — | Missing on live Supabase |
| `public.otp_challenges` | **No** | — | — | Missing on live Supabase |
| `public.analysis_idempotency` | **No** | — | — | Missing on live Supabase |

---

## 3. Missing Tables or Columns (Schema Gap vs Current Application)

### 3.1 Existing Tables Requiring Non-Destructive `ALTER TABLE` Additions
1. **`public.profiles`** (currently has 5 columns; app `profileService.js` + `user.controller.js` expect 13):
   - **Missing columns:**
     - `email text NOT NULL DEFAULT ''`
     - `dob text NOT NULL DEFAULT ''`
     - `gender text NOT NULL DEFAULT ''`
     - `college text NOT NULL DEFAULT ''`
     - `department text NOT NULL DEFAULT ''`
     - `year_of_study text NOT NULL DEFAULT ''`
     - `address text NOT NULL DEFAULT ''`
     - `photo text NOT NULL DEFAULT ''`
   - **Constraint/Default fix:** Add `DEFAULT ''` to `full_name` and `phone` (`ALTER COLUMN ... SET DEFAULT ''`) and set `created_at` / `updated_at` defaults cleanly without breaking existing rows.
   - **Index:** `idx_profiles_email` on `(email)`.

2. **`public.chat_messages`** (currently has 6 columns; app `chatService.js` + `developerBriefService.js` expect 8):
   - **Missing columns:**
     - `attachment_names jsonb NOT NULL DEFAULT '[]'::jsonb`
     - `analysis_id uuid NULL` (FK -> `public.brief_analyses(id) ON DELETE SET NULL`, added after `brief_analyses` is created)
   - **Missing indexes (also flagged by Supabase performance advisor):**
     - `idx_chat_messages_user_id` on `(user_id)` (covers `chat_messages_user_id_fkey`)
     - `idx_chat_messages_analysis_id` on `(analysis_id)`

3. **`public.chat_conversations`:**
   - All columns match (`id`, `user_id`, `title`, `created_at`, `updated_at`).
   - **Recommended index:** `idx_chat_conversations_user_updated` on `(user_id, updated_at DESC)` to match `ORDER BY updated_at DESC` queries.

### 3.2 Completely Missing Tables
1. **`public.brief_analyses`:**
   - Required columns by `developerBriefService.js` (note: `LEGACY_SUPABASE_POSTGRES_SCHEMA.sql` omitted `original_snapshot` and `brief_edited`):
     - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
     - `user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
     - `conversation_id uuid NULL REFERENCES public.chat_conversations(id) ON DELETE SET NULL`
     - `project_title text NOT NULL`
     - `conversation_preview text NOT NULL DEFAULT ''`
     - `attachment_names jsonb NOT NULL DEFAULT '[]'::jsonb`
     - `original_snapshot jsonb NULL`
     - `result_json jsonb NOT NULL`
     - `brief_edited boolean NOT NULL DEFAULT false`
     - `provider_used text NOT NULL DEFAULT ''`
     - `created_at timestamptz NOT NULL DEFAULT now()`
     - `updated_at timestamptz NOT NULL DEFAULT now()`
2. **`public.checklist_items`:**
   - Added in Round 3 (`001_initial_mysql_schema.sql`), **not** present in `LEGACY_SUPABASE_POSTGRES_SCHEMA.sql`:
     - `id text NOT NULL`
     - `analysis_id uuid NOT NULL REFERENCES public.brief_analyses(id) ON DELETE CASCADE`
     - `user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
     - `title text NOT NULL`
     - `description text NOT NULL DEFAULT ''`
     - `category text NOT NULL DEFAULT 'deliverable' CHECK (category IN ('deliverable', 'pending_decision', 'missing_requirement'))`
     - `priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low'))`
     - `status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed'))`
     - `source_requirement_id text NULL`
     - `reason text NOT NULL DEFAULT ''`
     - `is_manual boolean NOT NULL DEFAULT false`
     - `is_new boolean NOT NULL DEFAULT false`
     - `sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0)`
     - `created_at timestamptz NOT NULL DEFAULT now()`
     - `updated_at timestamptz NOT NULL DEFAULT now()`
     - `PRIMARY KEY (analysis_id, id)`
3. **`public.otp_challenges`:**
   - Required by `otpService.js` (matches `LEGACY_SUPABASE_POSTGRES_SCHEMA.sql`):
     - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
     - `user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
     - `email text NOT NULL`
     - `purpose text NOT NULL CHECK (purpose IN ('registration', 'login'))`
     - `otp_salt text NOT NULL`
     - `otp_hash text NOT NULL`
     - `attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0)`
     - `max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0)`
     - `expires_at timestamptz NOT NULL`
     - `last_sent_at timestamptz NOT NULL DEFAULT now()`
     - `sealed_session text NOT NULL DEFAULT ''`
     - `invalidated boolean NOT NULL DEFAULT false`
     - `consumed_at timestamptz NULL`
     - `created_at timestamptz NOT NULL DEFAULT now()`
     - Partial unique index `uq_otp_active_email_purpose` on `(email, purpose) WHERE consumed_at IS NULL AND invalidated = false`
4. **`public.analysis_idempotency`:**
   - Required by `idempotencyService.js` (matches `LEGACY_SUPABASE_POSTGRES_SCHEMA.sql`):
     - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
     - `user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`
     - `idempotency_key text NOT NULL`
     - `request_fingerprint text NOT NULL`
     - `status text NOT NULL CHECK (status IN ('in_progress', 'completed'))`
     - `response_json jsonb NULL`
     - `expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')`
     - `created_at timestamptz NOT NULL DEFAULT now()`
     - `updated_at timestamptz NOT NULL DEFAULT now()`
     - `UNIQUE (user_id, idempotency_key)`

---

## 4. Existing RLS Policies (`pg_policies` on `wqkccgbycoxgzwinqjtu`)

| Table | Existing Policies | Gaps & Advisor Findings |
| :--- | :--- | :--- |
| `public.profiles` | - `Users can view own profile` (`SELECT`, `authenticated`, `auth.uid() = id`)<br>- `Users can update own profile` (`UPDATE`, `authenticated`, `auth.uid() = id`) | - Missing `INSERT` (`profiles_insert_own`) and `DELETE` (`profiles_delete_own`) policies.<br>- Performance advisor (`auth_rls_initplan`): wrap `auth.uid()` as `(select auth.uid())`. |
| `public.chat_conversations` | - `Users can view their conversations` (`SELECT`, `public`)<br>- `Users can create conversations` (`INSERT`, `public`)<br>- `Users can update their conversations` (`UPDATE`, `public`)<br>- `Users can delete their conversations` (`DELETE`, `public`) | - Target role is `{public}` instead of `{authenticated}`.<br>- Uses `auth.uid()` instead of `(select auth.uid())`. |
| `public.chat_messages` | - `Users can view their messages` (`SELECT`, `public`)<br>- `Users can insert their messages` (`INSERT`, `public`)<br>- `Users can delete their messages` (`DELETE`, `public`) | - **Missing `UPDATE` policy** (`chat_messages_update_own`), required when `syncEditedBriefToConversation()` updates assistant turns.<br>- Target role is `{public}` instead of `{authenticated}`; uses `auth.uid()` instead of `(select auth.uid())`. |
| `public.brief_analyses` | None (table missing) | Needs RLS enabled + `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies for `authenticated` (`(select auth.uid()) = user_id`, with `INSERT`/`UPDATE` verifying `conversation_id IS NULL OR EXISTS (...)`). |
| `public.checklist_items` | None (table missing) | Needs RLS enabled + `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies for `authenticated` checking both `(select auth.uid()) = user_id` and parent `brief_analyses` ownership. |
| `public.otp_challenges` | None (table missing) | Must enable RLS with **no** `anon`/`authenticated` policies and `REVOKE ALL ON public.otp_challenges FROM PUBLIC, anon, authenticated;` (accessed strictly by `service_role` via atomic RPCs). |
| `public.analysis_idempotency` | None (table missing) | Needs RLS enabled + `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies for `authenticated` (`(select auth.uid()) = user_id`). |

---

## 5. Existing Database Functions & Triggers (`wqkccgbycoxgzwinqjtu`)

### 5.1 Existing Functions/Triggers
- **`public.handle_new_user()`** (`plpgsql`, `SECURITY DEFINER`, `SET search_path TO ''`) triggered by `auth.users` `AFTER INSERT` (`on_auth_user_created`):
  ```sql
  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (
      NEW.id,
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.raw_user_meta_data ->> 'phone'
  );
  ```
  - **Critical Compatibility Defect:** `NEW.raw_user_meta_data ->> 'full_name'` and `NEW.raw_user_meta_data ->> 'phone'` evaluate to `NULL` when omitted (e.g., `provision-demo.js` or admin user creation without `phone`), which violates `NOT NULL` on `public.profiles.full_name` and `phone` and fails `supabaseAdmin.auth.admin.createUser()`.
  - **Missing Conflict Guard:** Lacks `ON CONFLICT (id) DO NOTHING`.
  - **Missing Email Sync:** Does not populate `email` (`COALESCE(NEW.email, '')`).
  - **Security Advisor Warnings (`0028` / `0029`):** `public.handle_new_user()` is flagged as `SECURITY DEFINER` executable by `anon` and `authenticated` via `/rest/v1/rpc/handle_new_user`. Revoking `EXECUTE` from `PUBLIC, anon, authenticated` removes direct RPC exposure while keeping the `auth.users` trigger working.

### 5.2 Missing Required Atomic OTP Functions
**None** of the 4 atomic OTP functions exist on `wqkccgbycoxgzwinqjtu`:
1. `public.create_otp_challenge_atomic(...)`
2. `public.resend_otp_challenge_atomic(...)`
3. `public.record_failed_otp_attempt(...)`
4. `public.consume_otp_challenge(...)`

Note: `record_failed_otp_attempt` and `consume_otp_challenge` should also return `remaining` / status metadata or be paired with a `verify_otp_challenge_lookup` / server-side read so `otpService.js` can distinguish `"expired"` (`400`), `"max attempts exceeded"` (`429`), `"invalid code"` (increment attempts atomically + return remaining count), and `"valid -> consume atomically"` (`consume_otp_challenge`). Specifically:
- Checking expiry & hash in Node (`scryptSync` + `timingSafeEqual`) requires reading the challenge row via `supabaseAdmin` (`service_role`), checking expiry, verifying the `scrypt` hash, calling `record_failed_otp_attempt` on mismatch, or calling `consume_otp_challenge` on match (which locks `FOR UPDATE`, re-checks `consumed_at IS NULL AND invalidated = false AND expires_at >= now() AND attempts < max_attempts`, marks consumed, and clears `sealed_session`).
- Note that `LEGACY_SUPABASE_POSTGRES_SCHEMA.sql` had `resend_otp_challenge_atomic` calling `create_otp_challenge_atomic`, and `resend_otp_challenge_atomic` checked `c.consumed_at IS NOT NULL` — we should also verify `c.invalidated = false` OR check if resend after invalidation is intended, and ensure `cooldown` error (`COOLDOWN_ACTIVE:<seconds>`) maps cleanly to HTTP `429`.

### 5.3 Recommended Atomic Transactional RPCs for Multi-Table App Operations
Because PostgREST (`@supabase/supabase-js`) executes individual HTTP requests without cross-request SQL transactions, the following multi-table operations that previously used `db.withTransaction()` in MySQL should be backed by atomic Postgres PL/pgSQL RPC functions (`SECURITY INVOKER` using `auth.uid()` or `SECURITY DEFINER` gated to `service_role` with explicit `user_id` ownership checks):
1. **`public.save_analysis_with_chat_exchange_tx(...)`** — Atomically creates/locks `chat_conversations`, inserts `brief_analyses`, replaces `checklist_items`, inserts user + assistant `chat_messages`, and updates `chat_conversations.updated_at`.
2. **`public.persist_updated_analysis_tx(...)`** — Atomically updates `brief_analyses` (preserving `original_snapshot`), replaces `checklist_items`, and updates the matching assistant turn in `chat_messages`.
3. **`public.begin_analysis_idempotency_tx(...)`** — Atomically locks `(user_id, idempotency_key)` with `pg_advisory_xact_lock` / `FOR UPDATE`, handles expired/stale `in_progress` replacement, detects `422` fingerprint conflicts, returns `completed` replay payloads, or returns `in_progress`.
4. **`public.delete_all_user_records_tx(p_user_id uuid)`** (`service_role` only) — Atomically deletes user rows across `checklist_items`, `brief_analyses`, `chat_messages`, `chat_conversations`, `analysis_idempotency`, `otp_challenges`, and `profiles`.

---

## 6. Required Source-Code Modifications

### 6.1 Database & Configuration Layer
1. **`backend/src/config/env.js`:**
   - Remove the `MYSQL_URL` startup warning and `env.mysql` block (or make it obsolete).
   - Enforce Supabase config warnings (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`) as required for both Auth and persistent Postgres storage.
2. **`backend/src/config/mysql.js`:**
   - Remove/decommission MySQL connection pool and `mysql2/promise` dependency.
3. **`backend/package.json` & `package.json`:**
   - Remove `mysql2` from `backend/package.json` dependencies.
   - Replace `"test:mysql"` with `"test:supabase"` (e.g., `tests/supabaseIntegration.test.js`).
   - Update `"migrate"` (or point to Supabase migration verification / SQL instructions; never require `MYSQL_URL`).
4. **`backend/src/config/supabase.js`:**
   - Keep `supabase` (anon/publishable client for Auth), `supabaseAdmin` (`service_role` client for OTP, idempotency, admin auth, and transactional RPCs), and `createUserClient(accessToken)` (RLS-enforced user client for user-owned tables).
   - Update `checkSupabaseHealth()` to verify:
     1. Supabase Auth reachability (`supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1 })` or lightweight auth check)
     2. Supabase Postgres table & schema readiness across all 7 required tables (`profiles`, `otp_challenges`, `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, `analysis_idempotency`) plus required RPC functions, returning `{ connected, schemaReady, missingTables, latencyMs }` without leaking credentials/secrets.
5. **`backend/src/config/database.js`:**
   - Replace `"mysql"` mode with `"supabase"`:
     - `hasSupabaseConfig()` checks `url`, `publishableKey`, `secretKey`.
     - `getDatabaseMode()` returns `"supabase"` (when configured) or `"unconfigured"` in production/development (never falls back to SQLite in production/development — keeps `503 SQLITE_DISALLOWED_IN_PRODUCTION`).
     - In `NODE_ENV=test`, keeps `node:sqlite` fallback when `DB_ADAPTER=sqlite` or Supabase DB integration isn't requested (or when `DB_ADAPTER` is unset and tests use SQLite unit mode), and align the SQLite test schema (`analyses` -> `brief_analyses` or consistent `original_snapshot` + `brief_edited` support) so test mode behaves identically to Supabase Postgres.
     - Update `createUnconfiguredDbError()` error message from `"Persistent MySQL database configuration is missing. Set MYSQL_URL..."` to `"Persistent Supabase database configuration is missing. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY in backend environment variables."`
     - Remove all `mysqlConfig` exports (`getMysqlPool`, `closeMysqlPool`, `checkMysqlHealth`, `classifyMysqlError`).
     - Add `classifySupabaseError(error, resourceName)` mapping Postgres/PostgREST errors (`PGRST205` / `42P01` missing table/function -> `503 DB_MIGRATION_REQUIRED`, `23505` duplicate -> `409 DUPLICATE_RECORD`, network/auth failure -> `503 DB_CONNECTION_ERROR`).
6. **`backend/src/app.js`:**
   - Update `GET /api/health/ready` and `GET /api/health` to report `databaseMode: "supabase"` / `supabase: { connected, schemaReady, ... }` instead of `mysql` / `MYSQL_URL`.
7. **`backend/src/db/migrator.js` & `backend/scripts/migrate.js`:**
   - Retire MySQL `migrator.js` / `001_initial_mysql_schema.sql` usage (keep `001_initial_mysql_schema.sql` untouched or archived if desired, do not run MySQL in `npm run migrate`). Update `migrate.js` to validate Supabase schema readiness or apply/verify `supabase/migrations/`.
8. **`backend/.env.example` & `.env.example`:**
   - Remove `MYSQL_*` variables and document `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL` as the sole persistent database & auth configuration.

### 6.2 Services & Controllers
1. **`backend/src/services/otpService.js`:**
   - Replace `createMysqlChallenge`, `verifyMysqlChallenge`, `resendChallenge` MySQL branch, and `invalidateChallenge` MySQL branch with Supabase (`supabaseAdmin`) calls:
     - `createChallenge`: call `supabaseAdmin.rpc("create_otp_challenge_atomic", ...)` and map `HOURLY_LIMIT_EXCEEDED` to `429`.
     - `verifyChallenge`: fetch active/recent challenge metadata by `(id, email, purpose)` via `supabaseAdmin.from("otp_challenges").select(...)`, enforce expiry (`expires_at`) and `attempts >= max_attempts`, verify `scrypt` hash (`verifyOtpHash`), call `supabaseAdmin.rpc("record_failed_otp_attempt", ...)` on mismatch, and call `supabaseAdmin.rpc("consume_otp_challenge", ...)` on match.
     - `resendChallenge`: call `supabaseAdmin.rpc("resend_otp_challenge_atomic", ...)` and map `CHALLENGE_NOT_FOUND` -> `400` and `COOLDOWN_ACTIVE:<n>` -> `429`.
     - `invalidateChallenge`: `supabaseAdmin.from("otp_challenges").update({ invalidated: true }).eq("id", challengeId)`.
2. **`backend/src/services/profileService.js`:**
   - Replace MySQL queries in `getProfileByUserId`, `upsertProfile`, `deleteProfileByUserId` with Supabase queries (`supabaseAdmin.from("profiles")` or user client with `accessToken`), mapping `year_of_study` <-> `year` cleanly.
3. **`backend/src/services/chatService.js`:**
   - Replace `mode === "mysql"` branches in `listConversations`, `createConversation`, `getConversationWithMessages`, `renameConversation`, `deleteConversation`, `saveChatExchange`, and `syncEditedBriefToConversation` with Supabase calls (using `createUserClient(accessToken)` where `accessToken` is supplied to preserve RLS enforcement, or `supabaseAdmin` scoped by `user_id` when called from internal server workflows/tests without user token).
   - Ensure `saveChatExchange` persists `attachment_names` (`jsonb`) and `analysis_id` (`uuid`) on `chat_messages`, and uses atomic ordering/RPC so `updated_at` and message timestamps match.
4. **`backend/src/services/developerBriefService.js`:**
   - Replace all `mode === "mysql"` branches (`saveAnalysis`, `saveAnalysisWithChatExchange`, `linkAnalysisToConversation`, `getUserAnalyses`, `getUserAnalysisById`, `getLatestAnalysisByConversation`, `persistUpdatedAnalysisResult`, `deleteUserAnalysis`, `deleteAllUserRecords`) with Supabase implementations:
     - Store UUID `id`, `original_snapshot` (`jsonb`), `result_json` (`jsonb`), `brief_edited` (`boolean`), `attachment_names` (`jsonb`).
     - Sync relational `checklist_items` atomically via Postgres RPC (`save_analysis_with_chat_exchange_tx` / `persist_updated_analysis_tx` / `sync_checklist_items_tx`) alongside `brief_analyses` and `chat_messages`.
     - Preserve the `checklistCustomized && checklistRows.length === 0` guard consistently in both `getUserAnalysisById` and `getLatestAnalysisByConversation`.
     - Implement `deleteAllUserRecords(userId)` via `delete_all_user_records_tx(p_user_id)`.
5. **`backend/src/services/idempotencyService.js`:**
   - Replace `mode === "mysql"` branches in `beginRequest`, `completeRequest`, `abortRequest` with Supabase (`supabaseAdmin.rpc("begin_analysis_idempotency_tx", ...)` + `supabaseAdmin.from("analysis_idempotency")`), storing `expires_at` / `created_at` / `updated_at` as `timestamptz` ISO timestamps.
6. **`backend/src/services/demoService.js`:**
   - Update `seedDemoWorkspaceForUser` and `deleteDemoWorkspaceDataOnly` to use the `"supabase"` mode path cleanly (atomic `saveAnalysisWithChatExchange` and transactional/scoped cleanup).
7. **`backend/src/controllers/analysis.controller.js`:**
   - Replace `if (db.getDatabaseMode() === "mysql")` with `if (db.getDatabaseMode() === "supabase")` so production uses `saveAnalysisWithChatExchange()` atomically and passes `accessToken` consistently.
8. **`backend/src/controllers/auth.controller.js` & `backend/src/controllers/user.controller.js`:**
   - Update `[mysql]` log prefixes to `[profile]` / `[supabase]`.
   - In `user.controller.js` (`deleteMyAccount`), consider ordering or compensating error handling between `supabaseAdmin.auth.admin.deleteUser(req.user.id)` and `deleteAllUserRecords(req.user.id)` (note: deleting `auth.users` cascades `ON DELETE CASCADE` on all user-owned Supabase tables automatically!).

---

## 7. Required Forward-Only SQL Migrations

Create a forward-only, non-destructive migration directory under `supabase/migrations/`:

### `supabase/migrations/001_supabase_only_schema.sql` (Non-Destructive, Idempotent)
Must **NOT** use `DROP TABLE`, `TRUNCATE`, or `DELETE` on existing data (`profiles` 3 rows, `chat_conversations` 2 rows, `chat_messages` 6 rows, `auth.users` 16 rows).

1. **Extension:** `CREATE EXTENSION IF NOT EXISTS pgcrypto;`
2. **Evolve `public.profiles` (preserve 3 existing rows):**
   - `ALTER TABLE public.profiles` `ADD COLUMN IF NOT EXISTS` for `email`, `dob`, `gender`, `college`, `department`, `year_of_study`, `address`, `photo` (all `text NOT NULL DEFAULT ''`).
   - `ALTER TABLE public.profiles ALTER COLUMN full_name SET DEFAULT '';`
   - `ALTER TABLE public.profiles ALTER COLUMN phone SET DEFAULT '';`
   - `CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(email);`
   - Fix RLS policies on `public.profiles`: add `profiles_insert_own` (`INSERT`, `TO authenticated`, `(select auth.uid()) = id`) and `profiles_delete_own` (`DELETE`, `TO authenticated`, `(select auth.uid()) = id`); upgrade `SELECT`/`UPDATE` policies to use `(select auth.uid()) = id`.
3. **Fix `public.handle_new_user()` trigger function:**
   - `COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', '')`
   - `COALESCE(NEW.raw_user_meta_data ->> 'phone', '')`
   - `COALESCE(NEW.email, '')`
   - `ON CONFLICT (id) DO NOTHING;`
   - `REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;`
4. **Update `public.chat_conversations` indexes & RLS:**
   - `CREATE INDEX IF NOT EXISTS idx_chat_conversations_user_updated ON public.chat_conversations(user_id, updated_at DESC);`
   - Upgrade RLS policies to `TO authenticated` using `(select auth.uid()) = user_id`.
5. **Create `public.brief_analyses`:**
   - Include `original_snapshot jsonb NULL` and `brief_edited boolean NOT NULL DEFAULT false` alongside `id`, `user_id`, `conversation_id`, `project_title`, `conversation_preview`, `attachment_names`, `result_json`, `provider_used`, `created_at`, `updated_at`.
   - Indexes: `(user_id, created_at DESC)` and `(conversation_id)`.
   - RLS enabled + `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies for `TO authenticated` using `(select auth.uid()) = user_id` (and conversation ownership check on `INSERT`/`UPDATE`).
6. **Evolve `public.chat_messages` (preserve 6 existing rows):**
   - `ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS attachment_names jsonb NOT NULL DEFAULT '[]'::jsonb;`
   - `ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS analysis_id uuid NULL REFERENCES public.brief_analyses(id) ON DELETE SET NULL;`
   - Indexes: `idx_chat_messages_user_id` on `(user_id)` and `idx_chat_messages_analysis_id` on `(analysis_id)`.
   - Add missing `UPDATE` RLS policy (`chat_messages_update_own`) and upgrade `SELECT`/`INSERT`/`DELETE` policies to `TO authenticated` using `(select auth.uid())`.
7. **Create `public.checklist_items`:**
   - Composite `PRIMARY KEY (analysis_id, id)` with `analysis_id uuid NOT NULL REFERENCES public.brief_analyses(id) ON DELETE CASCADE` and `user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`.
   - Indexes: `idx_checklist_items_user_id` on `(user_id)` and `idx_checklist_items_analysis_sort` on `(analysis_id, sort_order)`.
   - RLS enabled + `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies for `TO authenticated` checking `(select auth.uid()) = user_id` and parent `brief_analyses` ownership.
8. **Create `public.otp_challenges`:**
   - All columns matching `otpService.js`, partial unique index `uq_otp_active_email_purpose`, RLS enabled, `REVOKE ALL ON public.otp_challenges FROM PUBLIC, anon, authenticated;`.
9. **Create `public.analysis_idempotency`:**
   - `UNIQUE (user_id, idempotency_key)`, `idx_analysis_idempotency_expires`, RLS enabled + `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies for `TO authenticated` (`(select auth.uid()) = user_id`).
10. **Create Atomic PL/pgSQL RPC Functions (`SECURITY DEFINER`, `SET search_path = public`, `GRANT EXECUTE ... TO service_role` only):**
    - `public.create_otp_challenge_atomic(...)`
    - `public.resend_otp_challenge_atomic(...)`
    - `public.record_failed_otp_attempt(...)`
    - `public.consume_otp_challenge(...)`
    - `public.begin_analysis_idempotency_tx(...)`
    - `public.save_analysis_with_chat_exchange_tx(...)`
    - `public.persist_updated_analysis_tx(...)`
    - `public.delete_all_user_records_tx(...)`

*(Note: After applying via `supabase:apply_migration` when approved, Supabase's `supabase_migrations.schema_migrations` table will track the applied migration.)*

---

## 8. Required Tests

### 8.1 Existing Unit & Integration Tests to Update
1. **`backend/tests/databasePersistence.test.js`:**
   - Remove MySQL pool/URL/DDL/error-classification assertions.
   - Verify production/Vercel mode enforces `"supabase"`, disallows SQLite fallback (`503 SQLITE_DISALLOWED_IN_PRODUCTION`), and fails closed (`503 PERSISTENT_DB_UNCONFIGURED`) when Supabase keys are missing.
   - Verify `supabase/migrations/001_supabase_only_schema.sql` contains all 7 tables, non-destructive DDL (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, zero `DROP TABLE` / `TRUNCATE`), RLS policies, and atomic OTP/TX functions.
   - Verify `classifySupabaseError()` maps missing tables (`PGRST205`/`42P01`), duplicate keys (`23505`), and network errors cleanly without leaking credentials.
2. **`backend/tests/observability.test.js`:**
   - Replace the unreachable `MYSQL_URL` test with unreachable/invalid Supabase DB error/timeout test; assert `/api/health/ready` returns `503` and `/api/health` returns `degraded` without exposing secret keys, tokens, or internal URLs.
3. **`backend/tests/reliability.test.js`:**
   - Replace `DB_ADAPTER=mysql` / `delete process.env.MYSQL_URL` unconfigured readiness test with missing Supabase credentials test (`503 not_ready`, `database.mode === "unconfigured"`).
4. **`backend/tests/api.test.js`:**
   - Update `assert.ok(typeof data.mysql?.connected === "boolean")` to check `data.supabase?.connected` / `data.database` and `data.auth?.connected`.
5. **`backend/tests/authProfileReliability.test.js`:**
   - Replace `DB_ADAPTER=mysql` outage check with missing Supabase configuration check (`503`).
6. **`backend/tests/otpAuth.test.js`, `backend/tests/judgeDemoAccount.test.js`, `backend/tests/chatHistory.test.js`, `backend/tests/e2e.test.js`, `backend/tests/reportExportFlow.test.mjs`:**
   - Keep offline deterministic SQLite test mode working cleanly (or mock `supabaseAdmin` cleanly where needed) so `npm test` remains fast and self-contained offline.

### 8.2 New Live Supabase Integration Test (`backend/tests/supabaseIntegration.test.js` / `npm run test:supabase`)
Replaces `backend/tests/mysqlIntegration.test.js` and runs against the real connected Supabase project (`wqkccgbycoxgzwinqjtu`) using disposable test Auth users created and deleted in `finally`:
1. Verify `checkSupabaseHealth()` reports `connected: true`, `schemaReady: true`, and all 7 tables + atomic RPCs ready.
2. Verify `handle_new_user()` trigger succeeds even when creating an Auth user without `phone` in `user_metadata` (e.g., Judge Demo provisioning).
3. Verify `profileService` CRUD (`upsertProfile`, `getProfileByUserId`, clearing optional fields) against `public.profiles`.
4. Verify `otpService` against `public.otp_challenges` + atomic RPCs: creation, hourly limit, wrong-attempt increment via `record_failed_otp_attempt`, cooldown on `resend_otp_challenge_atomic`, expiry rejection, and single-use atomic consumption via `consume_otp_challenge`.
5. Verify `saveAnalysisWithChatExchange`, `updateUserAnalysis`, `updateRequirementItem`, `addChecklistItem`, `updateChecklistItem`, `deleteChecklistItem`, and `syncEditedBriefToConversation` persist across `brief_analyses`, `checklist_items`, `chat_conversations`, and `chat_messages` atomically.
6. Verify `idempotencyService` (`proceed`, `in_progress`, `replay`, `422` payload mismatch) against `public.analysis_idempotency`.
7. Verify RLS enforcement using real user JWTs (`createUserClient(accessToken)`): User B receives `0` rows / `404` / RLS denial when attempting to read, update, or delete User A's profile, chats, messages, analyses, or checklist items, and `anon`/`authenticated` clients cannot read `otp_challenges`.
8. Verify `deleteAllUserRecords` + `supabaseAdmin.auth.admin.deleteUser` cascades and leaves zero orphaned rows.

---

## 9. Next Step (Awaiting Confirmation)

Per instructions, **no migrations, source-code edits, or Vercel changes have been applied yet**.  
Once you approve this plan, the implementation will proceed in order:
1. Author `supabase/migrations/001_supabase_only_schema.sql` and apply it non-destructively to `wqkccgbycoxgzwinqjtu` via `supabase:apply_migration` (preserving all 16 Auth users, 3 profiles, 2 chats, and 6 messages).
2. Refactor `backend/src/` to Supabase-only persistence and remove `mysql2` / `MYSQL_URL` requirements.
3. Update unit tests (`npm test`) and add & run live Supabase integration tests (`npm run test:supabase` + `npm run test:auth`).
4. Verify build, health checks, and readiness for Vercel deployment.
