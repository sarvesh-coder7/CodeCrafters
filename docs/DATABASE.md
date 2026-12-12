# BriefReady Database Architecture (MySQL)

## Overview

BriefReady uses **MySQL 8.0+** (via `mysql2/promise` in [mysql.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/mysql.js)) as the single persistent database for all application data:

- User profiles (`profiles`)
- OTP verification challenges (`otp_challenges`)
- Chat conversations & messages (`chat_conversations`, `chat_messages`)
- Project analyses, original AI snapshots & edited briefs (`brief_analyses`)
- Relational development checklist items (`checklist_items`)
- Idempotent submission guards (`analysis_idempotency`)

**Supabase Auth** (`supabase.auth.*` / `supabaseAdmin.auth.*`) handles user authentication tokens and identity verification only. No parallel Supabase PostgreSQL application storage is used, and temporary SQLite (`node:sqlite`) is strictly confined to offline automated test runs (`NODE_ENV=test` without `MYSQL_URL`) and blocked in production (`NODE_ENV=production` or `VERCEL`).

---

## Entity Relationships

```text
Supabase Auth User (user_id)
  ├──< profiles (1:1, PK id = auth user id)
  ├──< otp_challenges (1:N, indexed on email, purpose, created_at)
  ├──< analysis_idempotency (1:N, UNIQUE (user_id, idempotency_key))
  ├──< chat_conversations (1:N, indexed on (user_id, updated_at))
  │       ├──< chat_messages (1:N, FK conversation_id CASCADE)
  │       └──< brief_analyses (1:N, FK conversation_id SET NULL)
  └──< brief_analyses (1:N, JSON original_snapshot & result_json)
          └──< checklist_items (1:N, PK (analysis_id, id), FK analysis_id CASCADE)
```

---

## Environment Configuration (Backend Only)

Set `MYSQL_URL` in `backend/.env` or your deployment environment variables. **Never expose `MYSQL_URL` to frontend code.**

```env
MYSQL_URL=mysql://user:password@host:3306/briefready
# Optional overrides:
# MYSQL_SSL=true
# MYSQL_SSL_CA=/path/to/ca.pem
# MYSQL_POOL_LIMIT=10
# MYSQL_CONNECT_TIMEOUT_MS=10000
# MYSQL_QUERY_TIMEOUT_MS=15000
```

### Connection Pool, TLS & Serverless Behavior ([mysql.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/mysql.js))
- **Pooling:** Reuses a module-scoped `mysql2/promise` pool with `waitForConnections: true`, `enableKeepAlive: true`, `idleTimeout: 60000`, and lower serverless defaults (`connectionLimit: 5`, `maxIdle: 2`) when `VERCEL` or `AWS_LAMBDA_FUNCTION_NAME` is detected.
- **TLS:** Automatically enables TLS (`minVersion: "TLSv1.2"`) for remote hosts (any host other than `localhost`, `127.0.0.1`, `::1`), `mysqls://` URLs, `?ssl-mode=REQUIRED`, or `MYSQL_SSL=true`. Supports custom CA certificates via `MYSQL_SSL_CA`.
- **Timeouts & Safety:** Enforces `connectTimeout` (`10s` default) and per-query `timeout` (`15s` default), parameterized `?` bindings on every SQL statement, explicit `withTransaction()` boundaries, and secret-redacting logger rules (`mysql://...` URIs redacted).

---

## Database Migrations

Version-controlled SQL migrations live in [backend/migrations/](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/migrations/001_initial_mysql_schema.sql) and are tracked cleanly in the `schema_migrations` table via SHA-256 checksums ([migrator.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/db/migrator.js)).

### Commands

Create the target MySQL database first (if it does not exist yet):

```sql
CREATE DATABASE IF NOT EXISTS briefready CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Run migrations (safe and idempotent — never drops tables or erases existing data):

```bash
npm run migrate
# or
npm --prefix backend run migrate
```

To add future schema updates:
1. Never edit an already-applied `.sql` file in `backend/migrations/`.
2. Create the next numbered file, e.g. `backend/migrations/002_add_feature.sql`, using safe `ALTER TABLE ... ADD COLUMN` or `CREATE TABLE IF NOT EXISTS ...` statements.
3. Run `npm run migrate` again.

---

## Safe Backup & Legacy Data Migration Procedure

Before deploying schema updates or migrating existing records into MySQL:

1. **Take a consistent backup:**
   ```bash
   mysqldump --single-transaction --routines --triggers -h <host> -u <user> -p <database> > briefready_backup_$(date +%F).sql
   ```
2. **Apply MySQL migrations:**
   ```bash
   MYSQL_URL="mysql://..." npm run migrate
   ```
3. **Migrate legacy records safely:** Export JSON/CSV rows per user from any prior data store, upsert users cleanly by `id` into `profiles`, insert `chat_conversations` before `chat_messages` and `brief_analyses`, and populate `checklist_items` using parameterized transactions (`INSERT IGNORE` / `ON DUPLICATE KEY UPDATE`).
4. **Verify health readiness:**
   ```bash
   GET /api/health/ready
   ```
   Returns `200 OK` (`database.mode: "mysql"`, `schemaReady: true`) only when the database connection and all 7 application tables are healthy.

---

## Integration Verification Against a Real MySQL Instance

Run the dedicated MySQL integration suite against your configured `MYSQL_URL`:

```bash
npm run test:mysql
# or
npm --prefix backend run test:mysql
```

[mysqlIntegration.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/mysqlIntegration.test.js) tests real connectivity, migration execution, profile persistence, OTP persistence/consumption/lockout, transactional chat + analysis saves + rollback, checklist CRUD + progress tracking, cross-user ownership isolation, backend pool restart persistence, and cascade deletion.

---

## MySQL Verification Report (2026-12-12)

### Environment & Configuration Check (Task 1)
- Inspected `MYSQL_URL` across [backend/.env](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/.env), [.env](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/.env), and process environment variables without printing secrets: **`MYSQL_URL` is not configured (`process.env MYSQL_URL set: false`, no MySQL keys in `.env` files)**.
- Verified production/serverless deployment safeguards in [database.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/database.js) and [mysql.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/mysql.js):
  - `checkMysqlHealth()` reports `{ connected: false, schemaReady: false, error: "MYSQL_URL is not configured." }`.
  - `requirePersistentDatabase()` fails closed with **HTTP `503` (`PERSISTENT_DB_UNCONFIGURED`)**.
  - Production/Vercel runtime (`VERCEL=1` / `NODE_ENV=production`) explicitly rejects `DB_ADAPTER=sqlite` with **HTTP `503` (`SQLITE_DISALLOWED_IN_PRODUCTION`)** and configures serverless pool sizing (`connectionLimit: 5`, `maxIdle: 2`) plus TLS `minVersion: "TLSv1.2"` for remote hosts.
  - Database connection failure test against an unreachable port (`127.0.0.1:1`) cleanly returned sanitized **HTTP `503` (`DB_CONNECTION_ERROR`)** without leaking credentials.

### Executed MySQL Commands & Observed Outcomes
- `npm run migrate` -> **Blocked (exit `1`):** `[migrate] ERROR: MYSQL_URL is not configured.`
- `npm run test:mysql` -> **Blocked (exit `1`):** `BLOCKED: MYSQL_URL is not configured. Set MYSQL_URL in backend/.env or environment variables to run real MySQL integration tests.`

### Live Task Matrix

| Task Scope | Status | Notes |
| :--- | :--- | :--- |
| Task 1: `MYSQL_URL` configuration & fail-closed checks | **Verified** | Confirmed unconfigured `MYSQL_URL`, `503` unconfigured guard, TLS/serverless pool parsing, and production SQLite prohibition. |
| Task 13: Database connection failure handling | **Verified** | Unreachable port returned sanitized `DB_CONNECTION_ERROR` (`503`) with zero secret exposure. |
| Tasks 2–4: Server connection, migrations, table verification | **Blocked** | Requires a configured `MYSQL_URL` pointing to a reachable MySQL 8+ server (`npm run migrate`). |
| Tasks 5–12 & 14: Live `test:mysql` suite (chat, analysis, edit, checklist, restart recovery, multi-user isolation, MySQL rollback) | **Blocked** | Offline `node:sqlite` tests are **not** treated as MySQL proof. Re-run `npm run test:mysql` once `MYSQL_URL` is provisioned. |

