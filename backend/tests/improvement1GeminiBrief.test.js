const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-improvement1.db");

const db = require("../src/config/database");
const env = require("../src/config/env");
const app = require("../src/app");
const supabaseConfig = require("../src/config/supabase");
const chatService = require("../src/services/chatService");
const geminiProvider = require("../src/ai/providers/geminiProvider");
const groqProvider = require("../src/ai/providers/groqProvider");
const astraProvider = require("../src/ai/providers/astraProvider");
const grokProvider = require("../src/ai/providers/grokProvider");
const { generateWithFallback } = require("../src/ai/providerManager");
const { analyzeRequirements } = require("../src/services/requirementAnalyzer");
const { processDocument } = require("../src/services/documentProcessor");

function makeFullReviewPayload(overrides = {}) {
    return {
        projectTitle: "Sample Project",
        brief: {
            overview: "Plain-English project overview.",
            problemStatement: "Manual process slows down operations.",
            proposedSolution: "Build a unified web portal for client workflows.",
            objectives: ["Automate booking intake", "Improve visibility for staff"],
            targetUsers: ["Customers", "Operations Staff"],
            scope: "Phase 1 covers web intake and staff review.",
            functionalRequirements: ["User sign-in", "Status tracking"],
            constraints: [],
            deliverables: []
        },
        confirmed: [],
        unclear: [],
        missing: ["Target launch timeline and budget"],
        checklist: ["Confirm operational roles before UI build"],
        questions: ["What is the target launch timeline?"],
        ...overrides
    };
}

test("Gemini provider reads GEMINI_API_KEY/GEMINI_MODEL, sends structured JSON schema + inlineData, and handles HTTP errors/timeouts", async () => {
    const origKey = env.ai.gemini.apiKey;
    const origModel = env.ai.gemini.model;
    const origBaseUrl = process.env.GEMINI_API_BASE_URL;

    let lastRequest = null;
    let nextResponse = {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
            candidates: [{
                content: {
                    parts: [{
                        text: JSON.stringify(makeFullReviewPayload({
                            projectTitle: "Gemini Local Stub Project",
                            confirmed: [{
                                id: "req-1",
                                text: "Support email login",
                                evidence: {
                                    quote: "Users must log in with email.",
                                    sourceType: "conversation",
                                    filename: null,
                                    pageNumber: null
                                }
                            }]
                        }))
                    }]
                }
            }]
        })
    };

    const mockGeminiServer = http.createServer((req, res) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
            lastRequest = {
                url: req.url,
                method: req.method,
                body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")
            };
            if (nextResponse.delayMs) {
                setTimeout(() => {
                    res.writeHead(nextResponse.status, nextResponse.headers);
                    res.end(nextResponse.body);
                }, nextResponse.delayMs);
                return;
            }
            res.writeHead(nextResponse.status, nextResponse.headers);
            res.end(nextResponse.body);
        });
    });

    await new Promise((resolve) => mockGeminiServer.listen(0, "127.0.0.1", resolve));
    const stubPort = mockGeminiServer.address().port;

    try {
        process.env.GEMINI_API_BASE_URL = `http://127.0.0.1:${stubPort}/v1beta`;

        // 1. Missing GEMINI_API_KEY raises clear GEMINI_CONFIG_MISSING error
        env.ai.gemini.apiKey = "";
        env.ai.gemini.model = "gemini-2.5-flash";
        assert.equal(geminiProvider.isConfigured(), false);
        await assert.rejects(
            () => geminiProvider.generate({ systemPrompt: "sys", userPrompt: "usr" }),
            (err) => err.statusCode === 503 && err.code === "GEMINI_CONFIG_MISSING" && /GEMINI_API_KEY/i.test(err.message)
        );

        // 2. Valid config sends model in URL, key in query, structured JSON responseSchema, and image inlineData
        env.ai.gemini.apiKey = "AIzaTestStubKey123456";
        env.ai.gemini.model = "gemini-2.5-flash";
        assert.equal(geminiProvider.isConfigured(), true);
        assert.equal(geminiProvider.isKeyFormatValid(), true);

        const rawOut = await geminiProvider.generate({
            systemPrompt: "Analyze carefully",
            userPrompt: "Users must log in with email.",
            images: [{ mime: "image/png", base64: "AQID" }]
        });
        assert.match(lastRequest.url, /^\/v1beta\/models\/gemini-2\.5-flash:generateContent\?key=AIzaTestStubKey123456$/);
        assert.equal(lastRequest.body.systemInstruction.parts[0].text, "Analyze carefully");
        assert.equal(lastRequest.body.generationConfig.responseMimeType, "application/json");
        assert.equal(lastRequest.body.generationConfig.responseSchema.type, "OBJECT");
        assert.equal(lastRequest.body.contents[0].parts[1].inlineData.mimeType, "image/png");
        assert.equal(lastRequest.body.contents[0].parts[1].inlineData.data, "AQID");
        assert.equal(JSON.parse(rawOut).projectTitle, "Gemini Local Stub Project");

        // 3. 429 parses Retry-After into err.retryAfterMs
        nextResponse = {
            status: 429,
            headers: { "content-type": "application/json", "retry-after": "15" },
            body: JSON.stringify({ error: { message: "Quota exceeded" } })
        };
        await assert.rejects(
            () => geminiProvider.generate({ systemPrompt: "sys", userPrompt: "usr" }),
            (err) => err.status === 429 && err.retryAfterMs === 15000
        );

        // 4. 400 invalid API key surfaces clean error
        nextResponse = {
            status: 400,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ error: { message: "API key not valid. Please pass a valid API key." } })
        };
        await assert.rejects(
            () => geminiProvider.generate({ systemPrompt: "sys", userPrompt: "usr" }),
            (err) => err.status === 400 && /API key not valid/i.test(err.message)
        );

        // 5. Timeout produces 504 GEMINI_TIMEOUT
        nextResponse = {
            status: 200,
            delayMs: 350,
            headers: { "content-type": "application/json" },
            body: "{}"
        };
        await assert.rejects(
            () => geminiProvider.generate({ systemPrompt: "sys", userPrompt: "usr", timeoutMs: 60 }),
            (err) => err.statusCode === 504 && err.code === "GEMINI_TIMEOUT"
        );
    } finally {
        env.ai.gemini.apiKey = origKey;
        env.ai.gemini.model = origModel;
        if (origBaseUrl === undefined) delete process.env.GEMINI_API_BASE_URL;
        else process.env.GEMINI_API_BASE_URL = origBaseUrl;
        mockGeminiServer.closeAllConnections?.();
        await new Promise((resolve) => mockGeminiServer.close(resolve));
    }
});

test("Provider attribution never claims Gemini when fallback provider runs, and errors clearly when Gemini credentials are missing", async () => {
    const missingGemini = {
        name: "gemini",
        isConfigured: () => false,
        generate: async () => { throw new Error("Should not run"); }
    };
    const fallbackGroq = {
        name: "groq",
        isConfigured: () => true,
        generate: async () => JSON.stringify(makeFullReviewPayload({
            projectTitle: "Fallback Storefront",
            confirmed: [{
                id: "req-1",
                text: "Support shopping cart",
                evidence: {
                    quote: "Shoppers need a shopping cart.",
                    sourceType: "conversation",
                    filename: null,
                    pageNumber: null
                }
            }]
        }))
    };

    const res = await analyzeRequirements(
        { conversation: "Shoppers need a shopping cart." },
        { providers: [missingGemini, fallbackGroq], providerOptions: { maxRetries: 0 } }
    );

    assert.equal(res.providerUsed, "groq");
    assert.equal(res.primaryProvider, "gemini");
    assert.equal(res.usedFallback, true);
    assert.match(res.fallbackNotice, /fallback provider "groq"/i);
    assert.ok(res.analysis.limitations.some((l) => /fallback provider "groq"/i.test(l)));

    // Missing Gemini with no fallback throws clear GEMINI_CONFIG_MISSING error
    await assert.rejects(
        () => generateWithFallback(
            { systemPrompt: "sys", userPrompt: "usr" },
            [missingGemini],
            { maxRetries: 0 }
        ),
        (err) => err.statusCode === 503 && err.code === "GEMINI_CONFIG_MISSING" && /GEMINI_API_KEY/i.test(err.message)
    );
});

test("Realistic project domain scenarios (e-commerce, college, hospital, portfolio, mobile, ambiguous, incomplete, contradictory)", async () => {
    const scenarios = [
        {
            name: "E-commerce application",
            conversation: "We need an online store where customers browse products, add items to cart, and check out with Stripe.",
            aiJson: makeFullReviewPayload({
                projectTitle: "Online Retail Storefront",
                brief: {
                    overview: "An e-commerce storefront for browsing products and purchasing online.",
                    problemStatement: "No online sales channel exists for customers.",
                    proposedSolution: "Web storefront with product catalog, cart, and Stripe checkout.",
                    objectives: ["Enable online product purchases via Stripe"],
                    targetUsers: ["Customers", "Store Admin"],
                    scope: "Product catalog, cart, and checkout flow.",
                    functionalRequirements: ["Browse products", "Add to cart", "Checkout with Stripe"],
                    constraints: ["Use Stripe for checkout"],
                    deliverables: ["Customer storefront"]
                },
                confirmed: [
                    {
                        id: "req-1",
                        text: "Customers can add items to a cart and check out using Stripe.",
                        evidence: { quote: "add items to cart, and check out with Stripe.", sourceType: "conversation", filename: null, pageNumber: null }
                    }
                ]
            }),
            assertFn: (res) => {
                assert.equal(res.analysis.confirmed.length, 1);
                assert.equal(res.analysis.brief.constraints[0], "Use Stripe for checkout");
                assert.equal(res.analysis.brief.targetUsers.length, 2);
            }
        },
        {
            name: "College management system",
            conversation: "Build a college portal where students view attendance and faculty enter semester grades.",
            aiJson: makeFullReviewPayload({
                projectTitle: "College Academic Portal",
                brief: {
                    overview: "Portal for student attendance tracking and semester grade entry.",
                    problemStatement: "Attendance and grading are handled manually.",
                    proposedSolution: "Role-based college portal for students and faculty.",
                    objectives: ["Centralize attendance visibility and semester grading"],
                    targetUsers: ["Students", "Faculty"],
                    scope: "Attendance view and semester grade entry.",
                    functionalRequirements: ["Student attendance dashboard", "Faculty grade entry"],
                    constraints: [],
                    deliverables: []
                },
                confirmed: [
                    {
                        id: "req-1",
                        text: "Students must be able to view attendance.",
                        evidence: { quote: "students view attendance", sourceType: "conversation", filename: null, pageNumber: null }
                    },
                    {
                        id: "req-2",
                        text: "Faculty must be able to enter semester grades.",
                        evidence: { quote: "faculty enter semester grades.", sourceType: "conversation", filename: null, pageNumber: null }
                    }
                ]
            }),
            assertFn: (res) => {
                assert.equal(res.analysis.confirmed.length, 2);
                assert.equal(res.analysis.brief.deliverables.length, 0);
            }
        },
        {
            name: "Hospital management system",
            conversation: "Doctors need daily patient appointment schedules and receptionists need patient intake registration.",
            aiJson: makeFullReviewPayload({
                projectTitle: "Hospital Patient & Schedule System",
                confirmed: [{
                    id: "req-1",
                    text: "Receptionists register incoming patients.",
                    evidence: { quote: "receptionists need patient intake registration.", sourceType: "conversation", filename: null, pageNumber: null }
                }],
                missing: ["HIPAA or local medical data privacy compliance requirements (needed before storing patient records)"]
            }),
            assertFn: (res) => {
                assert.equal(res.analysis.confirmed.length, 1);
                assert.ok(res.analysis.missing.some((m) => /privacy|compliance/i.test(m)));
            }
        },
        {
            name: "Portfolio website",
            conversation: "Create a personal photography portfolio showcasing wedding galleries and an inquiry contact form.",
            aiJson: makeFullReviewPayload({
                projectTitle: "Photography Portfolio Website",
                confirmed: [{
                    id: "req-1",
                    text: "Display wedding photography galleries and an inquiry form.",
                    evidence: { quote: "showcasing wedding galleries and an inquiry contact form.", sourceType: "conversation", filename: null, pageNumber: null }
                }]
            }),
            assertFn: (res) => assert.equal(res.analysis.confirmed.length, 1)
        },
        {
            name: "Mobile application",
            conversation: "We want an iOS and Android fitness tracker app with offline workout logging.",
            aiJson: makeFullReviewPayload({
                projectTitle: "Mobile Fitness Tracker",
                brief: {
                    overview: "Cross-platform mobile fitness tracker with offline logging.",
                    problemStatement: "Gym users lose connectivity and cannot log workouts.",
                    proposedSolution: "iOS and Android app supporting offline workout logs.",
                    objectives: ["Allow uninterrupted workout tracking offline"],
                    targetUsers: ["Fitness App Users"],
                    scope: "iOS and Android workout logging.",
                    functionalRequirements: ["Offline workout logging"],
                    constraints: ["Must support iOS and Android"],
                    deliverables: []
                },
                confirmed: [{
                    id: "req-1",
                    text: "Support offline workout logging on iOS and Android.",
                    evidence: { quote: "iOS and Android fitness tracker app with offline workout logging.", sourceType: "conversation", filename: null, pageNumber: null }
                }]
            }),
            assertFn: (res) => assert.ok(res.analysis.brief.constraints.includes("Must support iOS and Android"))
        },
        {
            name: "Ambiguous client conversation",
            conversation: "Make the app smart and fast with some kind of dashboard for managers.",
            aiJson: makeFullReviewPayload({
                projectTitle: "Manager Dashboard Inquiry",
                confirmed: [],
                unclear: ["'Smart and fast' and 'some kind of dashboard' are too vague to define concrete metrics or widgets."]
            }),
            assertFn: (res) => {
                assert.equal(res.analysis.confirmed.length, 0);
                assert.ok(res.analysis.unclear.length >= 1);
            }
        },
        {
            name: "Incomplete client requirements",
            conversation: "Need an event ticketing website.",
            aiJson: makeFullReviewPayload({
                projectTitle: "Event Ticketing Website",
                confirmed: [],
                missing: [
                    "Payment processing and refund policies (needed to scope checkout)",
                    "QR ticket validation and check-in workflow (needed for event entry)"
                ]
            }),
            assertFn: (res) => assert.ok(res.analysis.missing.length >= 2)
        },
        {
            name: "Contradictory client messages",
            conversation: "All content must be strictly private behind login, except visitors must view every course without signing in.",
            aiJson: makeFullReviewPayload({
                projectTitle: "Course Access Portal",
                confirmed: [],
                unclear: ["Contradiction: client states all content is private behind login while also requiring visitors to view every course without signing in."]
            }),
            assertFn: (res) => {
                assert.equal(res.analysis.confirmed.length, 0);
                assert.ok(res.analysis.unclear.some((u) => /contradiction/i.test(u)));
            }
        }
    ];

    for (const sc of scenarios) {
        const mockGemini = {
            name: "gemini",
            isConfigured: () => true,
            generate: async () => JSON.stringify(sc.aiJson)
        };
        const res = await analyzeRequirements(
            { conversation: sc.conversation },
            { providers: [mockGemini], providerOptions: { maxRetries: 0 } }
        );
        assert.equal(res.providerUsed, "gemini", `${sc.name} should attribute gemini`);
        sc.assertFn(res);
    }
});

test("Multi-page PDF document extraction preserves filename and pageNumber in verified evidence", async () => {
    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF();
    doc.text("Page one: Customers must browse the product catalog by category.", 15, 20);
    doc.addPage();
    doc.text("Page two: Store managers must export daily order summaries as CSV.", 15, 20);

    const tmpPdf = path.join(os.tmpdir(), `multi-page-spec-${Date.now()}.pdf`);
    fs.writeFileSync(tmpPdf, Buffer.from(doc.output("arraybuffer")));

    try {
        const processed = await processDocument(tmpPdf, "client-spec.pdf", "pdf");
        assert.equal(processed.pages, 2);
        assert.equal(processed.pageTexts.length, 2);

        const mockGemini = {
            name: "gemini",
            isConfigured: () => true,
            generate: async () => JSON.stringify(makeFullReviewPayload({
                projectTitle: "Multi-Page PDF Spec",
                confirmed: [
                    {
                        id: "req-1",
                        text: "Store managers can export daily order summaries as CSV.",
                        evidence: {
                            quote: "Store managers must export daily order summaries as CSV.",
                            sourceType: "document",
                            filename: "client-spec.pdf",
                            pageNumber: null // resolved deterministically to page 2 from extracted PDF pages
                        }
                    }
                ]
            }))
        };

        const res = await analyzeRequirements(
            { conversation: "Please review the attached specification.", documents: [processed] },
            { providers: [mockGemini], providerOptions: { maxRetries: 0 } }
        );

        assert.equal(res.analysis.confirmed.length, 1);
        assert.deepEqual(res.analysis.confirmed[0].evidence, {
            quote: "Store managers must export daily order summaries as CSV.",
            sourceType: "document",
            filename: "client-spec.pdf",
            pageNumber: 2
        });
    } finally {
        if (fs.existsSync(tmpPdf)) fs.unlinkSync(tmpPdf);
    }
});

test("Editable Project Brief PATCH /api/history/:id updates all 10 fields, enforces isolation, and reflects in PDF export", async () => {
    const { normalizeBriefReview, exportBriefPDF } = await import("../../frontend/js/services/brief-report-export.js");
    const pdfParse = require("pdf-parse");

    const origGetUser = supabaseConfig.supabase.auth.getUser;
    const origSaveExchange = chatService.saveChatExchange;
    const origSyncEdited = chatService.syncEditedBriefToConversation;
    const origGeminiCfg = geminiProvider.isConfigured;
    const origGeminiGen = geminiProvider.generate;
    const origGroqCfg = groqProvider.isConfigured;
    const origAstraCfg = astraProvider.isConfigured;
    const origGrokCfg = grokProvider.isConfigured;

    let syncedEdited = null;
    supabaseConfig.supabase.auth.getUser = async (tok) => {
        if (tok === "tok-owner") return { data: { user: { id: "owner-1", email: "owner@example.com", user_metadata: {} } }, error: null };
        if (tok === "tok-other") return { data: { user: { id: "other-2", email: "other@example.com", user_metadata: {} } }, error: null };
        return { data: { user: null }, error: { message: "Invalid" } };
    };
    chatService.saveChatExchange = async () => ({
        conversation: { id: "55555555-5555-4555-8555-000000000001", title: "Owner Chat" },
        messages: []
    });
    chatService.syncEditedBriefToConversation = async (payload) => {
        syncedEdited = payload;
        return true;
    };

    geminiProvider.isConfigured = () => true;
    geminiProvider.generate = async () => JSON.stringify(makeFullReviewPayload({
        projectTitle: "Initial Generated Brief",
        confirmed: [{
            id: "req-1",
            text: "Users can sign in via email.",
            evidence: { quote: "Users can sign in via email.", sourceType: "conversation", filename: null, pageNumber: null }
        }]
    }));
    groqProvider.isConfigured = () => false;
    astraProvider.isConfigured = () => false;
    grokProvider.isConfigured = () => false;

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
        const form = new FormData();
        form.append("conversation", "Users can sign in via email.");
        const createRes = await fetch(`${baseUrl}/api/analyse`, {
            method: "POST",
            headers: { Authorization: "Bearer tok-owner" },
            body: form
        });
        assert.equal(createRes.status, 200);
        const created = await createRes.json();
        assert.equal(created.providerUsed, "gemini");

        // Other user cannot edit owner's brief
        const forbiddenPatch = await fetch(`${baseUrl}/api/history/${created.analysisId}`, {
            method: "PATCH",
            headers: { Authorization: "Bearer tok-other", "Content-Type": "application/json" },
            body: JSON.stringify({ projectTitle: "Hacked Title" })
        });
        assert.equal(forbiddenPatch.status, 404);

        // Invalid empty title rejected
        const badPatch = await fetch(`${baseUrl}/api/history/${created.analysisId}`, {
            method: "PATCH",
            headers: { Authorization: "Bearer tok-owner", "Content-Type": "application/json" },
            body: JSON.stringify({ projectTitle: "   " })
        });
        assert.equal(badPatch.status, 400);

        // Valid edit across all 10 brief fields
        const editedUpdates = {
            projectTitle: "Refined Hospital Appointment Brief",
            brief: {
                overview: "Updated overview for multi-department outpatient scheduling.",
                problemStatement: "Phone bookings cause 30% missed appointments.",
                proposedSolution: "Self-service patient booking portal with automated reminders.",
                objectives: ["Cut phone scheduling load", "Reduce missed visits"],
                targetUsers: ["Outpatients", "Clinic Receptionists", "Doctors"],
                scope: "Outpatient clinics in Building A and Building B.",
                functionalRequirements: ["Email sign-in", "Slot booking", "Staff daily roster"],
                constraints: ["Phase 1 launch within 8 weeks"],
                deliverables: ["Patient Booking Portal", "Staff Schedule View"]
            }
        };

        const patchRes = await fetch(`${baseUrl}/api/history/${created.analysisId}`, {
            method: "PATCH",
            headers: { Authorization: "Bearer tok-owner", "Content-Type": "application/json" },
            body: JSON.stringify(editedUpdates)
        });
        assert.equal(patchRes.status, 200);
        const patched = await patchRes.json();
        assert.equal(patched.item.projectTitle, "Refined Hospital Appointment Brief");
        assert.deepEqual(patched.item.analysis.brief.deliverables, ["Patient Booking Portal", "Staff Schedule View"]);
        assert.ok(patched.item.analysis.editedAt);
        assert.ok(syncedEdited && syncedEdited.updatedAnalysis.projectTitle === "Refined Hospital Appointment Brief");

        // Verify persisted via GET /api/history/:id and PDF export reflects edited brief
        const getRes = await fetch(`${baseUrl}/api/history/${created.analysisId}`, {
            headers: { Authorization: "Bearer tok-owner" }
        });
        assert.equal(getRes.status, 200);
        const fetched = await getRes.json();
        assert.equal(fetched.item.analysis.brief.problemStatement, "Phone bookings cause 30% missed appointments.");

        const tmpPdf = path.join(os.tmpdir(), `edited-brief-${Date.now()}.pdf`);
        try {
            exportBriefPDF(normalizeBriefReview({ ...fetched.item.analysis, analysisId: fetched.item.id }), tmpPdf);
            const pdfParsed = await pdfParse(fs.readFileSync(tmpPdf));
            const text = pdfParsed.text.replace(/\s+/g, " ");
            assert.ok(text.includes("Refined Hospital Appointment Brief"));
            assert.ok(text.includes("Phone bookings cause 30% missed appointments."));
            assert.ok(text.includes("Patient Booking Portal"));
        } finally {
            if (fs.existsSync(tmpPdf)) fs.unlinkSync(tmpPdf);
        }
    } finally {
        supabaseConfig.supabase.auth.getUser = origGetUser;
        chatService.saveChatExchange = origSaveExchange;
        chatService.syncEditedBriefToConversation = origSyncEdited;
        geminiProvider.isConfigured = origGeminiCfg;
        geminiProvider.generate = origGeminiGen;
        groqProvider.isConfigured = origGroqCfg;
        astraProvider.isConfigured = origAstraCfg;
        grokProvider.isConfigured = origGrokCfg;
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        try { db.close(); } catch (_err) {}
        for (const suffix of ["", "-shm", "-wal"]) {
            const file = `${process.env.DATABASE_URL}${suffix}`;
            if (fs.existsSync(file)) {
                try { fs.unlinkSync(file); } catch (_err) {}
            }
        }
    }
});
