# BriefReady Authentication, Judge Demo & Profile Architecture

## Overview

BriefReady separates **identity authentication** ([Supabase Auth](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/config/supabase.js)) from **persistent application storage** (MySQL via `MYSQL_URL` in production, or isolated `node:sqlite` solely in `NODE_ENV=test` / local test mode) while enforcing mandatory two-step Email OTP verification for all ordinary user registrations and logins.

---

## Architecture Components

| Layer | File | Responsibility |
| :--- | :--- | :--- |
| **Auth Controller** | [auth.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/auth.controller.js) | `register`, OTP flows, `login`, `getDemoConfig`, `demoLogin`, `resetDemoWorkspace`, `me`, `logout` |
| **Demo Workspace Service** | [demoService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/demoService.js) | Seeds and restores isolated sample brief, source quotes, checklist, and questions for Judge Demo user |
| **User Profile Controller** | [user.controller.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/controllers/user.controller.js) | `GET /api/users/me`, `PATCH /api/users/me`, `DELETE /api/users/me` with `403` demo identity locks |
| **Auth Middleware** | [auth.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/auth.middleware.js) | Verifies `briefready_token` cookie or `Bearer`, rotates via AES-256-GCM encrypted `briefready_refresh`, attaches `req.user` (`isDemo` flag) |
| **CSRF Middleware** | [csrf.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/csrf.middleware.js) | Blocks cross-origin cookie-authenticated mutations |
| **Rate Limiters** | [rateLimiters.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/rateLimiters.js) | Enforces `analyseLimiter`, `apiLimiter`, and IP-scoped `demoLoginLimiter` (`15/15m`) |
| **OTP Service** | [otpService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/otpService.js) | `scrypt` OTP hashing + random salt + `timingSafeEqual`, 5m TTL, 60s cooldown, 5-attempt lockout, 10/hr cap, AES-256-GCM sealed tokens |
| **Profile Service** | [profileService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/profileService.js) | Persistent `profiles` CRUD in MySQL / test SQLite; zero raw passwords stored |
| **Frontend UI** | [login.html](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/login.html), [registration.html](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/registration.html), [profile.html](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/profile.html), [script.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/js/script.js) | OTP UX, safe `?redirect=` allowlist, Judge Demo panel & credential copy, read-only demo profile lock |

---

## Registration & Login Flow (Ordinary Users — Two-Step Email OTP)

1. `POST /api/auth/register` validates `name`, `email`, `phone`, and password policy via Zod, checks `findSupabaseUserByEmail(email)` (`409` if already verified, updates if pending/unverified), creates a scrypt-hashed OTP challenge, and dispatches email via Nodemailer SMTP (rolling back unverified user + challenge if SMTP fails).
2. `POST /api/auth/verify-registration-otp` confirms the account (`email_confirm: true`, `otp_verified: true`), upserts `profiles`, consumes the OTP single-use, and sets `HttpOnly` cookies.
3. `POST /api/auth/login` verifies email/password against Supabase Auth, rejects unverified accounts (`401`), seals tokens with AES-256-GCM inside `otp_challenges`, and sends a 6-digit login OTP. Ordinary users **never** skip OTP.
4. `POST /api/auth/verify-login-otp` validates OTP (`429` after 5 wrong tries), unseals tokens, verifies freshness via `supabase.auth.getUser()`, and issues `briefready_token` + encrypted `briefready_refresh` cookies (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS).

---

## Judge Demo Account Flow (`/api/auth/demo-*`)

1. `GET /api/auth/demo-config`: Hidden when `DEMO_LOGIN_ENABLED` is not `"true"`. When enabled and configured with `DEMO_ACCOUNT_EMAIL` + `DEMO_ACCOUNT_PASSWORD`, exposes those configured public demo credentials so [login.html](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/frontend/login.html) renders **Judge Demo Account** with copy controls and **Try Demo Account**.
2. `POST /api/auth/demo-login` (`demoLoginLimiter`): Rejects mismatched credentials (`401`) or disabled mode (`403`), signs in via Supabase Auth, verifies `email_confirmed_at` and trusted server metadata (`app_metadata.demo_account === true` or `role === "demo"`), ensures the sample workspace is seeded (`ensureDemoWorkspaceSeeded`), and establishes standard `HttpOnly` cookies without returning tokens in JSON.
3. **Demo Safety & Reset:** Demo sessions cannot edit identity/roles (`PATCH /api/users/me` -> `403 DEMO_ACTION_FORBIDDEN`) or delete the account (`DELETE /api/users/me` -> `403 DEMO_ACTION_FORBIDDEN`), while freely editing/reviewing sample briefs/checklists and restoring defaults via `POST /api/auth/demo-reset`.

---

## Verification Commands

```bash
# Mocked Supabase Auth/SMTP + test SQLite auth, profile, OTP & Judge Demo suites
npm test

# Live verification against configured Supabase Auth API
npm run test:auth

# Headless Chromium browser checks across OTP login, Judge Demo & Profile UI
npm run smoke:browser
```
