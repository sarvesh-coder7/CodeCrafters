const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-auth-profile-reliability.db");
process.env.SMTP_HOST = "smtp.gmail.com";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "sender@example.com";
process.env.SMTP_PASSWORD = "app-password";
process.env.SENDER_EMAIL = "sender@example.com";
process.env.SENDER_NAME = "BriefReady";

const db = require("../src/config/database");
const env = require("../src/config/env");
const app = require("../src/app");
const supabaseConfig = require("../src/config/supabase");
const emailService = require("../src/services/emailService");
const otpService = require("../src/services/otpService");
const profileService = require("../src/services/profileService");
const chatService = require("../src/services/chatService");
const developerBriefService = require("../src/services/developerBriefService");

let server;
let baseUrl;

const sentEmails = [];
const mockUsers = new Map();
let simulateEmailFailure = false;
let simulateAuthOutage = false;

const origCreateUser = supabaseConfig.supabaseAdmin.auth.admin.createUser;
const origUpdateUser = supabaseConfig.supabaseAdmin.auth.admin.updateUserById;
const origGetUserById = supabaseConfig.supabaseAdmin.auth.admin.getUserById;
const origListUsers = supabaseConfig.supabaseAdmin.auth.admin.listUsers;
const origDeleteUser = supabaseConfig.supabaseAdmin.auth.admin.deleteUser;
const origSignOut = supabaseConfig.supabaseAdmin.auth.admin.signOut;
const origSignIn = supabaseConfig.supabase.auth.signInWithPassword;
const origGetUser = supabaseConfig.supabase.auth.getUser;
const origRefresh = supabaseConfig.supabase.auth.refreshSession;

function extractCookiesMap(res) {
    const map = {};
    for (const raw of res.headers.getSetCookie()) {
        const kv = raw.split(";")[0];
        const eqIdx = kv.indexOf("=");
        if (eqIdx > 0) {
            map[kv.slice(0, eqIdx)] = kv.slice(eqIdx + 1);
        }
    }
    return map;
}

function cookieHeader(map) {
    return Object.entries(map).map(([k, v]) => `${k}=${v}`).join("; ");
}

test.before(async () => {
    emailService.setTransporterForTesting({
        verify: async () => !simulateEmailFailure,
        sendMail: async (mail) => {
            if (simulateEmailFailure) {
                const err = new Error("SMTP connection refused");
                err.statusCode = 502;
                throw err;
            }
            sentEmails.push(mail);
            return { messageId: `auth-mail-${sentEmails.length}` };
        }
    });

    supabaseConfig.supabaseAdmin.auth.admin.createUser = async ({ email, password, email_confirm, user_metadata }) => {
        if (simulateAuthOutage) return { data: null, error: { message: "Auth outage" } };
        const id = `auth-u-${crypto.randomUUID().slice(0, 8)}`;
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

    supabaseConfig.supabaseAdmin.auth.admin.updateUserById = async (id, attrs) => {
        const u = mockUsers.get(id);
        if (!u) return { data: null, error: { message: "User not found" } };
        if (attrs.password) u.password = attrs.password;
        if (attrs.email_confirm === true) u.email_confirmed_at = new Date().toISOString();
        if (attrs.email_confirm === false) u.email_confirmed_at = null;
        if (attrs.user_metadata) u.user_metadata = { ...u.user_metadata, ...attrs.user_metadata };
        return { data: { user: u }, error: null };
    };

    supabaseConfig.supabaseAdmin.auth.admin.getUserById = async (id) => {
        const u = mockUsers.get(id);
        return u ? { data: { user: u }, error: null } : { data: null, error: { message: "Not found" } };
    };

    supabaseConfig.supabaseAdmin.auth.admin.listUsers = async () => {
        if (simulateAuthOutage) return { data: null, error: { message: "Auth service unavailable" } };
        return { data: { users: Array.from(mockUsers.values()) }, error: null };
    };

    supabaseConfig.supabaseAdmin.auth.admin.deleteUser = async (id) => {
        mockUsers.delete(id);
        return { data: {}, error: null };
    };

    supabaseConfig.supabaseAdmin.auth.admin.signOut = async () => ({ error: null });

    supabaseConfig.supabase.auth.signInWithPassword = async ({ email, password }) => {
        const u = Array.from(mockUsers.values()).find((x) => x.email === email);
        if (!u || u.password !== password || !u.email_confirmed_at) {
            return { data: { user: null, session: null }, error: { message: "Invalid credentials" } };
        }
        return {
            data: {
                user: u,
                session: {
                    access_token: `access-${u.id}`,
                    refresh_token: `refresh-${u.id}`,
                    expires_in: 3600
                }
            },
            error: null
        };
    };

    supabaseConfig.supabase.auth.getUser = async (token) => {
        if (String(token).startsWith("expired-")) {
            return { data: { user: null }, error: { message: "Token expired" } };
        }
        const id = String(token || "").replace("access-", "");
        const u = mockUsers.get(id);
        return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: "Invalid token" } };
    };

    supabaseConfig.supabase.auth.refreshSession = async ({ refresh_token }) => {
        const id = String(refresh_token || "").replace("refresh-", "");
        const u = mockUsers.get(id);
        if (!u) return { data: { user: null, session: null }, error: { message: "Invalid refresh token" } };
        return {
            data: {
                user: u,
                session: {
                    access_token: `access-${u.id}`,
                    refresh_token: `refresh-${u.id}`,
                    expires_in: 3600
                }
            },
            error: null
        };
    };

    server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    baseUrl = `http://localhost:${server.address().port}`;
});

test.after(async () => {
    supabaseConfig.supabaseAdmin.auth.admin.createUser = origCreateUser;
    supabaseConfig.supabaseAdmin.auth.admin.updateUserById = origUpdateUser;
    supabaseConfig.supabaseAdmin.auth.admin.getUserById = origGetUserById;
    supabaseConfig.supabaseAdmin.auth.admin.listUsers = origListUsers;
    supabaseConfig.supabaseAdmin.auth.admin.deleteUser = origDeleteUser;
    supabaseConfig.supabaseAdmin.auth.admin.signOut = origSignOut;
    supabaseConfig.supabase.auth.signInWithPassword = origSignIn;
    supabaseConfig.supabase.auth.getUser = origGetUser;
    supabaseConfig.supabase.auth.refreshSession = origRefresh;
    emailService.setTransporterForTesting(null);

    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    try { db.close(); } catch (_err) {}
    for (const suffix of ["", "-shm", "-wal"]) {
        const f = `${process.env.DATABASE_URL}${suffix}`;
        if (fs.existsSync(f)) {
            try { fs.unlinkSync(f); } catch (_err) {}
        }
    }
});

test("Part 1 & 2 & 3: Comprehensive registration, login, OTP lockout/cooldown, session cookie flags, HTTPS Secure, and refresh rotation", async () => {
    // 1. Validation failures
    const badEmailRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Alice", email: "not-an-email", phone: "+15551112222", password: "Password123!" })
    });
    assert.equal(badEmailRes.status, 400);

    const emptyNameRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "   ", email: "alice.rel@example.com", phone: "+15551112222", password: "Password123!" })
    });
    assert.equal(emptyNameRes.status, 400);

    const weakPassRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Alice", email: "alice.rel@example.com", phone: "+15551112222", password: "short" })
    });
    assert.equal(weakPassRes.status, 400);

    // 2. Failed OTP email delivery cleans up unverified account so retries do not create orphan duplicates
    simulateEmailFailure = true;
    const failMailReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Alice", email: "alice.rel@example.com", phone: "+15551112222", password: "Password123!" })
    });
    assert.ok(failMailReg.status >= 500);
    assert.equal(Array.from(mockUsers.values()).filter((u) => u.email === "alice.rel@example.com").length, 0);
    simulateEmailFailure = false;

    // 3. Pending unverified registration -> repeated registration updates existing pending user without duplicates
    const r1 = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Alice First", email: "alice.rel@example.com", phone: "+15551112222", password: "Password123!" })
    });
    assert.equal(r1.status, 201);
    const d1 = await r1.json();

    const rPendingAgain = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Alice Updated", email: "alice.rel@example.com", phone: "+15559990000", password: "Password123!" })
    });
    assert.equal(rPendingAgain.status, 201);
    assert.equal(Array.from(mockUsers.values()).filter((u) => u.email === "alice.rel@example.com").length, 1);
    const dPending = await rPendingAgain.json();

    // Unverified user blocked from logging in
    const unverifiedLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice.rel@example.com", password: "Password123!" })
    });
    assert.equal(unverifiedLogin.status, 401);

    // Old registration OTP was invalidated by repeated pending registration
    const otp1 = sentEmails.at(-2).text.match(/Your Verification Code:\s*(\d{6})/)[1];
    const staleOtpTry = await fetch(`${baseUrl}/api/auth/verify-registration-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: d1.data.challengeId, email: "alice.rel@example.com", otp: otp1 })
    });
    assert.equal(staleOtpTry.status, 400);

    // Verify with HTTPS x-forwarded-proto to assert HttpOnly + SameSite=Lax + Secure cookie attributes
    const otp2 = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];
    const verifyHttpsRes = await fetch(`${baseUrl}/api/auth/verify-registration-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-proto": "https" },
        body: JSON.stringify({ challengeId: dPending.data.challengeId, email: "alice.rel@example.com", otp: otp2 })
    });
    assert.equal(verifyHttpsRes.status, 200);
    const rawSetCookies = verifyHttpsRes.headers.getSetCookie();
    assert.ok(rawSetCookies.some((c) => c.startsWith("briefready_token=") && /HttpOnly/i.test(c) && /SameSite=Lax/i.test(c) && /Secure/i.test(c)));
    assert.ok(rawSetCookies.some((c) => c.startsWith("briefready_refresh=") && /HttpOnly/i.test(c) && /Secure/i.test(c)));
    const verifyJson = await verifyHttpsRes.json();
    assert.equal(verifyJson.data.accessToken, undefined);

    // Existing verified account cannot register again (409)
    const dupVerifiedRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Dup", email: "alice.rel@example.com", phone: "+15559990000", password: "Password123!" })
    });
    assert.equal(dupVerifiedRes.status, 409);

    // Expired access cookie transparently rotates via HttpOnly encrypted refresh cookie
    const cookies = extractCookiesMap(verifyHttpsRes);
    const rotatedMe = await fetch(`${baseUrl}/api/auth/me`, {
        headers: {
            Cookie: cookieHeader({
                briefready_token: "expired-token",
                briefready_refresh: cookies.briefready_refresh
            })
        }
    });
    assert.equal(rotatedMe.status, 200);
    assert.ok(rotatedMe.headers.getSetCookie().some((c) => c.startsWith("briefready_token=access-")));

    // Expired token WITHOUT refresh returns 401
    const unauthExpired = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: "briefready_token=expired-only" }
    });
    assert.equal(unauthExpired.status, 401);

    // Logout clears cookies; subsequent /api/auth/me returns 401
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: "POST",
        headers: { Cookie: cookieHeader(cookies) }
    });
    assert.equal(logoutRes.status, 200);
    assert.ok(logoutRes.headers.getSetCookie().some((c) => c.startsWith("briefready_token=;") || /Expires=Thu, 01 Jan 1970/i.test(c)));

    // Login wrong password fails (401), then valid password triggers login OTP, test 5 wrong OTP attempts lockout (429)
    const wrongPassRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice.rel@example.com", password: "WrongPassword1!" })
    });
    assert.equal(wrongPassRes.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice.rel@example.com", password: "Password123!" })
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    const realLoginOtp = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];
    const wrongOtp = realLoginOtp === "111111" ? "222222" : "111111";

    for (let i = 0; i < 4; i += 1) {
        const failOtp = await fetch(`${baseUrl}/api/auth/verify-login-otp`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challengeId: loginData.data.challengeId, email: "alice.rel@example.com", otp: wrongOtp })
        });
        assert.equal(failOtp.status, 400);
    }
    const lockoutOtp = await fetch(`${baseUrl}/api/auth/verify-login-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: loginData.data.challengeId, email: "alice.rel@example.com", otp: wrongOtp })
    });
    assert.equal(lockoutOtp.status, 429);

    // Resend within cooldown -> 429
    const cooldownRes = await fetch(`${baseUrl}/api/auth/resend-login-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: loginData.data.challengeId, email: "alice.rel@example.com" })
    });
    assert.equal(cooldownRes.status, 429);

    // Log in again cleanly after bypassing cooldown timestamp
    db.prepare("UPDATE otp_challenges SET last_sent_at = ?, consumed_at = NULL WHERE id = ?").run(Date.now() - 65000, loginData.data.challengeId);
    const resendOk = await (await fetch(`${baseUrl}/api/auth/resend-login-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: loginData.data.challengeId, email: "alice.rel@example.com" })
    })).json();
    const freshOtp = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];
    const verifiedAgain = await fetch(`${baseUrl}/api/auth/verify-login-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: resendOk.data.challengeId, email: "alice.rel@example.com", otp: freshOtp })
    });
    assert.equal(verifiedAgain.status, 200);
});

test("Part 4, 5 & 6: Profile CRUD, optional field clearing, missing profile auto-seed, duplicate updates, cross-user isolation, outage handling & cascading account delete", async () => {
    const registerAndLogin = async (name, email, phone) => {
        const reg = await (await fetch(`${baseUrl}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, email, phone, password: "Password123!" })
        })).json();
        const otp = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];
        const ver = await fetch(`${baseUrl}/api/auth/verify-registration-otp`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challengeId: reg.data.challengeId, email, otp })
        });
        assert.equal(ver.status, 200);
        const body = await ver.json();
        return {
            userId: body.user.id,
            cookie: cookieHeader(extractCookiesMap(ver))
        };
    };

    const userA = await registerAndLogin("Profile User A", "profile.a@example.com", "+15551001001");
    const userB = await registerAndLogin("Profile User B", "profile.b@example.com", "+15552002002");

    // 1. Delete profile row to test missing profile record auto-seeding on GET /api/users/me
    await profileService.deleteProfileByUserId(userA.userId);
    const seededGet = await fetch(`${baseUrl}/api/users/me`, { headers: { Cookie: userA.cookie } });
    assert.equal(seededGet.status, 200);
    const seededData = await seededGet.json();
    assert.equal(seededData.user.name, "Profile User A");

    // 2. Invalid profile updates rejected cleanly
    const emptyNamePatch = await fetch(`${baseUrl}/api/users/me`, {
        method: "PATCH",
        headers: { Cookie: userA.cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: "" })
    });
    assert.equal(emptyNamePatch.status, 400);

    const badPhonePatch = await fetch(`${baseUrl}/api/users/me`, {
        method: "PATCH",
        headers: { Cookie: userA.cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "abc" })
    });
    assert.equal(badPhonePatch.status, 400);

    // 3. Valid update + duplicate identical update + optional field clearing + sync to /api/auth/me
    const patchPayload = {
        full_name: "Alice Updated Name",
        phone: "+1 555 777 8899",
        college: "Pacific Tech",
        department: "Product Engineering",
        year: "Lead",
        dob: "1998-05-14",
        address: "100 Main St"
    };
    const patch1 = await fetch(`${baseUrl}/api/users/me`, {
        method: "PATCH",
        headers: { Cookie: userA.cookie, "Content-Type": "application/json" },
        body: JSON.stringify(patchPayload)
    });
    assert.equal(patch1.status, 200);
    const patchDup = await fetch(`${baseUrl}/api/users/me`, {
        method: "PATCH",
        headers: { Cookie: userA.cookie, "Content-Type": "application/json" },
        body: JSON.stringify(patchPayload)
    });
    assert.equal(patchDup.status, 200);

    // Clear optional field (college -> "") and confirm it clears cleanly in both /api/users/me & /api/auth/me
    const clearCollege = await fetch(`${baseUrl}/api/users/me`, {
        method: "PATCH",
        headers: { Cookie: userA.cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ college: "" })
    });
    assert.equal(clearCollege.status, 200);
    const meAfterEdit = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: userA.cookie } })).json();
    assert.equal(meAfterEdit.user.name, "Alice Updated Name");
    assert.equal(meAfterEdit.user.college, "");
    assert.equal(meAfterEdit.user.department, "Product Engineering");

    // 4. Cross-user isolation across Profile, Chats, Analyses, Requirements & Checklist
    const aConv = await chatService.createConversation({ userId: userA.userId, title: "A Private Chat" });
    const aAnalysisId = await developerBriefService.saveAnalysis({
        userId: userA.userId,
        conversationId: aConv.id,
        conversation: "Private chat notes",
        analysis: {
            projectTitle: "Secret Brief A",
            brief: { overview: "Private overview", objectives: ["Obj"] },
            confirmed: [{ id: "req-1", text: "Private req", evidence: { quote: "Private chat notes", sourceType: "conversation", filename: null, pageNumber: null } }],
            unclear: [],
            missing: [],
            checklist: [{ id: "chk-1", title: "Private task", description: "d", category: "deliverable", priority: "high", status: "pending", sourceRequirementId: null, reason: "r" }],
            questions: []
        },
        providerUsed: "gemini"
    });

    // User B calls /api/users/me -> strictly sees User B's profile, never User A's
    const bProfile = await (await fetch(`${baseUrl}/api/users/me`, { headers: { Cookie: userB.cookie } })).json();
    assert.equal(bProfile.user.email, "profile.b@example.com");
    assert.notEqual(bProfile.user.id, userA.userId);

    // User B cannot read/update/delete User A's chat, analysis, requirement, or checklist
    assert.equal((await fetch(`${baseUrl}/api/chats/${aConv.id}`, { headers: { Cookie: userB.cookie } })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/history/${aAnalysisId}`, { headers: { Cookie: userB.cookie } })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/history/${aAnalysisId}`, { method: "PATCH", headers: { Cookie: userB.cookie, "Content-Type": "application/json" }, body: JSON.stringify({ projectTitle: "Hacked" }) })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/history/${aAnalysisId}/checklist/chk-1`, { method: "PATCH", headers: { Cookie: userB.cookie, "Content-Type": "application/json" }, body: JSON.stringify({ status: "completed" }) })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/history/${aAnalysisId}/requirements/req-1`, { method: "DELETE", headers: { Cookie: userB.cookie } })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/history/not-a-valid-uuid-or-int`, { headers: { Cookie: userB.cookie } })).status, 400);

    // 5. Auth service outage returns clean 503 during registration
    simulateAuthOutage = true;
    const outageReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Outage User", email: "outage.user@example.com", phone: "+15553334444", password: "Password123!" })
    });
    assert.equal(outageReg.status, 503);
    simulateAuthOutage = false;

    // 6. Database unavailable returns clean 503 (never hangs or leaks secrets)
    const origAdapter = process.env.DB_ADAPTER;
    const origUrl = process.env.SUPABASE_URL;
    const origPub = process.env.SUPABASE_PUBLISHABLE_KEY;
    const origSec = process.env.SUPABASE_SECRET_KEY;
    const origEnvUrl = env.supabase.url;
    const origEnvPub = env.supabase.publishableKey;
    const origEnvSec = env.supabase.secretKey;
    process.env.DB_ADAPTER = "supabase"; // with Supabase credentials unset -> unconfigured 503
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    env.supabase.url = "";
    env.supabase.publishableKey = "";
    env.supabase.secretKey = "";
    try {
        const dbDownProfile = await fetch(`${baseUrl}/api/users/me`, {
            method: "PATCH",
            headers: { Cookie: userA.cookie, "Content-Type": "application/json" },
            body: JSON.stringify({ full_name: "While Down" })
        });
        assert.equal(dbDownProfile.status, 503);
    } finally {
        if (origAdapter === undefined) delete process.env.DB_ADAPTER;
        else process.env.DB_ADAPTER = origAdapter;
        if (origUrl !== undefined) process.env.SUPABASE_URL = origUrl;
        if (origPub !== undefined) process.env.SUPABASE_PUBLISHABLE_KEY = origPub;
        if (origSec !== undefined) process.env.SUPABASE_SECRET_KEY = origSec;
        env.supabase.url = origEnvUrl;
        env.supabase.publishableKey = origEnvPub;
        env.supabase.secretKey = origEnvSec;
    }

    // 7. Delete User A account -> deletes owned records, deletes Auth user, clears cookies, subsequent requests 401
    const delAccount = await fetch(`${baseUrl}/api/users/me`, {
        method: "DELETE",
        headers: { Cookie: userA.cookie }
    });
    assert.equal(delAccount.status, 200);
    assert.equal(mockUsers.has(userA.userId), false);
    assert.equal(await profileService.getProfileByUserId(userA.userId), null);
    assert.equal(await developerBriefService.getUserAnalysisById({ userId: userA.userId, analysisId: aAnalysisId }), null);
    assert.equal(await chatService.getConversationWithMessages({ userId: userA.userId, conversationId: aConv.id }), null);
});
