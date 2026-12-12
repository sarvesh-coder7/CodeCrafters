# BriefReady — Testing Strategy & Observed Results

BriefReady separates automated unit/integration tests (mocked providers, auth, SMTP, and isolated test `node:sqlite`) from external service verification (`test:auth`, `test:mysql`, live Gemini probe) so mocked passes are never misrepresented as live external infrastructure proofs.

---

## 1. Automated Commands

```bash
# 1. Syntax check core frontend & backend entrypoints
npm run lint

# 2. Build Vite frontend production bundle (dist/)
npm run build

# 3. Full automated suite (19 files, 98 tests: core Round 3 tests, Judge Demo & Observability; uses mocks & test SQLite)
npm test

# 4. Live Supabase Auth integration check (requires configured Supabase Auth env vars)
npm run test:auth

# 5. Live MySQL database & migration integration check (requires MYSQL_URL)
npm run test:mysql

# 6. Headless Edge/Chromium browser smoke suites against frontend/ & API (mocked AI/Auth/SMTP)
npm run smoke:browser
npm run smoke:demo
```

---

## 2. Automated Suite Breakdown (98 Tests Across 19 Files)

| Suite File | Focus Areas Covered |
| :--- | :--- |
| [aiProviderManager.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/aiProviderManager.test.js) | Transient retry, 401/400/429 fallback routing, 503 unavailability, safe `/api/ai/health` |
| [providerFallback.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/providerFallback.test.js) | Gemini config check, fallback notice integrity, Zod correction retry |
| [requirementAnalyzer.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/requirementAnalyzer.test.js) | Prompt construction, source isolation, empty input rejection, 6-section formatting |
| [sourceEvidence.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/sourceEvidence.test.js) | Exact whitespace/case quote matching, 70%/partial rejection, wrapper tag blocking |
| [improvement1GeminiBrief.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/improvement1GeminiBrief.test.js) | 8 client domains (E-commerce, College, Hospital, Portfolio, Mobile, Ambiguous, Incomplete, Contradictory) + multi-page PDF `pageNumber` |
| [improvement2Checklist.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/improvement2Checklist.test.js) | Empty/single/multi/100% progress, edit/delete/add, duplicates, cross-user `404` isolation, relogin restore |
| [improvement3ValidationEditing.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/improvement3ValidationEditing.test.js) | Strict Zod rejections, requirement edits -> `needs_reverification` with preserved original quote, brief snapshot |
| [attachmentAndAiReliability.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/attachmentAndAiReliability.test.js) | Real PDF/DOCX/TXT (UTF-8 & UTF-16)/JPG/PNG/WEBP extraction, `.doc`/`.gif`/fake-ZIP rejection, temp cleanup |
| [reportExportFlow.test.mjs](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/reportExportFlow.test.mjs) | Brief report normalization, empty section omission, PDF generation & `pdf-parse` text check |
| [databasePersistence.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/databasePersistence.test.js) | Chat/message/analysis/brief/checklist save, restart reload, cross-user isolation (test SQLite harness) |
| [authProfileReliability.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/authProfileReliability.test.js) | Registration validation, OTP expiry/lockout/cooldown, HttpOnly cookie flags, refresh rotation, profile CRUD, cascading delete |
| [judgeDemoAccount.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/judgeDemoAccount.test.js) | Demo config visibility, verified-metadata login, ordinary OTP preservation, 403 identity/delete locks, seeding/reset, isolation, HTTP 429 rate limit |
| [security.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/security.test.js) | Secret redaction, Helmet CSP (`script-src 'self'`), CSRF origin check, upload magic-byte spoofing |
| [reliability.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/reliability.test.js) | `/api/health/ready`, idempotency conflict/retry cleanup, NDJSON stage streaming + error redaction |
| [observability.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/observability.test.js) | `X-Request-Id` telemetry, privacy-safe user refs, `504` AI deadlines, `AbortSignal` cancellation, sanitized `503` health |
| [api.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/api.test.js) | Route auth guards, `/api/health`, 404 JSON, frontend HTML serving |
| [otpAuth.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/otpAuth.test.js) | Scrypt OTP hashing + timing-safe comparison, AES-256-GCM sealing, single-use consumption, resend cooldown |
| [chatHistory.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/chatHistory.test.js) | Conversation CRUD, invalid UUID rejection, user ownership |
| [e2e.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/e2e.test.js) | Full user journey & large (`16,000+` char) client transcripts |

---

## 3. Observed Execution Results (Verified Against Latest Build)

| Check | Outcome | Category / Scope Note |
| :--- | :--- | :--- |
| `npm run lint` | **Passed** (exit `0`) | **Local syntax check:** All core frontend & backend entrypoints checked |
| `npm run build` | **Passed** (exit `0`) | **Local bundle build:** Vite bundled `213 modules` into `dist/` |
| `npm test` | **Passed** (`98/98`, `0` fail, `0` skipped) | **Tested with mocks & test `node:sqlite`:** 19 suites including `judgeDemoAccount.test.js` & `observability.test.js`. Does **not** prove live Gemini API or live MySQL connectivity. |
| `npm run smoke:browser` | **Passed** (`13/13`) | **Tested with mocks (Edge CDP):** End-to-end UI checks |
| `npm run smoke:demo` | **Passed** (`8/8`) | **Tested with mocks (Edge CDP):** Judge Demo panel, one-click login, BrightCare edit/priority/completion/PDF/refresh/restore, profile locks |
| `npm run test:auth` | **Passed** (`1/1`) | **Tested against real external service:** Verified live Supabase Auth sign-up, verification, and user cleanup |
| `npm run migrate` / `npm run test:mysql` | **Blocked** (exit `1`) | **Blocked:** `MYSQL_URL` is not configured in `.env` / environment |
| Live Gemini API Key Probe | **Blocked** (`HTTP 400`) | **Blocked:** Configured `GEMINI_API_KEY` fails Google API key check (`API key not valid`) |
| Live Judge Demo Provisioning | **Blocked** | **Blocked:** `DEMO_LOGIN_ENABLED=false`; demo credentials & `MYSQL_URL` unset in `.env` |
