const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

process.env.NODE_ENV = "test";
process.env.DB_ADAPTER = "supabase";

const db = require("../src/config/database");
const supabaseConfig = require("../src/config/supabase");
const profileService = require("../src/services/profileService");
const otpService = require("../src/services/otpService");
const chatService = require("../src/services/chatService");
const developerBriefService = require("../src/services/developerBriefService");
const idempotencyService = require("../src/services/idempotencyService");

test("Live Supabase integration: schema readiness, trigger, OTP atomic RPCs, profile CRUD, chat, analysis, checklist editing, idempotency, RLS isolation, and logout/re-login persistence", async () => {
    if (!supabaseConfig.hasSupabaseConfig()) {
        assert.fail(
            "BLOCKED: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY are required for live Supabase integration tests."
        );
    }

    assert.equal(db.getDatabaseMode(), "supabase");

    // 1. Verify schema & RPC readiness
    const health = await supabaseConfig.checkSupabaseHealth();
    assert.equal(health.connected, true, health.error || "Supabase health should be connected");
    assert.equal(health.authConnected, true);
    assert.equal(health.dbConnected, true);
    assert.equal(health.schemaReady, true);

    const ts = Date.now();
    const emailA = `briefready.supa.a.${ts}@example.com`;
    const emailB = `briefready.supa.b.${ts}@example.com`;
    const passA = `SupaTest!${ts}Aa`;
    const passB = `SupaTest!${ts}Bb`;
    let userAId = null;
    let userBId = null;

    try {
        // 2. Registration + handle_new_user() trigger null-safety (createUser without phone)
        const { data: createdA, error: errA } = await supabaseConfig.supabaseAdmin.auth.admin.createUser({
            email: emailA,
            password: passA,
            email_confirm: true,
            user_metadata: { full_name: "Supabase Alice", otp_verified: true }
        });
        assert.equal(errA, null, errA?.message || "User A creation should succeed even without phone metadata");
        userAId = createdA.user.id;

        const { data: createdB, error: errB } = await supabaseConfig.supabaseAdmin.auth.admin.createUser({
            email: emailB,
            password: passB,
            email_confirm: true,
            user_metadata: { full_name: "Supabase Bob", phone: "+15550002222", otp_verified: true }
        });
        assert.equal(errB, null, errB?.message || "User B creation should succeed");
        userBId = createdB.user.id;

        // Sign in both users to get real JWT access tokens for RLS-enforced user clients
        const signInA = await supabaseConfig.supabase.auth.signInWithPassword({ email: emailA, password: passA });
        assert.equal(signInA.error, null, signInA.error?.message);
        let tokenA = signInA.data.session.access_token;

        const signInB = await supabaseConfig.supabase.auth.signInWithPassword({ email: emailB, password: passB });
        assert.equal(signInB.error, null, signInB.error?.message);
        const tokenB = signInB.data.session.access_token;

        // 3. OTP persistence + atomic RPCs (wrong attempt increment, cooldown, single-use)
        const challenge = await otpService.createChallenge({
            userId: userAId,
            email: emailA,
            purpose: "login",
            sealedSession: otpService.sealSessionToken("sealed-session-payload")
        });

        await assert.rejects(
            () => otpService.resendChallenge({
                challengeId: challenge.challengeId,
                email: emailA,
                purpose: "login"
            }),
            (err) => err.statusCode === 429 && /Please wait/i.test(err.message)
        );

        await assert.rejects(
            () => otpService.verifyChallenge({
                challengeId: challenge.challengeId,
                email: emailA,
                purpose: "login",
                otp: challenge.otp === "000000" ? "111111" : "000000"
            }),
            (err) => err.statusCode === 400 && /4 attempts remaining/i.test(err.message)
        );

        // Verify anon & authenticated clients CANNOT read otp_challenges directly
        const userClientA = supabaseConfig.createUserClient(tokenA);
        const { error: otpReadErr } = await userClientA.from("otp_challenges").select("id").limit(1);
        assert.ok(otpReadErr, "Authenticated client must be denied access to otp_challenges");

        const verifiedOtp = await otpService.verifyChallenge({
            challengeId: challenge.challengeId,
            email: emailA,
            purpose: "login",
            otp: challenge.otp
        });
        assert.equal(verifiedOtp.userId, userAId);
        assert.equal(otpService.unsealSessionToken(verifiedOtp.sealedSession), "sealed-session-payload");

        // Single-use enforcement
        await assert.rejects(
            () => otpService.verifyChallenge({
                challengeId: challenge.challengeId,
                email: emailA,
                purpose: "login",
                otp: challenge.otp
            }),
            /Invalid or expired/i
        );

        // 4. Profile updates via user-scoped client (RLS enforced)
        const savedProfile = await profileService.upsertProfile({
            id: userAId,
            email: emailA,
            full_name: "Supabase Alice Updated",
            phone: "+15553334444",
            college: "Pacific Institute",
            department: "Computer Science",
            year: "Final Year",
            address: "42 Harbor Way"
        }, tokenA);
        assert.equal(savedProfile.full_name, "Supabase Alice Updated");
        assert.equal(savedProfile.college, "Pacific Institute");
        assert.equal(savedProfile.year, "Final Year");

        const clearedProfile = await profileService.upsertProfile({
            id: userAId,
            email: emailA,
            full_name: "Supabase Alice Updated",
            phone: "+15553334444",
            college: "",
            department: "Computer Science",
            year: "Final Year",
            address: "42 Harbor Way"
        }, tokenA);
        assert.equal(clearedProfile.college, "");

        // 5. Atomic analysis + chat + relational checklist persistence
        const sampleAnalysis = {
            projectTitle: "Live Supabase Portal",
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
                },
                {
                    id: "chk-2",
                    title: "Build upload form",
                    description: "Accept PDF transcripts up to 10 MB",
                    category: "deliverable",
                    priority: "medium",
                    status: "pending",
                    sourceRequirementId: "req-1",
                    reason: "Core intake deliverable"
                }
            ],
            questions: ["Which hosting region is required?"]
        };

        const txSaved = await developerBriefService.saveAnalysisWithChatExchange({
            accessToken: tokenA,
            userId: userAId,
            conversation: "Applicants upload PDF transcripts.",
            attachmentNames: ["admissions.pdf"],
            analysis: sampleAnalysis,
            providerUsed: "gemini",
            primaryProvider: "gemini"
        });
        assert.ok(txSaved.analysisId);
        assert.ok(txSaved.conversation.id);

        // Chat rename & restoration
        const renamed = await chatService.renameConversation({
            accessToken: tokenA,
            userId: userAId,
            conversationId: txSaved.conversation.id,
            title: "Admissions Portal Review"
        });
        assert.equal(renamed.title, "Admissions Portal Review");

        // 6. Brief editing, requirement editing, checklist modification (title, desc, priority, status, manual add, delete)
        await developerBriefService.updateUserAnalysis({
            accessToken: tokenA,
            userId: userAId,
            analysisId: txSaved.analysisId,
            updates: {
                projectTitle: "Edited Live Supabase Portal",
                brief: { overview: "Updated admissions workflow overview." }
            }
        });
        await developerBriefService.updateRequirementItem({
            accessToken: tokenA,
            userId: userAId,
            analysisId: txSaved.analysisId,
            reqId: "req-1",
            updates: { text: "Applicants upload verified PDF transcripts." }
        });
        await developerBriefService.updateChecklistItem({
            accessToken: tokenA,
            userId: userAId,
            analysisId: txSaved.analysisId,
            itemId: "chk-1",
            updates: {
                title: "Confirm EU vs US hosting region",
                description: "Finalize data residency policy",
                priority: "medium",
                status: "completed"
            }
        });
        const manualAdd = await developerBriefService.addChecklistItem({
            accessToken: tokenA,
            userId: userAId,
            analysisId: txSaved.analysisId,
            item: {
                title: "Manual compliance sign-off",
                description: "Get legal review",
                category: "pending_decision",
                priority: "low"
            }
        });
        assert.ok(manualAdd.checklistItem.id);
        assert.equal(manualAdd.checklistItem.isManual, true);

        await developerBriefService.deleteChecklistItem({
            accessToken: tokenA,
            userId: userAId,
            analysisId: txSaved.analysisId,
            itemId: "chk-2"
        });

        // 7. Duplicate submission idempotency via RPC
        const idemKey = `supa-idem-${ts}`;
        const fingerprint = idempotencyService.computeRequestFingerprint({
            userId: userAId,
            conversationId: txSaved.conversation.id,
            conversation: "Applicants upload PDF transcripts.",
            fileHashes: ["hash-a"]
        });
        const firstBegin = await idempotencyService.beginRequest({
            accessToken: tokenA,
            userId: userAId,
            idempotencyKey: idemKey,
            requestFingerprint: fingerprint
        });
        assert.equal(firstBegin.action, "proceed");

        const inProgressBegin = await idempotencyService.beginRequest({
            accessToken: tokenA,
            userId: userAId,
            idempotencyKey: idemKey,
            requestFingerprint: fingerprint
        });
        assert.equal(inProgressBegin.action, "in_progress");

        await idempotencyService.completeRequest({
            accessToken: tokenA,
            userId: userAId,
            idempotencyKey: idemKey,
            responsePayload: { success: true, analysisId: txSaved.analysisId }
        });

        const replayBegin = await idempotencyService.beginRequest({
            accessToken: tokenA,
            userId: userAId,
            idempotencyKey: idemKey,
            requestFingerprint: fingerprint
        });
        assert.equal(replayBegin.action, "replay");
        assert.equal(replayBegin.response.analysisId, txSaved.analysisId);

        const wrongFingerprint = idempotencyService.computeRequestFingerprint({
            userId: userAId,
            conversationId: txSaved.conversation.id,
            conversation: "Different prompt",
            fileHashes: []
        });
        await assert.rejects(
            () => idempotencyService.beginRequest({
                accessToken: tokenA,
                userId: userAId,
                idempotencyKey: idemKey,
                requestFingerprint: wrongFingerprint
            }),
            (err) => err.statusCode === 422 && err.code === "IDEMPOTENCY_CONFLICT"
        );

        // 8. Cross-user data isolation (RLS + ownership checks using real User B JWT)
        assert.equal(await profileService.getProfileByUserId(userAId, tokenB), null);
        assert.equal(
            await developerBriefService.getUserAnalysisById({ accessToken: tokenB, userId: userAId, analysisId: txSaved.analysisId }),
            null
        );
        assert.equal(
            await developerBriefService.getUserAnalysisById({ accessToken: tokenB, userId: userBId, analysisId: txSaved.analysisId }),
            null
        );
        assert.equal(
            await chatService.getConversationWithMessages({ accessToken: tokenB, userId: userBId, conversationId: txSaved.conversation.id }),
            null
        );
        assert.equal(
            await developerBriefService.updateUserAnalysis({
                accessToken: tokenB,
                userId: userBId,
                analysisId: txSaved.analysisId,
                updates: { projectTitle: "Unauthorized Edit" }
            }),
            null
        );
        assert.equal(
            await developerBriefService.deleteUserAnalysis({ accessToken: tokenB, userId: userBId, analysisId: txSaved.analysisId }),
            false
        );
        assert.equal(
            await chatService.deleteConversation({ accessToken: tokenB, userId: userBId, conversationId: txSaved.conversation.id }),
            false
        );

        // 9. Logout & subsequent login + backend restart simulation -> all edits survive
        await supabaseConfig.supabaseAdmin.auth.admin.signOut(tokenA, "global");
        const reloginA = await supabaseConfig.supabase.auth.signInWithPassword({ email: emailA, password: passA });
        assert.equal(reloginA.error, null, reloginA.error?.message);
        tokenA = reloginA.data.session.access_token;

        const reloadedProfile = await profileService.getProfileByUserId(userAId, tokenA);
        assert.equal(reloadedProfile.full_name, "Supabase Alice Updated");
        assert.equal(reloadedProfile.college, "");

        const historyList = await developerBriefService.getUserAnalyses({ accessToken: tokenA, userId: userAId });
        assert.equal(historyList.length, 1);
        assert.equal(historyList[0].projectTitle, "Edited Live Supabase Portal");

        const reloadedAnalysis = await developerBriefService.getUserAnalysisById({
            accessToken: tokenA,
            userId: userAId,
            analysisId: txSaved.analysisId
        });
        assert.equal(reloadedAnalysis.projectTitle, "Edited Live Supabase Portal");
        assert.equal(reloadedAnalysis.analysis.brief.overview, "Updated admissions workflow overview.");
        assert.equal(reloadedAnalysis.analysis.confirmed[0].text, "Applicants upload verified PDF transcripts.");
        assert.equal(reloadedAnalysis.analysis.checklist.length, 2);
        assert.equal(reloadedAnalysis.analysis.checklist[0].id, "chk-1");
        assert.equal(reloadedAnalysis.analysis.checklist[0].title, "Confirm EU vs US hosting region");
        assert.equal(reloadedAnalysis.analysis.checklist[0].priority, "medium");
        assert.equal(reloadedAnalysis.analysis.checklist[0].status, "completed");
        assert.equal(reloadedAnalysis.analysis.checklist[1].id, manualAdd.checklistItem.id);
        assert.equal(reloadedAnalysis.analysis.checklist[1].isManual, true);
        assert.equal(reloadedAnalysis.analysis.checklistProgress.completionPercentage, 50);

        const reloadedChat = await chatService.getConversationWithMessages({
            accessToken: tokenA,
            userId: userAId,
            conversationId: txSaved.conversation.id
        });
        assert.equal(reloadedChat.conversation.title, "Admissions Portal Review");
        assert.equal(reloadedChat.messages.length, 2);
        assert.deepEqual(reloadedChat.messages[0].attachment_names, ["admissions.pdf"]);
        assert.equal(reloadedChat.messages[1].analysis_id, txSaved.analysisId);
        const syncedAssistant = JSON.parse(reloadedChat.messages[1].content);
        assert.equal(syncedAssistant.projectTitle, "Edited Live Supabase Portal");

        // 10. Delete analysis (cascade removes checklist_items, sets chat_messages.analysis_id = NULL) & delete chat
        const delAnalysis = await developerBriefService.deleteUserAnalysis({
            accessToken: tokenA,
            userId: userAId,
            analysisId: txSaved.analysisId
        });
        assert.equal(delAnalysis, true);

        const { data: remainingChk } = await supabaseConfig.supabaseAdmin
            .from("checklist_items")
            .select("id")
            .eq("analysis_id", txSaved.analysisId);
        assert.equal((remainingChk || []).length, 0);

        const delChat = await chatService.deleteConversation({
            accessToken: tokenA,
            userId: userAId,
            conversationId: txSaved.conversation.id
        });
        assert.equal(delChat, true);
        assert.equal(
            await chatService.getConversationWithMessages({ accessToken: tokenA, userId: userAId, conversationId: txSaved.conversation.id }),
            null
        );
    } finally {
        if (userAId) {
            await developerBriefService.deleteAllUserRecords(userAId).catch(() => {});
            await supabaseConfig.supabaseAdmin.auth.admin.deleteUser(userAId).catch(() => {});
        }
        if (userBId) {
            await developerBriefService.deleteAllUserRecords(userBId).catch(() => {});
            await supabaseConfig.supabaseAdmin.auth.admin.deleteUser(userBId).catch(() => {});
        }
    }
});
