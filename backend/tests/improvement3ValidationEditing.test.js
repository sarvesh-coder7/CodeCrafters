const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-improvement3.db");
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
const { parseAndValidateAnalysis } = require("../src/validators/analysis.schema");
const { verifySourceEvidence, detectMaterialRequirementEdit } = require("../src/utils/sourceEvidence");
const { analyzeRequirements } = require("../src/services/requirementAnalyzer");

function basePayload(overrides = {}) {
    return {
        projectTitle: "Valid Project Title",
        brief: {
            overview: "Valid plain-English overview.",
            problemStatement: "Manual intake causes delays.",
            proposedSolution: "Self-service web portal.",
            objectives: ["Automate intake"]
        },
        confirmed: [
            {
                id: "req-1",
                text: "Users must log in with email.",
                evidence: {
                    quote: "Users must log in with email.",
                    sourceType: "conversation",
                    filename: null,
                    pageNumber: null
                }
            }
        ],
        unclear: [],
        missing: [],
        checklist: [
            {
                id: "chk-1",
                title: "Build email login",
                description: "Implement login screen",
                category: "deliverable",
                priority: "high",
                status: "pending",
                sourceRequirementId: "req-1",
                reason: "Primary authentication flow"
            }
        ],
        questions: ["Should users verify email on signup?"],
        ...overrides
    };
}

test("Strict Zod validation rejects empty titles, invalid enums, duplicate IDs, bad source metadata, and malformed structures", () => {
    assert.throws(() => parseAndValidateAnalysis("{not-json"), /malformed JSON/i);

    // Empty mandatory projectTitle (no silent title fabrication!)
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({ projectTitle: "   " })), {
            sourceContext: "Users must log in with email."
        }),
        /projectTitle/i
    );

    // Invalid priority (no silent coercion to medium)
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            checklist: [{ id: "chk-1", title: "Task", category: "deliverable", priority: "urgent", status: "pending", sourceRequirementId: null, reason: "x" }]
        }))),
        /priority|invalid enum/i
    );

    // Invalid checklist status (no silent coercion to pending)
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            checklist: [{ id: "chk-1", title: "Task", category: "deliverable", priority: "high", status: "done_now", sourceRequirementId: null, reason: "x" }]
        }))),
        /status|invalid enum/i
    );

    // Duplicate checklist IDs
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            checklist: [
                { id: "chk-dup", title: "Task 1", category: "deliverable", priority: "high", status: "pending", sourceRequirementId: null, reason: "x" },
                { id: "chk-dup", title: "Task 2", category: "deliverable", priority: "medium", status: "pending", sourceRequirementId: null, reason: "y" }
            ]
        }))),
        /duplicate checklist ID/i
    );

    // Duplicate confirmed IDs
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            confirmed: [
                { id: "req-dup", text: "Req 1", evidence: { quote: "Users must log in with email.", sourceType: "conversation", filename: null, pageNumber: null } },
                { id: "req-dup", text: "Req 2", evidence: { quote: "Users must log in with email.", sourceType: "conversation", filename: null, pageNumber: null } }
            ]
        }))),
        /duplicate confirmed requirement ID/i
    );

    // Unknown sourceRequirementId
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            checklist: [{ id: "chk-1", title: "Task", category: "deliverable", priority: "high", status: "pending", sourceRequirementId: "req-missing", reason: "x" }]
        }))),
        /unknown sourceRequirementId/i
    );

    // Incorrect source metadata: conversation with filename or document without filename or negative pageNumber
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            confirmed: [{ id: "req-1", text: "Req 1", evidence: { quote: "Users must log in with email.", sourceType: "conversation", filename: "notes.txt", pageNumber: null } }]
        }))),
        /conversation evidence cannot specify a filename/i
    );
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            confirmed: [{ id: "req-1", text: "Req 1", evidence: { quote: "Users must log in with email.", sourceType: "document", filename: null, pageNumber: 1 } }]
        }))),
        /document evidence must include a non-empty filename/i
    );
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            confirmed: [{ id: "req-1", text: "Req 1", evidence: { quote: "Users must log in with email.", sourceType: "document", filename: "spec.pdf", pageNumber: -2 } }]
        }))),
        /pageNumber/i
    );
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            confirmed: [{ id: "req-1", text: "Req 1", evidence: { quote: "Users must log in with email.", sourceType: "slack_channel", filename: null, pageNumber: null } }]
        }))),
        /sourceType|invalid enum/i
    );

    // Unexpected data structures (numeric objective items)
    assert.throws(
        () => parseAndValidateAnalysis(JSON.stringify(basePayload({
            brief: { overview: "Ok", objectives: [12345] }
        }))),
        /schema validation/i
    );
});

test("Document-specific verification rejects quotes from unrelated conversation and distinguishes image OCR evidence", async () => {
    const combined = [
        "[SOURCE: conversation]\nUsers must pay via credit card online.",
        "[SOURCE: document | Filename: scope.pdf | Page: 1]\nAdmins can export weekly reports.",
        "[SOURCE: image | Filename: login-screen.png]\nExtracted OCR Text:\nSign in with SSO button"
    ].join("\n\n---\n\n");

    // Claiming conversation-only quote came from scope.pdf MUST FAIL verification
    const docMismatch = verifySourceEvidence({
        confirmed: [
            {
                id: "req-1",
                text: "Credit card payment",
                evidence: {
                    quote: "Users must pay via credit card online.",
                    sourceType: "document",
                    filename: "scope.pdf",
                    pageNumber: 1
                }
            },
            {
                id: "req-2",
                text: "Weekly report export",
                evidence: {
                    quote: "Admins can export weekly reports.",
                    sourceType: "document",
                    filename: "scope.pdf",
                    pageNumber: 1
                }
            },
            {
                id: "req-3",
                text: "SSO sign-in button",
                evidence: {
                    quote: "Sign in with SSO button",
                    sourceType: "image",
                    filename: "login-screen.png",
                    pageNumber: null
                }
            }
        ],
        unclear: [],
        missing: []
    }, combined);

    assert.equal(docMismatch.confirmed.length, 2);
    assert.equal(docMismatch.confirmed[0].id, "req-2");
    assert.equal(docMismatch.confirmed[1].evidence.evidenceKind, "ocr_text");
    assert.equal(docMismatch.unclear.length, 1);
    assert.match(docMismatch.unclear[0], /Credit card payment/i);
    assert.match(docMismatch.unclear[0], /scope\.pdf/i);

    // Material requirement edit detection
    assert.equal(detectMaterialRequirementEdit("Users must log in with email.", "Users must log in with email!"), false);
    assert.equal(detectMaterialRequirementEdit("Users must log in with email.", "Users must NOT log in with email or SMS."), true);
    assert.equal(detectMaterialRequirementEdit("Users must log in with email.", "Admins must export monthly billing PDFs."), true);
});

test("Integration: Editable requirements, preserved original quote/snapshot, re-verification flags, persistence & isolation", async () => {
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
            return { messageId: `imp3-mail-${sentEmails.length}` };
        }
    });

    supabaseConfig.supabaseAdmin.auth.admin.createUser = async ({ email, password, email_confirm, user_metadata }) => {
        const id = `imp3-user-${mockUsers.size + 1}`;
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
        const c = { id: conversationId || crypto.randomUUID(), user_id: uid, title: titleSeed || "Chat", created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
        mockChats.set(c.id, c);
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

    geminiProvider.isConfigured = () => true;
    geminiProvider.generate = async () => JSON.stringify(basePayload({
        projectTitle: "Original AI Storefront",
        confirmed: [{
            id: "req-1",
            text: "Customers must log in using their email.",
            evidence: {
                quote: "Customers must log in using their email.",
                sourceType: "conversation",
                filename: null,
                pageNumber: null
            }
        }]
    }));
    groqProvider.isConfigured = () => false;
    astraProvider.isConfigured = () => false;
    grokProvider.isConfigured = () => false;

    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const extractCookie = (res) => (res.headers.getSetCookie().find((c) => c.startsWith("briefready_token=")) || "").split(";")[0];

    try {
        const registerUser = async (name, email) => {
            const r1 = await fetch(`${baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name, email, phone: "+15552223333", password: "Password123!" })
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

        const cookieA = await registerUser("Owner A", "ownera.imp3@example.com");
        const cookieB = await registerUser("Other B", "otherb.imp3@example.com");

        const form = new FormData();
        form.append("conversation", "Customers must log in using their email.");
        const resA = await fetch(`${baseUrl}/api/analyse`, { method: "POST", headers: { Cookie: cookieA }, body: form });
        assert.equal(resA.status, 200);
        const created = await resA.json();

        // 1. Edit project brief and verify originalSnapshot remains untouched
        const briefEdit = await fetch(`${baseUrl}/api/history/${created.analysisId}`, {
            method: "PATCH",
            headers: { Cookie: cookieA, "Content-Type": "application/json" },
            body: JSON.stringify({ projectTitle: "User Edited Storefront", brief: { scope: "Updated phase 1 scope" } })
        });
        assert.equal(briefEdit.status, 200);
        const briefEditedData = await briefEdit.json();
        assert.equal(briefEditedData.item.analysis.briefEdited, true);
        assert.equal(briefEditedData.item.analysis.originalSnapshot.projectTitle, "Original AI Storefront");

        // 2. Materially edit confirmed requirement -> preserves exact quote, keeps originalText, marks needsReverification
        const reqPatch = await fetch(`${baseUrl}/api/history/${created.analysisId}/requirements/req-1`, {
            method: "PATCH",
            headers: { Cookie: cookieA, "Content-Type": "application/json" },
            body: JSON.stringify({ text: "Customers must log in with biometric FaceID and hardware tokens." })
        });
        assert.equal(reqPatch.status, 200);
        const reqPatched = await reqPatch.json();
        assert.equal(reqPatched.requirementItem.userEdited, true);
        assert.equal(reqPatched.requirementItem.needsReverification, true);
        assert.equal(reqPatched.requirementItem.verificationStatus, "needs_reverification");
        assert.equal(reqPatched.requirementItem.originalText, "Customers must log in using their email.");
        assert.equal(reqPatched.requirementItem.evidence.quote, "Customers must log in using their email.");

        // 3. Add manual requirement -> marked unverified (never fake verified badge!)
        const reqAdd = await fetch(`${baseUrl}/api/history/${created.analysisId}/requirements`, {
            method: "POST",
            headers: { Cookie: cookieA, "Content-Type": "application/json" },
            body: JSON.stringify({ text: "Support gift cards at checkout", quote: "Client verbally mentioned gift cards" })
        });
        assert.equal(reqAdd.status, 201);
        const reqAdded = await reqAdd.json();
        assert.equal(reqAdded.requirementItem.isManual, true);
        assert.equal(reqAdded.requirementItem.verificationStatus, "unverified");
        assert.equal(reqAdded.requirementItem.needsReverification, true);

        // 4. User B isolation on requirement add/update/delete
        const bReqAdd = await fetch(`${baseUrl}/api/history/${created.analysisId}/requirements`, {
            method: "POST",
            headers: { Cookie: cookieB, "Content-Type": "application/json" },
            body: JSON.stringify({ text: "Unauthorized req" })
        });
        assert.equal(bReqAdd.status, 404);
        const bReqDel = await fetch(`${baseUrl}/api/history/${created.analysisId}/requirements/req-1`, {
            method: "DELETE",
            headers: { Cookie: cookieB }
        });
        assert.equal(bReqDel.status, 404);

        // 5. Delete manual requirement and verify originalSnapshot still holds original AI confirmed item after logout/login
        const reqDel = await fetch(`${baseUrl}/api/history/${created.analysisId}/requirements/${reqAdded.requirementItem.id}`, {
            method: "DELETE",
            headers: { Cookie: cookieA }
        });
        assert.equal(reqDel.status, 200);

        await fetch(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { Cookie: cookieA } });
        const l1 = await (await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "ownera.imp3@example.com", password: "Password123!" })
        })).json();
        const loginOtp = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];
        const l2 = await fetch(`${baseUrl}/api/auth/verify-login-otp`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challengeId: l1.data.challengeId, email: "ownera.imp3@example.com", otp: loginOtp })
        });
        const freshCookie = extractCookie(l2);

        const restored = await (await fetch(`${baseUrl}/api/history/${created.analysisId}`, {
            headers: { Cookie: freshCookie }
        })).json();
        assert.equal(restored.item.projectTitle, "User Edited Storefront");
        assert.equal(restored.item.analysis.confirmed.length, 1);
        assert.equal(restored.item.analysis.confirmed[0].needsReverification, true);
        assert.equal(restored.item.analysis.confirmed[0].evidence.quote, "Customers must log in using their email.");
        assert.equal(restored.item.analysis.originalSnapshot.confirmed[0].text, "Customers must log in using their email.");
        assert.deepEqual(restored.item.analysis.questions, ["Should users verify email on signup?"]);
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

test("Frontend clipboard fallback works when navigator.clipboard is unavailable and renders copy buttons for each question", async () => {
    const {
        copyTextWithFallback,
        normalizeBriefReview,
        renderRequirementReview
    } = await import("../../frontend/js/services/brief-report-export.js");

    let copiedText = "";
    const origNav = globalThis.navigator;
    const origDoc = globalThis.document;
    const origHtmlEl = globalThis.HTMLElement;

    class FakeEl {
        constructor(tag) {
            this.tagName = String(tag || "div").toUpperCase();
            this.className = "";
            this.textContent = "";
            this.children = [];
            this.listeners = {};
            this.dataset = {};
            this.style = {};
            this.value = "";
        }
        appendChild(c) { this.children.push(c); return c; }
        removeChild(c) { this.children = this.children.filter((x) => x !== c); }
        replaceChildren(...n) { this.children = n; }
        addEventListener(t, fn) { this.listeners[t] = fn; }
        setAttribute() {}
        focus() {}
        select() { copiedText = this.value; }
        findByClass(cls) {
            const out = [];
            if ((this.className || "").split(/\s+/).includes(cls)) out.push(this);
            for (const c of this.children) out.push(...c.findByClass(cls));
            return out;
        }
    }

    const bodyEl = new FakeEl("body");
    try {
        globalThis.HTMLElement = FakeEl;
        globalThis.navigator = {}; // No navigator.clipboard!
        globalThis.document = {
            body: bodyEl,
            createElement: (tag) => new FakeEl(tag),
            execCommand: (cmd) => cmd === "copy"
        };

        await copyTextWithFallback("Fallback question text?");
        assert.equal(copiedText, "Fallback question text?");

        const host = new FakeEl("div");
        const review = normalizeBriefReview({
            projectTitle: "Question Copy Check",
            brief: { overview: "Test overview" },
            confirmed: [],
            questions: ["First question?", "Second question?"]
        });
        renderRequirementReview(host, review);
        const singleCopyButtons = host.findByClass("brief-copy-question-btn");
        assert.equal(singleCopyButtons.length, 2);

        await singleCopyButtons[1].listeners.click();
        assert.equal(copiedText, "Second question?");
        assert.equal(singleCopyButtons[1].textContent, "Copied!");
    } finally {
        globalThis.navigator = origNav;
        globalThis.document = origDoc;
        globalThis.HTMLElement = origHtmlEl;
    }
});
