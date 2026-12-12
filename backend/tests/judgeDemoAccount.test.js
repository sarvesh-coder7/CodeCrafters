const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const tmpDb = path.join(os.tmpdir(), `briefready-demo-test-${Date.now()}.db`);
process.env.NODE_ENV = "test";
process.env.DB_ADAPTER = "sqlite";
process.env.DATABASE_URL = tmpDb;
process.env.OTP_ENCRYPTION_KEY = "demo-test-encryption-key";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "noreply@example.test";
process.env.SMTP_PASSWORD = "app-password";

const env = require("../src/config/env");
const db = require("../src/config/database");
const { supabase, supabaseAdmin } = require("../src/config/supabase");
const emailService = require("../src/services/emailService");
const app = require("../src/app");

function startTestServer() {
    return new Promise((resolve) => {
        const server = http.createServer(app);
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address();
            resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
        });
    });
}

test("Judge Demo Account: config visibility, verified-metadata login, OTP preservation for normal users, safety guards, seeding, edit/restore, isolation, and IP rate limiting", async () => {
    const origSignIn = supabase.auth.signInWithPassword;
    const origGetUser = supabase.auth.getUser;
    const origSignOut = supabaseAdmin.auth.admin.signOut;
    const origDeleteUser = supabaseAdmin.auth.admin.deleteUser;
    const origSendOtp = emailService.sendOtpEmail;
    const origDemo = { ...env.demo };

    const demoEmail = "judge.demo.test@example.com";
    const demoPassword = "DemoJudgePass123!";
    const demoUserId = `demo-user-${crypto.randomUUID()}`;
    const ordinaryEmail = "ordinary.user@example.com";
    const ordinaryPassword = "UserPass123!";
    const ordinaryUserId = `ordinary-user-${crypto.randomUUID()}`;

    let demoEmailVerified = true;
    let demoAppMarked = true;
    let otpSentCount = 0;

    supabase.auth.signInWithPassword = async ({ email, password }) => {
        const clean = String(email || "").toLowerCase();
        if (clean === demoEmail && password === demoPassword) {
            return {
                data: {
                    user: {
                        id: demoUserId,
                        email: demoEmail,
                        email_confirmed_at: demoEmailVerified ? "2026-12-12T00:00:00Z" : null,
                        created_at: "2026-12-12T00:00:00Z",
                        user_metadata: { full_name: "Judge Demo Account", otp_verified: demoEmailVerified },
                        app_metadata: demoAppMarked ? { demo_account: true, role: "demo" } : {}
                    },
                    session: {
                        access_token: "demo-access-token",
                        refresh_token: "demo-refresh-token",
                        expires_in: 3600
                    }
                },
                error: null
            };
        }
        if (clean === ordinaryEmail && password === ordinaryPassword) {
            return {
                data: {
                    user: {
                        id: ordinaryUserId,
                        email: ordinaryEmail,
                        email_confirmed_at: "2026-12-12T00:00:00Z",
                        created_at: "2026-12-12T00:00:00Z",
                        user_metadata: { full_name: "Ordinary User", otp_verified: true },
                        app_metadata: {}
                    },
                    session: {
                        access_token: "ordinary-access-token",
                        refresh_token: "ordinary-refresh-token",
                        expires_in: 3600
                    }
                },
                error: null
            };
        }
        return { data: { user: null, session: null }, error: { message: "Invalid login credentials" } };
    };

    supabase.auth.getUser = async (token) => {
        if (token === "demo-access-token") {
            return {
                data: {
                    user: {
                        id: demoUserId,
                        email: demoEmail,
                        email_confirmed_at: "2026-12-12T00:00:00Z",
                        created_at: "2026-12-12T00:00:00Z",
                        user_metadata: { full_name: "Judge Demo Account" },
                        app_metadata: { demo_account: true, role: "demo" }
                    }
                },
                error: null
            };
        }
        if (token === "ordinary-access-token") {
            return {
                data: {
                    user: {
                        id: ordinaryUserId,
                        email: ordinaryEmail,
                        email_confirmed_at: "2026-12-12T00:00:00Z",
                        created_at: "2026-12-12T00:00:00Z",
                        user_metadata: { full_name: "Ordinary User" },
                        app_metadata: {}
                    }
                },
                error: null
            };
        }
        return { data: { user: null }, error: { message: "Invalid token" } };
    };

    supabaseAdmin.auth.admin.signOut = async () => ({ error: null });
    supabaseAdmin.auth.admin.deleteUser = async () => {
        throw new Error("deleteUser must never be called for demo user");
    };
    emailService.sendOtpEmail = async () => {
        otpSentCount += 1;
        return { messageId: "mock-otp" };
    };

    const { server, baseUrl } = await startTestServer();
    try {
        // 1. Disabled demo mode hides credentials and blocks demo login
        env.demo.enabled = false;
        env.demo.email = demoEmail;
        env.demo.password = demoPassword;

        const disabledCfgRes = await fetch(`${baseUrl}/api/auth/demo-config`);
        const disabledCfg = await disabledCfgRes.json();
        assert.equal(disabledCfgRes.status, 200);
        assert.equal(disabledCfg.enabled, false);
        assert.equal(disabledCfg.email, undefined);

        const disabledLoginRes = await fetch(`${baseUrl}/api/auth/demo-login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({})
        });
        assert.equal(disabledLoginRes.status, 403);

        // 2. Enabled demo mode exposes public credentials for login panel
        env.demo.enabled = true;
        const enabledCfgRes = await fetch(`${baseUrl}/api/auth/demo-config`);
        const enabledCfg = await enabledCfgRes.json();
        assert.equal(enabledCfgRes.status, 200);
        assert.equal(enabledCfg.enabled, true);
        assert.equal(enabledCfg.email, demoEmail);
        assert.equal(enabledCfg.password, demoPassword);

        // 3. Rejects ordinary or invalid credentials on demo-login (no OTP bypass!)
        const ordinaryAttemptRes = await fetch(`${baseUrl}/api/auth/demo-login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: ordinaryEmail, password: ordinaryPassword })
        });
        assert.equal(ordinaryAttemptRes.status, 401);

        // 4. Rejects demo login if trusted server-side metadata or email confirmation is missing
        demoAppMarked = false;
        const unmarkedRes = await fetch(`${baseUrl}/api/auth/demo-login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({})
        });
        assert.equal(unmarkedRes.status, 403);

        demoAppMarked = true;
        demoEmailVerified = false;
        const unverifiedRes = await fetch(`${baseUrl}/api/auth/demo-login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({})
        });
        assert.equal(unverifiedRes.status, 403);

        // 5. Successful demo login sets HttpOnly cookie, hides raw token, and seeds realistic sample data
        demoEmailVerified = true;
        const loginRes = await fetch(`${baseUrl}/api/auth/demo-login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: demoEmail, password: demoPassword })
        });
        const loginJson = await loginRes.json();
        assert.equal(loginRes.status, 200);
        assert.equal(loginJson.success, true);
        assert.equal(loginJson.user.isDemo, true);
        assert.equal(otpSentCount, 0, "Demo login must not require email OTP");
        assert.equal(JSON.stringify(loginJson).includes("demo-access-token"), false, "Must never expose access token in response body");

        const setCookies = loginRes.headers.getSetCookie();
        const demoCookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
        assert.ok(setCookies.some((c) => c.startsWith("briefready_token=") && /httponly/i.test(c)));

        const analysisId = loginJson.demo.analysisId;
        const convId = loginJson.demo.conversationId;
        assert.ok(analysisId && convId);

        // Verify seeded sample brief, verified quotes, priorities, statuses, and questions
        const detailRes = await fetch(`${baseUrl}/api/history/${encodeURIComponent(analysisId)}`, {
            headers: { Cookie: demoCookieHeader }
        });
        const detailJson = await detailRes.json();
        assert.equal(detailRes.status, 200);
        const analysis = detailJson.item.analysis;
        assert.ok(analysis.confirmed.length >= 3);
        assert.ok(analysis.confirmed.every((c) => c.evidence?.quote));
        assert.ok(analysis.unclear.length >= 2);
        assert.ok(analysis.missing.length >= 2);
        assert.ok(analysis.questions.length >= 3);
        const priorities = new Set(analysis.checklist.map((c) => c.priority));
        const statuses = new Set(analysis.checklist.map((c) => c.status));
        assert.ok(priorities.has("high") && priorities.has("medium") && priorities.has("low"));
        assert.ok(statuses.has("completed") && statuses.has("pending"));

        // 6. Edit brief & toggle checklist task -> persists
        const editRes = await fetch(`${baseUrl}/api/history/${encodeURIComponent(analysisId)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Cookie: demoCookieHeader },
            body: JSON.stringify({ projectTitle: "Demo Edited Portal" })
        });
        assert.equal(editRes.status, 200);

        const chkRes = await fetch(`${baseUrl}/api/history/${encodeURIComponent(analysisId)}/checklist/chk-demo-4`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Cookie: demoCookieHeader },
            body: JSON.stringify({ status: "completed" })
        });
        assert.equal(chkRes.status, 200);

        // 7. Safety guards: demo user cannot delete identity or mutate profile/password/roles
        const patchProfileRes = await fetch(`${baseUrl}/api/users/me`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Cookie: demoCookieHeader },
            body: JSON.stringify({ full_name: "Hacked Admin", role: "admin" })
        });
        assert.equal(patchProfileRes.status, 403);

        const delAccountRes = await fetch(`${baseUrl}/api/users/me`, {
            method: "DELETE",
            headers: { Cookie: demoCookieHeader }
        });
        assert.equal(delAccountRes.status, 403);

        // 8. Cross-user isolation: ordinary user cannot read demo records
        const crossRes = await fetch(`${baseUrl}/api/history/${encodeURIComponent(analysisId)}`, {
            headers: { Authorization: "Bearer ordinary-access-token" }
        });
        assert.equal(crossRes.status, 404);

        // Ordinary user demo-reset attempt is rejected 403
        const ordResetRes = await fetch(`${baseUrl}/api/auth/demo-reset`, {
            method: "POST",
            headers: { Authorization: "Bearer ordinary-access-token" }
        });
        assert.equal(ordResetRes.status, 403);

        // 9. Demo restore resets original seeded title and checklist
        const resetRes = await fetch(`${baseUrl}/api/auth/demo-reset`, {
            method: "POST",
            headers: { Cookie: demoCookieHeader }
        });
        const resetJson = await resetRes.json();
        assert.equal(resetRes.status, 200);
        assert.ok(resetJson.analysisId && resetJson.analysisId !== analysisId);

        const restoredHistory = await fetch(`${baseUrl}/api/history/${encodeURIComponent(resetJson.analysisId)}`, {
            headers: { Cookie: demoCookieHeader }
        });
        const restoredJson = await restoredHistory.json();
        assert.match(restoredJson.item.projectTitle, /BrightCare Dental/);

        // 10. Ordinary login STILL enforces OTP verification, and demo account cannot be used to spam OTP on /login!
        const demoViaNormalLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: demoEmail, password: demoPassword })
        });
        assert.equal(demoViaNormalLoginRes.status, 403);
        assert.equal(otpSentCount, 0, "Regular /login must not send OTP emails for the public demo account");

        const ordinaryLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: ordinaryEmail, password: ordinaryPassword })
        });
        const ordinaryLoginJson = await ordinaryLoginRes.json();
        assert.equal(ordinaryLoginRes.status, 200);
        assert.equal(ordinaryLoginJson.requiresOtp, true);
        assert.equal(otpSentCount, 1);

        // 11. Logout clears cookies cleanly
        const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
            method: "POST",
            headers: { Cookie: demoCookieHeader }
        });
        assert.equal(logoutRes.status, 200);
        assert.ok(logoutRes.headers.getSetCookie().some((c) => c.startsWith("briefready_token=;")));

        // 12. IP rate limiter enforces HTTP 429 on excessive demo login calls
        let hitRateLimit = false;
        for (let i = 0; i < 16; i += 1) {
            const rlRes = await fetch(`${baseUrl}/api/auth/demo-login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "wrong@example.com", password: "bad" })
            });
            if (rlRes.status === 429) {
                hitRateLimit = true;
                break;
            }
        }
        assert.equal(hitRateLimit, true, "Expected strict IP rate limiting (HTTP 429) on /api/auth/demo-login");
    } finally {
        supabase.auth.signInWithPassword = origSignIn;
        supabase.auth.getUser = origGetUser;
        supabaseAdmin.auth.admin.signOut = origSignOut;
        supabaseAdmin.auth.admin.deleteUser = origDeleteUser;
        emailService.sendOtpEmail = origSendOtp;
        Object.assign(env.demo, origDemo);
        server.closeAllConnections?.();
        await new Promise((r) => server.close(r));
        try { db.close(); } catch (_e) {}
        for (const suffix of ["", "-shm", "-wal"]) {
            if (fs.existsSync(`${tmpDb}${suffix}`)) {
                try { fs.unlinkSync(`${tmpDb}${suffix}`); } catch (_e) {}
            }
        }
    }
});
