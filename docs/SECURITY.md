# BriefReady — Security Posture & Controls

BriefReady handles client conversations, uploaded documents/images, user accounts, and AI outputs with defense-in-depth across transport, authentication, validation, storage, and error handling.

---

## 1. Authentication & Cryptographic Controls
- **Supabase Auth Identity Only:** Passwords are managed exclusively by Supabase Auth (`supabase.js`); BriefReady never stores raw passwords or password hashes in MySQL.
- **OTP Storage & Verification ([otpService.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/services/otpService.js)):**
  - **scrypt with Random Salt:** 6-digit OTP codes are derived with `crypto.scryptSync(otp, salt, 32)` using a per-challenge cryptographic random salt before storage in `otp_challenges`.
  - **Timing-Safe Comparison:** Verification compares derived digests using `crypto.timingSafeEqual` to mitigate timing side-channels.
  - **Lockout & Single-Use Consumption:** Enforces 5-minute TTL, 5 max verification attempts (`429` lockout), 60-second resend cooldown, hourly cap (`10`/hr), and atomic single-use invalidation (`consumed_at`).
- **Sealed Session Payloads (`AES-256-GCM`):**
  - Short-lived pending login/registration tokens stored in `otp_challenges.sealed_session` and persistent `briefready_refresh` cookies are authenticated-encrypted using **`aes-256-gcm`** (`crypto.createCipheriv("aes-256-gcm", sha256Key, random12ByteIv)` with GCM auth tag verification).
  - Production requires `OTP_ENCRYPTION_KEY` (falling back to `SUPABASE_SECRET_KEY` or `SMTP_PASSWORD` only if unset, and failing closed with `503 OTP_KEY_MISSING` if all three are absent in production).
- **HttpOnly Cookies & Refresh Rotation ([auth.middleware.js](file:///c:/PROJECTS/CodeCrafters/CodeCrafters/backend/src/middleware/auth.middleware.js)):**
  - `briefready_token` and encrypted `briefready_refresh` are `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` over HTTPS (`req.secure` / `x-forwarded-proto: https`). Never returned to client JS in login JSON or `localStorage`.
  - Expired access cookies transparently rotate via `supabase.auth.refreshSession()` when valid encrypted refresh cookies are present.

---

## 2. Judge Demo Account Isolation
- **Opt-In Gate & Trusted Server Metadata:** `/api/auth/demo-login` is enabled only when `DEMO_LOGIN_ENABLED=true`, verifies configured credentials via Supabase Auth, and requires `email_confirmed_at` plus trusted server-side `app_metadata.demo_account === true` (or `role === "demo"`).
- **OTP Preserved for Ordinary Users:** Ordinary accounts on `POST /api/auth/login` always require Email OTP and are rejected (`401`) on `/api/auth/demo-login`. Calling `/api/auth/login` with the demo account returns `403 USE_DEMO_LOGIN_BUTTON` to prevent OTP email spam.
- **Immutable Identity Locks:** Demo sessions are blocked (`403 DEMO_ACTION_FORBIDDEN`) from updating profile fields, changing passwords/roles, or calling `DELETE /api/users/me`.

---

## 3. CSRF, CORS, Rate Limiting & Headers
- **Origin & CSRF Enforcement (`csrf.middleware.js`):** Mutating cookie-authenticated requests (`POST`, `PUT`, `PATCH`, `DELETE`) verify `Origin`/`Referer` headers against the configured `corsOrigin` allowlist.
- **Helmet Security Headers (`app.js`):** Enables `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and Content Security Policy with `script-src 'self'` (blocking inline scripts).
- **Rate Limiting (`rateLimiters.js`, `auth.routes.js`):** Protects API traffic (`apiLimiter`), auth/OTP endpoints (`authLimiter`, `otpLimiter`), heavy analysis requests (`analyseLimiter`), and IP-throttles Judge Demo login (`demoLoginLimiter`: 15 req / 15 min).

---

## 4. Data Ownership & File Upload Hygiene
- **MySQL Ownership Isolation:** Every parameterized `?` query in `chat_conversations`, `chat_messages`, `brief_analyses`, `checklist_items`, and `profiles` scopes reads/mutations strictly by `user_id = req.user.id` derived from the verified Auth token.
- **Fail-Closed Persistence:** Production and development never fall back silently to SQLite; missing `MYSQL_URL` returns `503 PERSISTENT_DB_UNCONFIGURED`, and `DB_ADAPTER=sqlite` returns `503 SQLITE_DISALLOWED_IN_PRODUCTION` in production/Vercel.
- **Upload Validation (`fileValidation.js`, `upload.middleware.js`):** Verifies magic bytes, MIME/extension compatibility, size/count caps (10 MB/file, 10 files, 30 MB total), rejects `.doc`/`.gif`/fake-ZIPs/0-byte files, writes uploads to `UUID.tmp`, and cleans all temp files unconditionally.
- **Secret Redaction (`logger.js`, `error.middleware.js`):** Redacts `mysql://` DSNs, JWTs, Bearer tokens, OTP codes, passwords, cookies, and API keys (`AIza...`, `gsk_...`, `xai-...`, `sb_secret_...`) from responses and logs.
