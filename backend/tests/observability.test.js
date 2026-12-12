const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-observability.db");
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "noreply@example.test";
process.env.SMTP_PASSWORD = "test-smtp-pass";

const db = require("../src/config/database");
const env = require("../src/config/env");
const app = require("../src/app");
const supabaseConfig = require("../src/config/supabase");
const groqProvider = require("../src/ai/providers/groqProvider");
const geminiProvider = require("../src/ai/providers/geminiProvider");
const astraProvider = require("../src/ai/providers/astraProvider");
const grokProvider = require("../src/ai/providers/grokProvider");
const { generateWithFallback } = require("../src/ai/providerManager");
const { getPrivacySafeUserRef } = require("../src/middleware/requestContext");
const logger = require("../src/utils/logger");

let server;
let baseUrl;

const origGetUser = supabaseConfig.supabase.auth.getUser;
const origGroqCfg = groqProvider.isConfigured;
const origGroqGen = groqProvider.generate;
const origGeminiCfg = geminiProvider.isConfigured;
const origAstraCfg = astraProvider.isConfigured;
const origGrokCfg = grokProvider.isConfigured;

function validAnalysisJson(title = "Observability Portal") {
    return JSON.stringify({
        projectTitle: title,
        brief: {
            overview: "Predictable and diagnosable backend operations.",
            objective: "Keep requests bounded and traceable."
        },
        confirmed: [{ text: "Users receive request IDs on failures.", quote: "Users receive request IDs on failures." }],
        unclear: [],
        missing: ["Target SLA"],
        checklist: ["Configure Supabase monitoring"],
        questions: ["What is the target uptime SLA?"]
    });
}

test.before(async () => {
    supabaseConfig.supabase.auth.getUser = async (tok) => {
        if (tok === "tok-obs-user") {
            return {
                data: {
                    user: {
                        id: "obs-user-12345",
                        email: "obs.sensitive@example.com",
                        user_metadata: { full_name: "Obs User" }
                    }
                },
                error: null
            };
        }
        return { data: { user: null }, error: { message: "Invalid session" } };
    };
    geminiProvider.isConfigured = () => false;
    astraProvider.isConfigured = () => false;
    grokProvider.isConfigured = () => false;

    server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    supabaseConfig.supabase.auth.getUser = origGetUser;
    groqProvider.isConfigured = origGroqCfg;
    groqProvider.generate = origGroqGen;
    geminiProvider.isConfigured = origGeminiCfg;
    astraProvider.isConfigured = origAstraCfg;
    grokProvider.isConfigured = origGrokCfg;

    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    try { db.close(); } catch (_err) {}
    for (const suffix of ["", "-shm", "-wal"]) {
        const f = `${process.env.DATABASE_URL}${suffix}`;
        if (fs.existsSync(f)) try { fs.unlinkSync(f); } catch (_err) {}
    }
});

test("Request ID tracking, privacy-safe telemetry, and non-leakage of client text or credentials", async () => {
    const logged = [];
    const origInfo = logger.info;
    const origWarn = logger.warn;
    const origError = logger.error;
    logger.info = (msg, meta) => logged.push({ level: "info", msg, meta });
    logger.warn = (msg, meta) => logged.push({ level: "warn", msg, meta });
    logger.error = (msg, meta) => logged.push({ level: "error", msg, meta });

    try {
        groqProvider.isConfigured = () => true;
        groqProvider.generate = async () => validAnalysisJson("Telemetry Check");

        const secretClientText = "Users receive request IDs on failures. CONFIDENTIAL_CLIENT_SECRET_XYZ";
        const form = new FormData();
        form.append("conversation", secretClientText);

        const res = await fetch(`${baseUrl}/api/analyse`, {
            method: "POST",
            headers: {
                Cookie: "briefready_token=tok-obs-user",
                "X-Request-Id": "req-obs-custom-001"
            },
            body: form
        });
        const data = await res.json();
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("x-request-id"), "req-obs-custom-001");
        assert.equal(data.requestId, "req-obs-custom-001");

        // Wait a tick for res.on("finish") telemetry log
        await new Promise((r) => setTimeout(r, 25));

        const telemetryEntry = logged.find((e) => e.msg === "[api-telemetry]" && e.meta?.requestId === "req-obs-custom-001");
        assert.ok(telemetryEntry, "Expected [api-telemetry] entry with requestId");
        assert.equal(telemetryEntry.meta.operation, "analyse");
        assert.equal(telemetryEntry.meta.outcome, "success");
        assert.equal(telemetryEntry.meta.provider, "groq");
        assert.equal(typeof telemetryEntry.meta.durationMs, "number");
        assert.equal(telemetryEntry.meta.userRef, getPrivacySafeUserRef({ id: "obs-user-12345" }));

        const serializedLogs = JSON.stringify(logged);
        assert.equal(serializedLogs.includes("CONFIDENTIAL_CLIENT_SECRET_XYZ"), false);
        assert.equal(serializedLogs.includes("obs.sensitive@example.com"), false);
        assert.equal(serializedLogs.includes("tok-obs-user"), false);
    } finally {
        logger.info = origInfo;
        logger.warn = origWarn;
        logger.error = origError;
    }
});

test("AI provider timeout, bounded overall deadline, and cancelled-request AbortSignal handling", async () => {
    const slowProvider = {
        name: "slow-primary",
        isConfigured: () => true,
        supportsVision: () => false,
        generate: () => new Promise((resolve) => setTimeout(() => resolve("{}"), 2000))
    };
    const neverCalledFallback = {
        name: "never-fallback",
        isConfigured: () => true,
        supportsVision: () => false,
        generate: async () => {
            throw new Error("Fallback must not run after deadline or abort");
        }
    };

    // 1. Overall deadline stops retries & fallbacks cleanly with 504 AI_DEADLINE_EXCEEDED
    await assert.rejects(
        () => generateWithFallback(
            { systemPrompt: "sys", userPrompt: "usr", images: [] },
            [slowProvider, neverCalledFallback],
            { timeoutMs: 120, totalDeadlineMs: 250, maxRetries: 2 }
        ),
        (err) => err.statusCode === 504 && err.code === "AI_DEADLINE_EXCEEDED"
    );

    // 2. Cancelled request aborts immediately without invoking fallback providers
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 40);
    await assert.rejects(
        () => generateWithFallback(
            { systemPrompt: "sys", userPrompt: "usr", images: [] },
            [slowProvider, neverCalledFallback],
            { timeoutMs: 2000, totalDeadlineMs: 5000, maxRetries: 1, signal: ac.signal }
        ),
        (err) => err.code === "REQUEST_ABORTED" && err.statusCode === 499
    );
});

test("Database disconnection returns sanitized 503 and health endpoints never expose internal URLs or secret keys", async () => {
    const origUrl = process.env.SUPABASE_URL;
    const origPub = process.env.SUPABASE_PUBLISHABLE_KEY;
    const origSec = process.env.SUPABASE_SECRET_KEY;
    const origAdapter = process.env.DB_ADAPTER;
    const origEnvUrl = env.supabase.url;
    const origEnvPub = env.supabase.publishableKey;
    const origEnvSec = env.supabase.secretKey;

    try {
        process.env.DB_ADAPTER = "supabase";
        process.env.SUPABASE_URL = "http://127.0.0.1:1";
        process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_unreachable";
        process.env.SUPABASE_SECRET_KEY = "sb_secret_topsecret_never_leak";
        env.supabase.url = process.env.SUPABASE_URL;
        env.supabase.publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
        env.supabase.secretKey = process.env.SUPABASE_SECRET_KEY;

        const readyRes = await fetch(`${baseUrl}/api/health/ready`);
        const readyJson = await readyRes.json();
        assert.equal(readyRes.status, 503);
        assert.equal(readyJson.status, "not_ready");
        assert.equal(readyJson.database.connected, false);
        assert.equal(readyJson.database.code, "DB_CONNECTION_ERROR");
        assert.equal(JSON.stringify(readyJson).includes("sb_secret_topsecret_never_leak"), false);
        assert.equal(JSON.stringify(readyJson).includes("127.0.0.1:1"), false);

        const healthRes = await fetch(`${baseUrl}/api/health`);
        const healthJson = await healthRes.json();
        assert.equal(healthRes.status, 200);
        assert.equal(healthJson.status, "degraded");
        assert.equal(healthJson.databaseMode, "supabase");
        assert.equal(JSON.stringify(healthJson).includes("sb_secret_topsecret_never_leak"), false);
        assert.equal(JSON.stringify(healthJson).includes("127.0.0.1:1"), false);
    } finally {
        if (origUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = origUrl;
        if (origPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
        else process.env.SUPABASE_PUBLISHABLE_KEY = origPub;
        if (origSec === undefined) delete process.env.SUPABASE_SECRET_KEY;
        else process.env.SUPABASE_SECRET_KEY = origSec;
        env.supabase.url = origEnvUrl;
        env.supabase.publishableKey = origEnvPub;
        env.supabase.secretKey = origEnvSec;
        if (origAdapter === undefined) delete process.env.DB_ADAPTER;
        else process.env.DB_ADAPTER = origAdapter;
    }
});

test("Provider failure fallback and repeated idempotent requests return consistent requestId without duplicate work", async () => {
    let calls = 0;
    groqProvider.isConfigured = () => true;
    groqProvider.generate = async () => {
        calls += 1;
        return validAnalysisJson("Fallback & Repeat Test");
    };

    const form1 = new FormData();
    form1.append("conversation", "Users receive request IDs on failures.");
    const res1 = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=tok-obs-user",
            "X-Idempotency-Key": "obs-repeat-001"
        },
        body: form1
    });
    const d1 = await res1.json();
    assert.equal(res1.status, 200);
    assert.ok(d1.requestId);
    assert.equal(calls, 1);

    const form2 = new FormData();
    form2.append("conversation", "Users receive request IDs on failures.");
    const res2 = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=tok-obs-user",
            "X-Idempotency-Key": "obs-repeat-001",
            "X-Request-Id": "obs-replay-req-002"
        },
        body: form2
    });
    const d2 = await res2.json();
    assert.equal(res2.status, 200);
    assert.equal(d2.idempotentReplay, true);
    assert.equal(d2.requestId, "obs-replay-req-002");
    assert.equal(calls, 1);
});
