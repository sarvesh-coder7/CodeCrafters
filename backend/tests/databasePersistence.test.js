const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-db-persistence.db");

const db = require("../src/config/database");
const env = require("../src/config/env");
const mysqlConfig = require("../src/config/mysql");
const logger = require("../src/utils/logger");
const { splitSqlStatements, listMigrationFiles } = require("../src/db/migrator");
const otpService = require("../src/services/otpService");
const chatService = require("../src/services/chatService");
const profileService = require("../src/services/profileService");
const developerBriefService = require("../src/services/developerBriefService");

test("Production and serverless modes enforce MySQL, reject SQLite fallback, and fail safely when MYSQL_URL is missing", () => {
    const origNodeEnv = env.nodeEnv;
    const origVercel = process.env.VERCEL;
    const origMysqlUrl = process.env.MYSQL_URL;
    const origDbAdapter = process.env.DB_ADAPTER;

    try {
        env.nodeEnv = "production";
        process.env.VERCEL = "1";
        delete process.env.MYSQL_URL;
        env.mysql.url = "";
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

        delete process.env.DB_ADAPTER;
        process.env.MYSQL_URL = "mysql://appuser:supersecret@db.example.com:3306/briefready";
        assert.equal(db.getDatabaseMode(), "mysql");
    } finally {
        env.nodeEnv = origNodeEnv;
        if (origVercel === undefined) delete process.env.VERCEL;
        else process.env.VERCEL = origVercel;
        if (origMysqlUrl === undefined) delete process.env.MYSQL_URL;
        else process.env.MYSQL_URL = origMysqlUrl;
        env.mysql.url = "";
        if (origDbAdapter === undefined) delete process.env.DB_ADAPTER;
        else process.env.DB_ADAPTER = origDbAdapter;
    }
});

test("MySQL connection parser configures TLS on remote hosts, serverless pool limits, timeouts, and logger redacts MYSQL_URL", () => {
    const origVercel = process.env.VERCEL;
    try {
        delete process.env.VERCEL;
        const localOpts = mysqlConfig.parseMysqlConnectionOptions("mysql://root:pass123@127.0.0.1:3306/briefready");
        assert.equal(localOpts.host, "127.0.0.1");
        assert.equal(localOpts.port, 3306);
        assert.equal(localOpts.database, "briefready");
        assert.equal(localOpts.ssl, undefined);
        assert.equal(localOpts.connectionLimit, 10);

        process.env.VERCEL = "1";
        const remoteOpts = mysqlConfig.parseMysqlConnectionOptions("mysql://user:topsecret@aws.connect.psdb.cloud:3306/briefready?ssl-mode=REQUIRED");
        assert.equal(remoteOpts.connectionLimit, 5);
        assert.equal(remoteOpts.maxIdle, 2);
        assert.ok(remoteOpts.ssl && remoteOpts.ssl.minVersion === "TLSv1.2");

        const redacted = logger.redactString("Connection failed for mysql://admin:UltraSecretPass99@db.prod.internal:3306/briefready");
        assert.equal(redacted.includes("UltraSecretPass99"), false);
        assert.match(redacted, /\[REDACTED\]/);
    } finally {
        if (origVercel === undefined) delete process.env.VERCEL;
        else process.env.VERCEL = origVercel;
    }
});

test("001_initial_mysql_schema.sql defines all MySQL tables, foreign keys, cascades, indexes, JSON columns, and safe non-destructive DDL", () => {
    const migrationFiles = listMigrationFiles();
    assert.ok(migrationFiles.includes("001_initial_mysql_schema.sql"));

    const sqlPath = path.resolve(__dirname, "../migrations/001_initial_mysql_schema.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    const statements = splitSqlStatements(sql);
    assert.ok(statements.length >= 7);

    for (const table of [
        "profiles",
        "otp_challenges",
        "chat_conversations",
        "chat_messages",
        "brief_analyses",
        "checklist_items",
        "analysis_idempotency"
    ]) {
        assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `Missing CREATE TABLE IF NOT EXISTS ${table}`);
    }

    assert.equal(/\bDROP\s+TABLE\b/i.test(sql), false, "Migrations must never drop production tables");
    assert.ok(sql.includes("FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE"));
    assert.ok(sql.includes("FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE SET NULL"));
    assert.ok(sql.includes("FOREIGN KEY (analysis_id) REFERENCES brief_analyses(id) ON DELETE CASCADE"));
    assert.ok(sql.includes("result_json JSON NOT NULL"));
    assert.ok(sql.includes("PRIMARY KEY (analysis_id, id)"));
});

test("MySQL error classification cleanly maps missing schema, duplicate keys, and connection failures without exposing credentials", () => {
    const missingErr = mysqlConfig.classifyMysqlError({ code: "ER_NO_SUCH_TABLE", message: "Table 'briefready.brief_analyses' doesn't exist" }, "brief_analyses");
    assert.equal(missingErr.statusCode, 503);
    assert.equal(missingErr.code, "DB_MIGRATION_REQUIRED");

    const dupErr = mysqlConfig.classifyMysqlError({ code: "ER_DUP_ENTRY", message: "Duplicate entry" });
    assert.equal(dupErr.statusCode, 409);
    assert.equal(dupErr.code, "DUPLICATE_RECORD");

    const netErr = mysqlConfig.classifyMysqlError({ code: "ECONNREFUSED", message: "connect ECONNREFUSED 10.0.0.5:3306 mysql://u:secret@h/d" });
    assert.equal(netErr.statusCode, 503);
    assert.equal(netErr.code, "DB_CONNECTION_ERROR");
    assert.equal(netErr.message.includes("secret"), false);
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
