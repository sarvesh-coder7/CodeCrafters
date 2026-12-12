# BriefReady Database Architecture & Source-of-Truth Specification

**Reconciled:** 2026-12-12  
**Production Database:** MySQL 8.0+ (`mysql2/promise` via `MYSQL_URL`)  
**Identity Provider:** Supabase Auth (`https://wqkccgbycoxgzwinqjtu.supabase.co` — Auth only)

---

## 1. Database Ownership Diagram (Single Source of Truth)

```text
┌───────────────────────────────────────────────────────────────────────────────┐
│                SUPABASE PROJECT: CodeCrafters (wqkccgbycoxgzwinqjtu)          │
├───────────────────────────────────────────────────────────────────────────────┤
│  AUTHORITATIVE: Supabase Auth (auth.* schema)                                 │
│  ├── auth.users          (credentials, email_confirmed_at, app_metadata)      │
│  ├── auth.identities     (provider identity links)                            │
│  └── auth.sessions / auth.refresh_tokens (JWT session lifecycle)              │
│                                                                               │
│  LEGACY / TRANSITIONAL ONLY (public.* schema — unused by Round 3 backend)     │
│  ├── public.profiles (3 rows), public.chat_conversations (2), chat_messages(6)│
│  └── trigger on_auth_user_created -> public.handle_new_user()                 │
│      (Active only for pre-Round-3 bc85b24; retire after Round 3 cutover)      │
└───────────────────────────────────────┬───────────────────────────────────────┘
                                        │ Logical user_id / id (UUID string)
                                        │ (No cross-engine FK; verified via JWT)
                                        ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│                MYSQL 8.0+ PRODUCTION DATABASE (MYSQL_URL)                     │
│                Schema: backend/migrations/001_initial_mysql_schema.sql        │
├───────────────────────────────────────────────────────────────────────────────┤
│  schema_migrations (SHA-256 migration tracking via migrator.js)               │
│                                                                               │
│  profiles (1:1 with Auth user_id) ────[Canonical user profile & photo]        │
│  otp_challenges (1:N by user_id/email) [scrypt OTP hashes + sealed tokens]    │
│  analysis_idempotency (UNIQUE user_id, idempotency_key) [24h replay guard]    │
│                                                                               │
│  chat_conversations (1:N by user_id)                                          │
│    ├──< chat_messages (FK conversation_id ON DELETE CASCADE)                  │
│    │      └── analysis_id (soft reference to brief_analyses.id)               │
│    └──< brief_analyses (FK conversation_id ON DELETE SET NULL)                │
│           ├── original_snapshot JSON (immutable baseline)                     │
│           ├── result_json JSON       (canonical brief + requirements)         │
│           └──< checklist_items (PK analysis_id, id; FK ON DELETE CASCADE)     │
└───────────────────────────────────────────────────────────────────────────────┘

┌───────────────────────────────────────────────────────────────────────────────┐
│                SQLITE TEST ADAPTER (node:sqlite — Test-Only)                  │
├───────────────────────────────────────────────────────────────────────────────┤
│  Active ONLY when NODE_ENV=test and MYSQL_URL is unset.                       │
│  Blocked in production & Vercel (503 SQLITE_DISALLOWED_IN_PRODUCTION).        │
│  Note: Uses integer `analyses` table; does NOT prove live MySQL integrity.    │
└───────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Authoritative Responsibility Matrix (By System & Service)

Every entity has **one** authoritative owner. Derived copies or best-effort mirrors are explicitly documented so no entity has multiple undocumented sources of truth.

### 2.1 System Roles

| System | Role in Round 3 | Explicit Boundaries |
| :--- | :--- | :--- |
| **Supabase Auth** ([supabase.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/supabase.js)) | **Identity Provider Only** | Owns user accounts, password verification, JWT issuance/refresh, `email_confirmed_at`, and trusted `app_metadata` (`demo_account`, `role`). Zero `.from(...)` PostgREST table calls exist in Round 3 code. |
| **MySQL 8.0+** ([mysql.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/mysql.js)) | **Single Persistent App Database** | Owns all 7 business tables (`profiles`, `otp_challenges`, `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, `analysis_idempotency`) plus `schema_migrations`. |
| **SQLite (`node:sqlite`)** ([database.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/database.js)) | **Offline Unit/Integration Test Adapter** | Allowed **only** when `NODE_ENV=test` and `MYSQL_URL` is unset (or `DB_ADAPTER=sqlite` in test mode). Disallowed in `development`, `production`, and `VERCEL` (`503 SQLITE_DISALLOWED_IN_PRODUCTION`). |
| **Supabase PostgreSQL (`public.*`)** | **Legacy Round 2 Footprint (Read-Only / Decommission Pending)** | Currently holds `public.profiles` (3 rows), `public.chat_conversations` (2 rows), `public.chat_messages` (6 rows) used by deployed Round 2 commit `bc85b24`. Unused by Round 3 (`round3-final`); must not be written to by Round 3 and should be backed up and retired after Round 3 cutover. |

### 2.2 Service-to-Database Mapping & Source-of-Truth Rules

| Backend Service / Controller | Production DB Table(s) | Authoritative Source of Truth & Sync Rules |
| :--- | :--- | :--- |
| [profileService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/profileService.js) & [user.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/user.controller.js) | MySQL `profiles` | **Source of truth:** MySQL `profiles`. On `PUT /api/users/me`, non-photo metadata is mirrored best-effort to `supabaseAdmin.auth.admin.updateUserById`. On `GET /api/users/me`, if no MySQL row exists yet, one is auto-seeded from Supabase Auth `user_metadata`. |
| [otpService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/otpService.js) | MySQL `otp_challenges` | **Source of truth:** MySQL `otp_challenges`. Stores `scrypt` OTP hashes, attempt counts, expiry, and AES-256-GCM sealed session/password payloads. |
| [chatService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/chatService.js) | MySQL `chat_conversations`, `chat_messages` | **Source of truth:** MySQL `chat_conversations` and `chat_messages`. Every query scopes by `user_id`. |
| [developerBriefService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/developerBriefService.js) | MySQL `brief_analyses`, `checklist_items`, `chat_conversations`, `chat_messages` | **Brief & requirements source of truth:** `brief_analyses.result_json` (plus immutable `original_snapshot`).<br>**Checklist source of truth:** Relational `checklist_items` (`PK (analysis_id, id)`). Within the same `withTransaction()`, `persistUpdatedAnalysisResult()` syncs `checklist_items`, updates `brief_analyses.result_json`, and updates the linked assistant turn in `chat_messages.content` via `syncEditedBriefToConversation()`. |
| [checklistUtils.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/checklistUtils.js) | None (pure helper) | Stateless normalization, priority calibration, progress calculation, and re-analysis merge logic consumed by `requirementAnalyzer.js` and `developerBriefService.js`. |
| [idempotencyService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/idempotencyService.js) | MySQL `analysis_idempotency` | **Source of truth:** MySQL `analysis_idempotency` (`UNIQUE (user_id, idempotency_key)`). Uses `SELECT ... FOR UPDATE` transactions to prevent duplicate concurrent analyses. |
| [demoService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/demoService.js) | MySQL (via `chatService` & `developerBriefService`) | Seeds and resets the isolated `BrightCare Dental` sample workspace for the Judge Demo account (`app_metadata.demo_account=true`). |

---

## 3. Data Integrity & Ownership Guarantees

### 3.1 Ownership & Relational Rules Verified in Source Code & Migrations

- **Conversations -> User:** `chat_conversations.user_id` is `VARCHAR(64) NOT NULL` indexed by `(user_id, updated_at)`. All list/get/rename/delete/insert queries require `user_id = ?`.
- **Messages -> Conversation & User:** `chat_messages.conversation_id` is `CHAR(36) NOT NULL` with `FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE`. `saveChatExchange()` and `saveAnalysisWithChatExchange()` lock the parent conversation with `WHERE id = ? AND user_id = ? FOR UPDATE` before inserting messages.
- **Analyses -> User & Conversation:** `brief_analyses.user_id` is `VARCHAR(64) NOT NULL`, and `conversation_id` has `FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE SET NULL` (deleting a conversation keeps the saved analysis intact). All reads/updates/deletes filter `WHERE id = ? AND user_id = ?`.
- **Checklist Items -> Analysis & User:** `checklist_items` uses composite `PRIMARY KEY (analysis_id, id)` and `FOREIGN KEY (analysis_id) REFERENCES brief_analyses(id) ON DELETE CASCADE`. Every CRUD operation scopes by `(analysis_id, user_id)`.
- **Edits & Immutable Baseline:** `updateUserAnalysis`, `addRequirementItem`, `updateRequirementItem`, `deleteRequirementItem`, `addChecklistItem`, `updateChecklistItem`, and `deleteChecklistItem` verify ownership via `getUserAnalysisById({ userId, analysisId })`, preserve `originalSnapshot`, and update `brief_analyses`, `checklist_items`, and linked `chat_messages` atomically inside `db.withTransaction()`.
- **Account Deletion (`DELETE /api/users/me`):** `deleteAllUserRecords(userId)` deletes all rows across all 7 MySQL tables inside a single transaction (`checklist_items`, `brief_analyses`, `chat_messages`, `chat_conversations`, `analysis_idempotency`, `otp_challenges`, `profiles`), followed by `supabaseAdmin.auth.admin.deleteUser(userId)`.

### 3.2 Known Integrity Caveats Tracked for Hardening

1. **`chat_messages.analysis_id` soft reference:** Indexed (`idx_chat_messages_analysis`), but [001_initial_mysql_schema.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/migrations/001_initial_mysql_schema.sql) does not define an `ON DELETE SET NULL` foreign key from `chat_messages.analysis_id` to `brief_analyses(id)`, and `deleteUserAnalysis` does not clear `chat_messages.analysis_id`.
2. **Cross-system account deletion ordering:** [user.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/user.controller.js) deletes MySQL records before calling `supabaseAdmin.auth.admin.deleteUser()`; if the Supabase Auth call fails, the MySQL wipe is already committed.
3. **SQLite test schema divergence:** The `node:sqlite` test schema in [database.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/database.js) uses an `analyses` table with integer `AUTOINCREMENT` IDs and omits `original_snapshot` / `brief_edited` columns, and `getLatestAnalysisByConversation()` omits the `checklistCustomized && checklistRows.length === 0` guard used in `getUserAnalysisById()`.
4. **Supabase `handle_new_user()` trigger incompatibility:** On Supabase project `wqkccgbycoxgzwinqjtu`, `on_auth_user_created` executes `public.handle_new_user()`, inserting into `public.profiles (id, full_name, phone)` where `phone` is `NOT NULL` with no default. Creating an Auth user without `user_metadata.phone` (such as [provision-demo.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/scripts/provision-demo.js)) fails unless the trigger is updated or retired.

---

## 4. Environment Configuration & MySQL Connection Behavior

Set `MYSQL_URL` in `backend/.env` or Vercel environment variables (**backend only — never expose to frontend**):

```env
MYSQL_URL=mysql://user:password@host:3306/briefready
# Optional overrides:
# MYSQL_SSL=true
# MYSQL_SSL_CA=/path/to/ca.pem
# MYSQL_POOL_LIMIT=10
# MYSQL_CONNECT_TIMEOUT_MS=10000
# MYSQL_QUERY_TIMEOUT_MS=15000
```

- **Pooling ([mysql.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/mysql.js)):** Module-scoped `mysql2/promise` pool with `waitForConnections: true`, `enableKeepAlive: true`, `idleTimeout: 60000`, and serverless caps (`connectionLimit: 5`, `maxIdle: 2`) under `VERCEL` or `AWS_LAMBDA_FUNCTION_NAME`.
- **TLS:** Automatically enables TLS (`minVersion: "TLSv1.2"`) for remote hosts (not `localhost`, `127.0.0.1`, `::1`), `mysqls://` URLs, `?ssl-mode=REQUIRED`, or `MYSQL_SSL=true`.
- **Fail-Closed Safety:** Missing `MYSQL_URL` returns `503 PERSISTENT_DB_UNCONFIGURED` in production/development and `503` on `GET /api/health/ready`.

---

## 5. Migrations & Safe Production Procedures

### 5.1 MySQL Migrations (`backend/migrations/`)

Version-controlled SQL migrations live in [001_initial_mysql_schema.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/migrations/001_initial_mysql_schema.sql) and are tracked in `schema_migrations` by SHA-256 checksum via [migrator.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/db/migrator.js).

```sql
CREATE DATABASE IF NOT EXISTS briefready CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

```bash
npm run migrate
# or
npm --prefix backend run migrate
```

Never edit an already-applied `.sql` migration file; add a new numbered `002_*.sql` file with safe `CREATE TABLE IF NOT EXISTS` or `ALTER TABLE ... ADD COLUMN` statements.

### 5.2 Backup, Supabase Reconciliation & Cutover Plan (Review Before Applying)

Before applying changes to production:

1. **Take consistent backups:**
   - **MySQL (once provisioned):**
     ```bash
     mysqldump --single-transaction --routines --triggers -h <host> -u <user> -p <database> > briefready_mysql_backup_$(date +%F).sql
     ```
   - **Supabase legacy `public.*` data (before retiring Round 2 tables):** Export `public.profiles`, `public.chat_conversations`, and `public.chat_messages` (`pg_dump` or Supabase CSV/JSON export).
2. **Apply MySQL initial schema:** Run `MYSQL_URL="mysql://..." npm run migrate` and verify `GET /api/health/ready` returns `200 OK` (`database.mode: "mysql"`, `schemaReady: true`).
3. **Remediate Supabase Auth trigger & security lints (non-destructive SQL, apply only after review):**
   - Make `public.handle_new_user()` null-safe (`COALESCE(..., '')`) and `REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;` so `provision-demo.js` succeeds and Supabase Security Advisors `0028`/`0029` are resolved.
   - Enable **Leaked Password Protection** in Supabase Auth.
   - Once Round 3 (`round3-final`) is live on Vercel and legacy records are backed up/migrated, drop the obsolete `on_auth_user_created` trigger and decommission `public.chat_messages`, `public.chat_conversations`, and `public.profiles` cleanly.

---

## 6. Verification Status (2026-12-12)

| Verification Scope | Command | Result | What It Proves / Does Not Prove |
| :--- | :--- | :--- | :--- |
| **Offline Unit & Persistence Tests** | `npm test` | **PASS (`94/94`)** | Verifies SQL DDL invariants, fail-closed `503` guards, TLS/serverless pool parsing, secret redaction, and repository logic against **mocked Auth/SMTP/AI and `node:sqlite`**. **Does NOT prove live MySQL integrity.** |
| **Live Supabase Auth Lifecycle** | `npm run test:auth` | **PASS (`1/1`)** | Verified live reachability, user creation, sign-in, JWT `getUser`, refresh rotation, metadata update, and user deletion against `wqkccgbycoxgzwinqjtu`. |
| **Real MySQL Integration Suite** | `npm run test:mysql` | **BLOCKED (exit `1`)** | Fails immediately with `BLOCKED: MYSQL_URL is not configured`. Must be executed against the provisioned production/staging MySQL 8.0+ database before Round 3 sign-off. |
