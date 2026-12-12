const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-improvement2-checklist.db");
process.env.SMTP_HOST = "smtp.gmail.com";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "sender@example.com";
process.env.SMTP_PASSWORD = "app-password";
process.env.SENDER_EMAIL = "sender@example.com";
process.env.SENDER_NAME = "BriefReady";

const db = require("../src/config/database");
const app = require("../src/app");
const supabaseConfig = require("../src/config/supabase");
const emailService = require("../src/services/emailService");
const chatService = require("../src/services/chatService");
const geminiProvider = require("../src/ai/providers/geminiProvider");
const groqProvider = require("../src/ai/providers/groqProvider");
const astraProvider = require("../src/ai/providers/astraProvider");
const grokProvider = require("../src/ai/providers/grokProvider");
const {
    normalizeChecklistList,
    deriveStructuredChecklist,
    calculateChecklistProgress,
    mergeChecklistOnReanalysis
} = require("../src/utils/checklistUtils");

test("Unit: empty checklist, single task, all completed, and balanced priority calibration", () => {
    assert.deepEqual(calculateChecklistProgress([]), {
        total: 0,
        completed: 0,
        inProgress: 0,
        pending: 0,
        completionPercentage: 0
    });

    const single = normalizeChecklistList([{
        id: "chk-1",
        title: "Implement user login",
        description: "Build email login form",
        category: "deliverable",
        priority: "high",
        status: "completed",
        reason: "Primary entry point"
    }]);
    assert.deepEqual(calculateChecklistProgress(single), {
        total: 1,
        completed: 1,
        inProgress: 0,
        pending: 0,
        completionPercentage: 100
    });

    // If AI tries to mark every single task HIGH across >=3 items, calibration avoids all-HIGH inflation
    const calibrated = normalizeChecklistList([
        { id: "c1", title: "Missing payment rules", category: "missing_requirement", priority: "high", reason: "Blocks checkout" },
        { id: "c2", title: "Build catalog view", category: "deliverable", priority: "high", reason: "Core UI" },
        { id: "c3", title: "Build wishlist footer link", category: "deliverable", priority: "high", reason: "Secondary UI" }
    ]);
    assert.equal(calibrated[0].priority, "high");
    assert.ok(calibrated.some((item) => item.priority !== "high"), "Should not mark every task HIGH");

    // Derived checklist covers deliverable, pending_decision, and missing_requirement
    const derived = deriveStructuredChecklist({
        brief: { deliverables: ["Storefront UI"] },
        confirmed: [{ id: "req-1", text: "Support email login" }],
        unclear: ["Clarify discount rules"],
        missing: ["Target launch date"]
    });
    assert.ok(derived.some((d) => d.category === "deliverable" && d.sourceRequirementId === "req-1"));
    assert.ok(derived.some((d) => d.category === "pending_decision"));
    assert.ok(derived.some((d) => d.category === "missing_requirement"));
});

test("Unit: re-analysis merge preserves completed/manual tasks, avoids duplicates, and marks new items", () => {
    const previous = [
        {
            id: "chk-1",
            title: "Confirm authentication method",
            description: "Email vs OTP",
            category: "pending_decision",
            priority: "high",
            status: "completed",
            reason: "Blocks login implementation"
        },
        {
            id: "chk-manual-1",
            title: "Prepare staging credentials",
            description: "Manual dev task",
            category: "deliverable",
            priority: "medium",
            status: "in_progress",
            isManual: true,
            reason: "Needed for QA"
        }
    ];

    const incoming = [
        {
            id: "chk-new-1",
            title: "Confirm authentication method.",
            description: "Email vs OTP duplicate phrasing",
            category: "pending_decision",
            priority: "high",
            status: "pending",
            reason: "Blocks login"
        },
        {
            id: "chk-new-2",
            title: "Define shipping tax rates",
            description: "Obtain regional tax configuration",
            category: "missing_requirement",
            priority: "high",
            status: "pending",
            reason: "Required for checkout totals"
        }
    ];

    const merged = mergeChecklistOnReanalysis(previous, incoming);
    assert.equal(merged.length, 3);
    const authTask = merged.find((t) => /Confirm authentication method/i.test(t.title));
    assert.equal(authTask.status, "completed");
    assert.equal(authTask.isNew, false);

    const manualTask = merged.find((t) => t.id === "chk-manual-1");
    assert.equal(manualTask.status, "in_progress");
    assert.equal(manualTask.isManual, true);
    assert.equal(manualTask.isNew, false);

    const taxTask = merged.find((t) => t.title === "Define shipping tax rates");
    assert.equal(taxTask.status, "pending");
    assert.equal(taxTask.isNew, true);
});

test("Integration: Checklist CRUD, status/progress, duplicate prevention, refresh/logout/login persistence, re-analysis merge & user isolation", async () => {
    const sentEmails = [];
    const mockUsers = new Map();
    const mockChats = new Map();
    let mockMessages = [];

    const origCreateUser = supabaseConfig.supabaseAdmin.auth.admin.createUser;
    const origUpdateUser = supabaseConfig.supabaseAdmin.auth.admin.updateUserById;
    const origGetUserById = supabaseConfig.supabaseAdmin.auth.admin.getUserById;
    const origListUsers = supabaseConfig.supabaseAdmin.auth.admin.listUsers;
    const origAdminFrom = supabaseConfig.supabaseAdmin.from;
    const origSignOut = supabaseConfig.supabaseAdmin.auth.admin.signOut;
    const origSignIn = supabaseConfig.supabase.auth.signInWithPassword;
    const origGetUser = supabaseConfig.supabase.auth.getUser;
    const origGetChat = chatService.getConversationWithMessages;
    const origSaveExchange = chatService.saveChatExchange;
    const origSyncEdited = chatService.syncEditedBriefToConversation;
    const origGeminiCfg = geminiProvider.isConfigured;
    const origGeminiGen = geminiProvider.generate;
    const origGroqCfg = groqProvider.isConfigured;
    const origAstraCfg = astraProvider.isConfigured;
    const origGrokCfg = grokProvider.isConfigured;

    emailService.setTransporterForTesting({
        verify: async () => true,
        sendMail: async (mail) => {
            sentEmails.push(mail);
            return { messageId: `chk-mail-${sentEmails.length}` };
        }
    });

    supabaseConfig.supabaseAdmin.auth.admin.createUser = async ({ email, password, email_confirm, user_metadata }) => {
        const id = `chk-user-${mockUsers.size + 1}`;
        const user = { id, email, password, email_confirmed_at: email_confirm ? new Date().toISOString() : null, user_metadata: user_metadata || {} };
        mockUsers.set(id, user);
        return { data: { user }, error: null };
    };
    supabaseConfig.supabaseAdmin.auth.admin.updateUserById = async (id, attrs) => {
        const u = mockUsers.get(id);
        if (!u) return { data: null, error: { message: "Not found" } };
        if (attrs.email_confirm) u.email_confirmed_at = new Date().toISOString();
        if (attrs.user_metadata) u.user_metadata = { ...u.user_metadata, ...attrs.user_metadata };
        return { data: { user: u }, error: null };
    };
    supabaseConfig.supabaseAdmin.auth.admin.getUserById = async (id) => {
        const u = mockUsers.get(id);
        return u ? { data: { user: u }, error: null } : { data: null, error: { message: "Not found" } };
    };
    supabaseConfig.supabaseAdmin.auth.admin.listUsers = async () => ({ data: { users: Array.from(mockUsers.values()) }, error: null });
    supabaseConfig.supabaseAdmin.auth.admin.signOut = async () => ({ error: null });
    supabaseConfig.supabaseAdmin.from = () => ({ upsert: async () => ({ error: null }) });
    supabaseConfig.supabase.auth.signInWithPassword = async ({ email, password }) => {
        const u = Array.from(mockUsers.values()).find((x) => x.email === email);
        if (!u || u.password !== password || !u.email_confirmed_at) return { data: { user: null, session: null }, error: { message: "Invalid" } };
        return { data: { user: u, session: { access_token: `tok-${u.id}`, refresh_token: `ref-${u.id}`, expires_in: 3600 } }, error: null };
    };
    supabaseConfig.supabase.auth.getUser = async (tok) => {
        const u = mockUsers.get(String(tok || "").replace("tok-", ""));
        return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: "Invalid" } };
    };

    const userIdFromToken = (t) => String(t || "").replace("tok-", "");
    chatService.getConversationWithMessages = async ({ accessToken, conversationId }) => {
        const c = mockChats.get(conversationId);
        if (!c || c.user_id !== userIdFromToken(accessToken)) return null;
        return { conversation: c, messages: mockMessages.filter((m) => m.conversation_id === conversationId) };
    };
    chatService.saveChatExchange = async ({ accessToken, userId, conversationId, titleSeed, userMessageText, assistantPayload }) => {
        const uid = userId || userIdFromToken(accessToken);
        let c = conversationId ? mockChats.get(conversationId) : null;
        if (!c) {
            c = { id: crypto.randomUUID(), user_id: uid, title: titleSeed || "Chat", created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
            mockChats.set(c.id, c);
        }
        const now = new Date().toISOString();
        const uMsg = { id: crypto.randomUUID(), conversation_id: c.id, role: "user", content: userMessageText, created_at: now };
        const aMsg = { id: crypto.randomUUID(), conversation_id: c.id, role: "assistant", content: JSON.stringify(assistantPayload), created_at: now };
        mockMessages.push(uMsg, aMsg);
        return { conversation: c, messages: [uMsg, aMsg] };
    };
    chatService.syncEditedBriefToConversation = async ({ conversationId, analysisId, updatedAnalysis }) => {
        for (let i = mockMessages.length - 1; i >= 0; i -= 1) {
            const m = mockMessages[i];
            if (m.conversation_id === conversationId && m.role === "assistant") {
                const parsed = JSON.parse(m.content);
                if (String(parsed.analysisId) === String(analysisId)) {
                    m.content = JSON.stringify({ ...parsed, ...updatedAnalysis });
                    return true;
                }
            }
        }
        return false;
    };

    let aiRunCount = 0;
    geminiProvider.isConfigured = () => true;
    geminiProvider.generate = async () => {
        aiRunCount += 1;
        if (aiRunCount === 1) {
            return JSON.stringify({
                projectTitle: "Checklist Persistence App",
                brief: { overview: "Task portal.", problemStatement: "No tracking.", proposedSolution: "Build portal.", objectives: ["Track work"] },
                confirmed: [{ id: "req-1", text: "Users log in with email.", evidence: { quote: "Users log in with email.", sourceType: "conversation", filename: null, pageNumber: null } }],
                unclear: ["Clarify SSO expectations"],
                missing: ["Budget cap"],
                checklist: [
                    { id: "chk-1", title: "Confirm authentication method", description: "Clarify email vs SSO", category: "pending_decision", priority: "high", status: "pending", sourceRequirementId: null, reason: "Blocks auth implementation" },
                    { id: "chk-2", title: "Implement email login", description: "Build sign-in workflow", category: "deliverable", priority: "medium", status: "pending", sourceRequirementId: "req-1", reason: "Core user entry" },
                    { id: "chk-3", title: "Confirm budget cap", description: "Obtain approved budget", category: "missing_requirement", priority: "low", status: "pending", sourceRequirementId: null, reason: "Needed for scope signoff" }
                ],
                questions: ["What is the budget cap?"]
            });
        }
        return JSON.stringify({
            projectTitle: "Checklist Persistence App",
            brief: { overview: "Task portal updated.", problemStatement: "No tracking.", proposedSolution: "Build portal.", objectives: ["Track work"] },
            confirmed: [{ id: "req-1", text: "Users log in with email.", evidence: { quote: "Users log in with email.", sourceType: "conversation", filename: null, pageNumber: null } }],
            unclear: [],
            missing: ["Hosting region"],
            checklist: [
                { id: "chk-r1", title: "Confirm authentication method", description: "Clarify email vs SSO", category: "pending_decision", priority: "high", status: "pending", sourceRequirementId: null, reason: "Blocks auth" },
                { id: "chk-r2", title: "Define hosting region", description: "Choose deployment region", category: "missing_requirement", priority: "high", status: "pending", sourceRequirementId: null, reason: "Compliance requirement" }
            ],
            questions: ["Which hosting region is required?"]
        });
    };
    groqProvider.isConfigured = () => false;
    astraProvider.isConfigured = () => false;
    grokProvider.isConfigured = () => false;

    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const extractCookie = (res) => {
        const list = res.headers.getSetCookie();
        const found = list.find((c) => c.startsWith("briefready_token="));
        return found ? found.split(";")[0] : "";
    };

    try {
        // Register & login User A + User B
        const registerAndGetCookie = async (name, email) => {
            const r1 = await fetch(`${baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, email, phone: "+15551112222", password: "Password123!" })
            });
            const d1 = await r1.json();
            const otp = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];
            const r2 = await fetch(`${baseUrl}/api/auth/verify-registration-otp`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ challengeId: d1.data.challengeId, email, otp })
            });
            return extractCookie(r2);
        };

        const cookieA = await registerAndGetCookie("User A", "usera.chk@example.com");
        const cookieB = await registerAndGetCookie("User B", "userb.chk@example.com");

        // 1. Generate initial analysis with 3 tasks
        const form = new FormData();
        form.append("conversation", "Users log in with email.");
        const resA = await fetch(`${baseUrl}/api/analyse`, {
            method: "POST",
            headers: { Cookie: cookieA },
            body: form
        });
        assert.equal(resA.status, 200);
        const created = await resA.json();
        assert.equal(created.checklist.length, 3);
        assert.deepEqual(created.checklistProgress, { total: 3, completed: 0, inProgress: 0, pending: 3, completionPercentage: 0 });

        // 2. Status changes: completed, in_progress, back to pending, plus edit title/description/priority
        const upd1 = await fetch(`${baseUrl}/api/history/${created.analysisId}/checklist/chk-1`, {
            method: "PATCH",
            headers: { Cookie: cookieA, "Content-Type": "application/json" },
            body: JSON.stringify({ status: "completed", title: "Confirm auth method (Updated)", description: "Email + OTP", priority: "high" })
        });
        assert.equal(upd1.status, 200);
        const upd1Data = await upd1.json();
        assert.deepEqual(upd1Data.item.analysis.checklistProgress, { total: 3, completed: 1, inProgress: 0, pending: 2, completionPercentage: 33 });

        const upd2 = await fetch(`${baseUrl}/api/history/${created.analysisId}/checklist/chk-2`, {
            method: "PATCH",
            headers: { Cookie: cookieA, "Content-Type": "application/json" },
            body: JSON.stringify({ status: "in_progress", priority: "high" })
        });
        assert.equal(upd2.status, 200);
        assert.deepEqual((await upd2.json()).item.analysis.checklistProgress, { total: 3, completed: 1, inProgress: 1, pending: 1, completionPercentage: 33 });

        // 3. Manual task addition + duplicate prevention (409)
        const addRes = await fetch(`${baseUrl}/api/history/${created.analysisId}/checklist`, {
            method: "POST",
            headers: { Cookie: cookieA, "Content-Type": "application/json" },
            body: JSON.stringify({ title: "Setup accessibility review", description: "Check WCAG focus order", category: "deliverable", priority: "low" })
        });
        assert.equal(addRes.status, 201);
        const added = await addRes.json();
        assert.equal(added.checklistItem.isManual, true);
        assert.equal(added.item.analysis.checklist.length, 4);

        const dupAddRes = await fetch(`${baseUrl}/api/history/${created.analysisId}/checklist`, {
            method: "POST",
            headers: { Cookie: cookieA, "Content-Type": "application/json" },
            body: JSON.stringify({ title: "setup accessibility review.", category: "deliverable", priority: "low" })
        });
        assert.equal(dupAddRes.status, 409);

        // 4. Editing the brief (PATCH /api/history/:id) does NOT duplicate checklist tasks
        const briefPatch = await fetch(`${baseUrl}/api/history/${created.analysisId}`, {
            method: "PATCH",
            headers: { Cookie: cookieA, "Content-Type": "application/json" },
            body: JSON.stringify({ projectTitle: "Renamed Checklist App" })
        });
        assert.equal(briefPatch.status, 200);
        const briefPatched = await briefPatch.json();
        assert.equal(briefPatched.item.analysis.checklist.length, 4);

        // 5. User B cannot read, add, update, or delete User A's checklist (404 isolation)
        const bAdd = await fetch(`${baseUrl}/api/history/${created.analysisId}/checklist`, {
            method: "POST",
            headers: { Cookie: cookieB, "Content-Type": "application/json" },
            body: JSON.stringify({ title: "Intruder task" })
        });
        assert.equal(bAdd.status, 404);
        const bUpd = await fetch(`${baseUrl}/api/history/${created.analysisId}/checklist/chk-1`, {
            method: "PATCH",
            headers: { Cookie: cookieB, "Content-Type": "application/json" },
            body: JSON.stringify({ status: "pending" })
        });
        assert.equal(bUpd.status, 404);
        const bDel = await fetch(`${baseUrl}/api/history/${created.analysisId}/checklist/chk-1`, {
            method: "DELETE",
            headers: { Cookie: cookieB }
        });
        assert.equal(bDel.status, 404);

        // 6. Logout and fresh Login persistence check
        await fetch(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { Cookie: cookieA } });
        const login1 = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "usera.chk@example.com", password: "Password123!" })
        });
        const login1Data = await login1.json();
        const loginOtp = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];
        const login2 = await fetch(`${baseUrl}/api/auth/verify-login-otp`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challengeId: login1Data.data.challengeId, email: "usera.chk@example.com", otp: loginOtp })
        });
        const freshCookieA = extractCookie(login2);

        const reloadedHistory = await fetch(`${baseUrl}/api/history/${created.analysisId}`, {
            headers: { Cookie: freshCookieA }
        });
        assert.equal(reloadedHistory.status, 200);
        const reloadedData = await reloadedHistory.json();
        assert.equal(reloadedData.item.analysis.checklist.length, 4);
        assert.equal(reloadedData.item.analysis.checklist.find((t) => t.id === "chk-1").status, "completed");

        const reloadedChat = await fetch(`${baseUrl}/api/chats/${created.conversationId}`, {
            headers: { Cookie: freshCookieA }
        });
        const chatPayload = JSON.parse((await reloadedChat.json()).messages[1].content);
        assert.equal(chatPayload.checklist.length, 4);

        // 7. Re-analyze inside same conversation -> preserves completed/in_progress/manual tasks + marks newly generated task
        const reForm = new FormData();
        reForm.append("conversation", "Users log in with email. Also specify hosting region.");
        reForm.append("conversationId", created.conversationId);
        const reRes = await fetch(`${baseUrl}/api/analyse`, {
            method: "POST",
            headers: { Cookie: freshCookieA },
            body: reForm
        });
        assert.equal(reRes.status, 200);
        const reData = await reRes.json();
        assert.ok(reData.checklist.some((t) => t.id === "chk-1" && t.status === "completed" && t.isNew === false));
        assert.ok(reData.checklist.some((t) => t.title === "Setup accessibility review" && t.isManual === true && t.isNew === false));
        assert.ok(reData.checklist.some((t) => t.title === "Define hosting region" && t.isNew === true));

        // 8. Delete all tasks in an analysis -> stays empty (0 tasks, 0%), never auto-re-derives
        for (const item of reloadedData.item.analysis.checklist) {
            const delRes = await fetch(`${baseUrl}/api/history/${created.analysisId}/checklist/${item.id}`, {
                method: "DELETE",
                headers: { Cookie: freshCookieA }
            });
            assert.equal(delRes.status, 200);
        }
        const emptyAfterDelete = await (await fetch(`${baseUrl}/api/history/${created.analysisId}`, {
            headers: { Cookie: freshCookieA }
        })).json();
        assert.equal(emptyAfterDelete.item.analysis.checklist.length, 0);
        assert.deepEqual(emptyAfterDelete.item.analysis.checklistProgress, {
            total: 0, completed: 0, inProgress: 0, pending: 0, completionPercentage: 0
        });
    } finally {
        supabaseConfig.supabaseAdmin.auth.admin.createUser = origCreateUser;
        supabaseConfig.supabaseAdmin.auth.admin.updateUserById = origUpdateUser;
        supabaseConfig.supabaseAdmin.auth.admin.getUserById = origGetUserById;
        supabaseConfig.supabaseAdmin.auth.admin.listUsers = origListUsers;
        supabaseConfig.supabaseAdmin.from = origAdminFrom;
        supabaseConfig.supabaseAdmin.auth.admin.signOut = origSignOut;
        supabaseConfig.supabase.auth.signInWithPassword = origSignIn;
        supabaseConfig.supabase.auth.getUser = origGetUser;
        chatService.getConversationWithMessages = origGetChat;
        chatService.saveChatExchange = origSaveExchange;
        chatService.syncEditedBriefToConversation = origSyncEdited;
        geminiProvider.isConfigured = origGeminiCfg;
        geminiProvider.generate = origGeminiGen;
        groqProvider.isConfigured = origGroqCfg;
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
    }
});
