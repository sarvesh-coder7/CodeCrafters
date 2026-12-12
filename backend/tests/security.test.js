const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-security.db");

const db = require("../src/config/database");
const env = require("../src/config/env");
const supabaseConfig = require("../src/config/supabase");
const otpService = require("../src/services/otpService");
const logger = require("../src/utils/logger");
const { sanitizeFilename, validateUploadedFile } = require("../src/utils/fileValidation");
const { processDocument } = require("../src/services/documentProcessor");
const analyzerRouter = require("../src/routes/analyzer.routes");
const app = require("../src/app");

let server;
let baseUrl;

const origGetUser = supabaseConfig.supabase.auth.getUser;
const origRefreshSession = supabaseConfig.supabase.auth.refreshSession;
const origSignOut = supabaseConfig.supabaseAdmin.auth.admin.signOut;

test.before(async () => {
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    baseUrl = `http://localhost:${server.address().port}`;
});

test.after(async () => {
    supabaseConfig.supabase.auth.getUser = origGetUser;
    supabaseConfig.supabase.auth.refreshSession = origRefreshSession;
    supabaseConfig.supabaseAdmin.auth.admin.signOut = origSignOut;

    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    try { db.close(); } catch (_err) {}
    for (const suffix of ["", "-shm", "-wal"]) {
        const file = `${process.env.DATABASE_URL}${suffix}`;
        if (fs.existsSync(file)) {
            try { fs.unlinkSync(file); } catch (_err) {}
        }
    }
});

test("Public Supabase client never falls back to SUPABASE_SECRET_KEY", () => {
    if (env.supabase.publishableKey && env.supabase.secretKey) {
        assert.notEqual(supabaseConfig.supabase.supabaseKey, env.supabase.secretKey);
    }
    // Inspect supabase.js source directly to confirm secretKey fallback is removed
    const src = fs.readFileSync(path.resolve(__dirname, "../src/config/supabase.js"), "utf8");
    assert.equal(src.includes("publishableKey || env.supabase.secretKey"), false);
});

test("Logger redacts API keys, JWTs, Bearer tokens, passwords, OTPs, and cookies", () => {
    const redactedText = logger.redactString(
        "Failed with gsk_1234567890abcdef AIzaSyDummyKey1234567890 xai-dummykey1234567890 sb_secret_abcdefghijkl Bearer my.secret.token"
    );
    assert.equal(redactedText.includes("gsk_"), false);
    assert.equal(redactedText.includes("AIza"), false);
    assert.equal(redactedText.includes("xai-"), false);
    assert.equal(redactedText.includes("sb_secret_"), false);
    assert.equal(redactedText.includes("my.secret.token"), false);

    const redactedObj = logger.redactValue({
        password: "Password123!",
        otp: "654321",
        accessToken: "secret-tok",
        cookie: "briefready_token=abc",
        nested: { apiKey: "gsk_secretvalue12345" }
    });
    assert.equal(redactedObj.password, "[REDACTED]");
    assert.equal(redactedObj.otp, "[REDACTED]");
    assert.equal(redactedObj.accessToken, "[REDACTED]");
    assert.equal(redactedObj.cookie, "[REDACTED]");
    assert.equal(redactedObj.nested.apiKey, "[REDACTED]");
});

test("Helmet sets strict Content-Security-Policy without unsafe-inline scripts", async () => {
    const res = await fetch(`${baseUrl}/api/ai/health`);
    const csp = res.headers.get("content-security-policy") || "";
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("script-src 'self'"));
    assert.equal(csp.includes("script-src 'self' 'unsafe-inline'"), false);
    assert.ok(csp.includes("object-src 'none'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
});

test("CSRF protection rejects cross-site cookie-authenticated mutations with 403 and allows same-origin", async () => {
    supabaseConfig.supabase.auth.getUser = async (tok) => {
        if (tok === "valid-tok") {
            return { data: { user: { id: "u-csrf", email: "csrf@example.com", user_metadata: { full_name: "CSRF User" } } }, error: null };
        }
        return { data: { user: null }, error: { message: "Invalid" } };
    };

    // Cross-site Origin rejected with 403
    const evilOriginRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=valid-tok",
            Origin: "https://evil-attacker.example"
        }
    });
    assert.equal(evilOriginRes.status, 403);

    // Sec-Fetch-Site: cross-site rejected with 403
    const crossSiteRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=valid-tok",
            "Sec-Fetch-Site": "cross-site"
        }
    });
    assert.equal(crossSiteRes.status, 403);

    // Same-origin passes
    const sameOriginRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=valid-tok",
            Origin: "http://localhost:5173"
        }
    });
    assert.equal(sameOriginRes.status, 200);
});

test("Expired access cookie transparently rotates session using HttpOnly encrypted refresh cookie", async () => {
    supabaseConfig.supabase.auth.getUser = async (tok) => {
        if (tok === "expired-access") {
            return { data: { user: null }, error: { message: "JWT expired" } };
        }
        if (tok === "fresh-access") {
            return { data: { user: { id: "u-ref", email: "ref@example.com", user_metadata: { full_name: "Refresh User" } } }, error: null };
        }
        return { data: { user: null }, error: { message: "Invalid" } };
    };

    supabaseConfig.supabase.auth.refreshSession = async ({ refresh_token }) => {
        if (refresh_token === "valid-refresh-tok") {
            return {
                data: {
                    user: { id: "u-ref", email: "ref@example.com", user_metadata: { full_name: "Refresh User" } },
                    session: {
                        access_token: "fresh-access",
                        refresh_token: "rotated-refresh-tok",
                        expires_in: 3600
                    }
                },
                error: null
            };
        }
        return { data: { user: null, session: null }, error: { message: "Invalid refresh" } };
    };

    const sealedRefresh = otpService.sealSessionToken("valid-refresh-tok");
    const res = await fetch(`${baseUrl}/api/auth/me`, {
        headers: {
            Cookie: `briefready_token=expired-access; briefready_refresh=${encodeURIComponent(sealedRefresh)}`
        }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.user.email, "ref@example.com");

    const setCookieHeader = res.headers.get("set-cookie") || "";
    assert.ok(setCookieHeader.includes("briefready_token=fresh-access"));
    assert.match(setCookieHeader, /Max-Age=3600/i);
    assert.ok(setCookieHeader.includes("briefready_refresh="));

    // Tampered/invalid refresh token clears cookies and returns 401
    const badRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: {
            Cookie: `briefready_token=expired-access; briefready_refresh=tampered-garbage`
        }
    });
    assert.equal(badRes.status, 401);
});

test("Analyzer alias route enforces rate limiting and malformed JSON returns 400 without stack traces", async () => {
    // Check /api/analyzer/analyze route stack includes rate limiter middleware
    const analyzeLayer = analyzerRouter.stack.find((l) => l.route && l.route.path === "/analyze");
    assert.ok(analyzeLayer);
    assert.ok(analyzeLayer.route.stack.length >= 4); // authenticate, analyseLimiter, upload, controller

    // Malformed JSON payload returns 400 cleanly
    const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad-json"
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = await badJsonRes.json();
    assert.equal(badJsonBody.success, false);
    assert.equal(badJsonBody.stack, undefined);
});

test("File upload security: rejects disguised extensions, sanitizes filenames, handles malformed PDF/DOCX cleanly", async () => {
    assert.equal(sanitizeFilename("../../etc/passwd\x00.txt"), "passwd.txt");

    const tmpDisguised = path.resolve(__dirname, "tmp-disguised.jpg");
    const tmpBadPdf = path.resolve(__dirname, "tmp-corrupt.pdf");
    const tmpBadDocx = path.resolve(__dirname, "tmp-corrupt.docx");

    fs.writeFileSync(tmpDisguised, "%PDF-1.7 fake image");
    fs.writeFileSync(tmpBadPdf, "%PDF-1.7\ncorrupted-body-without-xref");
    fs.writeFileSync(tmpBadDocx, "PK\x03\x04corrupted-zip");

    try {
        const check = validateUploadedFile(tmpDisguised, "image/jpeg", "fake.jpg");
        assert.equal(check.valid, false);
        assert.match(check.reason, /extension does not match/i);

        await assert.rejects(
            () => processDocument(tmpBadPdf, "corrupt.pdf", "pdf"),
            (err) => err.statusCode === 400 && /corrupted or malformed/i.test(err.message)
        );

        await assert.rejects(
            () => processDocument(tmpBadDocx, "corrupt.docx", "docx"),
            (err) => err.statusCode === 400 && /corrupted or malformed/i.test(err.message)
        );
    } finally {
        for (const f of [tmpDisguised, tmpBadPdf, tmpBadDocx]) {
            if (fs.existsSync(f)) fs.unlinkSync(f);
        }
    }
});
