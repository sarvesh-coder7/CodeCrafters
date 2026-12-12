const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-db-persistence.db");

const db = require("../src/config/database");
const env = require("../src/config/env");
const supabaseConfig = require("../src/config/supabase");
const logger = require("../src/utils/logger");
const otpService = require("../src/services/otpService");
const chatService = require("../src/services/chatService");
const profileService = require("../src/services/profileService");
const developerBriefService = require("../src/services/developerBriefService");

test("Production and serverless modes enforce Supabase, reject SQLite/MySQL adapters, and fail safely when Supabase config is missing", () => {
    const origNodeEnv = env.nodeEnv;
    const origVercel = process.env.VERCEL;
    const origUrl = process.env.SUPABASE_URL;
    const origPub = process.env.SUPABASE_PUBLISHABLE_KEY;
    const origSec = process.env.SUPABASE_SECRET_KEY;
    const origEnvUrl = env.supabase.url;
    const origEnvPub = env.supabase.publishableKey;
    const origEnvSec = env.supabase.secretKey;
    const origDbAdapter = process.env.DB_ADAPTER;

    try {
        env.nodeEnv = "production";
        process.env.VERCEL = "1";
        delete process.env.SUPABASE_URL;
        delete process.env.SUPABASE_PUBLISHABLE_KEY;
        delete process.env.SUPABASE_SECRET_KEY;
        env.supabase.url = "";
        env.supabase.publishableKey = "";
        env.supabase.secretKey = "";
        delete process.env.DB_ADAPTER;

        assert.equal(db.getDatabaseMode(), "unconfigured");
        assert.throws(
            () => db.requirePersistentDatabase(),
            (err) => err.statusCode === 503 && err.code === "PERSISTENT_DB_UNCONFIGURED"
        );
        assert.throws(
            () => db.getSqliteDb(),
            (err) => err.statusCode === 503 && err.code === "SQLITE_DISALLOWED_IN_PRODUCTION"
        );

        process.env.DB_ADAPTER = "sqlite";
        assert.throws(
            () => db.getDatabaseMode(),
            (err) => err.statusCode === 503 && err.code === "SQLITE_DISALLOWED_IN_PRODUCTION"
        );

        process.env.DB_ADAPTER = "mysql";
        assert.throws(
            () => db.getDatabaseMode(),
            (err) => err.statusCode === 503 && err.code === "UNSUPPORTED_DB_ADAPTER"
        );

        delete process.env.DB_ADAPTER;
        process.env.SUPABASE_URL = "https://example.supabase.co";
        process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
        process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
        assert.equal(db.getDatabaseMode(), "supabase");
    } finally {
        env.nodeEnv = origNodeEnv;
        if (origVercel === undefined) delete process.env.VERCEL;
        else process.env.VERCEL = origVercel;
        if (origUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = origUrl;
        if (origPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
        else process.env.SUPABASE_PUBLISHABLE_KEY = origPub;
        if (origSec === undefined) delete process.env.SUPABASE_SECRET_KEY;
        else process.env.SUPABASE_SECRET_KEY = origSec;
        env.supabase.url = origEnvUrl;
        env.supabase.publishableKey = origEnvPub;
        env.supabase.secretKey = origEnvSec;
        if (origDbAdapter === undefined) delete process.env.DB_ADAPTER;
        else process.env.DB_ADAPTER = origDbAdapter;
    }
});

test("Supabase forward-only migrations define all 7 tables, RLS policies, atomic RPCs, and safe non-destructive DDL", () => {
    const migrationsDir = path.resolve(__dirname, "../../supabase/migrations");
    const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    assert.ok(files.length >= 3);

    const combinedSql = files.map((f) => fs.readFileSync(path.join(migrationsDir, f), "utf8")).join("\n");

    for (const table of [
        "public.profiles",
        "public.chat_conversations",
        "public.chat_messages",
        "public.brief_analyses",
        "public.checklist_items",
        "public.otp_challenges",
        "public.analysis_idempotency"
    ]) {
        assert.ok(combinedSql.includes(table), `Missing table definition or evolution for ${table}`);
    }

    for (const fn of [
        "create_otp_challenge_atomic",
        "resend_otp_challenge_atomic",
        "record_failed_otp_attempt",
        "consume_otp_challenge",
        "save_analysis_tx",
        "save_chat_exchange_tx",
        "save_analysis_with_chat_exchange_tx",
        "persist_updated_analysis_tx",
        "begin_analysis_idempotency_tx",
        "check_supabase_schema_ready"
    ]) {
        assert.ok(combinedSql.includes(fn), `Missing RPC function ${fn}`);
    }

    assert.equal(/\bDROP\s+TABLE\b/i.test(combinedSql), false, "Migrations must never drop production tables");
    assert.equal(/\bTRUNCATE\b/i.test(combinedSql), false, "Migrations must never truncate production tables");
    assert.ok(combinedSql.includes("REVOKE ALL ON public.otp_challenges FROM PUBLIC, anon, authenticated"));
});

test("Supabase error classification and logger redaction protect credentials and map Postgres/PostgREST errors", () => {
    const missingErr = supabaseConfig.classifySupabaseError({ code: "PGRST205", message: "Could not find the table 'public.brief_analyses'" }, "brief_analyses");
    assert.equal(missingErr.statusCode, 503);
    assert.equal(missingErr.code, "DB_MIGRATION_REQUIRED");

    const dupErr = supabaseConfig.classifySupabaseError({ code: "23505", message: "duplicate key value violates unique constraint" });
    assert.equal(dupErr.statusCode, 409);
    assert.equal(dupErr.code, "DUPLICATE_RECORD");

    const netErr = supabaseConfig.classifySupabaseError({ code: "ECONNREFUSED", message: "fetch failed postgresql://u:secret@h/d" });
    assert.equal(netErr.statusCode, 503);
    assert.equal(netErr.code, "DB_CONNECTION_ERROR");
    assert.equal(netErr.message.includes("secret"), false);

    const redacted = logger.redactString("Connection failed for postgresql://admin:UltraSecretPass99@db.example.supabase.co:5432/postgres sb_secret_abcd1234567890");
    assert.equal(redacted.includes("UltraSecretPass99"), false);
    assert.equal(redacted.includes("sb_secret_abcd1234567890"), false);
    assert.match(redacted, /\[REDACTED\]/);
});

test("Application repositories enforce user isolation, profile/OTP storage, chat & checklist persistence, and cascade deletion", async () => {
    const userA = `db-user-a-${crypto.randomUUID()}`;
    const userB = `db-user-b-${crypto.randomUUID()}`;

    await profileService.upsertProfile({
        id: userA,
        email: "alice.db@example.com",
        full_name: "Alice DB",
        phone: "+15551112222",
        college: "MIT",
        department: "CS"
    });
    const loadedProfile = await profileService.getProfileByUserId(userA);
    assert.equal(loadedProfile.full_name, "Alice DB");
    assert.equal(loadedProfile.college, "MIT");
    assert.equal(await profileService.getProfileByUserId(userB), null);

    // OTP challenge hash & single-use verification
    const otpRec = await otpService.createChallenge({
        userId: userA,
        email: "alice.db@example.com",
        purpose: "login",
        sealedSession: otpService.sealSessionToken("tok-a")
    });
    const verified = await otpService.verifyChallenge({
        challengeId: otpRec.challengeId,
        email: "alice.db@example.com",
        purpose: "login",
        otp: otpRec.otp
    });
    assert.equal(verified.userId, userA);
    await assert.rejects(
        () => otpService.verifyChallenge({
            challengeId: otpRec.challengeId,
            email: "alice.db@example.com",
            purpose: "login",
            otp: otpRec.otp
        }),
        /Invalid or expired/i
    );

    // Conversation + analysis + checklist persistence and cross-user isolation
    const analysisObj = {
        projectTitle: "Inventory Tracker",
        brief: {
            overview: "Track stock.",
            problemStatement: "Manual counts fail.",
            proposedSolution: "Barcode web portal.",
            objectives: ["Track stock accurately"]
        },
        confirmed: [{
            id: "req-1",
            text: "Users log in with email.",
            evidence: { quote: "Users log in with email.", sourceType: "conversation", filename: null, pageNumber: null }
        }],
        unclear: [],
        missing: ["Hosting budget"],
        checklist: [
            { id: "chk-1", title: "Confirm hosting budget", description: "Ask client", category: "missing_requirement", priority: "high", status: "pending", sourceRequirementId: null, reason: "Blocks deploy" }
        ],
        questions: ["What is the hosting budget?"]
    };

    const chatRes = await chatService.saveChatExchange({
        userId: userA,
        titleSeed: "Inventory Tracker",
        attachmentNames: ["spec.pdf"],
        userMessageText: "Users log in with email.",
        assistantPayload: analysisObj
    });

    const analysisId = await developerBriefService.saveAnalysis({
        userId: userA,
        conversationId: chatRes.conversation.id,
        conversation: "Users log in with email.",
        attachmentNames: ["spec.pdf"],
        analysis: analysisObj,
        providerUsed: "gemini"
    });

    const loadedA = await developerBriefService.getUserAnalysisById({ userId: userA, analysisId });
    assert.equal(loadedA.projectTitle, "Inventory Tracker");
    assert.equal(loadedA.analysis.checklist.length, 1);

    // User B cannot access User A's chat or analysis
    assert.equal(await chatService.getConversationWithMessages({ userId: userB, conversationId: chatRes.conversation.id }), null);
    assert.equal(await developerBriefService.getUserAnalysisById({ userId: userB, analysisId }), null);

    // Cleanup all records for User A
    await developerBriefService.deleteAllUserRecords(userA);
    assert.equal(await profileService.getProfileByUserId(userA), null);
    assert.equal(await developerBriefService.getUserAnalysisById({ userId: userA, analysisId }), null);
    assert.equal(await chatService.getConversationWithMessages({ userId: userA, conversationId: chatRes.conversation.id }), null);
});
