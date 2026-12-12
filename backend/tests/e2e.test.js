const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const pdfParse = require("pdf-parse");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-e2e-otp.db");
process.env.TMP_UPLOAD_DIR = path.resolve(__dirname, "../data/tmp-e2e-uploads");
process.env.SMTP_HOST = "smtp.gmail.com";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "sender@example.com";
process.env.SMTP_PASSWORD = "app-password";
process.env.SENDER_EMAIL = "sender@example.com";
process.env.SENDER_NAME = "BriefReady";

const db = require("../src/config/database");
const app = require("../src/app");
const supabaseConfig = require("../src/config/supabase");
const otpService = require("../src/services/otpService");
const emailService = require("../src/services/emailService");
const chatService = require("../src/services/chatService");
const groqProvider = require("../src/ai/providers/groqProvider");
const geminiProvider = require("../src/ai/providers/geminiProvider");
const astraProvider = require("../src/ai/providers/astraProvider");
const grokProvider = require("../src/ai/providers/grokProvider");
const imageProcessor = require("../src/services/imageProcessor");
const { TMP_UPLOAD_DIR } = require("../src/middleware/upload.middleware");

let server;
let baseUrl;
const sentEmails = [];

const mockUsers = new Map();
const mockChats = new Map();
let mockChatMessages = [];

const origCreateUser = supabaseConfig.supabaseAdmin.auth.admin.createUser;
const origUpdateUser = supabaseConfig.supabaseAdmin.auth.admin.updateUserById;
const origGetUserById = supabaseConfig.supabaseAdmin.auth.admin.getUserById;
const origListUsers = supabaseConfig.supabaseAdmin.auth.admin.listUsers;
const origDeleteUser = supabaseConfig.supabaseAdmin.auth.admin.deleteUser;
const origAdminFrom = supabaseConfig.supabaseAdmin.from;
const origSignIn = supabaseConfig.supabase.auth.signInWithPassword;
const origGetUser = supabaseConfig.supabase.auth.getUser;
const origSignOut = supabaseConfig.supabaseAdmin.auth.admin.signOut;
const origListChats = chatService.listConversations;
const origCreateChat = chatService.createConversation;
const origGetChat = chatService.getConversationWithMessages;
const origRenameChat = chatService.renameConversation;
const origDeleteChat = chatService.deleteConversation;
const origSaveExchange = chatService.saveChatExchange;
const origGroqCfg = groqProvider.isConfigured;
const origGroqGen = groqProvider.generate;
const origGeminiCfg = geminiProvider.isConfigured;
const origAstraCfg = astraProvider.isConfigured;
const origGrokCfg = grokProvider.isConfigured;

function countTmpFiles() {
    if (!fs.existsSync(TMP_UPLOAD_DIR)) return 0;
    return fs.readdirSync(TMP_UPLOAD_DIR).length;
}

/** Build a valid minimal uncompressed OOXML .docx buffer readable by mammoth */
function buildMinimalDocxBuffer(textContent) {
    const escaped = String(textContent)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    const files = [
        {
            name: "[Content_Types].xml",
            data: Buffer.from(
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
                '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
                '<Default Extension="xml" ContentType="application/xml"/>' +
                '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
                "</Types>",
                "utf8"
            )
        },
        {
            name: "_rels/.rels",
            data: Buffer.from(
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
                "</Relationships>",
                "utf8"
            )
        },
        {
            name: "word/document.xml",
            data: Buffer.from(
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
                `<w:body><w:p><w:r><w:t>${escaped}</w:t></w:r></w:p></w:body></w:document>`,
                "utf8"
            )
        }
    ];

    // Standard CRC-32 table
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
    }
    const crc32 = (buf) => {
        let c = 0xffffffff;
        for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };

    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
        const nameBuf = Buffer.from(file.name, "utf8");
        const crc = crc32(file.data);
        const size = file.data.length;

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(size, 18);
        local.writeUInt32LE(size, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        localParts.push(local, nameBuf, file.data);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(0, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(size, 20);
        central.writeUInt32LE(size, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);
        centralParts.push(central, nameBuf);

        offset += 30 + nameBuf.length + size;
    }

    const centralBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralBuf, eocd]);
}

/** Build a valid baseline SOF0 JPEG header + EOI buffer (> 24 bytes) */
function buildMinimalJpegBuffer() {
    return Buffer.from([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
        0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00,
        0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
        0xff, 0xd9
    ]);
}

function buildMinimalPngBuffer() {
    return Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
        0xde, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
        0x44, 0xae, 0x42, 0x60, 0x82
    ]);
}

function extractCookieValue(setCookieHeaders, name) {
    const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders].filter(Boolean);
    for (const entry of list) {
        if (entry.startsWith(`${name}=`)) {
            return entry.split(";")[0];
        }
    }
    return "";
}

test.before(async () => {
    emailService.setTransporterForTesting({
        verify: async () => true,
        sendMail: async (mail) => {
            sentEmails.push(mail);
            return { messageId: `e2e-mail-${sentEmails.length}` };
        }
    });

    supabaseConfig.supabaseAdmin.auth.admin.createUser = async ({ email, password, email_confirm, user_metadata }) => {
        const id = `e2e-user-${mockUsers.size + 1}`;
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
        const existing = mockUsers.get(id);
        if (!existing) return { data: null, error: { message: "Not found" } };
        if (attrs.password) existing.password = attrs.password;
        if (attrs.email_confirm === true) existing.email_confirmed_at = new Date().toISOString();
        if (attrs.user_metadata) existing.user_metadata = { ...existing.user_metadata, ...attrs.user_metadata };
        return { data: { user: existing }, error: null };
    };

    supabaseConfig.supabaseAdmin.auth.admin.getUserById = async (id) => {
        const u = mockUsers.get(id);
        return u ? { data: { user: u }, error: null } : { data: null, error: { message: "Not found" } };
    };

    supabaseConfig.supabaseAdmin.auth.admin.listUsers = async () => ({
        data: { users: Array.from(mockUsers.values()) },
        error: null
    });

    supabaseConfig.supabaseAdmin.auth.admin.deleteUser = async (id) => {
        mockUsers.delete(id);
        return { data: {}, error: null };
    };

    supabaseConfig.supabaseAdmin.auth.admin.signOut = async () => ({ error: null });

    supabaseConfig.supabaseAdmin.from = () => ({
        upsert: async () => ({ error: null }),
        select: () => ({ limit: async () => ({ data: [{ id: "1" }], error: null }) }),
        delete: () => ({ eq: async () => ({ error: null }) })
    });

    supabaseConfig.supabase.auth.signInWithPassword = async ({ email, password }) => {
        const user = Array.from(mockUsers.values()).find((u) => u.email === email);
        if (!user || user.password !== password || !user.email_confirmed_at) {
            return { data: { user: null, session: null }, error: { message: "Invalid credentials" } };
        }
        return {
            data: { user, session: { access_token: `tok-${user.id}`, refresh_token: `ref-${user.id}`, expires_in: 3600 } },
            error: null
        };
    };

    supabaseConfig.supabase.auth.getUser = async (token) => {
        const id = String(token || "").replace("tok-", "");
        const user = mockUsers.get(id);
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "Expired or invalid token" } };
    };

    const userIdFromToken = (t) => String(t || "").replace("tok-", "");

    chatService.listConversations = async ({ accessToken }) => {
        const uid = userIdFromToken(accessToken);
        return Array.from(mockChats.values()).filter((c) => c.user_id === uid);
    };

    chatService.createConversation = async ({ accessToken, userId, title }) => {
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const conv = { id, user_id: userId || userIdFromToken(accessToken), title, created_at: now, updated_at: now };
        mockChats.set(id, conv);
        return conv;
    };

    chatService.getConversationWithMessages = async ({ accessToken, conversationId }) => {
        const uid = userIdFromToken(accessToken);
        const conv = mockChats.get(conversationId);
        if (!conv || conv.user_id !== uid) return null;
        return {
            conversation: conv,
            messages: mockChatMessages.filter((m) => m.conversation_id === conversationId)
        };
    };

    chatService.renameConversation = async ({ accessToken, conversationId, title }) => {
        const uid = userIdFromToken(accessToken);
        const conv = mockChats.get(conversationId);
        if (!conv || conv.user_id !== uid) return null;
        conv.title = title;
        conv.updated_at = new Date().toISOString();
        return conv;
    };

    chatService.deleteConversation = async ({ accessToken, conversationId }) => {
        const uid = userIdFromToken(accessToken);
        const conv = mockChats.get(conversationId);
        if (!conv || conv.user_id !== uid) return false;
        mockChats.delete(conversationId);
        mockChatMessages = mockChatMessages.filter((m) => m.conversation_id !== conversationId);
        return true;
    };

    chatService.saveChatExchange = async ({ accessToken, userId, conversationId, titleSeed, userMessageText, assistantPayload }) => {
        const uid = userId || userIdFromToken(accessToken);
        let conv = conversationId ? mockChats.get(conversationId) : null;
        if (!conv) {
            const id = crypto.randomUUID();
            const now = new Date().toISOString();
            conv = { id, user_id: uid, title: chatService.generateConversationTitle(titleSeed), created_at: now, updated_at: now };
            mockChats.set(id, conv);
        }
        const now = new Date().toISOString();
        const userMsg = { id: crypto.randomUUID(), conversation_id: conv.id, role: "user", content: userMessageText, created_at: now };
        const assistantMsg = { id: crypto.randomUUID(), conversation_id: conv.id, role: "assistant", content: JSON.stringify(assistantPayload), created_at: now };
        mockChatMessages.push(userMsg, assistantMsg);
        return { conversation: conv, messages: [userMsg, assistantMsg] };
    };

    geminiProvider.isConfigured = () => false;
    astraProvider.isConfigured = () => false;
    grokProvider.isConfigured = () => false;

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
    supabaseConfig.supabaseAdmin.from = origAdminFrom;
    supabaseConfig.supabase.auth.signInWithPassword = origSignIn;
    supabaseConfig.supabase.auth.getUser = origGetUser;
    supabaseConfig.supabaseAdmin.auth.admin.signOut = origSignOut;
    chatService.listConversations = origListChats;
    chatService.createConversation = origCreateChat;
    chatService.getConversationWithMessages = origGetChat;
    chatService.renameConversation = origRenameChat;
    chatService.deleteConversation = origDeleteChat;
    chatService.saveChatExchange = origSaveExchange;
    groqProvider.isConfigured = origGroqCfg;
    groqProvider.generate = origGroqGen;
    geminiProvider.isConfigured = origGeminiCfg;
    astraProvider.isConfigured = origAstraCfg;
    grokProvider.isConfigured = origGrokCfg;
    emailService.setTransporterForTesting(null);
    imageProcessor.setOcrRunnerForTesting(null);

    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    try { db.close(); } catch (_err) {}
    try { fs.rmSync(process.env.TMP_UPLOAD_DIR, { recursive: true, force: true }); } catch (_err) {}
    for (const suffix of ["", "-shm", "-wal"]) {
        const file = `${process.env.DATABASE_URL}${suffix}`;
        if (fs.existsSync(file)) {
            try { fs.unlinkSync(file); } catch (_err) {}
        }
    }
});

test("E2E Category A & G: Full OTP registration -> login -> PDF/DOCX/TXT/JPG/PNG analysis -> PDF export -> refresh -> isolation -> logout", async () => {
    const { jsPDF } = await import("jspdf");
    const {
        normalizeBriefReview,
        exportBriefPDF
    } = await import("../../frontend/js/services/brief-report-export.js");

    // 1. Invalid registration input rejected
    const badReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "A", email: "not-an-email", phone: "", password: "123" })
    });
    assert.equal(badReg.status, 400);

    // 2. Valid registration for User A -> receives OTP email (two-step OTP architecture)
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            name: "Alice Judge",
            email: "alice.e2e@example.com",
            phone: "+15551112222",
            password: "Password123!"
        })
    });
    assert.equal(regA.status, 201);
    const regAData = await regA.json();
    assert.equal(regAData.requiresOtp, true);
    const otpA = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];

    // 3. Verify registration OTP -> issues HttpOnly cookie
    const verifyA = await fetch(`${baseUrl}/api/auth/verify-registration-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: regAData.data.challengeId, email: "alice.e2e@example.com", otp: otpA })
    });
    assert.equal(verifyA.status, 200);

    // 4. Explicit login -> Login OTP -> authenticated session cookie
    const login1 = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice.e2e@example.com", password: "Password123!" })
    });
    assert.equal(login1.status, 200);
    const login1Data = await login1.json();
    const loginOtpA = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];

    const login2 = await fetch(`${baseUrl}/api/auth/verify-login-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: login1Data.data.challengeId, email: "alice.e2e@example.com", otp: loginOtpA })
    });
    assert.equal(login2.status, 200);
    const cookieA = extractCookieValue(login2.headers.getSetCookie(), "briefready_token");
    assert.ok(cookieA.startsWith("briefready_token="));

    // 5. Build real PDF (via jsPDF), DOCX (via OOXML ZIP), TXT, JPG, PNG attachments and submit to /api/analyse
    const pdfDoc = new jsPDF();
    pdfDoc.text("Budget limit: maximum $15,000 USD for Phase 1 launch.", 20, 20);
    const realPdfBuf = Buffer.from(pdfDoc.output("arraybuffer"));
    const realDocxBuf = buildMinimalDocxBuffer("Staff roles: Receptionist and Clinic Manager.");
    const realJpgBuf = buildMinimalJpegBuffer();
    const realPngBuf = buildMinimalPngBuffer();

    let lastPromptSent = "";
    imageProcessor.setOcrRunnerForTesting(async (_path, _opts) => "Appointment Calendar Screen");
    groqProvider.isConfigured = () => true;
    groqProvider.generate = async ({ userPrompt }) => {
        lastPromptSent = userPrompt;
        return JSON.stringify({
            projectTitle: "Clinic Intake E2E Portal",
            brief: {
                overview: "Online clinic booking portal with budget and staff roles.",
                objective: "Launch Phase 1 within budget using role-based staff views."
            },
            confirmed: [
                {
                    text: "Patients must book slots via email confirmation.",
                    quote: "Patients must book slots via email confirmation."
                },
                {
                    text: "Fabricated blockchain billing",
                    quote: "Store invoices on Ethereum mainnet."
                }
            ],
            unclear: ["Clarify cancellation fee policy"],
            missing: ["Hosting region"],
            checklist: ["Verify email templates"],
            questions: ["Should reminders send 24h before visits?"]
        });
    };

    const form = new FormData();
    form.append("conversation", "Patients must book slots via email confirmation.");
    form.append("files", new Blob([realPdfBuf], { type: "application/pdf" }), "budget.pdf");
    form.append("files", new Blob([realDocxBuf], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), "roles.docx");
    form.append("files", new Blob(["Clinic opens at 8 AM Monday through Friday."], { type: "text/plain" }), "hours.txt");
    form.append("files", new Blob([realJpgBuf], { type: "image/jpeg" }), "wireframe.jpg");
    form.append("files", new Blob([realPngBuf], { type: "image/png" }), "calendar.png");

    const beforeTmp = countTmpFiles();
    const analyseRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: {
            Cookie: cookieA,
            "X-Idempotency-Key": "e2e-journey-key-1"
        },
        body: form
    });
    assert.equal(analyseRes.status, 200);
    assert.equal(countTmpFiles(), beforeTmp);

    const report = await analyseRes.json();
    assert.equal(report.success, true);
    assert.equal(report.projectTitle, "Clinic Intake E2E Portal");
    // Verify PDF, DOCX, TXT, and image OCR contents all reached the combined AI prompt
    assert.ok(lastPromptSent.includes("maximum $15,000 USD"));
    assert.ok(lastPromptSent.includes("Receptionist and Clinic Manager"));
    assert.ok(lastPromptSent.includes("Clinic opens at 8 AM"));
    assert.ok(lastPromptSent.includes("Appointment Calendar Screen"));
    // Verify exact quote kept & fabricated quote demoted to unclear
    assert.equal(report.confirmed.length, 1);
    assert.equal(report.confirmed[0].evidence.quote, "Patients must book slots via email confirmation.");
    assert.ok(report.unclear.some((u) => /Fabricated blockchain billing/i.test(u)));

    // 6. Export real PDF and inspect output bytes
    const tmpPdfOut = path.join(os.tmpdir(), `e2e-export-${Date.now()}.pdf`);
    try {
        const normalized = normalizeBriefReview(report);
        exportBriefPDF(normalized, tmpPdfOut);
        const exported = await pdfParse(fs.readFileSync(tmpPdfOut));
        assert.ok(exported.text.includes("Clinic Intake E2E Portal"));
        assert.ok(exported.text.includes("Patients must book slots via email confirmation."));
    } finally {
        if (fs.existsSync(tmpPdfOut)) fs.unlinkSync(tmpPdfOut);
    }

    // 7. Refresh simulation: session, history, and open conversation reload cleanly without duplicates
    const meRefresh = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookieA } });
    assert.equal(meRefresh.status, 200);

    const historyList = await fetch(`${baseUrl}/api/history`, { headers: { Cookie: cookieA } });
    assert.equal(historyList.status, 200);
    assert.equal((await historyList.json()).items.length, 1);

    const convOpen = await fetch(`${baseUrl}/api/chats/${report.conversationId}`, { headers: { Cookie: cookieA } });
    assert.equal(convOpen.status, 200);
    assert.equal((await convOpen.json()).messages.length, 2);

    // 8. Register + login User B -> prove strict isolation against User A's chat & analysis
    const regB = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            name: "Bob Outsider",
            email: "bob.e2e@example.com",
            phone: "+15553334444",
            password: "Password123!"
        })
    });
    const regBData = await regB.json();
    const otpB = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];
    const verifyB = await fetch(`${baseUrl}/api/auth/verify-registration-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: regBData.data.challengeId, email: "bob.e2e@example.com", otp: otpB })
    });
    const cookieB = extractCookieValue(verifyB.headers.getSetCookie(), "briefready_token");

    const crossHistory = await fetch(`${baseUrl}/api/history/${report.analysisId}`, { headers: { Cookie: cookieB } });
    assert.equal(crossHistory.status, 404);
    const crossChat = await fetch(`${baseUrl}/api/chats/${report.conversationId}`, { headers: { Cookie: cookieB } });
    assert.equal(crossChat.status, 404);

    // 9. Logout clears cookie and blocks protected endpoints; expired token returns 401
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { Cookie: cookieA } });
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get("set-cookie") || "", /Max-Age=0|Expires=/i);

    const expiredRes = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: "briefready_token=expired-invalid" } });
    assert.equal(expiredRes.status, 401);
});

test("E2E Category B: Very short input and long (16,000+ char) client input work cleanly", async () => {
    const userA = Array.from(mockUsers.values()).find((u) => u.email === "alice.e2e@example.com");
    const cookieA = `briefready_token=tok-${userA.id}`;

    // Very short input still produces valid schema response (never crashes)
    groqProvider.isConfigured = () => true;
    groqProvider.generate = async () => JSON.stringify({
        projectTitle: "Unclear Minimal Request",
        brief: { overview: "Client provided only a two-word request.", objective: "Clarify scope before development." },
        confirmed: [],
        unclear: ["'Build app' lacks platform, core features, and users."],
        missing: ["Target platform", "Core workflows"],
        checklist: ["Schedule discovery call"],
        questions: ["What kind of application do you need built?"]
    });

    const shortForm = new FormData();
    shortForm.append("conversation", "Build app");
    const shortRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Cookie: cookieA },
        body: shortForm
    });
    assert.equal(shortRes.status, 200);
    const shortData = await shortRes.json();
    assert.equal(shortData.confirmed.length, 0);
    assert.ok(shortData.missing.length >= 1);

    // Long input (~16,500 chars) accepted without truncation failure or 413 error
    const exactLongClause = "Admin dashboard must export monthly CSV invoices.";
    const longFiller = "The team discussed operational workflows across regions. ".repeat(300);
    const longText = `${longFiller}\n${exactLongClause}`;
    assert.ok(longText.length > 16000);

    groqProvider.generate = async () => JSON.stringify({
        projectTitle: "Enterprise Operations Dashboard",
        brief: { overview: "Multi-region operational reporting platform.", objective: "Automate monthly invoice CSV exports." },
        confirmed: [{ text: "Monthly CSV invoice export for admins.", quote: exactLongClause }],
        unclear: [],
        missing: ["CSV column ordering"],
        checklist: ["Define CSV column spec"],
        questions: ["Which billing timezone closes the monthly window?"]
    });

    const longForm = new FormData();
    longForm.append("conversation", longText);
    const longRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Cookie: cookieA },
        body: longForm
    });
    assert.equal(longRes.status, 200);
    const longData = await longRes.json();
    assert.equal(longData.confirmed.length, 1);
    assert.equal(longData.confirmed[0].evidence.quote, exactLongClause);
});
