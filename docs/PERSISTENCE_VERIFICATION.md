# BriefReady — Persistent-State Verification Report

**Report Date:** 2026-12-12  
**Target Production Database (Round 3 Architecture):** MySQL 8.0+ (`MYSQL_URL`)  
**Identity Provider:** Supabase Auth (`CodeCrafters` / `wqkccgbycoxgzwinqjtu`)  
**Overall Production Persistence Status:** **INCOMPLETE / BLOCKED (Missing `MYSQL_URL` in Production & Local `.env`)**

> **Release & Verification Gate:** Per verification policy (*"The feature must not be marked complete unless the data was retrieved after the relevant restart and reauthentication tests"* and *"Do not treat Supabase Auth verification as proof of MySQL persistence"*), persistent-state verification against BriefReady's production MySQL database **cannot be marked complete** because `MYSQL_URL` is not configured in Vercel (`prj_WPL95ghux6A0BSMrjQfNiu4ltFeC`), `.env`, or `backend/.env`.

---

## 1. Executive Summary by Verification Layer

| Layer | Status | Evidence & Scope | Proves Production MySQL Persistence? |
| :--- | :--- | :--- | :---: |
| **Production MySQL (`MYSQL_URL`)** | **BLOCKED** | `MYSQL_URL` is unset in Vercel (`filter_project_envs`), `.env`, `backend/.env`, and process env (`ENV MYSQL_URL set: False`). `npm run migrate` and `npm run test:mysql` fail immediately (`exit 1`). | **No — Blocked** |
| **Supabase Auth & Schema (MCP + Live Test)** | **VERIFIED (Identity Only)** | `CodeCrafters` (`wqkccgbycoxgzwinqjtu`) is `ACTIVE_HEALTHY`; `npm run test:auth` passed (`1/1`) against live Supabase Auth. | **No** (Auth identity only; app data lives in MySQL) |
| **Offline Persistence & Isolation Harness (`node:sqlite` + Mocked Auth)** | **PASS (Test Harness Only)** | `npm test` (`94/94`), `npm run smoke:browser` (`13/13`), `npm run smoke:demo` (`8/8`) passed using `node:sqlite` and mocked Auth/AI/SMTP. | **No** (`node:sqlite` is blocked in production/Vercel) |

---

## 2. Actual Operations Performed & Observed Results

### 2.1 Production Database Configuration & Migration Checks (Part 8)

1. **Checked `MYSQL_URL` across Vercel, `.env`, `backend/.env`, and process environment:**
   - Vercel `filter_project_envs` (`prj_WPL95ghux6A0BSMrjQfNiu4ltFeC`): `MYSQL_URL` is **absent** from both `production` and `preview` environments.
   - Local `.env` and `backend/.env`: No `MYSQL_URL` configured.
   - Process environment: `ENV MYSQL_URL set: False`. (Note: A local Windows `MySQL80` service is running on the workstation, but no `MYSQL_URL` or production MySQL credentials are configured, and local unconfigured services are not the production database.)
2. **Executed `npm run migrate`:**
   - **Result:** **Failed / Blocked (`exit 1`)**
   - **Observed Output:**
     ```text
     [env] Warning: Missing MYSQL_URL. Persistent MySQL storage requires MYSQL_URL to be configured.
     [migrate] ERROR: MYSQL_URL is not configured.
     [migrate] Set MYSQL_URL in backend/.env or your environment variables before migrating.
     ```
3. **Executed `npm run test:mysql` ([mysqlIntegration.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/mysqlIntegration.test.js)):**
   - **Result:** **Failed / Blocked (`exit 1`)**
   - **Observed Output:**
     ```text
     AssertionError [ERR_ASSERTION]: BLOCKED: MYSQL_URL is not configured. Set MYSQL_URL in backend/.env or environment variables to run real MySQL integration tests.
     ```

### 2.2 Supabase MCP Identity & Schema Checks (Part 8)

Inspected connected Supabase project `CodeCrafters` (`wqkccgbycoxgzwinqjtu`, `https://wqkccgbycoxgzwinqjtu.supabase.co`, Postgres `17.12.0.002`, `ACTIVE_HEALTHY`):
- **Identity tables (`execute_sql`):** `auth.users` (`16` rows), `auth.identities` (`16` rows), `auth.sessions` (`27` rows), `auth.refresh_tokens` (`27` rows).
- **Live Auth lifecycle (`npm run test:auth`):** **PASS (`1/1`, `5.58s`)** — verified live reachability, password rejection, disposable user creation, sign-in, JWT `getUser`, `refreshSession`, `updateUserById`, and cleanup `deleteUser`.
- **Legacy Round 2 `public.*` tables:** `public.profiles` (`3` rows), `public.chat_conversations` (`2` rows), `public.chat_messages` (`6` rows), `list_migrations`: `[]` (unused by Round 3 backend code).

### 2.3 Expanded MySQL Persistence Test Suite ([mysqlIntegration.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/mysqlIntegration.test.js))

Updated [mysqlIntegration.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/mysqlIntegration.test.js) so that once a real `MYSQL_URL` is configured, `npm run test:mysql` executes end-to-end against MySQL covering:
- **Part 1 & 2:** Migrations (`schema_migrations`), `profiles`, `otp_challenges` (hash, wrong-attempt increment, single-use consume), atomic `chat_conversations` + `chat_messages` + `brief_analyses` + `checklist_items` + `attachment_names` + `original_snapshot` + `confirmed` evidence + `questions`, plus edits to project title, confirmed requirement (`updateRequirementItem`), and checklist title/priority/status (`updateChecklistItem`).
- **Part 5:** Backend pool shutdown (`mysqlConfig.closePool()`) and full reload verification from MySQL (`brief_analyses`, `checklist_items`, `chat_messages` JSON sync).
- **Part 6:** `idempotencyService` (`beginRequest` -> `in_progress` lock -> `completeRequest` -> `replay`) and repeated identical checklist updates.
- **Part 7:** Cross-user isolation (`userB` blocked from reading, updating, or deleting `userA`'s analysis, checklist, and conversation) + cascade deletion (`deleteUserAnalysis`, `deleteAllUserRecords`).

---

## 3. Parts 1–7 Status Matrix (Production MySQL vs. Test Harness)

| Verification Scope | Production MySQL (`MYSQL_URL`) | Offline Test Harness (`node:sqlite` + Mocked Auth) | Notes |
| :--- | :---: | :---: | :--- |
| **Part 1: All 15 Entity Types Persisted** | **BLOCKED** | Verified in `npm test` (`94/94`) | Requires live `MYSQL_URL` + `npm run migrate`. |
| **Part 2: Create Analysis + Edit Brief, Req, Checklist, Priority, Status** | **BLOCKED** | Verified in `npm test` + `smoke:browser` (`13/13`) + `smoke:demo` (`8/8`) | Added requirement, priority, and title edit checks to `mysqlIntegration.test.js`. |
| **Part 3: Browser Refresh Reloads Saved State** | **BLOCKED** | Verified in `smoke:browser` & `smoke:demo` | Browser reload verified against SQLite test server only (not `localStorage` fallback). |
| **Part 4: Complete Logout & Re-Login** | **BLOCKED** | Verified in `authProfileReliability.test.js` + `judgeDemoAccount.test.js` + `test:auth` (Auth only) | Full MySQL + Supabase Auth re-login retrieval pending `MYSQL_URL`. |
| **Part 5: Backend Restart & DB Reload** | **BLOCKED** | Covered by `mysqlConfig.closePool()` in `mysqlIntegration.test.js` (blocked) | Cannot verify against production MySQL until `MYSQL_URL` is configured. |
| **Part 6: Duplicate Action / Idempotency & Repeated Checklist Updates** | **BLOCKED** | Verified in `reliability.test.js` & `improvement2Checklist.test.js` | Real MySQL `FOR UPDATE` idempotency check added to `mysqlIntegration.test.js`. |
| **Part 7: Multi-User Isolation (Read, Modify, Delete, Files)** | **BLOCKED** | Verified in `authProfileReliability.test.js`, `databasePersistence.test.js`, `judgeDemoAccount.test.js` | User isolation in MySQL queries (`WHERE ... AND user_id = ?`) pending live `test:mysql`. |

---

## 4. Exact Steps Required to Complete Production Persistence Verification

1. Provision a reachable MySQL 8.0+ database (TLS enabled) and set `MYSQL_URL` in `backend/.env` and Vercel (`production` & `preview`).
2. Apply schema migrations:
   ```bash
   npm run migrate
   ```
3. Run the real MySQL persistence & isolation integration suite:
   ```bash
   npm run test:mysql
   ```
4. Inspect MySQL row persistence directly via SQL (`SELECT` counts and edited values across `profiles`, `otp_challenges`, `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, `analysis_idempotency`).
5. Deploy `round3-final` to Vercel (`main`) and run an end-to-end production browser walkthrough across login, brief/requirement/checklist edits, browser refresh, logout + re-login, duplicate submission, and two-user isolation.
