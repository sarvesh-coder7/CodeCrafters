import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-report-export-flow.db");

const db = require("../src/config/database");
const app = require("../src/app");
const chatService = require("../src/services/chatService");
const { supabase } = require("../src/config/supabase");
const groqProvider = require("../src/ai/providers/groqProvider");
const geminiProvider = require("../src/ai/providers/geminiProvider");
const pdfParse = require("pdf-parse");

import {
    isRequirementReviewFormat,
    normalizeBriefReview,
    renderRequirementReview,
    formatCopyBriefText,
    formatCopyQuestionsText,
    buildBriefPDFDocument,
    exportBriefPDF
} from "../../frontend/js/services/brief-report-export.js";

function installMinimalDom() {
    class FakeElement {
        constructor(tagName) {
            this.tagName = String(tagName || "div").toUpperCase();
            this.className = "";
            this.textContent = "";
            this.children = [];
            this.listeners = {};
            this.dataset = {};
            this.type = "";
            this.title = "";
        }
        appendChild(child) {
            this.children.push(child);
            return child;
        }
        replaceChildren(...nodes) {
            this.children = nodes;
        }
        addEventListener(type, fn) {
            this.listeners[type] = fn;
        }
        getTextTree() {
            const own = this.textContent || "";
            const childText = this.children.map((c) => c.getTextTree()).filter(Boolean).join(" ");
            return [own, childText].filter(Boolean).join(" ");
        }
        findByClass(cls) {
            const matches = [];
            const classes = (this.className || "").split(/\s+/);
            if (classes.includes(cls)) matches.push(this);
            for (const c of this.children) matches.push(...c.findByClass(cls));
            return matches;
        }
    }

    globalThis.HTMLElement = FakeElement;
    globalThis.document = {
        createElement: (tag) => new FakeElement(tag)
    };
    return FakeElement;
}

const origGetUser = supabase.auth.getUser;
const origSaveExchange = chatService.saveChatExchange;
const origGetWithMsgs = chatService.getConversationWithMessages;
const origGroqGenerate = groqProvider.generate;
const origGroqConfigured = groqProvider.isConfigured;
const origGeminiConfigured = geminiProvider.isConfigured;

const mockChatStore = {
    conversations: new Map(),
    messages: []
};

let server;
let baseUrl;

test.before(async () => {
    supabase.auth.getUser = async (token) => {
        if (token === "tok-flow") {
            return { data: { user: { id: "user-flow-1", email: "flow@example.com", user_metadata: { full_name: "Flow Tester" } } }, error: null };
        }
        return { data: { user: null }, error: { message: "Invalid" } };
    };

    chatService.saveChatExchange = async ({ userId, titleSeed, userMessageText, assistantPayload }) => {
        const id = "22222222-2222-4222-8222-000000000001";
        const now = new Date().toISOString();
        const conv = { id, user_id: userId, title: titleSeed || "Project Review", created_at: now, updated_at: now };
        mockChatStore.conversations.set(id, conv);
        mockChatStore.messages.push(
            { id: "m-1", conversation_id: id, role: "user", content: userMessageText, created_at: now },
            { id: "m-2", conversation_id: id, role: "assistant", content: JSON.stringify(assistantPayload), created_at: now }
        );
        return { conversation: conv, messages: mockChatStore.messages };
    };

    chatService.getConversationWithMessages = async ({ conversationId }) => {
        const conv = mockChatStore.conversations.get(conversationId);
        if (!conv) return null;
        return {
            conversation: conv,
            messages: mockChatStore.messages.filter((m) => m.conversation_id === conversationId)
        };
    };

    geminiProvider.isConfigured = () => false;
    groqProvider.isConfigured = () => true;
    groqProvider.generate = async () => JSON.stringify({
        projectTitle: "Sweet Cravings Bakery Portal",
        brief: {
            overview: "The client wants an online bakery storefront where customers can browse cakes and submit order enquiries.",
            objective: "Replace manual phone enquiries with structured online cake browsing and enquiry submission."
        },
        confirmed: [
            {
                text: "Customers must be able to browse custom cake listings online.",
                quote: "Customers should browse custom cake listings online."
            },
            {
                text: "Automated drone delivery tracking",
                quote: "Customers get live GPS drone tracking for every cake."
            }
        ],
        unclear: [
            "Preferred enquiry notification method (WhatsApp vs email)"
        ],
        missing: [
            "Delivery radius and minimum advance order lead time"
        ],
        checklist: [
            "Confirm scope boundary for custom cake catalog filters",
            "Obtain missing delivery radius details from the bakery owner"
        ],
        questions: [
            "Should customer enquiries be delivered by email, WhatsApp, or both?",
            "What is the maximum delivery radius and minimum lead time for custom orders?"
        ]
    });

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://localhost:${server.address().port}`;
});

test.after(async () => {
    supabase.auth.getUser = origGetUser;
    chatService.saveChatExchange = origSaveExchange;
    chatService.getConversationWithMessages = origGetWithMsgs;
    groqProvider.generate = origGroqGenerate;
    groqProvider.isConfigured = origGroqConfigured;
    geminiProvider.isConfigured = origGeminiConfigured;

    await new Promise((resolve) => server.close(resolve));
    try { db.close(); } catch (_err) {}
    for (const suffix of ["", "-shm", "-wal"]) {
        const file = `${process.env.DATABASE_URL}${suffix}`;
        if (fs.existsSync(file)) {
            try { fs.unlinkSync(file); } catch (_err) {}
        }
    }
});

test("Full flow: generate report -> reload from chat & SQLite history -> render UI -> copy -> inspect real exported PDF", async () => {
    const FakeElement = installMinimalDom();

    // 1. Generate sample report
    const form = new FormData();
    form.append("conversation", "Customers should browse custom cake listings online. Also mention fast enquiry notifications.");

    const analyseRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-flow" },
        body: form
    });
    assert.equal(analyseRes.status, 200);
    const generated = await analyseRes.json();

    assert.equal(generated.success, true);
    assert.equal(generated.projectTitle, "Sweet Cravings Bakery Portal");
    assert.equal(generated.confirmed.length, 1); // fabricated drone quote rejected
    assert.equal(generated.confirmed[0].evidence.quote, "Customers should browse custom cake listings online.");
    assert.ok(generated.unclear.some((u) => /Automated drone delivery tracking/i.test(u) && /Unverified/i.test(u)));
    assert.equal(isRequirementReviewFormat(generated), true);

    // 2. Simulate refresh & open from Chat History + SQLite History
    const chatRes = await fetch(`${baseUrl}/api/chats/${generated.conversationId}`, {
        headers: { Authorization: "Bearer tok-flow" }
    });
    assert.equal(chatRes.status, 200);
    const chatData = await chatRes.json();
    const chatSaved = JSON.parse(chatData.messages[1].content);

    const historyRes = await fetch(`${baseUrl}/api/history/${generated.analysisId}`, {
        headers: { Authorization: "Bearer tok-flow" }
    });
    assert.equal(historyRes.status, 200);
    const historyData = await historyRes.json();
    const sqliteSaved = {
        ...historyData.item.analysis,
        analysisId: historyData.item.id,
        providerUsed: historyData.item.providerUsed
    };

    const normGenerated = normalizeBriefReview(generated);
    const normChat = normalizeBriefReview(chatSaved);
    const normHistory = normalizeBriefReview(sqliteSaved);

    assert.deepEqual(normChat, normGenerated);
    assert.deepEqual(normHistory, normGenerated);

    // 3. Render DOM & verify UI cards, indicators, copy brief, and copy all questions
    const host = new FakeElement("div");
    renderRequirementReview(host, normHistory);

    const confirmedCards = host.findByClass("brief-confirmed-card");
    assert.equal(confirmedCards.length, 1);
    const cardText = confirmedCards[0].getTextTree();
    assert.ok(cardText.includes("Customers must be able to browse custom cake listings online."));
    assert.ok(cardText.includes("Customers should browse custom cake listings online."));
    assert.ok(cardText.includes("Verified Quote"));

    const unclearCards = host.findByClass("brief-unclear-card");
    assert.equal(unclearCards.length, 2);
    assert.ok(unclearCards.some((c) => c.getTextTree().includes("Unverified")));
    assert.equal(host.getTextTree().includes("Customers get live GPS drone tracking"), false);

    const copyBriefText = formatCopyBriefText(normHistory);
    const copyQuestionsText = formatCopyQuestionsText(normHistory);
    assert.ok(copyBriefText.includes("Sweet Cravings Bakery Portal"));
    assert.ok(copyBriefText.includes("Customers should browse custom cake listings online."));
    assert.ok(copyBriefText.includes("[Verified]"));
    assert.ok(copyQuestionsText.startsWith("1. Should customer enquiries"));

    // 4. Export a REAL PDF file, read it from disk, and parse actual PDF text with pdf-parse
    const tmpPdfPath = path.join(os.tmpdir(), `briefready-verify-${Date.now()}.pdf`);
    try {
        exportBriefPDF(normHistory, tmpPdfPath);
        assert.equal(fs.existsSync(tmpPdfPath), true);

        const pdfBytes = fs.readFileSync(tmpPdfPath);
        assert.equal(pdfBytes.subarray(0, 5).toString("ascii"), "%PDF-");

        const parsedPdf = await pdfParse(pdfBytes);
        const pdfText = parsedPdf.text.replace(/\s+/g, " ");

        assert.ok(pdfText.includes("BRIEFREADY | PROJECT REQUIREMENT REVIEW"));
        assert.ok(pdfText.includes("Sweet Cravings Bakery Portal"));
        assert.ok(pdfText.includes(normHistory.generatedAtLabel));
        assert.ok(pdfText.includes("1. Project Brief"));
        assert.ok(pdfText.includes("online bakery storefront"));
        assert.ok(pdfText.includes("2. Confirmed Requirements"));
        assert.ok(pdfText.includes("Customers must be able to browse custom cake listings online."));
        assert.ok(pdfText.includes("Customers should browse custom cake listings online."));
        assert.ok(pdfText.includes("Verified"));
        assert.ok(pdfText.includes("3. Unclear Requirements"));
        assert.ok(pdfText.includes("Automated drone delivery tracking"));
        assert.ok(pdfText.includes("Unverified"));
        assert.ok(pdfText.includes("4. Missing Requirements"));
        assert.ok(pdfText.includes("Delivery radius and minimum advance order lead time"));
        assert.ok(pdfText.includes("5. Development Checklist"));
        assert.ok(pdfText.includes("Confirm scope boundary for custom cake catalog filters"));
        assert.ok(pdfText.includes("Deliverable"));
        assert.ok(pdfText.includes("6. Client Questions"));
        assert.ok(pdfText.includes("Should customer enquiries be delivered by email, WhatsApp, or both?"));
        assert.ok(pdfText.includes("Page 1 of"));
        // Fabricated quote must NOT appear in PDF
        assert.equal(pdfText.includes("GPS drone tracking"), false);
    } finally {
        if (fs.existsSync(tmpPdfPath)) fs.unlinkSync(tmpPdfPath);
    }
});

test("PDF export omits empty sections and supports legacy saved reports without crashing", async () => {
    const sparseReview = normalizeBriefReview({
        projectTitle: "Minimal Brief",
        generatedAt: "2026-12-11T10:00:00.000Z",
        brief: { overview: "Simple landing page.", objective: "Display business hours." },
        confirmed: [{ text: "Display business hours", quote: "Show our business hours." }],
        unclear: [],
        missing: [],
        checklist: [],
        questions: []
    });

    const sparseTmpPdf = path.join(os.tmpdir(), `briefready-sparse-${Date.now()}.pdf`);
    const legacyTmpPdf = path.join(os.tmpdir(), `briefready-legacy-${Date.now()}.pdf`);
    try {
        exportBriefPDF(sparseReview, sparseTmpPdf);
        const sparseParsed = await pdfParse(fs.readFileSync(sparseTmpPdf));
        const sparseText = sparseParsed.text.replace(/\s+/g, " ");

        assert.ok(sparseText.includes("1. Project Brief"));
        assert.ok(sparseText.includes("2. Confirmed Requirements"));
        assert.equal(sparseText.includes("3. Unclear Requirements"), false);
        assert.equal(sparseText.includes("4. Missing Requirements"), false);
        assert.equal(sparseText.includes("5. Development Checklist"), false);
        assert.equal(sparseText.includes("6. Client Questions"), false);

        // Legacy saved report compatibility
        exportBriefPDF({
            projectTitle: "Old Legacy Report",
            generatedAt: "2026-12-01T08:00:00.000Z",
            sections: [
                { title: "1. Project Explanation", description: "Legacy explanation", columns: ["Item", "Status"], rows: [["Auth", "Required"]] }
            ]
        }, legacyTmpPdf);
        const legacyParsed = await pdfParse(fs.readFileSync(legacyTmpPdf));
        assert.ok(legacyParsed.text.includes("Old Legacy Report"));
        assert.ok(legacyParsed.text.includes("Legacy explanation"));
    } finally {
        if (fs.existsSync(sparseTmpPdf)) fs.unlinkSync(sparseTmpPdf);
        if (fs.existsSync(legacyTmpPdf)) fs.unlinkSync(legacyTmpPdf);
    }
});
