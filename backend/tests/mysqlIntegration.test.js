const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

process.env.NODE_ENV = "test";
process.env.DB_ADAPTER = "mysql";

const mysqlConfig = require("../src/config/mysql");
const db = require("../src/config/database");
const { runMigrations } = require("../src/db/migrator");
const profileService = require("../src/services/profileService");
const otpService = require("../src/services/otpService");
const chatService = require("../src/services/chatService");
const developerBriefService = require("../src/services/developerBriefService");
const idempotencyService = require("../src/services/idempotencyService");

test("Real MySQL integration: connection, migrations, profiles, OTP, transactional saves/rollback, checklist persistence, isolation, and restart recovery", async () => {
    if (!mysqlConfig.hasMysqlConfig()) {
        assert.fail(
            "BLOCKED: MYSQL_URL is not configured. Set MYSQL_URL in backend/.env or environment variables to run real MySQL integration tests."
        );
    }

    assert.equal(db.getDatabaseMode(), "mysql");

    // 1. Migrate & check health readiness
    const migrationRes = await runMigrations();
    assert.ok(migrationRes.total >= 1);

    const health = await db.checkMysqlHealth();
    assert.equal(health.connected, true);
    assert.equal(health.schemaReady, true);

    const userA = `mysql-user-a-${crypto.randomUUID()}`;
    const userB = `mysql-user-b-${crypto.randomUUID()}`;
    const emailA = `mysql.a.${Date.now()}@example.com`;

    try {
        // 2. Profile persistence (no passwords stored in MySQL)
        await profileService.upsertProfile({
            id: userA,
            email: emailA,
            full_name: "MySQL Alice",
            phone: "+15553334444",
            college: "State University",
            department: "Software Engineering",
            year: "Final Year"
        });
        const profile = await profileService.getProfileByUserId(userA);
        assert.equal(profile.full_name, "MySQL Alice");
        assert.equal(profile.college, "State University");
        assert.equal(profile.year, "Final Year");

        // 3. OTP persistence, wrong-attempt increment, and single-use consumption
        const challenge = await otpService.createChallenge({
            userId: userA,
            email: emailA,
            purpose: "registration",
            sealedSession: otpService.sealSessionToken("session-a")
        });

        await assert.rejects(
            () => otpService.verifyChallenge({
                challengeId: challenge.challengeId,
                email: emailA,
                purpose: "registration",
                otp: challenge.otp === "000000" ? "111111" : "000000"
            }),
            /4 attempts remaining/i
        );

        const verified = await otpService.verifyChallenge({
            challengeId: challenge.challengeId,
            email: emailA,
            purpose: "registration",
            otp: challenge.otp
        });
        assert.equal(verified.userId, userA);

        await assert.rejects(
            () => otpService.verifyChallenge({
                challengeId: challenge.challengeId,
                email: emailA,
                purpose: "registration",
                otp: challenge.otp
            }),
            /Invalid or expired/i
        );

        // 4. Transaction rollback check
        const rollbackTitle = `RollbackCheck-${Date.now()}`;
        const rollbackConvId = crypto.randomUUID();
        await assert.rejects(
            () => db.withTransaction(async (tx) => {
                await tx.query(
                    "INSERT INTO chat_conversations (id, user_id, title) VALUES (?, ?, ?)",
                    [rollbackConvId, userA, rollbackTitle]
                );
                throw new Error("Simulated failure before commit");
            }),
            /Simulated failure before commit/
        );
        const afterRollback = await chatService.getConversationWithMessages({
            userId: userA,
            conversationId: rollbackConvId
        });
        assert.equal(afterRollback, null, "Transaction rollback must discard uncommitted conversation");

        // 5. Atomic chat + analysis + relational checklist persistence
        const sampleAnalysis = {
            projectTitle: "Real MySQL Portal",
            brief: {
                overview: "Online admissions workflow.",
                problemStatement: "Paper forms are slow.",
                proposedSolution: "Digital portal.",
                objectives: ["Digitize forms"],
                targetUsers: ["Applicants"],
                scope: "Phase 1",
                functionalRequirements: ["Upload transcripts"],
                constraints: ["GDPR compliance"],
                deliverables: ["Web app"]
            },
            confirmed: [
                {
                    id: "req-1",
                    text: "Applicants upload PDF transcripts.",
                    evidence: {
                        quote: "Applicants upload PDF transcripts.",
                        sourceType: "conversation",
                        filename: null,
                        pageNumber: null
                    }
                }
            ],
            unclear: [],
            missing: ["Hosting region"],
            checklist: [
                {
                    id: "chk-1",
                    title: "Confirm hosting region",
                    description: "Clarify EU vs US data residency",
                    category: "missing_requirement",
                    priority: "high",
                    status: "pending",
                    sourceRequirementId: null,
                    reason: "GDPR constraint"
                }
            ],
            questions: ["Which hosting region is required?"]
        };

        const txSaved = await developerBriefService.saveAnalysisWithChatExchange({
            userId: userA,
            conversation: "Applicants upload PDF transcripts.",
            attachmentNames: ["admissions.pdf"],
            analysis: sampleAnalysis,
            providerUsed: "gemini",
            primaryProvider: "gemini"
        });
        assert.ok(txSaved.analysisId);
        assert.ok(txSaved.conversation.id);

        // Edit brief + confirmed requirement + checklist title, priority, and status (including repeated update)
        await developerBriefService.updateUserAnalysis({
            userId: userA,
            analysisId: txSaved.analysisId,
            updates: { projectTitle: "Edited Real MySQL Portal" }
        });
        await developerBriefService.updateRequirementItem({
            userId: userA,
            analysisId: txSaved.analysisId,
            reqId: "req-1",
            updates: { text: "Applicants upload verified PDF transcripts." }
        });
        await developerBriefService.updateChecklistItem({
            userId: userA,
            analysisId: txSaved.analysisId,
            itemId: "chk-1",
            updates: { title: "Confirm EU vs US hosting region", priority: "medium", status: "completed" }
        });
        // Repeated identical checklist update remains idempotent and clean
        const repeatChk = await developerBriefService.updateChecklistItem({
            userId: userA,
            analysisId: txSaved.analysisId,
            itemId: "chk-1",
            updates: { status: "completed" }
        });
        assert.equal(repeatChk.checklistItem.status, "completed");

        // 5b. Idempotency duplicate-submission protection in MySQL
        const idemKey = `mysql-idem-${Date.now()}`;
        const fingerprint = idempotencyService.computeRequestFingerprint({
            userId: userA,
            conversationId: txSaved.conversation.id,
            conversation: "Applicants upload PDF transcripts.",
            fileHashes: ["hash-a"]
        });
        const firstBegin = await idempotencyService.beginRequest({ userId: userA, idempotencyKey: idemKey, requestFingerprint: fingerprint });
        assert.equal(firstBegin.action, "proceed");
        const inProgressBegin = await idempotencyService.beginRequest({ userId: userA, idempotencyKey: idemKey, requestFingerprint: fingerprint });
        assert.equal(inProgressBegin.action, "in_progress");
        await idempotencyService.completeRequest({
            userId: userA,
            idempotencyKey: idemKey,
            responsePayload: { success: true, analysisId: txSaved.analysisId }
        });
        const replayBegin = await idempotencyService.beginRequest({ userId: userA, idempotencyKey: idemKey, requestFingerprint: fingerprint });
        assert.equal(replayBegin.action, "replay");
        assert.equal(replayBegin.response.analysisId, txSaved.analysisId);

        // 6. Cross-user access isolation (read, modify, delete)
        assert.equal(
            await developerBriefService.getUserAnalysisById({ userId: userB, analysisId: txSaved.analysisId }),
            null
        );
        assert.equal(
            await chatService.getConversationWithMessages({ userId: userB, conversationId: txSaved.conversation.id }),
            null
        );
        assert.equal(
            await developerBriefService.updateUserAnalysis({
                userId: userB,
                analysisId: txSaved.analysisId,
                updates: { projectTitle: "Unauthorized Edit" }
            }),
            null
        );
        assert.equal(
            await developerBriefService.updateChecklistItem({
                userId: userB,
                analysisId: txSaved.analysisId,
                itemId: "chk-1",
                updates: { status: "pending" }
            }),
            null
        );
        assert.equal(
            await developerBriefService.deleteUserAnalysis({ userId: userB, analysisId: txSaved.analysisId }),
            false
        );
        assert.equal(
            await chatService.deleteConversation({ userId: userB, conversationId: txSaved.conversation.id }),
            false
        );

        // 7. Persistence across backend pool restart
        await mysqlConfig.closePool();
        const reloadedAnalysis = await developerBriefService.getUserAnalysisById({
            userId: userA,
            analysisId: txSaved.analysisId
        });
        assert.equal(reloadedAnalysis.projectTitle, "Edited Real MySQL Portal");
        assert.equal(reloadedAnalysis.analysis.originalSnapshot.projectTitle, "Real MySQL Portal");
        assert.equal(reloadedAnalysis.analysis.confirmed[0].text, "Applicants upload verified PDF transcripts.");
        assert.equal(reloadedAnalysis.analysis.confirmed[0].evidence.quote, "Applicants upload PDF transcripts.");
        assert.equal(reloadedAnalysis.analysis.checklist[0].title, "Confirm EU vs US hosting region");
        assert.equal(reloadedAnalysis.analysis.checklist[0].priority, "medium");
        assert.equal(reloadedAnalysis.analysis.checklist[0].status, "completed");
        assert.equal(reloadedAnalysis.analysis.checklistProgress.completionPercentage, 100);
        assert.deepEqual(reloadedAnalysis.analysis.questions, ["Which hosting region is required?"]);

        const reloadedChat = await chatService.getConversationWithMessages({
            userId: userA,
            conversationId: txSaved.conversation.id
        });
        assert.equal(reloadedChat.messages.length, 2);
        assert.deepEqual(reloadedChat.messages[0].attachment_names, ["admissions.pdf"]);
        assert.equal(reloadedChat.messages[1].analysis_id, txSaved.analysisId);
        const syncedAssistant = JSON.parse(reloadedChat.messages[1].content);
        assert.equal(syncedAssistant.projectTitle, "Edited Real MySQL Portal");

        // 8. Delete analysis & verify cascade removes checklist_items
        const deleted = await developerBriefService.deleteUserAnalysis({
            userId: userA,
            analysisId: txSaved.analysisId
        });
        assert.equal(deleted, true);
        const remainingChecklist = await db.query(
            "SELECT COUNT(*) AS cnt FROM checklist_items WHERE analysis_id = ?",
            [txSaved.analysisId]
        );
        assert.equal(Number(remainingChecklist[0].cnt), 0);
    } finally {
        await developerBriefService.deleteAllUserRecords(userA).catch(() => {});
        await developerBriefService.deleteAllUserRecords(userB).catch(() => {});
        await mysqlConfig.closePool().catch(() => {});
    }
});
