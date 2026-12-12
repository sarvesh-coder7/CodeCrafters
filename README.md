# BriefReady

**Team:** MONARCH'S  
**Category:** CrowdCrafters Hackathon Round 3 Submission  

BriefReady is an AI-powered project requirement analysis and developer handoff platform that turns unstructured client conversations, documents, and screenshots into a concise, source-verified 6-section requirement review.

---

## 1. Project Overview

Software projects frequently stall or go over budget because raw client emails, chat transcripts, and attachments contain conflicting wishes, implied scope, and missing constraints. BriefReady processes client conversations and supporting files, separates explicitly stated facts from unclear or absent requirements, verifies every confirmed statement against an exact client quote, and outputs a structured review ready for developer handoff and client follow-up.

---

## 2. Problem Statement

General AI summaries tend to invent unrequested database schemas, API blueprints, or tech stacks while paraphrasing or fabricating client agreement. Developers and business analysts need a trustworthy pre-development review that:
- Never converts assumptions into confirmed scope.
- Shows the **verbatim client wording** behind every confirmed requirement.
- Surfaces ambiguity, missing constraints, practical next steps, and exact questions to ask the client.
- Persists conversations, analyses, and authentication safely across refreshes and deployments.

---

## 3. Proposed Solution

BriefReady combines an accessible Warm Cream & Muted Gold web workspace with an Express.js analysis pipeline backed by **Supabase** (Auth + PostgreSQL):
- **Structured Review & Interactive Editing:** Forces AI outputs into a strict Zod-validated schema containing *Project Brief*, *Confirmed Requirements* (with exact source evidence & re-verification on material edits), *Unclear Requirements*, *Missing Requirements*, interactive *Development Checklist*, and *Client Questions*.
- **Strict Quote Verification:** Backend logic checks every `confirmed` quote word-for-word (whitespace and letter-case normalized) against combined client text and extracted files, automatically demoting empty, partial, or fabricated quotes to *Unclear* with an `Unverified` indicator.
- **Persistent Multi-Provider Reliability:** Supports configurable primary/fallback AI providers (`gemini` primary with `groq,astra,grok` fallbacks), bounded timeouts (`AI_TIMEOUT_MS`), overall execution deadlines (`AI_TOTAL_DEADLINE_MS`), persistent idempotency keys (`X-Idempotency-Key`), two-step Email OTP auth, and client-side PDF generation (`jspdf`).

---

## 4. Target Users

- **Software Developers & Tech Leads** preparing to scope or build from client notes.
- **Business Analysts & Product Managers** reviewing messy stakeholder threads before sprint kickoff.
- **Freelancers & Digital Agencies** producing transparent, client-ready scope confirmation PDFs.

---

## 5. Key Features Actually Implemented

- **Two-Step Email OTP Authentication & Persistent Sessions:** Registration and login verified via 6-digit `scrypt`-hashed OTP codes (random salt + `timingSafeEqual`), `AES-256-GCM` sealed session payloads & `HttpOnly` encrypted refresh cookies, transparent access-token rotation, CSRF same-origin protection, and Helmet CSP headers.
- **Strict 6-Section Requirement Analysis:** Rejects ungrounded blueprints and isolates client attachments inside `<CLIENT_SOURCE_DATA>` blocks against prompt injection.
- **Exact Source Evidence Verification:** Verifies verbatim quotes and demotes unverified items automatically before saving or displaying.
- **Persistent Chat Sidebar, Analysis History & Checklist Tracking:** Supabase PostgreSQL (`profiles`, `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, `otp_challenges`, `analysis_idempotency`) enforced by Row Level Security (RLS), authenticated user-scoped clients, and atomic PostgreSQL RPC transactions.
- **One-Click Example Loader & Clean PDF Export:** Interactive "Load Example Client Requirement" helper (never auto-submits) and downloadable branded PDF matching on-screen sections without exposing empty sections.
- **Separated Health Probes:** Instant liveness (`/api/health/live`), database readiness (`/api/health/ready`), diagnostic overview (`/api/health`, optional `?deep=true` for SMTP), and `/api/ai/health`.

---

## 6. Supported File Formats

| Type | Supported Formats | Extraction / Processing Method | Limits & Restrictions |
| :--- | :--- | :--- | :--- |
| **Documents** | `.pdf`, `.docx`, `.txt` | `pdf-parse` with page-level text extraction (text PDF), `mammoth` (DOCX OOXML container), UTF-8 / UTF-16 BOM decoding (TXT). | Scanned/image-only PDFs with insufficient extractable text are detected and flagged with a clear warning (no fabricated content). Legacy `.doc` files are rejected with conversion instructions to `.docx` or `.pdf`. |
| **Images** | `.jpg`/`.jpeg`, `.png`, `.webp` | Routed directly to vision-capable AI models (`gemini` `inlineData`); falls back to isolated Tesseract OCR when vision is unavailable, disclosing OCR-only limitations. | `.gif` is explicitly rejected (`400`) because neither AI vision `inlineData` nor OCR handles animated/paletted GIF frames reliably — convert to PNG, JPG, or WEBP. If both vision models fail and OCR yields no readable text, request fails cleanly (`503`) rather than silently discarding images. |
| **Upload Controls & Cleanup** | Extension + MIME + magic-byte signature verified | Uploaded via Multer to random `UUID.tmp` filenames (client filenames/MIMEs never trusted on disk) and removed after success, validation error, abort, or periodic stale-file sweep. | Max **10 MB per file**, max **10 files**, max **30 MB total per request**, empty (`0`-byte) files rejected, duplicate content deduplicated with notice. |

---

## 7. Technology Stack

- **Frontend:** HTML5, CSS3, Vanilla ES Modules, Vite (`8.4.0`), `jspdf` (`4.2.1`), `jspdf-autotable` (`5.0.9`)
- **Backend:** Node.js (22+), Express (`4.21.2`), Zod (`3.24.2`), Helmet (`8.0.0`), CORS (`2.8.5`), Morgan (`1.12.1`), Multer (`1.4.5-lts.1`), `express-rate-limit` (`7.5.0`), `cookie-parser` (`1.4.7`), Nodemailer (`10.6.4`)
- **Document & OCR:** `pdf-parse` (`1.1.1`), `mammoth` (`1.8.0`), `tesseract.js` (`5.1.1`)
- **Database & Auth:** Supabase PostgreSQL & Supabase Auth (`@supabase/supabase-js` `2.120.0`), plus isolated `node:sqlite` for `NODE_ENV=test` offline tests only
- **AI Providers:** Groq, Google Gemini, Astra AI, Grok (xAI) via Fetch API
- **Testing & Hosting:** Node built-in test runner (`node --test`), Microsoft Edge CDP smoke script, Vercel multi-service config (`vercel.json`)

---

## 8. Architecture Overview

- The frontend serves seven multi-page HTML entrypoints (`index.html`, `about.html`, `analysepage.html`, `history.html`, `login.html`, `profile.html`, `registration.html`) styled by a cohesive warm cream/ivory/muted-gold design system (`frontend/css/style.css`).
- Client actions communicate with Express under `/api/*` via `HttpOnly` session cookies and `X-Idempotency-Key` headers.
- Express authenticates requests via Supabase Auth, enforces PostgreSQL Row Level Security and `user_id` ownership checks, runs document/image extraction, orchestrates AI provider fallback (`gemini` primary with `groq,astra,grok` fallbacks) with strict Zod validation + verbatim quote verification, persists results atomically in Supabase PostgreSQL via RPC transactions, and returns clean JSON or NDJSON progress streams.
- Full diagrams and sequence flows live in [docs/ARCHITECTURE.md](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/ARCHITECTURE.md).

---

## 9. Project Folder Structure

```text
CodeCrafters/
├── frontend/
│   ├── assets/
│   ├── css/
│   │   └── style.css
│   ├── js/
│   │   ├── services/
│   │   │   └── brief-report-export.js
│   │   └── script.js
│   ├── about.html
│   ├── analysepage.html
│   ├── history.html
│   ├── index.html
│   ├── login.html
│   ├── package.json
│   ├── package-lock.json
│   ├── profile.html
│   ├── registration.html
│   └── vite.config.js
├── supabase/
│   └── migrations/
│       ├── 20261212102508_enable_pgcrypto_extension.sql
│       ├── 20261212102554_supabase_only_tables_and_rls.sql
│       ├── 20261212102955_supabase_only_otp_and_save_functions.sql
│       └── 20261212103017_supabase_only_update_analysis_function.sql
├── backend/
│   ├── src/
│   │   ├── ai/
│   │   │   ├── providers/
│   │   │   └── providerManager.js
│   │   ├── config/
│   │   ├── controllers/
│   │   ├── middleware/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── templates/
│   │   ├── utils/
│   │   ├── validators/
│   │   ├── app.js
│   │   └── server.js
│   ├── scripts/
│   │   ├── migrate.js
│   │   └── provision-demo.js
│   ├── tests/
│   ├── .env.example
│   ├── .gitignore
│   ├── package.json
│   └── package-lock.json
├── docs/
│   ├── archive/
│   │   └── LEGACY_SUPABASE_POSTGRES_SCHEMA.sql
│   ├── API.md
│   ├── ARCHITECTURE.md
│   ├── AUTHENTICATION.md
│   ├── DATABASE.md
│   ├── FEATURES.md
│   ├── FINAL_QA_REPORT.md
│   ├── ROADMAP.md
│   ├── ROUND3_BASELINE.md
│   ├── ROUND3_CURRENT_STATUS.md
│   ├── ROUND3_IMPROVEMENTS.md
│   ├── SECURITY.md
│   └── TESTING.md
├── scripts/
│   ├── browser-smoke.mjs
│   └── dev.js
├── submission/
│   └── BriefReady_Final_Product.pdf
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── vercel.json
├── vite.config.js
└── README.md
```

---

## 10. Prerequisites

- **Node.js 22+** (required for `node:test`, `node:sqlite`, and `node --watch`)
- **npm 10+**
- **Supabase Project** (Supabase Auth + PostgreSQL; `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`)
- **At least one AI Provider API Key** (`GROQ_API_KEY`, `GEMINI_API_KEY`, `ASTRA_API_KEY`, or `GROK_API_KEY`)
- **SMTP Credentials** (e.g., Gmail App Password) for sending 6-digit OTP emails

---

## 11. Installation (From Fresh Clone)

```bash
git clone <repository-url>
cd CodeCrafters
npm install
npm --prefix backend install
```

---

## 12. Environment Configuration

Copy the backend environment template and fill in your credentials (never commit `.env` files):

```bash
cp backend/.env.example backend/.env
```

Key variables in `backend/.env`:

| Variable | Purpose |
| :--- | :--- |
| `NODE_ENV`, `PORT` | Runtime mode (`development` / `production`) and API port (`5000`). |
| `FRONTEND_URL`, `CORS_ORIGIN` | Allowed frontend origins for CORS/CSRF validation. |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | Supabase project URL, publishable/anon key, and backend-only secret/service-role key for Auth and PostgreSQL. |
| `OTP_ENCRYPTION_KEY` | Secret used to seal short-lived OTP session payloads cleanly in production. |
| `AI_PRIMARY_PROVIDER`, `AI_FALLBACK_PROVIDERS` | Provider priority (`gemini` default primary, `groq,astra,grok` fallbacks). |
| `AI_TIMEOUT_MS`, `AI_TOTAL_DEADLINE_MS`, `AI_MAX_RETRIES` | Bounded per-provider timeout (`18000` default), total deadline (`40000` default), retries (`1` default). |
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `ASTRA_API_KEY`, `GROK_API_KEY` | API credentials for configured AI providers. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SENDER_EMAIL`, `SENDER_NAME` | Outbound email settings for OTP verification. |
| `DEMO_LOGIN_ENABLED`, `DEMO_ACCOUNT_EMAIL`, `DEMO_ACCOUNT_PASSWORD` | Optional public Judge Demo evaluator access (`true` to enable; empty disables demo panel). |

---

## 13. Supabase PostgreSQL Database Setup & Forward-Only Migrations

BriefReady uses **Supabase PostgreSQL** exclusively for persistent production storage (`profiles`, `otp_challenges`, `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, and `analysis_idempotency`).

1. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` in `backend/.env`.
2. Ensure the forward-only SQL migrations in [supabase/migrations/](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/supabase/migrations/) are applied to your Supabase project (`supabase db push` or Supabase SQL Editor).
3. Verify schema & RPC readiness:
   ```bash
   npm run migrate
   ```
4. Verify live readiness via `GET /api/health/ready`.

> Production (`NODE_ENV=production` or `VERCEL`) strictly requires Supabase credentials and rejects SQLite fallback (`503 PERSISTENT_DB_UNCONFIGURED` / `503 SQLITE_DISALLOWED_IN_PRODUCTION`). See [docs/SUPABASE_DATABASE.md](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/SUPABASE_DATABASE.md).

---

### Judge Demo Account Provisioning & Interactive Flow (Evaluators)

To allow CrowdCrafters judges to explore BriefReady immediately while keeping two-step email OTP strictly enforced for all ordinary users:

1. Create or configure a dedicated non-admin demo user in **Supabase Auth** (`email_confirm: true` and trusted server-side `app_metadata: { "demo_account": true, "role": "demo" }`) by setting `DEMO_ACCOUNT_EMAIL` + `DEMO_ACCOUNT_PASSWORD` in `backend/.env` and running:
   ```bash
   npm run provision:demo
   ```
   *(Never commit real demo passwords to GitHub or use a personal/admin account.)*
2. Set `DEMO_LOGIN_ENABLED=true` in `backend/.env` and your hosting environment variables (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` must also be configured).
3. On `login.html`, BriefReady reads `GET /api/auth/demo-config` and reveals the **Judge Demo Account** panel displaying:
   - Public demo email & password with individual **Copy** buttons and **Copy Demo Credentials**.
   - **Try Demo Account** (`POST /api/auth/demo-login`, rate-limited at `15` attempts per `15m` per IP) which verifies `email_confirm` and `app_metadata.demo_account`, sets secure `HttpOnly` session cookies without exposing tokens to browser JavaScript, and opens the isolated **BrightCare Dental Appointment Portal (Sample Review)** project.
4. Inside the interactive workspace, judges can:
   - Inspect original client conversation notes, verified source quotes, and `Original AI Comparison`.
   - Edit the project brief inline, modify/add checklist tasks, change task priorities (`high`/`medium`/`low`), mark tasks completed, copy clarification questions, and export the formatted PDF report.
   - Refresh the browser to confirm edits persist, or click **Restore Sample Data** (`POST /api/auth/demo-reset`) to restore the original sample state on demand (no automatic destructive resets across active sessions).
5. **Demo Safety Controls:** The demo account has zero admin privileges, is isolated by `user_id`, and blocks profile/password/role edits and account deletion (`403 DEMO_ACTION_FORBIDDEN`). Ordinary users still go through mandatory email OTP on `/api/auth/login`.
6. Run `npm run smoke:demo` to verify the complete Judge Demo browser flow locally (mocked Auth + SQLite test harness).

---

## 14. Running Frontend & Backend

- **Start both frontend and backend together (root):**
  ```bash
  npm run dev
  ```
- **Start backend only (`http://localhost:5000`):**
  ```bash
  npm run dev:backend
  ```
- **Start frontend only (`http://localhost:5173`, proxying `/api` to backend):**
  ```bash
  npm run dev:frontend
  ```

---

## 15. Running Tests & Checks

```bash
# Run full automated test suite (94 tests across 18 suites; mocked AI/Auth/SMTP + test SQLite)
npm test

# Verify against live configured Supabase Auth & PostgreSQL
npm run test:supabase
npm run test:auth

# Syntax-check frontend & backend entrypoints
npm run lint

# Run headless Chromium browser smoke journey against built dist/
npm run smoke:browser
```

See [docs/TESTING.md](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/TESTING.md) for the complete test matrix and observed results.

---

## 16. Production Build & Start

```bash
npm run build
npm start
```

`npm run build` outputs the compiled frontend pages into `dist/` (which Express serves automatically when present).

---

## 17. Vercel Deployment Instructions

[`vercel.json`](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/vercel.json) defines a two-service Vercel project (`frontend/` static service + `backend/` Express service routing `/api/(.*)` -> `backend` and `/(.*)` -> `frontend`).

1. Ensure the forward-only migrations in `supabase/migrations/` are applied to your Supabase project and verified via `npm run migrate` and `npm run test:supabase`.
2. In Vercel Project Settings -> **Environment Variables**, configure `NODE_ENV=production`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`, `OTP_ENCRYPTION_KEY`, `CORS_ORIGIN`, `FRONTEND_URL`, SMTP variables, and at least one AI provider key.
3. Deploy via Vercel CLI (`vercel --prod`) or connected Git integration, then check `GET /api/health/live` and `GET /api/health/ready`.

---

## 18. API Endpoint Summary

| Group | Endpoints | Notes |
| :--- | :--- | :--- |
| **Health** | `GET /api/health/live`, `GET /api/health/ready`, `GET /api/health`, `GET /api/ai/health` | Liveness, DB readiness, optional `?deep=true` SMTP check, safe AI provider config overview. |
| **Auth** | `POST /api/auth/register`, `POST /api/auth/verify-registration-otp`, `POST /api/auth/resend-registration-otp`, `POST /api/auth/login`, `POST /api/auth/verify-login-otp`, `POST /api/auth/resend-login-otp`, `GET /api/auth/demo-config`, `POST /api/auth/demo-login`, `POST /api/auth/demo-reset`, `GET /api/auth/me`, `POST /api/auth/logout` | Two-step Email OTP for ordinary users, IP-rate-limited Judge Demo login, and `HttpOnly` session cookies with refresh rotation. |
| **Users** | `GET /api/users/me`, `PATCH /api/users/me`, `DELETE /api/users/me` | Authenticated profile retrieval, updates, and cascading account deletion. |
| **Analysis** | `POST /api/analyse`, `POST /api/analyzer/analyze` | Multipart upload + conversation review returning 6 evidence-grounded sections; supports `X-Idempotency-Key`. |
| **Chats** | `GET /api/chats`, `POST /api/chats`, `GET /api/chats/:id`, `PATCH /api/chats/:id`, `DELETE /api/chats/:id` | Persistent Supabase PostgreSQL conversation history protected by RLS and `user_id` ownership checks. |
| **History** | `GET /api/history`, `GET /api/history/:id`, `PATCH /api/history/:id`, `DELETE /api/history/:id`, `/api/history/:id/requirements*`, `/api/history/:id/checklist*` | Persistent saved briefs, editable requirements/evidence, checklist CRUD, and ownership checks. |

Full request/response rules are documented in [docs/API.md](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/API.md).

---

## 19. Troubleshooting

- **`PERSISTENT_DB_UNCONFIGURED` (`503`):** Production requires `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` plus applied migrations in `supabase/migrations/`.
- **Port `5000` already in use:** Stop the existing Node server or change `PORT` in `backend/.env` and matching `VITE_API_BASE_URL`.
- **AI timeout or `503 AI_PROVIDERS_UNAVAILABLE`:** Verify configured provider API keys and check `GET /api/ai/health`.
- **Legacy `.doc` or `.gif` rejected:** Convert `.doc` files to `.docx`/`.pdf` and `.gif` images to `.png`/`.jpg`/`.webp` before uploading.

---

## 20. Known Limitations

- Rate limits (`express-rate-limit`) use in-memory stores per server process; multi-instance serverless scaling should pair with a shared Redis store.
- CSP retains `'unsafe-inline'` in `style-src` for rich PDF/report styling (`script-src` remains strictly `'self'`).
- Scanned image-only PDFs are detected and surfaced as limitations rather than OCR-processed automatically.
- No third-party PM tool sync (Jira/Linear/GitHub Issues) or multi-user collaborative workspace exists yet.
