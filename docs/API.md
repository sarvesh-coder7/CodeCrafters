# BriefReady API Reference

All routes are mounted under `/api` in [app.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/app.js). Authenticated endpoints accept `HttpOnly` cookies (`briefready_token` + transparent rotation via `briefready_refresh`) or an `Authorization: Bearer <token>` header. Cookie-authenticated mutating requests enforce same-origin checks ([csrf.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/csrf.middleware.js)).

## Health Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health/live` | Fast process liveness probe (`{ status: "live" }`). |
| `GET` | `/api/health/ready` | MySQL readiness probe (`200` when connected and all 7 schema tables exist; `503` otherwise). |
| `GET` | `/api/health` | Combined health overview (MySQL, Supabase Auth, optional `?deep=true` SMTP check). |
| `GET` | `/api/ai/health` | Configured AI provider order, models, vision capabilities, key format warnings, and timeouts without exposing secrets. |

## Authentication & Judge Demo (`/api/auth`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Creates pending user in Supabase Auth and emails 6-digit scrypt-hashed OTP. |
| `POST` | `/api/auth/verify-registration-otp` | Verifies OTP atomically, confirms user, creates MySQL profile, and sets `HttpOnly` session cookies. |
| `POST` | `/api/auth/resend-registration-otp` | Resends registration OTP (60s cooldown, hourly cap). |
| `POST` | `/api/auth/login` | Validates email/password and sends 6-digit login OTP (mandatory for ordinary users). |
| `POST` | `/api/auth/verify-login-otp` | Verifies login OTP and issues `HttpOnly` session cookies (`access` + AES-256-GCM sealed `refresh`). |
| `POST` | `/api/auth/resend-login-otp` | Resends login OTP. |
| `GET` | `/api/auth/demo-config` | Returns `{ enabled: false }`, or `{ enabled: true, email, password }` when Judge Demo mode is enabled. |
| `POST` | `/api/auth/demo-login` | IP-rate-limited (`15/15m`) Judge Demo login verifying Supabase Auth + `email_confirmed_at` + trusted `app_metadata.demo_account`, seeding isolated demo workspace, and issuing `HttpOnly` cookies. |
| `POST` | `/api/auth/demo-reset` | Authenticated demo-only endpoint (`403` for non-demo users) restoring original seeded sample workspace. |
| `GET` | `/api/auth/me` | Returns authenticated user (`isDemo` flag included, merged with MySQL profile). |
| `POST` | `/api/auth/logout` | Clears session cookies and revokes Supabase session best-effort. |

## Profile & Account (`/api/users`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/users/me` | Fetch authenticated user's MySQL profile (auto-seeds from Auth metadata if absent). |
| `PATCH` | `/api/users/me` | Update allowed profile fields (`403 DEMO_ACTION_FORBIDDEN` for demo accounts). |
| `DELETE` | `/api/users/me` | Cascade-deletes user's MySQL records and Supabase Auth user (`403 DEMO_ACTION_FORBIDDEN` for demo accounts). |

## Requirement Analysis (`/api/analyse`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/analyse` | Accepts `multipart/form-data` (`conversation`, optional `conversationId`, optional `files`), supports `X-Idempotency-Key`, and streams opt-in `Accept: application/x-ndjson` backend progress stages (`uploading` -> `extracting` -> `analyzing` -> `validating` -> `checklist` -> `saving`) before returning Zod-validated, source-verified results. |
| `POST` | `/api/analyzer/analyze` | Compatibility alias sharing the identical route factory from [analysis.routes.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/routes/analysis.routes.js). |

## Chat Conversations (`/api/chats`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/chats` | List authenticated user's MySQL conversations (`newest first`). |
| `POST` | `/api/chats` | Create a new conversation owned by `req.user.id`. |
| `GET` | `/api/chats/:id` | Fetch conversation metadata and chronological messages (UUID + ownership validated). |
| `PATCH` | `/api/chats/:id` | Rename a conversation owned by `req.user.id`. |
| `DELETE` | `/api/chats/:id` | Delete a conversation and cascade its messages. |

## Saved History, Editing & Checklist (`/api/history`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/history` | List saved brief analyses for the authenticated user. |
| `GET` | `/api/history/:id` | Retrieve saved brief analysis with hydrated relational checklist and `checklistProgress`. |
| `PATCH` | `/api/history/:id` | Edit project brief fields while preserving immutable `originalSnapshot`. |
| `POST` | `/api/history/:id/requirements` | Add a confirmed/manual requirement item to the analysis. |
| `PATCH` | `/api/history/:id/requirements/:reqId` | Edit requirement text (preserving original quote; flagging `needs_reverification`) or trigger re-verification. |
| `DELETE` | `/api/history/:id/requirements/:reqId` | Remove a requirement entry cleanly. |
| `POST` | `/api/history/:id/checklist` | Add a manual checklist item (`deliverable`/`pending_decision`/`missing_requirement`, priority, reason). |
| `PATCH` | `/api/history/:id/checklist/:itemId` | Update checklist item title, description, category, priority, or status (`pending`/`in_progress`/`completed`). |
| `DELETE` | `/api/history/:id/checklist/:itemId` | Delete a checklist task and recalculate progress. |
| `DELETE` | `/api/history/:id` | Delete a saved brief analysis and cascade its `checklist_items`. |
