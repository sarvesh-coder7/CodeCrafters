# BriefReady — Observability, Performance & Resilience Architecture

**Updated:** 2026-12-12  
**Scope:** Vercel Runtime Telemetry, Request ID Tracing, AI Deadlines & Cancellation, MySQL Connection Pooling, File Processing Bounds, Health Probes, and Frontend Status States

---

## 1. Vercel Runtime & Deployment Audit (Observed 2026-12-12)

Inspected production project `briefready` (`prj_WPL95ghux6A0BSMrjQfNiu4ltFeC`, deployment `dpl_HMNZpfJbJ7PfhseqHxFsQNqfgkps` on `main` @ `bc85b24`) via Vercel MCP:

- **Runtime Errors (`get_runtime_errors`, 7d window):** `1` error group observed (`[Server Error] AI output failed schema validation: projectTitle: String must contain at least 1 character(s)`, `2` occurrences on `dpl_A1Z9cGP6ochwmkFqhtyogdgeb8f7`, `2026-12-07T05:27:00Z`–`05:27:14Z`). Addressed in Round 3 via strict schema validation + single correction retry in [providerManager.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/ai/providerManager.js) and Zod validation in [analysis.schema.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/validators/analysis.schema.js).
- **Runtime Logs (`get_runtime_logs`, 30m window):** Observed live `GET /api/health` (`200`, `1358.8 ms`, `bom1`, `nodejs26.x`).
- **Build Logs (`list_deployment_events`):** `bld_7spv048gb` completed cleanly in `16s` (`vite build` 213 modules; Express entrypoint `src/app.js`).
- **Pre-Release Gap:** Production is still serving `bc85b24` (without `MYSQL_URL` or Round 3 telemetry). Real `MYSQL_URL` connectivity and live Gemini calls cannot be verified in production until `MYSQL_URL` and valid `GEMINI_API_KEY` are configured and `round3-final` is deployed.

---

## 2. Privacy-Safe Request Tracking & Structured Logging

Implemented in [requestContext.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/requestContext.js), [logger.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/logger.js), and [error.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/error.middleware.js):

- **Request ID (`X-Request-Id`):** Every HTTP request receives a UUID (or accepts a validated caller `X-Request-Id` matching `^[A-Za-z0-9._-]{4,64}$`), echoed in the `X-Request-Id` response header, JSON error payloads, `/api/analyse` JSON/NDJSON results, and server logs.
- **Privacy-Safe Telemetry (`[api-telemetry]`):** On `/api/*` completion, emits structured JSON metadata without external heavy APM agents:
  - `requestId`
  - `userRef`: `usr:<12-char sha256>` / `demo:<12-char sha256>` / `anonymous` (never logs raw email or user ID)
  - `operation`: e.g. `analyse`, `GET /api/auth/me`, `POST /api/chats`
  - `durationMs`, `statusCode`, `outcome` (`success`, `idempotent_replay`, `rejected`, `error`)
  - `provider` & `usedFallback` (when applicable), `errorCode` (on errors)
- **Strict Redaction:** Never logs client conversations, uploaded document contents, passwords, OTPs, cookies, tokens, or connection URIs; [logger.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/logger.js) automatically redacts `mysqls?://`, `gsk_`, `AIza`, `xai-`, `sb_secret_`, `eyJ...` JWTs, `Bearer ...` headers, and sensitive object keys.

---

## 3. AI Request Stability, Timeouts & Cancellation

Implemented in [providerManager.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/ai/providerManager.js), [requirementAnalyzer.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/requirementAnalyzer.js), and [analysis.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/analysis.controller.js):

- **Bounded Retries & Timeouts:** Per-provider timeout (`AI_TIMEOUT_MS`, default `18000ms`, clamped `2s–45s`), bounded transient retries (`AI_MAX_RETRIES`, default `1`, capped `0–2`, max backoff `5000ms`), and overall deadline (`AI_TOTAL_DEADLINE_MS`, default `40000ms`, clamped `5s–55s`) returning `504 AI_DEADLINE_EXCEEDED`.
- **Single Schema Correction Retry:** If AI JSON fails Zod validation, runs at most one correction prompt bounded by remaining deadline time before falling back to the next provider.
- **Non-Transient Fast-Fail:** `400`/`401`/`403`/`404`, missing config, quota exhaustion, and `429 Retry-After > 12s` skip retries and move immediately to the next fallback provider.
- **Cancelled-Request Propagation:** `analysis.controller.js` attaches an `AbortController` to `req.on("aborted")` and `res.on("close")` (when `!res.writableEnded`) and passes `signal` into `analyzeRequirements` -> `generateWithFallback`, aborting in-flight analysis cleanly (`499 REQUEST_ABORTED`) without triggering fallback providers.

---

## 4. Database Connection & Transaction Safety (MySQL)

Implemented in [mysql.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/mysql.js) and [idempotencyService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/idempotencyService.js):

- **Serverless-Aware Pooling:** Reuses a single module-scoped `mysql2/promise` pool with `waitForConnections: true`, `enableKeepAlive: true`, `idleTimeout: 60000`, and automatic serverless limits under `VERCEL` / `AWS_LAMBDA_FUNCTION_NAME` (`connectionLimit: 5`, `maxIdle: 2`).
- **Bounded Timeouts:** `connectTimeout` (`10000ms` default) and per-query `timeout` (`15000ms` default).
- **Transaction & Connection Hygiene:** `withTransaction()` acquires a connection, begins a transaction, commits or rolls back on error, and always calls `conn.release()` in `finally`.
- **Duplicate Request Prevention:** `X-Idempotency-Key` uses `SELECT ... FOR UPDATE` inside a MySQL transaction (`analysis_idempotency`) to return `409 ANALYSIS_IN_PROGRESS` for concurrent duplicates and replay completed results without re-invoking AI or creating duplicate DB rows.
- **Sanitized Error Mapping:** Missing tables map to `503 DB_MIGRATION_REQUIRED`, duplicate keys to `409 DUPLICATE_RECORD`, and disconnects/timeouts to `503 DB_CONNECTION_ERROR` with redacted logs.

---

## 5. File Processing Limits, Cleanup & OCR Timeouts

Implemented in [upload.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/upload.middleware.js), [fileValidation.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/fileValidation.js), [documentProcessor.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/documentProcessor.js), and [imageProcessor.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/imageProcessor.js):

- **Bounded Uploads:** Max `10 MB` per file, `10` files, `30 MB` total request limit (`400` on empty/oversized/invalid files), magic-byte validation, SHA-256 duplicate attachment deduplication, and random `UUID.tmp` filenames in `os.tmpdir()` on Vercel.
- **Unconditional Cleanup:** `cleanupUploadedFiles(files)` runs in `analysis.controller.js` `finally` and in `error.middleware.js`, supplemented by stale-temp cleanup (`30m` age threshold).
- **OCR Timeout & Worker Termination:** `imageProcessor.js` enforces `DEFAULT_OCR_TIMEOUT_MS` (`15000ms`), terminates the Tesseract worker in `finally` and on timeout, rejects corrupted images (`400`), and surfaces OCR timeout/empty warnings honestly without hanging the request.

---

## 6. Separated Health Endpoints (No Sensitive Infrastructure Exposure)

Implemented in [app.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/app.js):

| Endpoint | Purpose | External Dependencies Checked |
| :--- | :--- | :--- |
| `GET /api/health/live` | Instant process liveness | None (never touches DB or SMTP) |
| `GET /api/health/ready` | Database readiness (`200` ready / `503` not_ready) | MySQL `SELECT 1` + all 7 `REQUIRED_TABLES` (no SMTP) |
| `GET /api/health` | Overall diagnostic overview | DB + Supabase Auth (`listUsers(1,1)`); SMTP skipped unless `?deep=true` |
| `GET /api/ai/health` | AI provider readiness & configured timeouts | Configuration & key-format check only (no costly AI calls, no secrets) |

- `sanitizeDbHealthPayload()` strips internal MySQL `host`, `port`, and `database` names from public `/api/health/ready` and `/api/health` responses.

---

## 7. Frontend Feedback States ([script.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/js/script.js))

- **Processing:** Opt-in `Accept: application/x-ndjson` stream renders real backend stages (`uploading` -> `extracting` -> `analyzing` -> `validating` -> `checklist` -> `saving` -> `complete`) — no fake progress percentages.
- **Completed:** Displays verified report, clears composer only after backend persistence succeeds, and notes any partial attachment warnings or fallback provider disclosure.
- **Failed & Retry Available:** Preserves user conversation draft, attachments, and `pendingIdempotencyKey` on errors, restores button state, renders `renderAnalysisFailureState`, and distinguishes `409 ANALYSIS_IN_PROGRESS`, `401` expired session, and retryable `5xx`/network errors.

---

## 8. Observability Verification Tests ([observability.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/observability.test.js))

- **New automated test suite (`observability.test.js`):** Verifies `X-Request-Id` propagation & privacy-safe `[api-telemetry]` (no client text/email/token leaks), `504 AI_DEADLINE_EXCEEDED`, `499 REQUEST_ABORTED` cancellation without fallback execution, `503 DB_CONNECTION_ERROR` with sanitized health payloads (no `host`/`port`/`database` exposure), and idempotent replay consistency.
- **Executed Verification Results:**
  - `npm run lint`: **PASS**
  - `npm run build`: **PASS** (`vite v8.4.1`, 213 modules)
  - `npm test`: **PASS (`98/98` tests across 19 suites)**
  - `npm run smoke:browser`: **PASS (`13/13`)**
  - `npm run smoke:demo`: **PASS (`8/8`)**
