# BriefReady — Supabase-Only Database Architecture

**Effective Date:** 2026-12-12  
**Production Database & Identity Provider:** Supabase (`https://wqkccgbycoxgzwinqjtu.supabase.co` — PostgreSQL 17 + Supabase Auth via `@supabase/supabase-js`)  
**MySQL Status:** **Completely removed** (`mysql2` uninstalled, `MYSQL_URL` eliminated)

---

## 1. Architecture Overview

BriefReady uses **Supabase** as the single source of truth for both authentication (`auth.*`) and persistent application data (`public.*` PostgreSQL tables):

```text
┌───────────────────────────────────────────────────────────────────────────────┐
│                SUPABASE PROJECT: CodeCrafters (wqkccgbycoxgzwinqjtu)          │
├───────────────────────────────────────────────────────────────────────────────┤
│  SUPABASE AUTH (auth.* schema)                                                │
│  ├── auth.users          (credentials, email_confirmed_at, app_metadata)      │
│  ├── auth.identities     (provider identity links)                            │
│  ├── auth.sessions / auth.refresh_tokens (JWT session lifecycle)              │
│  └── Trigger: on_auth_user_created -> public.handle_new_user()                │
├───────────────────────────────────────────────────────────────────────────────┤
│  SUPABASE POSTGRESQL (public.* schema — RLS Enabled on All 7 Tables)          │
│  ├── public.profiles              (1:1 with auth.users.id, ON DELETE CASCADE) │
│  ├── public.otp_challenges        (server-only, service_role + atomic RPCs)   │
│  ├── public.analysis_idempotency  (UNIQUE user_id, idempotency_key + RPC)     │
│  ├── public.chat_conversations    (1:N by user_id, ON DELETE CASCADE)         │
│  │     ├──< public.chat_messages  (FK conversation_id CASCADE, analysis_id)  │
│  │     └──< public.brief_analyses (FK conversation_id SET NULL)               │
│  │            └──< public.checklist_items (PK analysis_id, id; FK CASCADE)    │
│  └── supabase_migrations.schema_migrations (forward-only migration tracking)  │
└───────────────────────────────────────────────────────────────────────────────┘

┌───────────────────────────────────────────────────────────────────────────────┐
│                SQLITE TEST ADAPTER (node:sqlite — Test-Only)                  │
├───────────────────────────────────────────────────────────────────────────────┤
│  Active ONLY when NODE_ENV=test and DB_ADAPTER != supabase.                   │
│  Strictly blocked in development, production, and Vercel                      │
│  (503 SQLITE_DISALLOWED_IN_PRODUCTION).                                       │
└───────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Client Usage & Row-Level Security (RLS) Model

Configured in [backend/src/config/supabase.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/supabase.js) and [backend/src/config/database.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/database.js):

| Client | Key Used | Scope & Usage |
| :--- | :--- | :--- |
| `supabase` | `SUPABASE_PUBLISHABLE_KEY` | Public Auth flows (`signInWithPassword`, `getUser`, `refreshSession`). Never falls back to `SUPABASE_SECRET_KEY`. |
| `createUserClient(accessToken)` | `SUPABASE_PUBLISHABLE_KEY` + user Bearer JWT | **Primary client for user-owned records** (`profiles`, `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, `analysis_idempotency`). Enforces PostgreSQL RLS (`(select auth.uid()) = user_id` / `id`) on every query and `SECURITY INVOKER` RPC. |
| `supabaseAdmin` | `SUPABASE_SECRET_KEY` | **Trusted server-side only**: `otp_challenges` management, `auth.admin.*` user lifecycle, schema health check (`check_supabase_schema_ready`), pre-session registration profile sync, and account cleanup. |

### Production Fail-Closed Rules
- In `NODE_ENV=production` or `VERCEL`:
  - `SQLite` is disallowed (`503 SQLITE_DISALLOWED_IN_PRODUCTION`).
  - `DB_ADAPTER=mysql` is rejected (`503 UNSUPPORTED_DB_ADAPTER`).
  - Missing `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, or `SUPABASE_SECRET_KEY` fails closed (`503 PERSISTENT_DB_UNCONFIGURED`).

---

## 3. PostgreSQL Tables & Ownership Guarantees

1. **`public.profiles`**
   - `id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE`
   - Columns: `email`, `full_name`, `phone`, `dob`, `gender`, `college`, `department`, `year_of_study`, `address`, `photo`, `created_at`, `updated_at`.
   - RLS (`authenticated`): `SELECT`, `INSERT`, `UPDATE`, `DELETE` where `(select auth.uid()) = id`.
   - Auto-seeded safely on `auth.users` insert via `public.handle_new_user()` (`COALESCE(..., '')`, `ON CONFLICT (id) DO NOTHING`).

2. **`public.chat_conversations`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE`, `title`, `created_at`, `updated_at`.
   - RLS (`authenticated`): `SELECT`, `INSERT`, `UPDATE`, `DELETE` where `(select auth.uid()) = user_id`.

3. **`public.brief_analyses`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE`, `conversation_id uuid NULL REFERENCES public.chat_conversations(id) ON DELETE SET NULL`, `project_title`, `conversation_preview`, `attachment_names jsonb`, `original_snapshot jsonb`, `result_json jsonb`, `brief_edited boolean`, `provider_used`, `created_at`, `updated_at`.
   - RLS (`authenticated`): `SELECT`, `INSERT`, `UPDATE`, `DELETE` where `(select auth.uid()) = user_id` (plus parent conversation ownership check on `INSERT`/`UPDATE`).

4. **`public.chat_messages`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `conversation_id uuid REFERENCES public.chat_conversations(id) ON DELETE CASCADE`, `user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE`, `role IN ('user', 'assistant')`, `content`, `attachment_names jsonb`, `analysis_id uuid NULL REFERENCES public.brief_analyses(id) ON DELETE SET NULL`, `created_at`.
   - RLS (`authenticated`): `SELECT`, `INSERT`, `UPDATE`, `DELETE` enforcing both `(select auth.uid()) = user_id` and ownership of `chat_conversations`.

5. **`public.checklist_items`**
   - Composite primary key `(analysis_id, id)`, `analysis_id uuid REFERENCES public.brief_analyses(id) ON DELETE CASCADE`, `user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE`.
   - Columns: `title`, `description`, `category` (`deliverable` | `pending_decision` | `missing_requirement`), `priority` (`high` | `medium` | `low`), `status` (`pending` | `in_progress` | `completed`), `source_requirement_id`, `reason`, `is_manual`, `is_new`, `sort_order`, `created_at`, `updated_at`.
   - RLS (`authenticated`): `SELECT`, `INSERT`, `UPDATE`, `DELETE` enforcing `(select auth.uid()) = user_id` and parent `brief_analyses` ownership.

6. **`public.otp_challenges`** *(Server-Only)*
   - `id uuid PRIMARY KEY`, `user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE`, `email`, `purpose IN ('registration', 'login')`, `otp_salt`, `otp_hash` (`scrypt`), `attempts`, `max_attempts`, `expires_at`, `last_sent_at`, `sealed_session` (`AES-256-GCM`), `invalidated`, `consumed_at`, `created_at`.
   - Partial unique index `uq_otp_active_email_purpose` on `(email, purpose) WHERE consumed_at IS NULL AND invalidated = false`.
   - RLS enabled with zero `anon`/`authenticated` policies and `REVOKE ALL FROM PUBLIC, anon, authenticated`.

7. **`public.analysis_idempotency`**
   - `UNIQUE (user_id, idempotency_key)`, `request_fingerprint`, `status IN ('in_progress', 'completed')`, `response_json jsonb`, `expires_at`, `created_at`, `updated_at`.
   - RLS (`authenticated`): `SELECT`, `INSERT`, `UPDATE`, `DELETE` where `(select auth.uid()) = user_id`.

---

## 4. Atomic PostgreSQL Functions (RPCs)

### 4.1 OTP Functions (`SECURITY DEFINER`, `service_role` only)
- `create_otp_challenge_atomic(...)` — Advisory lock per `(email, purpose)`, 10/hour limit, invalidates prior unconsumed challenges, inserts new challenge.
- `resend_otp_challenge_atomic(...)` — Enforces 60s cooldown and delegates atomically to `create_otp_challenge_atomic`.
- `record_failed_otp_attempt(...)` — Atomically increments `attempts` and invalidates on reaching `max_attempts`.
- `consume_otp_challenge(...)` — `FOR UPDATE` row lock, validates unconsumed/non-invalidated/unexpired/under-limit, marks `consumed_at`, clears `sealed_session`.

### 4.2 Transactional App Functions (`SECURITY INVOKER` — RLS Enforced for User JWTs)
- `save_analysis_tx(...)` — Atomically inserts `brief_analyses` and ordered `checklist_items`.
- `save_chat_exchange_tx(...)` — Locks/creates `chat_conversations`, inserts user + assistant `chat_messages`, updates `chat_conversations.updated_at`.
- `save_analysis_with_chat_exchange_tx(...)` — Atomically persists conversation, `brief_analyses`, `checklist_items`, and user + assistant `chat_messages` in one transaction.
- `persist_updated_analysis_tx(...)` — Atomically updates `brief_analyses` (preserving `original_snapshot`), upserts `checklist_items` with `sort_order`, and syncs the linked assistant message in `chat_messages`.
- `begin_analysis_idempotency_tx(...)` — Advisory lock + `FOR UPDATE` check handling `proceed`, `in_progress`, `replay`, and `conflict`.

### 4.3 Health Verification (`SECURITY DEFINER`, `service_role` only)
- `check_supabase_schema_ready()` — Verifies presence of all 7 required tables and 9 required RPC functions for `GET /api/health/ready` and `npm run migrate`.

---

## 5. Forward-Only Migrations (`supabase/migrations/`)

Applied in order to `wqkccgbycoxgzwinqjtu`:
1. [20261212102508_enable_pgcrypto_extension.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/supabase/migrations/20261212102508_enable_pgcrypto_extension.sql)
2. [20261212102554_supabase_only_tables_and_rls.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/supabase/migrations/20261212102554_supabase_only_tables_and_rls.sql)
3. [20261212102955_supabase_only_otp_and_save_functions.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/supabase/migrations/20261212102955_supabase_only_otp_and_save_functions.sql)
4. [20261212103017_supabase_only_update_analysis_function.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/supabase/migrations/20261212103017_supabase_only_update_analysis_function.sql)
5. [20261212103604_fix_persist_updated_analysis_ambiguity.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/supabase/migrations/20261212103604_fix_persist_updated_analysis_ambiguity.sql)

Never modify already-applied migration files or run destructive `DROP`/`TRUNCATE` commands against production; add a new numbered forward-only migration file for future changes.

---

## 6. Verification Commands

```bash
# Verify Supabase Auth + PostgreSQL schema & RPC readiness
npm run migrate

# Run full automated offline unit/API test suite
npm test

# Run live Supabase Auth & PostgreSQL integration tests
npm run test:supabase
npm run test:auth

# Lint & build frontend bundle
npm run lint
npm run build
```
