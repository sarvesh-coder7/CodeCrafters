# BriefReady — System Architecture

## 1. High-Level Overview

BriefReady uses a decoupled client/server architecture built around a Vite-bundled HTML/JS/CSS frontend and an Express 4 REST API backend, using **Supabase Auth** exclusively for user identity and **MySQL 8.0+** (`mysql2/promise`) for persistent application records. (An isolated `node:sqlite` adapter exists solely for `NODE_ENV=test` / local automated tests without `MYSQL_URL` and is explicitly blocked in production and Vercel.)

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
│   Supabase Auth (Identity)    │        │    MySQL Database (mysql2)     │
│ - Sign-up/login/refresh       │        │ - profiles / otp_challenges    │
│ - Trusted app_metadata flags  │        │ - chat_conversations / messages│
└───────────────────────────────┘        │ - brief_analyses (orig+edited) │
                                         │ - checklist_items              │
                                         │ - analysis_idempotency         │
                                         └────────────────────────────────┘
```

---

## 2. Backend Module Layout (`backend/src/`)

- **`config/`**:
  - `env.js`: Loads `backend/.env` and root `.env`; configures `mysql`, `supabase`, `smtp`, `upload`, `ai` (`gemini` primary, `groq,astra,grok` fallbacks), and `demo` flags.
  - `mysql.js`: `mysql2/promise` connection pool with remote TLS detection, serverless pool caps (`VERCEL`), query timeouts, parameterized queries, and `withTransaction()`.
  - `database.js`: Routes persistence to MySQL (`mysql`); allows `node:sqlite` solely under `NODE_ENV=test` without `MYSQL_URL` and throws `503 SQLITE_DISALLOWED_IN_PRODUCTION` in production/Vercel.
  - `supabase.js`: Auth-only Supabase SDK clients (`supabase` anon client + server-only `supabaseAdmin`). Note: legacy Supabase Postgres SQL was archived cleanly to [LEGACY_SUPABASE_POSTGRES_SCHEMA.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/archive/LEGACY_SUPABASE_POSTGRES_SCHEMA.sql) and removed from `supabase/migrations/`.
- **`migrations/` & `db/`**:
  - [001_initial_mysql_schema.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/migrations/001_initial_mysql_schema.sql): InnoDB `utf8mb4` schema + foreign keys + JSON columns.
  - `migrator.js` & `scripts/migrate.js`: Idempotent migration runner tracking SHA-256 checksums in `schema_migrations`.
- **`ai/`**:
  - `providers/geminiProvider.js`: Primary Gemini REST adapter (`GEMINI_MODEL`, default `gemini-2.5-flash`), structured `responseSchema`, `responseMimeType: "application/json"`, `inlineData` images, thinking-part filtering, and timeout cancellation.
  - `providerManager.js`: Bounded timeouts, transient retry, single schema-correction retry, fallback orchestration, and honest `providerUsed`/`usedFallback` reporting.
- **`services/`, `validators/` & `utils/`**:
  - `documentProcessor.js`, `imageProcessor.js`, `fileValidation.js`, `requirementAnalyzer.js`, `analysis.schema.js`, `sourceEvidence.js`, `briefFormatter.js`, `checklistUtils.js`, `otpService.js`, `demoService.js`, `profileService.js`, `chatService.js`, `developerBriefService.js`, `idempotencyService.js`.

---

## 3. Analysis Execution & Deployment (`vercel.json`)

1. `POST /api/analyse` enforces Auth, CSRF origin check, `analyseLimiter`, Multer `UUID.tmp` magic-byte validation, and optional `X-Idempotency-Key`.
2. When `Accept: application/x-ndjson` is requested, emits real backend stage updates (`uploading` -> `extracting` -> `analyzing` -> `validating` -> `checklist` -> `saving`).
3. Zod validation + exact normalized quote verification run before atomically persisting the conversation, messages, brief, immutable `originalSnapshot`, and relational `checklist_items`.
4. [`vercel.json`](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/vercel.json) routes `/api/(.*)` to `backend/` (Express) and `/(.*)` to `frontend/` (Vite `dist/`).
