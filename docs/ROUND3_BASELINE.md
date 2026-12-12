# BriefReady — Round 3 Baseline Audit Report

**Date:** 2026-12-11  
**Branch:** `round3-final` (created from `main` at commit `bc85b24` — *"Updated project"*)  
**Scope:** Complete read-only repository audit and baseline verification prior to Round 3 final evaluation changes. No functional code modifications were made during this audit.

---

## 1. Existing Project Architecture

BriefReady is a full-stack AI-powered project requirement analysis and developer handoff platform structured as a dual-package Node.js + Vite repository:

- **Frontend (`frontend/`):** Multi-page HTML5 / CSS3 / Vanilla ES Module application (`index.html`, `about.html`, `analysepage.html`, `history.html`, `login.html`, `profile.html`, `registration.html`) with a single shared controller (`frontend/js/script.js`) and a lazy-loaded client-side report renderer & PDF exporter (`frontend/js/services/brief-report-export.js` using `jspdf` and `jspdf-autotable`). Vite serves and bundles the pages, proxying `/api/*` to `http://localhost:5000` during local development.
- **Backend (`backend/src/`):** CommonJS Express.js API (`app.js` / `server.js`) protected by `helmet` (CSP currently disabled), `cors`, `cookie-parser`, `express-rate-limit`, and `multer`.
  - **Authentication & OTP (`auth.controller.js`, `otpService.js`, `emailService.js`):** Two-step email OTP verification on both registration and login. Credentials and users live in Supabase Auth (`@supabase/supabase-js`); 6-digit OTP challenges (scrypt-hashed, 5-minute TTL, 5 max attempts, 60s cooldown, 10/hour limit) and AES-256-GCM sealed pending tokens/passwords are stored in local SQLite (`otp_challenges`). Emails are sent via Nodemailer SMTP (`otpEmailTemplate.js`). Authenticated sessions use an `HttpOnly` cookie (`briefready_token`) or `Authorization: Bearer <token>`.
  - **User Profiles (`user.controller.js`):** Reads/updates/deletes `public.profiles` and Supabase `user_metadata` via `supabaseAdmin`.
  - **Requirement Analysis Pipeline (`analysis.controller.js`, `requirementAnalyzer.js`, `providerManager.js`):** Accepts client conversation text plus up to 10 files (10 MB/file, 30 MB/request). Validates file magic bytes (`fileValidation.js`), extracts text from PDF (`pdf-parse`), DOCX (`mammoth`), and TXT (`documentProcessor.js`), runs OCR (`tesseract.js`) + Base64 encoding on images (`imageProcessor.js`), and sends combined context to AI providers (`groq`, `gemini`, `astra`, `grok`) with transient retry/backoff, single-retry schema correction (`analysis.schema.js`), verbatim/token evidence verification (`sourceEvidence.js`), and 20-section canonical report formatting (`briefFormatter.js`). Temporary uploads are deleted in `finally`.
  - **Dual Persistence Layer:**
    1. **Supabase PostgreSQL (`chatService.js`):** RLS-scoped (`createUserClient`) persistence for `chat_conversations` and `chat_messages`, exposed via `/api/chats` and rendered in the `analysepage.html` sidebar and thread view.
    2. **Local SQLite (`database.js`, `developerBriefService.js`):** `node:sqlite` (`DatabaseSync`) storing `analyses` (exposed via `/api/history` and `history.html`), `otp_challenges`, and an unused legacy `users` table.
- **Deployment Target (`vercel.json`):** Configured as a Vercel multi-service project routing `/api/(.*)` to `backend/` (Express) and `/(.*)` to `frontend/`. In monolithic mode (`npm run build && npm start`), `backend/src/app.js` also serves static files from `frontend/dist`, `dist/`, or `frontend/`.

---

## 2. Current Folder Structure

```text
CodeCrafters/
├── .agents/skills/supabase-server/SKILL.md
├── .env                          # Local env (uninspected)
├── .env.example                  # Root env template (outdated vs backend/.env.example)
├── .gitignore
├── README.md
├── package.json                  # Root scripts & dependencies (named "devflow")
├── package-lock.json
├── skills-lock.json
├── vercel.json                   # Vercel multi-service routing config
├── vite.config.js                # Root Vite config (root: "frontend", outDir: "../dist")
├── dist/                         # Production Vite build output (gitignored)
├── scripts/
│   └── dev.js                    # Dual-server launcher with port-in-use guard
├── docs/
│   └── ROUND3_BASELINE.md        # This baseline audit report
├── frontend/
│   ├── package.json              # Frontend package ("briefready-frontend")
│   ├── package-lock.json
│   ├── vite.config.js            # Secondary Vite config (outDir: "dist")
│   ├── index.html
│   ├── about.html
│   ├── analysepage.html
│   ├── history.html
│   ├── login.html
│   ├── profile.html
│   ├── registration.html
│   ├── assets/
│   │   └── Backgroundimg.jpeg
│   ├── css/
│   │   └── style.css             # 1,825 lines
│   └── js/
│       ├── script.js             # 1,993 lines
│       └── services/
│           └── brief-report-export.js  # 484 lines
└── backend/
    ├── .env                      # Backend env (uninspected)
    ├── .env.example              # Backend env template
    ├── .gitignore
    ├── package.json              # Backend package ("briefready-backend")
    ├── package-lock.json
    ├── data/                     # Local SQLite files (gitignored)
    ├── src/
    │   ├── app.js
    │   ├── server.js
    │   ├── ai/
    │   │   ├── providerManager.js
    │   │   └── providers/
    │   │       ├── astraProvider.js
    │   │       ├── geminiProvider.js
    │   │       ├── grokProvider.js
    │   │       └── groqProvider.js
    │   ├── config/
    │   │   ├── database.js
    │   │   ├── env.js
    │   │   └── supabase.js
    │   ├── controllers/
    │   │   ├── analysis.controller.js
    │   │   ├── analyzer.controller.js
    │   │   ├── auth.controller.js
    │   │   ├── chat.controller.js
    │   │   ├── history.controller.js
    │   │   └── user.controller.js
    │   ├── middleware/
    │   │   ├── auth.middleware.js
    │   │   ├── error.middleware.js
    │   │   ├── notFound.middleware.js
    │   │   └── upload.middleware.js
    │   ├── routes/
    │   │   ├── analysis.routes.js
    │   │   ├── analyzer.routes.js
    │   │   ├── auth.routes.js
    │   │   ├── chat.routes.js
    │   │   ├── history.routes.js
    │   │   └── user.routes.js
    │   ├── services/
    │   │   ├── chatService.js
    │   │   ├── developerBriefService.js
    │   │   ├── documentProcessor.js
    │   │   ├── emailService.js
    │   │   ├── imageProcessor.js
    │   │   ├── otpService.js
    │   │   └── requirementAnalyzer.js
    │   ├── templates/
    │   │   └── otpEmailTemplate.js
    │   ├── utils/
    │   │   ├── briefFormatter.js
    │   │   ├── fileValidation.js
    │   │   ├── logger.js
    │   │   ├── response.js
    │   │   └── sourceEvidence.js
    │   └── validators/
    │       └── analysis.schema.js
    └── tests/
        ├── aiProviderManager.test.js
        ├── api.test.js
        ├── chatHistory.test.js
        ├── e2e.test.js
        ├── otpAuth.test.js
        └── requirementAnalyzer.test.js
```

---

## 3. Existing Working Functionality & Baseline Verification

### Baseline Command Results

| Command | Outcome | Scope & Actual Details |
| :--- | :--- | :--- |
| `npm test` | **PASS** (exit `0`) | **27/27 tests passed** across `aiProviderManager.test.js`, `requirementAnalyzer.test.js`, `api.test.js`, `otpAuth.test.js`, and `chatHistory.test.js` (~3.93s). AI, Supabase, and SMTP are mocked in unit/flow tests; `api.test.js` verifies live `/api/health`, `/api/ai/health`, 401 guards, 404 JSON, static HTML serving, and `validateUploadedFile`. |
| `npm run lint` | **PASS** (exit `0`) | Runs `node --check` on `frontend/js/script.js`, `backend/src/server.js`, and `backend/src/app.js` only. No ESLint, CSS linting, or syntax checks on remaining 30+ JS files. |
| `node --test backend/tests/e2e.test.js` | **FAIL** (exit `1`) | **7/14 assertions passed, 7/14 failed.** Stale test suite written for pre-OTP/pre-Supabase auth and `status: "ok"`. Excluded from `backend/package.json` `"test"` script. |
| `npm run build` | **PASS** (exit `0`) | Root `vite build` transformed 213 modules in 313ms and emitted all 7 HTML pages + bundled JS/CSS/assets into `dist/`. |

### Verified Working Features

1. **Multi-Page Frontend & Auth Gate:** Navigation, mobile drawer (`menuToggle` / `navBackdrop`), `LOGIN` / avatar navbar state, and `analysepage.html` redirect guard.
2. **2-Step Email OTP Registration & Login:** Input validation, Supabase user creation/sign-in, scrypt-hashed 6-digit OTP generation, branded HTML/text email delivery via Gmail SMTP, resend cooldown (60s), attempt lockout (5), expiry (5m), and `HttpOnly` cookie + Bearer token issuance.
3. **Multi-Provider AI Analysis:** Priority/fallback chain (`groq`, `gemini`, `astra`, `grok`), transient error retry/backoff, 429 long-retry skip, single schema-correction retry, and `/api/ai/health` diagnostics without secret leakage.
4. **Document & Image Processing:** Magic-byte validation (`fileValidation.js`), text extraction for `.txt`, `.docx`, `.pdf`, legacy `.doc` warning, image OCR via `tesseract.js` + Base64 encoding, and automatic temp file cleanup.
5. **Evidence-Grounded Canonical Report & PDF Export:** Quote verification (`sourceEvidence.js`), placeholder stripping + 20-section canonical report generation (`briefFormatter.js`), mixed narrative/list/callout/table DOM rendering, `Copy Brief`, and A4 portrait/landscape PDF export (`brief-report-export.js`).
6. **Persistent Chat History (Supabase):** `GET/POST/PATCH/DELETE /api/chats` with UUID validation, RLS-scoped user isolation (`createUserClient`), sidebar search, new chat, rename, delete, URL `?chat=<id>` deep-linking, and multi-turn context injection (last 5 user messages).
7. **Legacy SQLite History & Profile API:** `/api/history` CRUD in SQLite and `/api/users/me` (`GET`/`PATCH`/`DELETE`) backed by Supabase `profiles` + `user_metadata`.

---

## 4. Known Defects, Security Weaknesses, Duplicates & Risks

### 4.1 Critical / High-Severity Defects & Risks

1. **Serverless / Multi-Instance Failure from Local SQLite (`database.js`, `otpService.js`, `developerBriefService.js`):**
   - `vercel.json` targets Vercel serverless deployment, where `database.js` writes SQLite to `/tmp/briefready.db`. `/tmp` is ephemeral and isolated per serverless instance:
     - **Auth breakage:** An OTP challenge created on one instance (`POST /api/auth/register` or `/login`) cannot be verified on another instance (`verify-*`), causing intermittent 400 errors.
     - **Data loss:** `/api/history` analyses stored in SQLite disappear on cold starts or instance recycling.
     - **Rate-limit bypass:** Hourly OTP send limits and `inFlightRequests` deduplication (`analysis.controller.js`) are per-instance only.
2. **Session Expiry Mismatch (1-Hour Supabase JWT vs. 7-Day Cookie):**
   - `auth.controller.js` sets `briefready_token` cookie `maxAge` to 7 days, storing only `session.access_token` (typically valid for 1 hour in Supabase) with no `refresh_token` handling. Users are unexpectedly logged out with `401` after ~1 hour.
   - `POST /api/auth/logout` clears the cookie without revoking the Supabase session.
3. **Missing Supabase Database Schema & RLS Migrations:**
   - No `.sql` schema or migration files exist in the repository for `public.profiles`, `public.chat_conversations`, or `public.chat_messages`. Fresh environment setup or evaluation deployments cannot reproduce required tables, foreign keys (`ON DELETE CASCADE`), indexes, or RLS policies.
4. **Failing E2E Test Suite (`backend/tests/e2e.test.js`):**
   - 7/14 assertions fail because `e2e.test.js`: expects `data.status === "ok"` instead of `"healthy"`; omits required `phone` on `/api/auth/register`; expects immediate `201` + cookie without OTP verification; calls live Supabase without mocks; passes integer `userId: 1` to `saveAnalysis` (Supabase IDs are UUIDs); and leaves `test-briefready.db` behind.
5. **Raw Password Sealed in SQLite During Pending Registration (`auth.controller.js:183`):**
   - Pending registration seals the plaintext password via `otpService.sealSessionToken(data.password)` until OTP verification. Additionally, `otpService.getEncryptionKey()` falls back to a hardcoded string (`"briefready-local-dev-key"`) when `SUPABASE_SECRET_KEY` and `SMTP_PASSWORD` are unset.
6. **Dual / Divergent History Storage (`history.html` vs. `analysepage.html`):**
   - `/api/analyse` saves to both SQLite (`analyses`) and Supabase (`chat_conversations`/`chat_messages`), while `history.html` only queries SQLite `/api/history` and `analysepage.html` only queries Supabase `/api/chats`. Deleting in one UI leaves stale records in the other.
7. **Unprotected Legacy Route (`backend/src/routes/analyzer.routes.js`):**
   - `POST /api/analyzer/analyze` invokes `analyse` without `analyseLimiter` (unlike `POST /api/analyse`), allowing unthrottled AI/OCR resource consumption by authenticated users.
8. **Serverless OCR & AI Timeout Risk:**
   - `tesseract.js` worker initialization/language loading + `AI_TIMEOUT_MS=45000` with retries across 4 providers can exceed serverless execution timeouts (10s–60s) and memory budgets on Vercel.

### 4.2 Medium-Severity Defects & Incomplete Features

9. **CSS / JS Class Mismatch & Duplicate CSS Block:**
   - `script.js` (`renderAnalysisResult`) outputs `.brief-report__toolbar` and `.brief-report__actions`, whereas `frontend/css/style.css` defines `.brief-report-toolbar` and `.brief-report-actions` (single hyphen) — leaving the report header toolbar unstyled.
   - `frontend/css/style.css` duplicates the entire `MIXED SRS BRIEF REPORT` CSS section (lines 1142–1262 and 1264–1392) with conflicting rules.
10. **Incomplete Profile Management & Dead Photo Listeners:**
    - `profile.html` displays 9 fields (`dob`, `gender`, `college`, `department`, `year`, `address`, etc.) that `registration.html` never collects, and has no UI to edit profile fields (`PATCH /api/users/me`) or delete the account (`DELETE /api/users/me`).
    - `script.js` binds listeners to `#profilePhoto` / `#photoPreview` which do not exist in any HTML file, and falls back to external `https://placehold.co/...` URLs when `user.photo` is empty.
    - `deleteMyAccount` (`user.controller.js`) clears the cookie without matching `httpOnly`/`sameSite`/`secure` options and leaves SQLite `analyses` rows orphaned.
11. **Prompt / Schema / Formatter / Fallback Drift:**
    - `requirementAnalyzer.js` `SYSTEM_PROMPT` requests 12 `blueprint` keys, omitting `userJourneys`, `testing`, `risks`, and `finalSummary` defined in `analysis.schema.js`.
    - `briefFormatter.js` builds 20 numbered sections (ignoring `userJourneys`, `testing`, `risks`), while `script.js` `buildLegacyMixedReport` produces disjointed section numbers (`1, 2, 3, 4, 14, 15, 16, 18, 19`).
12. **O(N) User Enumeration in `findSupabaseUserByEmail` (`auth.controller.js:74`):**
    - Paginates `supabaseAdmin.auth.admin.listUsers` (up to 10 pages × 200 users) on registration/resend, degrading with scale and failing beyond 2,000 users.
13. **Security & UX Polish Gaps:**
    - `helmet({ contentSecurityPolicy: false })` disables CSP completely.
    - `GET /api/health` performs uncached, unthrottled live Supabase + SMTP checks and exposes raw error messages.
    - `script.js` uses `window.prompt` for chat rename, deletes chats/history without confirmation, lacks `try/catch` error feedback on `history.html` view/delete buttons, and `brief-report-export.js` uses `window.alert`.
    - `analysepage.html` `#loginRequired` section is dead UI due to immediate `window.location.replace` in `script.js:122`.
    - `groqProvider.js` only attaches vision images for models matching `/scout|maverick|vision/i`; with default `openai/gpt-oss-120b`, images rely solely on OCR.

### 4.3 Duplicate Functionality & Dependency Bloat

- **Duplicate Vite & Package Configs:** Root `package.json` (`"devflow"`, includes unused `react`, `react-dom`, `react-router-dom`, `axios`, `lucide-react`, `typescript`, `@vitejs/plugin-react`) and root `vite.config.js` (`outDir: "../dist"`) vs. `frontend/package.json` and `frontend/vite.config.js` (`outDir: "dist"`).
- **Duplicate Analysis Route:** `POST /api/analyse` and `POST /api/analyzer/analyze`.
- **Duplicate 404 Handler:** `backend/src/middleware/notFound.middleware.js` vs. unused `notFoundHandler` in `error.middleware.js`.
- **Unused SQLite `users` Table:** Created in `database.js` but superseded by Supabase Auth.

### 4.4 Missing Documentation

- No Supabase DDL / RLS SQL scripts for `profiles`, `chat_conversations`, and `chat_messages`.
- `README.md` omits 2-step Email OTP endpoints & SMTP setup, `/api/chats` endpoints, PDF export (`brief-report-export.js`), `e2e.test.js`, and Vercel deployment requirements.
- Root `.env.example` is stale (mentions unused `JWT_SECRET`; omits Groq, AI provider order, and SMTP variables).

---

## 5. Round 2 Improvements That Must Be Delivered & Hardened for Round 3

1. **Unify & Persist History & OTP in Supabase (Remove Serverless SQLite Fragility):**
   - Move `otp_challenges` and `analyses`/history reads to Supabase (or cleanly unify `history.html` with `/api/chats` / a Supabase `analyses` table) so Vercel multi-instance deployments never lose OTP state or history.
2. **Fix Session & Auth Lifecycle:**
   - Handle Supabase `refresh_token` or align cookie lifetime/refresh behavior; eliminate sealing raw passwords during registration OTP; replace O(N) `listUsers` lookup; revoke session on logout; fix `deleteMyAccount` cookie clearing.
3. **Repair Report Styling, Schema Alignment & Export Consistency:**
   - Fix `.brief-report__toolbar` / `.brief-report__actions` CSS mismatch and remove the duplicate CSS block in `style.css`.
   - Align `SYSTEM_PROMPT`, `analysis.schema.js`, `briefFormatter.js`, and `buildLegacyMixedReport` section structure.
4. **Deliver Complete Profile Experience:**
   - Connect `profile.html` to `PATCH /api/users/me` (and `DELETE /api/users/me`) or remove dead fields/photo listeners, and replace external `placehold.co` fallback with a local SVG/CSS avatar.
5. **Fix E2E Suite & Expand Linting:**
   - Rewrite `backend/tests/e2e.test.js` for the current Supabase + OTP + Chat architecture (with deterministic mocks), include it in `npm test`, and expand `npm run lint` across all JS source files.
6. **Complete Documentation & Config Hygiene:**
   - Add Supabase SQL schema + RLS setup file, update `README.md` and `.env.example`, consolidate Vite/package configuration, and document deployment limits.

---

## 6. Risk-Ranked Implementation Plan

| Priority | Risk / Area | Recommended Action | Target Files |
| :--- | :--- | :--- | :--- |
| **P0 (Critical)** | **Serverless state loss (OTP & History in SQLite)** | Migrate `otp_challenges` to Supabase (or Redis/stateless signed HMAC token) and unify `history.html` with Supabase (`chat_conversations` / `analyses` table) + provide SQL/RLS migration script. | `otpService.js`, `developerBriefService.js`, `database.js`, `history.controller.js`, new `supabase/schema.sql` |
| **P0 (Critical)** | **Broken E2E tests (`7/14` failing)** | Update `e2e.test.js` to match `/api/health` (`healthy`), registration `phone` + OTP flow, and UUID `userId`; add to `backend/package.json` `test` script. | `backend/tests/e2e.test.js`, `backend/package.json` |
| **P1 (High)** | **Auth security & 1-hr token expiry mismatch** | Remove raw password sealing in registration OTP (create/activate via `email_confirm` or generate magic-link/token after OTP); store/handle `refresh_token` or align session cookie expiry; replace `listUsers` O(N) scan; enforce `OTP_ENCRYPTION_KEY` without hardcoded fallback. | `auth.controller.js`, `otpService.js`, `auth.middleware.js`, `env.js` |
| **P1 (High)** | **Missing rate limit & security headers** | Apply `analyseLimiter` to `/api/analyzer/analyze`; enable tuned CSP in `helmet`; sanitize `/api/health` error output and cache probe briefly. | `analyzer.routes.js`, `app.js` |
| **P1 (High)** | **Broken report toolbar CSS & duplicate styles** | Align `.brief-report__toolbar` / `.brief-report__actions` class names between `script.js` and `style.css`; remove duplicate CSS block. | `frontend/css/style.css`, `frontend/js/script.js` |
| **P2 (Medium)** | **Schema / prompt / formatter drift** | Align `SYSTEM_PROMPT`, `analysis.schema.js`, `briefFormatter.js`, and `buildLegacyMixedReport`; ensure multi-turn context includes prior brief summary. | `requirementAnalyzer.js`, `briefFormatter.js`, `script.js`, `analysis.controller.js` |
| **P2 (Medium)** | **Profile UI & history error handling** | Add profile edit / account delete UI wired to `/api/users/me`, remove dead `#profilePhoto` listener & `placehold.co`, add delete confirmations & `try/catch` to `history.html` and chat sidebar. | `frontend/profile.html`, `frontend/js/script.js`, `user.controller.js` |
| **P3 (Low)** | **Repo hygiene, lint coverage & docs** | Remove unused React/TS deps from root `package.json`, clarify dual `vite.config.js`, expand `npm run lint` to all JS files, update `README.md` and `.env.example`. | `package.json`, `vite.config.js`, `.env.example`, `README.md` |
