const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-otp-auth.db");
process.env.SMTP_HOST = "smtp.gmail.com";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "sender@example.com";
process.env.SMTP_PASSWORD = "app-password";
process.env.SENDER_EMAIL = "sender@example.com";
process.env.SENDER_NAME = "BriefReady";

const db = require("../src/config/database");
const otpService = require("../src/services/otpService");
const emailService = require("../src/services/emailService");
const { buildOtpEmail } = require("../src/templates/otpEmailTemplate");
const { supabase, supabaseAdmin } = require("../src/config/supabase");
const app = require("../src/app");

let server;
let baseUrl;
const sentEmails = [];

// In-memory mock Supabase store for deterministic HTTP flow tests
const mockUsers = new Map();
const origCreateUser = supabaseAdmin.auth.admin.createUser;
const origUpdateUser = supabaseAdmin.auth.admin.updateUserById;
const origGetUserById = supabaseAdmin.auth.admin.getUserById;
const origListUsers = supabaseAdmin.auth.admin.listUsers;
const origDeleteUser = supabaseAdmin.auth.admin.deleteUser;
const origFrom = supabaseAdmin.from;
const origSignIn = supabase.auth.signInWithPassword;
const origGetUser = supabase.auth.getUser;

test.before(async () => {
    emailService.setTransporterForTesting({
        verify: async () => true,
        sendMail: async (mail) => {
            sentEmails.push(mail);
            return { messageId: `mock-${sentEmails.length}` };
        }
    });

    supabaseAdmin.auth.admin.createUser = async ({ email, password, email_confirm, user_metadata }) => {
        const id = `user-${mockUsers.size + 1}`;
        const user = {
            id,
            email,
            password,
            email_confirmed_at: email_confirm ? new Date().toISOString() : null,
            user_metadata: user_metadata || {},
            created_at: new Date().toISOString()
        };
        mockUsers.set(id, user);
        return { data: { user }, error: null };
    };

    supabaseAdmin.auth.admin.updateUserById = async (id, attrs) => {
        const existing = mockUsers.get(id);
        if (!existing) return { data: null, error: { message: "Not found" } };
        if (attrs.password) existing.password = attrs.password;
        if (attrs.email_confirm === true) existing.email_confirmed_at = new Date().toISOString();
        if (attrs.email_confirm === false) existing.email_confirmed_at = null;
        if (attrs.user_metadata) existing.user_metadata = { ...existing.user_metadata, ...attrs.user_metadata };
        return { data: { user: existing }, error: null };
    };

    supabaseAdmin.auth.admin.getUserById = async (id) => {
        const existing = mockUsers.get(id);
        return existing ? { data: { user: existing }, error: null } : { data: null, error: { message: "Not found" } };
    };

    supabaseAdmin.auth.admin.listUsers = async () => ({
        data: { users: Array.from(mockUsers.values()) },
        error: null
    });

    supabaseAdmin.auth.admin.deleteUser = async (id) => {
        mockUsers.delete(id);
        return { data: {}, error: null };
    };

    supabaseAdmin.from = () => ({
        upsert: async () => ({ error: null }),
        select: () => ({ limit: async () => ({ data: [{ id: "1" }], error: null }) })
    });

    supabase.auth.signInWithPassword = async ({ email, password }) => {
        const user = Array.from(mockUsers.values()).find((u) => u.email === email);
        if (!user || user.password !== password || !user.email_confirmed_at) {
            return { data: { user: null, session: null }, error: { message: "Invalid credentials" } };
        }
        return {
            data: {
                user,
                session: { access_token: `token-for-${user.id}` }
            },
            error: null
        };
    };

    supabase.auth.getUser = async (token) => {
        const id = String(token || "").replace("token-for-", "");
        const user = mockUsers.get(id);
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "Invalid token" } };
    };

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://localhost:${server.address().port}`;
});

test.after(async () => {
    supabaseAdmin.auth.admin.createUser = origCreateUser;
    supabaseAdmin.auth.admin.updateUserById = origUpdateUser;
    supabaseAdmin.auth.admin.getUserById = origGetUserById;
    supabaseAdmin.auth.admin.listUsers = origListUsers;
    supabaseAdmin.auth.admin.deleteUser = origDeleteUser;
    supabaseAdmin.from = origFrom;
    supabase.auth.signInWithPassword = origSignIn;
    supabase.auth.getUser = origGetUser;

    await new Promise((resolve) => server.close(resolve));
    try { db.close(); } catch (_err) {}
    for (const suffix of ["", "-shm", "-wal"]) {
        const file = `${process.env.DATABASE_URL}${suffix}`;
        if (fs.existsSync(file)) {
            try { fs.unlinkSync(file); } catch (_err) {}
        }
    }
});

test("buildOtpEmail renders registration, login, and resend subjects with cream/gold layout", () => {
    const regMail = buildOtpEmail({ purpose: "registration", otp: "123456", fullName: "Alice <Test>", expiryMinutes: 5 });
    assert.equal(regMail.subject, "Verify Your Email – Welcome to BriefReady");
    assert.ok(regMail.html.includes("1 2 3 4 5 6"));
    assert.ok(regMail.html.includes("#F7F5F0"));
    assert.ok(regMail.html.includes("#C5A15A"));
    assert.ok(regMail.html.includes("5 minutes"));
    assert.equal(regMail.html.includes("<Test>"), false);

    const loginMail = buildOtpEmail({ purpose: "login", otp: "654321", fullName: "Alice", expiryMinutes: 5 });
    assert.equal(loginMail.subject, "Your BriefReady Login Verification Code");
    assert.ok(loginMail.html.includes("6 5 4 3 2 1"));

    const resendMail = buildOtpEmail({ purpose: "login", otp: "112233", fullName: "Alice", isResend: true, expiryMinutes: 5 });
    assert.equal(resendMail.subject, "Your New BriefReady Verification Code");
});

test("otpService hashes OTP, enforces 5 attempts, expiry, cooldown, and single-use", async () => {
    const ch = await otpService.createChallenge({
        userId: "u-sec",
        email: "sec@example.com",
        purpose: "registration"
    });
    assert.match(ch.otp, /^\d{6}$/);

    // Stored OTP hash must NOT match plaintext OTP
    const row = db.prepare("SELECT otp_hash FROM otp_challenges WHERE id = ?").get(ch.challengeId);
    assert.notEqual(row.otp_hash, ch.otp);

    // Resend within 60s cooldown rejected with 429
    await assert.rejects(
        () => otpService.resendChallenge({ challengeId: ch.challengeId, email: "sec@example.com", purpose: "registration" }),
        (err) => err.statusCode === 429
    );

    // 5 wrong attempts lock out the OTP
    for (let i = 0; i < 4; i++) {
        await assert.rejects(
            () => otpService.verifyChallenge({ challengeId: ch.challengeId, email: "sec@example.com", purpose: "registration", otp: "000000" }),
            (err) => err.statusCode === 400
        );
    }
    await assert.rejects(
        () => otpService.verifyChallenge({ challengeId: ch.challengeId, email: "sec@example.com", purpose: "registration", otp: "000000" }),
        (err) => err.statusCode === 429
    );

    // Expired OTP rejected
    const ch2 = await otpService.createChallenge({ userId: "u-sec", email: "exp@example.com", purpose: "login", sealedSession: otpService.sealSessionToken("secret-tok") });
    db.prepare("UPDATE otp_challenges SET expires_at = ? WHERE id = ?").run(Date.now() - 1000, ch2.challengeId);
    await assert.rejects(
        () => otpService.verifyChallenge({ challengeId: ch2.challengeId, email: "exp@example.com", purpose: "login", otp: ch2.otp }),
        (err) => err.statusCode === 400 && /expired/i.test(err.message)
    );
});

test("Complete Registration + Login OTP flow via HTTP routes", async () => {
    const email = "otpflow@example.com";
    const password = "Password123!";

    // 1. Register -> sends OTP, does NOT activate user
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "OTP Tester", email, phone: "+15551234567", password })
    });
    assert.equal(regRes.status, 201);
    const regData = await regRes.json();
    assert.equal(regData.requiresOtp, true);
    assert.ok(regData.data.challengeId);

    const regMail = sentEmails.at(-1);
    assert.equal(regMail.subject, "Verify Your Email – Welcome to BriefReady");
    const regOtp = regMail.text.match(/Your Verification Code:\s*(\d{6})/)[1];

    // 2. Unverified account cannot log in yet
    const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
    });
    assert.equal(blockedLogin.status, 401);

    // 3. Wrong OTP fails
    const badVerify = await fetch(`${baseUrl}/api/auth/verify-registration-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: regData.data.challengeId, email, otp: regOtp === "123456" ? "654321" : "123456" })
    });
    assert.equal(badVerify.status, 400);

    // 4. Correct OTP completes registration and issues authenticated session immediately
    const okVerify = await fetch(`${baseUrl}/api/auth/verify-registration-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: regData.data.challengeId, email, otp: regOtp })
    });
    assert.equal(okVerify.status, 200);
    const regCookie = okVerify.headers.get("set-cookie");
    assert.ok(regCookie && regCookie.includes("briefready_token="));
    assert.match(regCookie, /HttpOnly/i);
    const okVerifyData = await okVerify.json();
    assert.equal(okVerifyData.message, "Your account has been created successfully!");
    assert.equal(okVerifyData.data.accessToken, undefined);

    // Verify immediate dashboard access via /api/auth/me using registration session cookie
    const regMeRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: regCookie.split(";")[0] }
    });
    assert.equal(regMeRes.status, 200);

    // 5. Re-using verified OTP fails (single-use)
    const reuseVerify = await fetch(`${baseUrl}/api/auth/verify-registration-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: regData.data.challengeId, email, otp: regOtp })
    });
    assert.equal(reuseVerify.status, 400);

    // 6. Duplicate registration for verified email returns 409
    const dupReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "OTP Tester 2", email, phone: "+15551234567", password })
    });
    assert.equal(dupReg.status, 409);

    // 7. Login step 1 with wrong password fails
    const badPassLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "WrongPassword1!" })
    });
    assert.equal(badPassLogin.status, 401);

    // 8. Login step 1 with valid credentials sends Login OTP and does NOT set cookie
    const loginStep1 = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
    });
    assert.equal(loginStep1.status, 200);
    assert.equal(loginStep1.headers.get("set-cookie"), null);
    const loginStep1Data = await loginStep1.json();
    assert.equal(loginStep1Data.requiresOtp, true);

    const loginMail = sentEmails.at(-1);
    assert.equal(loginMail.subject, "Your BriefReady Login Verification Code");
    const loginOtp = loginMail.text.match(/Your Verification Code:\s*(\d{6})/)[1];

    // 9. Resend login OTP within 60s returns 429; bypassing timestamp allows resend
    const resendTooFast = await fetch(`${baseUrl}/api/auth/resend-login-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: loginStep1Data.data.challengeId, email })
    });
    assert.equal(resendTooFast.status, 429);

    db.prepare("UPDATE otp_challenges SET last_sent_at = ? WHERE id = ?").run(Date.now() - 61000, loginStep1Data.data.challengeId);
    const resendOk = await fetch(`${baseUrl}/api/auth/resend-login-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: loginStep1Data.data.challengeId, email })
    });
    assert.equal(resendOk.status, 200);
    const resendOkData = await resendOk.json();
    const resentMail = sentEmails.at(-1);
    assert.equal(resentMail.subject, "Your New BriefReady Verification Code");
    const resentOtp = resentMail.text.match(/Your Verification Code:\s*(\d{6})/)[1];

    // Old OTP is now invalidated
    const oldOtpAttempt = await fetch(`${baseUrl}/api/auth/verify-login-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: loginStep1Data.data.challengeId, email, otp: loginOtp })
    });
    assert.equal(oldOtpAttempt.status, 400);

    // 10. Verify resent Login OTP -> sets HttpOnly cookie & returns accessToken
    const loginStep2 = await fetch(`${baseUrl}/api/auth/verify-login-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: resendOkData.data.challengeId, email, otp: resentOtp })
    });
    assert.equal(loginStep2.status, 200);
    const setCookie = loginStep2.headers.get("set-cookie");
    assert.ok(setCookie && setCookie.includes("briefready_token="));
    assert.match(setCookie, /HttpOnly/i);
    const loginStep2Data = await loginStep2.json();
    assert.equal(loginStep2Data.data.accessToken, undefined);

    // 11. /api/auth/me works with verified session cookie
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: setCookie.split(";")[0] }
    });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.equal(meData.user.email, email);
});
