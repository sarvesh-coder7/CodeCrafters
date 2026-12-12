# BriefReady — Platform Features

BriefReady converts client conversations, notes, documents, and UI screenshots into an evidence-grounded, editable project brief with a prioritized development checklist and client clarification questions.

---

## 1. Evidence-Grounded Requirement Analysis (Round 3 Commitment 1)
- **Primary Gemini Integration:** Connects to Google Gemini (`GEMINI_MODEL`, default `gemini-2.5-flash`) with `responseMimeType: "application/json"`, strict response schema, bounded timeouts, and transparent provider reporting (`providerUsed`, `primaryProvider`, `usedFallback`, `fallbackNotice`).
- **Controlled Fallback:** Supports fallback (e.g., Groq) when primary execution encounters configured failures or transient errors, without ever claiming Gemini generated a fallback result.
- **Confirmed, Unclear & Missing Classification:**
  - **Confirmed Requirements:** Explicit requirements paired with verbatim `evidence` (`quote`, `sourceType`, `filename`, `pageNumber`, optional `evidenceKind`).
  - **Unclear Requirements:** Flags ambiguous, contradictory, or unverified statements alongside clear clarification explanations.
  - **Missing Requirements:** Lists important unprovided scope/constraint details without inventing answers.
- **Editable Scope Brief:** Produces 10 client-facing scope fields (`projectTitle`, `overview`, `problemStatement`, `proposedSolution`, `objectives`, `targetUsers`, `scope`, `functionalRequirements`, `constraints`, `deliverables`) without unrequested technical blueprints.

---

## 2. Prioritized Development Checklist & Tracking (Round 3 Commitment 2)
- **Categorized Action Items:** Organizes tasks into `deliverable`, `pending_decision`, and `missing_requirement`.
- **Priority & Rationale:** Assigns `high`, `medium`, or `low` priority based on blocking risk and scope importance with explicit rationale.
- **Interactive Management:** Filter by category, priority, or status; transition between `pending`, `in_progress`, and `completed`; edit titles/descriptions/priorities; add manual tasks; confirm deletions; merge cleanly on re-analysis without duplicating manual/completed items.
- **Real Progress Tracking:** Live counts (`Total`, `Completed`, `In Progress`, `Pending`, `% Complete`) calculated directly from persisted checklist records via `/api/history/:id/checklist*`.

---

## 3. Zod Validation, Source Verification & Interactive Editing (Round 3 Commitment 3)
- **Strict Zod Enforcement:** Rejects malformed JSON, empty titles, duplicate IDs, invalid priority/status enums, and invalid source metadata before data reaches the frontend.
- **Deterministic Source Quote Verification:** Uses exact case- and whitespace-normalized substring matching against the matching claimed source (conversation or specific uploaded file). Unverified/fabricated quotes are demoted to Unclear (`Status: Unverified`).
- **Interactive Brief & Evidence Editing:** Edit brief fields (`PATCH /api/history/:id`) while preserving immutable `originalSnapshot`, or add/edit/remove confirmed requirements (`/api/history/:id/requirements*`) with material-change re-verification flags and preserved original quotes.
- **Clarification Question Copy:** Individual and bulk question copying with textarea `execCommand` fallback and accessible status feedback.

---

## 4. Multi-Format Upload, Persistence, Auth & Judge Demo
- **Supported Files:** Text PDF (with page markers; scanned PDFs warned cleanly), DOCX (`mammoth`), TXT (UTF-8 / UTF-16 BOM), JPG/JPEG, PNG, and WEBP (inline vision + `tesseract.js` OCR fallback). Magic-byte checks, 10 MB/file, 10 files, 30 MB total limit, explicit `.doc`/`.gif` rejection, `UUID.tmp` handling, and guaranteed temp cleanup.
- **MySQL Relational Storage (`mysql2`):** Persists `profiles`, `otp_challenges`, `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, and `analysis_idempotency`; test `node:sqlite` runs only in isolated local tests (`NODE_ENV=test` when `MYSQL_URL` is absent).
- **Supabase Auth + Email OTP:** Registration and login gated by 6-digit OTPs (`scrypt` with random salt + timing-safe comparison), AES-256-GCM sealed session tokens, `HttpOnly` refresh cookie rotation, CSRF origin checks, and profile edit/cascading delete.
- **Judge Demo Account Mode:** Config-gated evaluator login (`DEMO_LOGIN_ENABLED=true`) on [login.html](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/login.html) that signs in to a dedicated verified demo identity without weakening ordinary OTP flows, pre-seeds an editable sample brief/checklist workspace, protects identity/delete routes (`403`), and provides one-click **Restore Sample Data**.
- **NDJSON Progress & PDF Export:** Real stage streaming (`uploading`, `extracting`, `analyzing`, `validating`, `checklist`, `saving`), preserved drafts on errors, and multi-page `jsPDF` export.
