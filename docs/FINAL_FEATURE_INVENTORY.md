# BriefReady — Final Feature Inventory

**Team:** MONARCH'S  
**Audit Date:** 2026-12-12  
**Branch:** `round3-final`

Every implemented, partially verified, unimplemented, and planned capability is classified below strictly by observed code and test evidence.

---

## 1. Fully Implemented and Verified *(Code + Offline Automated / Browser Suites)*

- **6-Section Requirement Review & 10-Field Project Brief ([requirementAnalyzer.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/requirementAnalyzer.js), [briefFormatter.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/briefFormatter.js)):** Generates `projectTitle`, 10-field `brief`, `confirmed`, `unclear`, `missing`, `checklist`, and `questions` without unwanted tech-stack blueprints. Verified across 8 domains + multi-page PDF attribution (`improvement1GeminiBrief.test.js`, mocked HTTP Gemini stubs).
- **Strict Zod Schema Validation ([analysis.schema.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/validators/analysis.schema.js)):** Rejects empty titles, malformed JSON, duplicate IDs, invalid enums, and invalid source metadata; triggers a single correction retry before fallback (`improvement3ValidationEditing.test.js`, `providerFallback.test.js`).
- **Deterministic Source Quote Verification ([sourceEvidence.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/sourceEvidence.js)):** Case- and whitespace-normalized verbatim matching per claimed source (`conversation` or exact `filename`); demotes unsupported/fabricated quotes to `Unclear` (`sourceEvidence.test.js`).
- **Interactive Brief, Requirement & Checklist Editing ([history.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/history.controller.js), [brief-report-export.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/js/services/brief-report-export.js)):** Inline brief edits preserving immutable `originalSnapshot`, requirement add/edit/delete flagging `needs_reverification` while preserving original quotes, categorized checklist (`deliverable`, `pending_decision`, `missing_requirement`) with priority reasons (`high`/`medium`/`low`), status (`pending`/`in_progress`/`completed`), live `%` progress, filters, duplicate title rejection, and inline confirm delete (`improvement2Checklist.test.js`, `improvement3ValidationEditing.test.js`, `smoke:browser`, `smoke:demo`).
- **Clarification Question Copy & Branded PDF Export ([brief-report-export.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/js/services/brief-report-export.js)):** Individual and bulk question copy with `navigator.clipboard` + `execCommand` fallback; client-side multi-page PDF generation via `jspdf` & `jspdf-autotable` omitting empty sections (`reportExportFlow.test.mjs`, `smoke:browser`).
- **Multi-Format Upload Processing ([fileValidation.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/utils/fileValidation.js), [documentProcessor.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/documentProcessor.js), [imageProcessor.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/imageProcessor.js)):** Magic-byte validation for `.pdf`, `.docx`, `.txt` (UTF-8/UTF-16 BOM), `.jpg`/`.jpeg`, `.png`, `.webp`; explicit `.doc`/`.gif` rejection; SHA-256 duplicate deduplication; `10 MB` / `10 files` / `30 MB` bounds; `UUID.tmp` unconditional cleanup; `15s` Tesseract OCR timeout (`attachmentAndAiReliability.test.js`).
- **Two-Step Email OTP Auth, Security Headers & Redaction ([auth.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/auth.controller.js), [otpService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/otpService.js), [security.test.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/tests/security.test.js)):** Supabase Auth (`test:auth` live `1/1`), `scrypt` + random salt + `timingSafeEqual` OTPs, `AES-256-GCM` sealed tokens, `HttpOnly`/`SameSite=Lax`/`Secure` cookies with refresh rotation, CSRF origin protection, Helmet CSP (`script-src 'self'`), and DSN/key redaction (`logger.js`).
- **Observability, Request IDs, Cancellation & Separated Health Probes ([requestContext.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/requestContext.js), [app.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/app.js)):** `X-Request-Id` privacy-safe `[api-telemetry]`, `AbortSignal` cancellation (`499`), bounded AI timeouts/deadlines (`504`), sanitized `/api/health/live`, `/api/health/ready`, `/api/health`, `/api/ai/health`, and NDJSON real progress streaming (`observability.test.js`, `reliability.test.js`).
- **Offline Judge Demo Experience ([demoService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/demoService.js), [login.html](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/login.html)):** Config-gated demo panel, one-click login without OTP, ordinary OTP preservation + `/api/auth/login` demo OTP-spam block, `BrightCare Dental` sample workspace, `Restore Sample Data`, and `403` profile/delete locks (`judgeDemoAccount.test.js`, `smoke:demo`).

---

## 2. Implemented but Awaiting Live Verification

- **MySQL 8.0+ Persistence & Versioned Migrations ([mysql.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/mysql.js), [001_initial_mysql_schema.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/migrations/001_initial_mysql_schema.sql), [migrator.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/db/migrator.js)):** Full pooling, TLS `v1.2`, transactions, `X-Idempotency-Key` `FOR UPDATE` locking, and all 7 tables are implemented and covered by `mysqlIntegration.test.js`, **awaiting `MYSQL_URL`** (`npm run migrate` & `npm run test:mysql` currently exit `1`).
- **Live Unmocked Google Gemini Analysis ([geminiProvider.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/ai/providers/geminiProvider.js)):** Implemented for `gemini-2.5-flash` JSON + multimodal inputs; **awaiting valid `GEMINI_API_KEY`** (local key fails Google `v1beta` with `HTTP 400`).
- **Live Provisioned Judge Demo Login & Vercel Production Deployment:** Implemented on `round3-final`; **awaiting `MYSQL_URL` + `DEMO_*` env config + `npm run provision:demo` + push/deploy of `round3-final` to Vercel** (`https://briefready-ai.vercel.app` currently serves `bc85b24`).

---

## 3. Implemented with Limitations

- **In-Memory Rate Limiting ([rateLimiters.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/rateLimiters.js), [auth.routes.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/routes/auth.routes.js)):** Uses per-process memory store; counters reset across Vercel serverless cold starts / instances.
- **Vercel Serverless Upload Payload Ceiling:** Express allows up to `30 MB` locally, while Vercel Serverless Functions enforce a `4.5 MB` request body limit on Hobby/Pro.
- **Image-Only Scanned PDF Detection ([documentProcessor.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/documentProcessor.js)):** Detects and warns honestly when a PDF lacks searchable text rather than silently failing; requires user-uploaded PNG/JPG/WEBP page screenshots for OCR/Vision.
- **Soft `chat_messages.analysis_id` Reference ([001_initial_mysql_schema.sql](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/migrations/001_initial_mysql_schema.sql)):** Indexed, but lacks an `ON DELETE SET NULL` foreign key to `brief_analyses(id)`.
- **Legacy Supabase `public.*` Tables (`wqkccgbycoxgzwinqjtu`):** Pre-Round-3 `public.profiles`, `public.chat_conversations`, `public.chat_messages`, and `on_auth_user_created` trigger remain on Supabase for live `bc85b24` compatibility and await post-cutover backup/retirement.
- **Dependency Advisory (`zod@3.25.76`):** `GHSA-mrhx-c7xc-m3w5` (mitigated operationally by Express `2 MB` JSON/URL-encoded limits; fix requires `zod@4.x` major upgrade).

---

## 4. Not Implemented

- **Automatic Page-Raster OCR for Scanned PDFs** (explicitly deferred; detected with clear user guidance).
- **Redis-Backed Distributed Rate Limiting** (explicitly deferred beyond Round 3).

---

## 5. Future Roadmap

- Provision Redis for distributed serverless rate limiting.
- Add PDF page-to-image rasterization for automatic scanned-PDF OCR.
- Direct checklist export to Jira, Linear, GitHub Issues, CSV, and Markdown.
- Side-by-side diffable brief revisions and read-only client sign-off links.
- Upgrade `zod` to `4.x` post-Round-3.
