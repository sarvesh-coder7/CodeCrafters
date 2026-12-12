const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-round3-reliability.db");
process.env.SMTP_HOST = process.env.SMTP_HOST || "smtp.example.test";
process.env.SMTP_PORT = process.env.SMTP_PORT || "587";
process.env.SMTP_USER = process.env.SMTP_USER || "noreply@example.test";
process.env.SMTP_PASSWORD = process.env.SMTP_PASSWORD || "test-smtp-pass";

const db = require("../src/config/database");
const env = require("../src/config/env");
const app = require("../src/app");
const supabaseConfig = require("../src/config/supabase");
const chatService = require("../src/services/chatService");
const emailService = require("../src/services/emailService");
const groqProvider = require("../src/ai/providers/groqProvider");
const geminiProvider = require("../src/ai/providers/geminiProvider");
const astraProvider = require("../src/ai/providers/astraProvider");
const grokProvider = require("../src/ai/providers/grokProvider");
const idempotencyService = require("../src/services/idempotencyService");
const { deleteAllUserRecords } = require("../src/services/developerBriefService");

let server;
let baseUrl;

const origGetUser = supabaseConfig.supabase.auth.getUser;
const origSaveExchange = chatService.saveChatExchange;
const origGetConversation = chatService.getConversationWithMessages;
const origGroqCfg = groqProvider.isConfigured;
const origGroqGen = groqProvider.generate;
const origGeminiCfg = geminiProvider.isConfigured;
const origAstraCfg = astraProvider.isConfigured;
const origGrokCfg = grokProvider.isConfigured;

function buildValidReviewJson(title = "Reliable Portal", quote = "Users must reset their password via email.") {
    return JSON.stringify({
        projectTitle: title,
        brief: {
            overview: "Build a reliable portal with password reset.",
            objective: "Deliver clear requirement tracking without duplicates."
        },
        confirmed: [
            {
                text: "Support email-based password reset.",
                quote
            }
        ],
        unclear: [],
        missing: ["Target user concurrency numbers"],
        checklist: ["Confirm SMTP sender domain before coding"],
        questions: ["Should reset links expire after 15 minutes?"]
    });
}

test.before(async () => {
    supabaseConfig.supabase.auth.getUser = async (tok) => {
        if (tok === "tok-round3-rel") {
            return {
                data: {
                    user: {
                        id: "u-round3-rel",
                        email: "judge@example.com",
                        user_metadata: { full_name: "Round3 Judge" }
                    }
                },
                error: null
            };
        }
        return { data: { user: null }, error: { message: "Invalid session" } };
    };

    chatService.saveChatExchange = async ({ titleSeed }) => ({
        conversation: { id: "44444444-4444-4444-8444-000000000001", title: titleSeed || "Brief" },
        messages: []
    });

    chatService.getConversationWithMessages = async () => null;
    geminiProvider.isConfigured = () => false;
    astraProvider.isConfigured = () => false;
    grokProvider.isConfigured = () => false;

    server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    baseUrl = `http://localhost:${server.address().port}`;
});

test.after(async () => {
    supabaseConfig.supabase.auth.getUser = origGetUser;
    chatService.saveChatExchange = origSaveExchange;
    chatService.getConversationWithMessages = origGetConversation;
    groqProvider.isConfigured = origGroqCfg;
    groqProvider.generate = origGroqGen;
    geminiProvider.isConfigured = origGeminiCfg;
    astraProvider.isConfigured = origAstraCfg;
    grokProvider.isConfigured = origGrokCfg;
    emailService.setTransporterForTesting(null);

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

test("Health endpoints separate fast liveness, DB readiness, and deep SMTP diagnostics", async () => {
    let smtpVerifyCalls = 0;
    emailService.setTransporterForTesting({
        verify: async () => {
            smtpVerifyCalls += 1;
            return true;
        },
        sendMail: async () => ({ messageId: "msg-1" })
    });

    const liveRes = await fetch(`${baseUrl}/api/health/live`);
    const liveData = await liveRes.json();
    assert.equal(liveRes.status, 200);
    assert.equal(liveData.status, "live");
    assert.equal(smtpVerifyCalls, 0);

    const readyRes = await fetch(`${baseUrl}/api/health/ready`);
    const readyData = await readyRes.json();
    assert.equal(readyRes.status, 200);
    assert.equal(readyData.status, "ready");
    assert.equal(readyData.database.connected, true);
    assert.equal(smtpVerifyCalls, 0);

    // Verify /api/health/ready returns 503 not_ready when Supabase is requested in test mode without credentials
    const origAdapter = process.env.DB_ADAPTER;
    const origUrl = process.env.SUPABASE_URL;
    const origPub = process.env.SUPABASE_PUBLISHABLE_KEY;
    const origSec = process.env.SUPABASE_SECRET_KEY;
    const origEnvUrl = env.supabase.url;
    const origEnvPub = env.supabase.publishableKey;
    const origEnvSec = env.supabase.secretKey;
    try {
        process.env.DB_ADAPTER = "supabase";
        delete process.env.SUPABASE_URL;
        delete process.env.SUPABASE_PUBLISHABLE_KEY;
        delete process.env.SUPABASE_SECRET_KEY;
        env.supabase.url = "";
        env.supabase.publishableKey = "";
        env.supabase.secretKey = "";
        const unconfiguredRes = await fetch(`${baseUrl}/api/health/ready`);
        const unconfiguredData = await unconfiguredRes.json();
        assert.equal(unconfiguredRes.status, 503);
        assert.equal(unconfiguredData.status, "not_ready");
        assert.equal(unconfiguredData.database.mode, "unconfigured");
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

    // Default /api/health does NOT block on SMTP verification
    const shallowRes = await fetch(`${baseUrl}/api/health`);
    const shallowData = await shallowRes.json();
    assert.equal(shallowRes.status, 200);
    assert.equal(shallowData.smtp.skipped, true);
    assert.equal(shallowData.smtp.checked, false);
    assert.equal(smtpVerifyCalls, 0);

    // Passing ?deep=true runs deeper diagnostics without exposing credentials
    const deepRes = await fetch(`${baseUrl}/api/health?deep=true`);
    const deepData = await deepRes.json();
    assert.equal(deepRes.status, 200);
    assert.equal(smtpVerifyCalls, 1);
    assert.equal("pass" in deepData.smtp, false);
    assert.equal("user" in deepData.smtp, false);

    // Health AI payload advertises per-provider timeout & bounded overall deadline
    const aiHealthRes = await fetch(`${baseUrl}/api/ai/health`);
    const aiHealthData = await aiHealthRes.json();
    assert.equal(aiHealthRes.status, 200);
    assert.ok(aiHealthData.timeoutMs > 0);
    assert.ok(aiHealthData.totalDeadlineMs >= aiHealthData.timeoutMs);
});

test("Persistent idempotency prevents duplicate analyses on repeated submissions and enforces payload match", async () => {
    let aiCallCount = 0;
    groqProvider.isConfigured = () => true;
    groqProvider.generate = async () => {
        aiCallCount += 1;
        return buildValidReviewJson(
            "Portal Idempotency Check",
            "Users must reset their password via email."
        );
    };

    const form1 = new FormData();
    form1.append("conversation", "Users must reset their password via email.");

    const firstRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=tok-round3-rel",
            "X-Idempotency-Key": "round3-idem-key-001"
        },
        body: form1
    });
    const firstData = await firstRes.json();
    assert.equal(firstRes.status, 200);
    assert.equal(firstData.success, true);
    assert.equal(firstData.projectTitle, "Portal Idempotency Check");
    assert.equal(aiCallCount, 1);

    // Exact retry with the same idempotency key replays stored result without creating a second DB row or calling AI
    const form2 = new FormData();
    form2.append("conversation", "Users must reset their password via email.");

    const secondRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=tok-round3-rel",
            "X-Idempotency-Key": "round3-idem-key-001"
        },
        body: form2
    });
    const secondData = await secondRes.json();
    assert.equal(secondRes.status, 200);
    assert.equal(secondData.success, true);
    assert.equal(secondData.idempotentReplay, true);
    assert.equal(secondData.analysisId, firstData.analysisId);
    assert.equal(aiCallCount, 1);

    const dbCount = db
        .prepare("SELECT COUNT(*) AS cnt FROM analyses WHERE user_id = ?")
        .get("u-round3-rel").cnt;
    assert.equal(dbCount, 1);

    // Reusing the same key for a different payload returns 422 instead of silently returning stale output
    const form3 = new FormData();
    form3.append("conversation", "Different project scope altogether.");

    const mismatchRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=tok-round3-rel",
            "X-Idempotency-Key": "round3-idem-key-001"
        },
        body: form3
    });
    const mismatchData = await mismatchRes.json();
    assert.equal(mismatchRes.status, 422);
    assert.equal(mismatchData.success, false);
});

test("Failed AI execution clears idempotency lock so user can retry safely with the same key", async () => {
    let attempt = 0;
    groqProvider.isConfigured = () => true;
    groqProvider.generate = async () => {
        attempt += 1;
        if (attempt === 1) {
            const err = new Error("Simulated transient upstream failure");
            err.statusCode = 503;
            throw err;
        }
        return buildValidReviewJson("Recovered After Retry", "Clients need weekly email digests.");
    };

    const formFail = new FormData();
    formFail.append("conversation", "Clients need weekly email digests.");

    const failRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=tok-round3-rel",
            "X-Idempotency-Key": "round3-retry-after-fail-001"
        },
        body: formFail
    });
    const failData = await failRes.json();
    assert.equal(failRes.status, 503);
    assert.equal(failData.success, false);

    // Note: providerManager may retry once inside the first HTTP request (maxRetries=1) -> set attempt check accordingly
    attempt = 1; // Ensure next request hits success branch
    const formRetry = new FormData();
    formRetry.append("conversation", "Clients need weekly email digests.");

    const okRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=tok-round3-rel",
            "X-Idempotency-Key": "round3-retry-after-fail-001"
        },
        body: formRetry
    });
    const okData = await okRes.json();
    assert.equal(okRes.status, 200);
    assert.equal(okData.success, true);
    assert.equal(okData.projectTitle, "Recovered After Retry");
});

test("In-progress idempotency lock returns 409 CONFLICT and account deletion cleans idempotency records", async () => {
    const fp = idempotencyService.computeRequestFingerprint({
        userId: "u-round3-lock",
        conversationId: null,
        conversation: "Lock test",
        fileHashes: []
    });

    const first = await idempotencyService.beginRequest({
        userId: "u-round3-lock",
        idempotencyKey: "lock-key-1",
        requestFingerprint: fp
    });
    assert.equal(first.action, "proceed");

    const duplicate = await idempotencyService.beginRequest({
        userId: "u-round3-lock",
        idempotencyKey: "lock-key-1",
        requestFingerprint: fp
    });
    assert.equal(duplicate.action, "in_progress");

    await deleteAllUserRecords("u-round3-lock");
    const remaining = db
        .prepare("SELECT COUNT(*) AS cnt FROM analysis_idempotency WHERE user_id = ?")
        .get("u-round3-lock").cnt;
    assert.equal(remaining, 0);
});

test("Invalid conversation IDs and empty inputs are rejected gracefully without crashes", async () => {
    const emptyForm = new FormData();
    emptyForm.append("conversation", "   ");

    const emptyRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Cookie: "briefready_token=tok-round3-rel" },
        body: emptyForm
    });
    assert.equal(emptyRes.status, 400);

    const badConvForm = new FormData();
    badConvForm.append("conversation", "Valid scope statement.");
    badConvForm.append("conversationId", "not-a-valid-uuid");

    const badConvRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Cookie: "briefready_token=tok-round3-rel" },
        body: badConvForm
    });
    assert.equal(badConvRes.status, 400);

    const chatRes = await fetch(`${baseUrl}/api/chats/not-a-valid-uuid`, {
        headers: { Cookie: "briefready_token=tok-round3-rel" }
    });
    assert.equal(chatRes.status, 400);
});

test("NDJSON progress streaming emits real backend stages and redacts streamed error secrets", async () => {
    groqProvider.isConfigured = () => true;
    groqProvider.generate = async () => buildValidReviewJson("Streamed Stages Project", "Support email alerts.");

    const streamForm = new FormData();
    streamForm.append("conversation", "Support email alerts.");
    const streamRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=tok-round3-rel",
            Accept: "application/x-ndjson"
        },
        body: streamForm
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get("content-type") || "", /application\/x-ndjson/i);

    const lines = (await streamRes.text()).trim().split("\n").map((l) => JSON.parse(l));
    const stages = lines.filter((e) => e.type === "stage").map((e) => e.stage);
    assert.deepEqual(stages, ["uploading", "analyzing", "validating", "checklist", "saving"]);
    const resultEvent = lines.find((e) => e.type === "result");
    assert.ok(resultEvent && resultEvent.data.projectTitle === "Streamed Stages Project");

    // Failed stream redacts internal secrets cleanly
    groqProvider.generate = async () => {
        const err = new Error("Upstream failed with postgresql://u:secret@db.supabase.co:5432/postgres");
        err.statusCode = 503;
        throw err;
    };
    const errForm = new FormData();
    errForm.append("conversation", "Trigger failure");
    const errRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: "briefready_token=tok-round3-rel",
            Accept: "application/x-ndjson"
        },
        body: errForm
    });
    const errEvents = (await errRes.text()).trim().split("\n").map((l) => JSON.parse(l));
    const errEvent = errEvents.find((e) => e.type === "error");
    assert.ok(errEvent);
    assert.equal(errEvent.error.includes("secret"), false);
});
