# BriefReady — System Architecture

**Updated:** 2026-12-12  
**Production Target:** Vercel (`briefready`) + Supabase Auth (`wqkccgbycoxgzwinqjtu`) + MySQL 8.0+ (`MYSQL_URL`)

---

## 1. High-Level Overview & Ownership Boundary

BriefReady uses a decoupled client/server architecture built around a Vite-bundled HTML/JS/CSS frontend and an Express 4 REST API backend:

- **Supabase Auth** is used **exclusively for user identity** (authentication, JWT verification, refresh sessions, and trusted `app_metadata` demo flags).
- **MySQL 8.0+** (`mysql2/promise`) is the **single source of truth** for all persistent application records (`profiles`, `otp_challenges`, `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, and `analysis_idempotency`).
- **SQLite (`node:sqlite`)** is an isolated **test-only** adapter active solely when `NODE_ENV=test` without `MYSQL_URL`, and explicitly blocked in production and Vercel (`503 SQLITE_DISALLOWED_IN_PRODUCTION`).
- **Legacy Supabase PostgreSQL (`public.*`):** Remaining `public.profiles`, `public.chat_conversations`, and `public.chat_messages` tables in Supabase project `wqkccgbycoxgzwinqjtu` belong to the pre-Round-3 deployment (`bc85b24`) and are unused by Round 3 backend code (see [DATABASE.md](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/DATABASE.md) for the reconciliation & decommission plan).

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    Frontend (frontend/ + Vite -> dist/)                 │
│  index, about, analysepage, history, profile, login, registration.html  │
│  script.js (Auth/Chat/Demo/Streams)  brief-report-export.js (Review/PDF)│
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ HTTPS / HttpOnly Cookie Auth + CSRF Origin
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                       Express Backend (backend/src)                     │
│  Helmet CSP • CORS • CookieParser • Morgan • RateLimiters • Multer      │
├─────────────────────────────────────────────────────────────────────────┤
│  Routes: /api/auth  /api/users  /api/analyse  /api/chats  /api/history  │
├──────────────────────────────────┬──────────────────────────────────────┤
│ Services & Persistence           │ AI & Document Processing             │
│ - profileService / otpService    │ - documentProcessor (PDF/DOCX/TXT)   │
│ - demoService (Seed/Reset)       │ - imageProcessor (JPG/PNG/WEBP + OCR)│
│ - chatService / idempotency      │ - providerManager (Gemini -> Groq)   │
│ - developerBriefService          │ - analysis.schema.js (Zod)           │
│ - checklistUtils                 │ - sourceEvidence.js (Exact Quote)    │
└───────────┬──────────────────────┴──────────────────┬───────────────────┘
            │                                         │
            ▼                                         ▼
┌───────────────────────────────┐        ┌────────────────────────────────┐
│   Supabase Auth (Identity)    │        │  MySQL 8.0+ (Source of Truth)  │
│  wqkccgbycoxgzwinqjtu         │        │  001_initial_mysql_schema.sql  │
│ - auth.users / auth.sessions  │        │ - profiles / otp_challenges    │
│ - JWT getUser & refreshSession│        │ - chat_conversations / messages│
│ - app_metadata.demo_account   │        │ - brief_analyses (orig+edited) │
│                               │        │ - checklist_items (relational) │
│ (No Round 3 app tables in PG) │        │ - analysis_idempotency         │
└───────────────────────────────┘        └────────────────────────────────┘
```

---

## 2. Backend Module Layout (`backend/src/`)

- **`config/`**:
  - [env.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/env.js): Loads `backend/.env` and root `.env`; configures `mysql`, `supabase`, `smtp`, `upload`, `ai` (`gemini` primary, `groq,astra,grok` fallbacks), and `demo` flags.
  - [mysql.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/mysql.js): `mysql2/promise` connection pool with remote TLS detection, serverless pool caps (`VERCEL`), query timeouts, parameterized queries, and `withTransaction()`.
  - [database.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/database.js): Routes persistence to MySQL (`mysql`); allows `node:sqlite` solely under `NODE_ENV=test` without `MYSQL_URL` and throws `503 SQLITE_DISALLOWED_IN_PRODUCTION` in production/Vercel.
  - [supabase.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/supabase.js): Auth-only Supabase SDK clients (`supabase` anon client + server-only `supabaseAdmin`). Legacy Supabase Postgres SQL was archived to [LEGACY_SUPABASE_POSTGRES_SCHEMA.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/archive/LEGACY_SUPABASE_POSTGRES_SCHEMA.sql).
- **`migrations/` & `db/`**:
  - [001_initial_mysql_schema.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/migrations/001_initial_mysql_schema.sql): InnoDB `utf8mb4` schema + foreign keys + JSON columns.
  - [migrator.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/db/migrator.js) & [migrate.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/scripts/migrate.js): Idempotent migration runner tracking SHA-256 checksums in `schema_migrations`.
- **`ai/`**:
  - [geminiProvider.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/ai/providers/geminiProvider.js): Primary Gemini REST adapter (`GEMINI_MODEL`, default `gemini-2.5-flash`), structured `responseSchema`, `responseMimeType: "application/json"`, `inlineData` images, thinking-part filtering, and timeout cancellation.
  - [providerManager.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/ai/providerManager.js): Bounded timeouts, transient retry, single schema-correction retry, fallback orchestration, and honest `providerUsed`/`usedFallback` reporting.
- **`services/`, `validators/` & `utils/`**:
  - `documentProcessor.js`, `imageProcessor.js`, `fileValidation.js`, `requirementAnalyzer.js`, `analysis.schema.js`, `sourceEvidence.js`, `briefFormatter.js`, `checklistUtils.js`, `otpService.js`, `demoService.js`, `profileService.js`, `chatService.js`, `developerBriefService.js`, `idempotencyService.js`.

---

## 3. Analysis Execution & Deployment (`vercel.json`)

1. `POST /api/analyse` enforces Auth, CSRF origin check, `analyseLimiter`, Multer `UUID.tmp` magic-byte validation, and optional `X-Idempotency-Key` backed by MySQL `analysis_idempotency`.
2. When `Accept: application/x-ndjson` is requested, emits real backend stage updates (`uploading` -> `extracting` -> `analyzing` -> `validating` -> `checklist` -> `saving`).
3. Zod validation + exact normalized quote verification run before atomically persisting the conversation, messages, brief, immutable `originalSnapshot`, and relational `checklist_items` in a single MySQL transaction (`saveAnalysisWithChatExchange`).
4. [vercel.json](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/vercel.json) routes `/api/(.*)` to `backend/` (Express) and `/(.*)` to `frontend/` (Vite `dist/`).
