# BriefReady — Production Security Assessment Report

**Assessment Date:** 2026-12-12  
**Target Scope:** BriefReady Round 3 (`round3-final`), Supabase (`CodeCrafters` / `wqkccgbycoxgzwinqjtu`), and Vercel (`briefready` / `prj_WPL95ghux6A0BSMrjQfNiu4ltFeC`)  
**Assessment Posture:** Partial — code-level controls and offline tests verified; live production MySQL (`MYSQL_URL`), live Round 3 Vercel deployment, and Vercel Security Review (`404` on Hobby plan) remain unverified. **This report does not claim complete or certified security.**

---

## Executive Summary

| Severity | Count | Key Findings |
| :--- | :---: | :--- |
| **Critical** | **0** | No hardcoded secrets in tracked Git history, no unauthenticated DB bypass, no SQL injection or `SUPABASE_SECRET_KEY` exposure to client code. |
| **High** | **1** *(Code-Mitigated / Upgrade Deferred)* | `zod@3.25.76` (`GHSA-mrhx-c7xc-m3w5`, memory exhaustion on oversized constrained collections; fix requires breaking `zod@4.x` upgrade). Mitigated operationally by Express `2 MB` body limits. |
| **Medium** | **4** | (1) Production Vercel still running pre-Round-3 `bc85b24` without `MYSQL_URL`; (2) Supabase Auth Leaked Password Protection disabled (`auth_leaked_password_protection`); (3) Supabase `public.handle_new_user()` `SECURITY DEFINER` RPC exposure (`0028`/`0029`) + `NOT NULL` `phone` trap; (4) Missing `OTP_ENCRYPTION_KEY` in Vercel (falls back to `SUPABASE_SECRET_KEY`/`SMTP_PASSWORD`). |
| **Low** | **3** | (1) Excessive `anon`/`authenticated` table grants & `TO public` RLS scope on legacy Supabase `public.*` tables; (2) Supabase `auth_rls_initplan` (`0003`) & unindexed FK (`0001`); (3) In-memory `express-rate-limit` resets across serverless cold starts. |
| **Informational** | **2** | (1) Vercel Security Review API unavailable (`404` on Hobby plan); (2) `xai-` Grok key redaction & `/api/auth/login` demo OTP-spam guard fixed in this assessment. |

---

## Part 1 — Supabase Advisors, Permissions & RLS (`wqkccgbycoxgzwinqjtu`)

Inspected via `get_advisors` (`security`, `performance`, `health`), `get_issues`, `list_tables`, `list_migrations`, and `execute_sql` (`information_schema.table_privileges`):

| Finding | Source | Severity | Affects BriefReady? | Risk & Safe Remediation |
| :--- | :--- | :--- | :--- | :--- |
| **`auth_leaked_password_protection` (Disabled)** | Supabase Security Advisor / `get_issues` | **Medium** | **Yes** (Auth registration/passwords) | Users can register with known breached passwords. **Fix:** Enable Leaked Password Protection (HaveIBeenPwned check) in Supabase Auth settings. |
| **`anon_security_definer_function_executable` (`0028`) & `authenticated_security_definer_function_executable` (`0029`)** | Supabase Security Advisor (`public.handle_new_user()`) | **Medium** | **Limited / Transitional** | Trigger function `public.handle_new_user()` is `SECURITY DEFINER` with `EXECUTE` granted to `anon`/`authenticated`. Postgres prevents direct RPC execution of `RETURNS trigger` functions, limiting exploitability, but `on_auth_user_created` also breaks `provision-demo.js` if `phone` is omitted. **Fix:** Update with `COALESCE(..., '')` and `REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;`, then retire trigger post-Round-3 cutover. |
| **Excessive Table Grants & `TO public` Policies** | `information_schema.table_privileges` & `pg_policies` | **Low** | **Pre-Round-3 (`bc85b24`) Only** | `anon` and `authenticated` hold `SELECT/INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER` on `public.profiles`, `public.chat_conversations`, `public.chat_messages`, and `chat_*` policies target `TO public` (instead of `TO authenticated`). RLS (`rls_enabled = true`) blocks `anon` (`auth.uid() IS NULL`), and `TRUNCATE` is blocked without ownership. **Fix:** Restrict policies `TO authenticated`, revoke `anon` grants, or retire legacy `public.*` tables after Round 3 cutover. |
| **`auth_rls_initplan` (`0003`, 9 policies) & `unindexed_foreign_keys` (`0001`)** | Supabase Performance Advisor / `get_issues` | **Low** | **Pre-Round-3 (`bc85b24`) Only** | Legacy `public.*` policies call `auth.uid()` per row instead of `(select auth.uid())`, and `chat_messages.user_id` lacks a covering index. **Fix:** Retire legacy tables post-cutover (or wrap `(select auth.uid())` + add index if retained). |
| **Missing Policies on `public.profiles` (`INSERT`/`DELETE`) & `public.chat_messages` (`UPDATE`)** | `pg_policies` | **Informational** | **No** (Round 3 uses MySQL) | RLS default-denies missing operations; Round 3 performs zero Supabase Postgres queries. |

---

## Part 2 — Vercel Security Findings & Dependency Audit

### 2.1 Vercel MCP Security Tools
- Invoked `list_security_vulnerabilities` on team `team_aBOWfZzKCxSymtR1N0YmZtYu` / project `prj_WPL95ghux6A0BSMrjQfNiu4ltFeC`: returned **`HTTP 404` (`list_security_findings`)** because Vercel Security Review findings are not enabled/available on this Hobby plan project.
- Inspected Vercel project protection & env metadata: `ssoProtection` is `all_except_custom_domains` (custom domain `briefready-ai.vercel.app` public; preview URLs protected), `hiddenProductionEnvCount: 0`, and `MYSQL_URL`, `OTP_ENCRYPTION_KEY`, `FRONTEND_URL`, `DEMO_*` are currently absent in Vercel.

### 2.2 Production Dependency & Package Version Audit (`npm audit --omit=dev`)
Installed production versions verified in `backend/package-lock.json` and `package.json`:
- **Root & Frontend (`vite@8.4.0`, `jspdf@4.2.1`, `jspdf-autotable@5.0.9`):** **`0` vulnerabilities** (`npm audit --omit=dev` & `npm --prefix frontend audit --omit=dev`).
- **Backend (`@supabase/supabase-js@2.120.0`, `express@4.22.3`, `helmet@8.3.0`, `multer@1.4.5-lts.2`, `mysql2@3.26.6`, `nodemailer@10.6.4`, `pdf-parse@1.1.4`, `mammoth@1.13.1`, `tesseract.js@5.1.1`, `zod@3.25.76`):**
  - **`zod < 4.6.6` (`GHSA-mrhx-c7xc-m3w5`, npm advisory High; assessed as Medium operational risk in BriefReady):** Memory exhaustion when validating oversized constrained collections; fix requires breaking `zod@4.6.7` upgrade. In BriefReady, `express.json({ limit: "2mb" })` and `express.urlencoded({ limit: "2mb" })` bound untrusted payload size before Zod validation, reducing DoS exposure. Schedule a `zod@4.x` migration post-Round-3.

---

## Part 3 — Application Security Controls Review

| Control | Implementation & Evidence | Status |
| :--- | :--- | :--- |
| **Authentication** | Supabase Auth (`supabase.auth.getUser` / `signInWithPassword`) + 6-digit `scrypt`-salted OTP with `crypto.timingSafeEqual`, `5`-attempt lockout, `60s` resend cooldown, and `10/hr` cap in [otpService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/otpService.js). | **Verified** |
| **Authorization** | All MySQL queries in `chatService.js`, `developerBriefService.js`, `profileService.js`, and `idempotencyService.js` scope explicitly by `WHERE ... AND user_id = ?` (or `id = ?`). Cross-user read/edit/delete returns `404`/`false`. | **Verified** |
| **CSRF & CORS** | [csrf.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/csrf.middleware.js) blocks `sec-fetch-site: cross-site` and validates `Origin`/`Referer` against allowed origins on cookie-authenticated mutations. [app.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/app.js) restricts CORS (`credentials: true`) to `env.corsOrigin`. | **Verified** |
| **CSP & Headers** | Helmet sets `default-src 'self'`, `script-src 'self'` (no `'unsafe-inline'`), `object-src 'none'`, `frame-ancestors 'none'`, `upgrade-insecure-requests` in production. | **Verified** |
| **Rate Limiting** | `apiLimiter` (`200/15m`), `analyseLimiter` (`30/15m`), `authLimiter` (`30/15m`), `otpLimiter` (`40/15m`), `demoLoginLimiter` (`15/15m`). *Limitation:* In-memory store resets across Vercel serverless cold starts (Low). | **Verified (In-Memory Caveat)** |
| **File Upload Validation** | [fileValidation.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/fileValidation.js) & [upload.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/upload.middleware.js) verify extension + MIME + magic-byte signatures, write to random `UUID.tmp` filenames, enforce `10 MB`/`10 files`/`30 MB` caps, and unconditionally delete temp files. | **Verified** |
| **SQL Injection** | Every MySQL and SQLite statement uses parameterized `?` placeholders via `mysql2/promise` and `node:sqlite`. Zero user-input SQL string interpolation. | **Verified** |
| **XSS Prevention** | Every `innerHTML` render in [script.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/js/script.js) wraps dynamic text/attributes in `escapeHTML(...)`; [brief-report-export.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/js/services/brief-report-export.js) builds DOM nodes via `textContent` / `createElement`. | **Verified** |
| **Session & Cookies** | `HttpOnly`, `SameSite=Lax`, `Secure` (over HTTPS / `x-forwarded-proto` with `trust proxy = 1`); refresh token sealed via AES-256-GCM before cookie storage; tokens never returned in JSON bodies. *Note:* Set dedicated `OTP_ENCRYPTION_KEY` in Vercel instead of falling back to `SUPABASE_SECRET_KEY`/`SMTP_PASSWORD`. | **Verified (Set `OTP_ENCRYPTION_KEY`)** |
| **Secrets, Errors & Logging** | `supabase` public client never falls back to `SUPABASE_SECRET_KEY` ([supabase.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/supabase.js)). [error.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/error.middleware.js) suppresses stack traces on `500` and redacts `err.message`. [logger.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/logger.js) redacts keys, tokens, and DB URIs. | **Verified** |

---

## Part 4 — Tracked Repository Secret & Sensitive Data Scan

- **Tracked files (`git ls-files`) & Git history (`git log --all --full-history -- "**/.env" ".env" "backend/.env"`):**
  - Zero `.env` files, private keys (`.pem`/`.key`), or `.db`/`.sqlite` files are tracked or committed in Git history (only `.env.example`, `backend/.env.example`, and `submission/BriefReady_Final_Product.pdf` are tracked).
  - Secret-pattern scan (`AIza...`, `gsk_...`, `xai-...`, `sb_secret_...`, `eyJhbGci...`) across all tracked files matched **only** documentation examples (`.agents/skills/supabase-server/SKILL.md:218`) and synthetic dummy test strings ([security.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/security.test.js#L60)).
- **Local `.env` / Archive Advisory:** `.env` and `backend/.env` exist locally (untracked, gitignored) containing development credentials (`GEMINI_API_KEY`, `GROQ_API_KEY`, `ASTRA_API_KEY`, `SUPABASE_*`, `SMTP_*`). If any local `.env` or archive containing credentials was ever shared outside this workstation, rotate those keys immediately (per [ROUND3_CURRENT_STATUS.md](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/docs/ROUND3_CURRENT_STATUS.md), the local `GEMINI_API_KEY` already requires replacement).

---

## Part 5 — Judge Demo Account Security

Verified in [auth.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/auth.controller.js), [auth.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/auth.middleware.js), and [user.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/user.controller.js):
- Demo account uses trusted server-only `app_metadata` (`demo_account: true`, `role: "demo"`) with zero admin privileges.
- Cannot edit profile/password/roles (`PUT /api/users/me` -> `403 DEMO_ACTION_FORBIDDEN`) or delete the account (`DELETE /api/users/me` -> `403 DEMO_ACTION_FORBIDDEN`).
- Cannot read/modify/delete other users' records (`user_id` isolation on all queries), and ordinary users cannot call `POST /api/auth/demo-reset` (`403`) or bypass OTP via `/api/auth/demo-login` (`401`/`403`).

---

## Part 6 — Issues Fixed During This Security Assessment

1. **Added Grok (`xai-`) API key redaction in [logger.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/logger.js#L8):**
   - Added `/xai-[A-Za-z0-9_-]{10,}/g` to `SECRET_VALUE_PATTERNS` so Grok API keys cannot leak in logs or redacted error messages (verified in [security.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/security.test.js#L58-L66)).
2. **Blocked OTP-spam / confusion on regular `/api/auth/login` for the Judge Demo account ([auth.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/auth.controller.js#L412-L418)):**
   - Rejects `POST /api/auth/login` with `403 USE_DEMO_LOGIN_BUTTON` when `isTrustedDemoAccount(data.user)` is true, preventing public demo credentials from triggering unnecessary SMTP OTP emails (verified in [judgeDemoAccount.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/judgeDemoAccount.test.js#L293-L300)).
3. **Made demo provisioning safe against legacy Supabase trigger ([provision-demo.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/scripts/provision-demo.js#L34)):**
   - Added `phone: ""` to `metadataPayload` so `auth.admin.createUser` does not fail on `public.profiles.phone NOT NULL`.

---

## Part 7 — Remaining Open Security Items & Tests Performed

### Remaining Open Items (Action Required Before Production Evaluation)
1. **Configure `MYSQL_URL`, `OTP_ENCRYPTION_KEY`, and `FRONTEND_URL` in Vercel** and deploy `round3-final` to replace legacy `bc85b24` (which uses `/tmp` SQLite).
2. **Enable Leaked Password Protection** in Supabase Auth (`wqkccgbycoxgzwinqjtu`).
3. **Revoke `EXECUTE` on `public.handle_new_user()`** from `PUBLIC, anon, authenticated` (and retire legacy `public.*` tables/trigger once `round3-final` is live and backed up).
4. **Rotate/verify `GEMINI_API_KEY`** and plan post-Round-3 upgrade from `zod@3.25.76` to `zod@4.6.7+`.

### Actual Tests Executed After Final Edits
- `npm run lint`: **PASS**
- `npm run build`: **PASS** (`vite v8.4.1`, 213 modules in `240ms`)
- `npm test`: **PASS (`94/94`, `4.58s`)** — includes `security.test.js`, `judgeDemoAccount.test.js`, `authProfileReliability.test.js`, `databasePersistence.test.js`, `reliability.test.js` (mocked Auth/SMTP/AI + test `node:sqlite`).
- `npm run smoke:demo`: **PASS (`8/8`)** — fresh headless Edge Judge Demo flow (mocked Auth + test `node:sqlite`).
- `npm run test:auth` *(run prior to the 2-file `logger.js`/`auth.controller.js` edit, unchanged Supabase config)*: **PASS (`1/1`)**.
- `npm run test:mysql`: **BLOCKED (`exit 1`)** — `MYSQL_URL is not configured`.
