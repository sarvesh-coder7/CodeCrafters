const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";

const { analyzeRequirements } = require("../src/services/requirementAnalyzer");
const { formatAnalysisBrief } = require("../src/utils/briefFormatter");
const { parseAndValidateAnalysis } = require("../src/validators/analysis.schema");

test("analyzeRequirements rejects empty input with 400", async () => {
    await assert.rejects(
        () => analyzeRequirements({ conversation: "   ", documents: [], images: [] }),
        (err) => err.statusCode === 400
    );
});

test("analyzeRequirements handles Royal Heritage Residency brief and strips unknown sources", async () => {
    const mockProvider = {
        name: "groq",
        isConfigured: () => true,
        generate: async () => JSON.stringify({
            projectTitle: "Royal Heritage Residency Website",
            projectOverview: "A boutique heritage hotel and restaurant website with online room booking.",
            projectObjective: "Enable guests to view rooms, check availability, book online, and pay.",
            confirmed: [
                "Online room booking and payment",
                "Online room booking and payment",
                "Admin dashboard for hotel staff"
            ],
            unclear: [],
            missing: [
                "Preferred payment gateway (e.g., Razorpay, PayU, Stripe)",
                "Room categories and nightly pricing"
            ],
            sourceEvidence: [
                {
                    requirement: "Online room booking and payment",
                    classification: "CONFIRMED",
                    sourcePhrase: "book rooms online, and make payments",
                    sourceType: "conversation",
                    filename: "unknown",
                    pageNumber: "null",
                    confidenceNote: ""
                },
                {
                    requirement: "   ",
                    classification: "CONFIRMED",
                    sourcePhrase: "",
                    sourceType: "none"
                }
            ],
            clientQuestions: [],
            blueprint: {
                projectOverview: {
                    projectName: "Royal Heritage Residency",
                    projectCategory: "Hospitality / Hotel Website",
                    detailedExplanation: "A customer-facing hotel website and staff admin portal."
                },
                clientQuestionsGrouped: {
                    business: ["Which payment gateway should be integrated?"],
                    functional: ["What room categories and rates should be listed?"],
                    technical: [],
                    design: [],
                    budgetAndDeployment: []
                }
            }
        })
    };

    const result = await analyzeRequirements(
        {
            conversation: "We want a website for Royal Heritage Residency where guests can book rooms online, and make payments, plus an admin dashboard for hotel staff."
        },
        { providers: [mockProvider], providerOptions: { maxRetries: 0 } }
    );

    assert.equal(result.providerUsed, "groq");
    assert.equal(result.analysis.confirmed.length, 2); // deduplicated
    assert.equal(result.analysis.sourceEvidence.length, 1); // empty dropped
    assert.equal(result.analysis.sourceEvidence[0].filename, null); // "unknown" sanitized
    assert.equal(result.analysis.sourceEvidence[0].pageNumber, null); // "null" sanitized
    assert.equal(result.analysis.sourceEvidence[0].verified, true);
    assert.ok(result.analysis.clientQuestions.length >= 2); // derived from grouped/missing
    assert.ok(result.analysis.report);
    assert.equal(result.analysis.report.sections[0].title, "1. Project Explanation");
    assert.ok(result.analysis.report.sections.length >= 15);
    assert.equal(
        result.analysis.report.sections.some((s) => /executive\s+summary/i.test(s.title)),
        false
    );
    const sec11 = result.analysis.report.sections.find((s) => s.title.startsWith("11. Security"));
    assert.ok(sec11);
    assert.ok(sec11.blocks.some((b) => b.type === "paragraph"));
    assert.ok(sec11.blocks.some((b) => b.type === "table"));
    assert.ok(sec11.blocks.some((b) => b.type === "callout"));
});

test("analyzeRequirements combines conversation and multiple documents", async () => {
    let capturedPrompt = "";
    const mockProvider = {
        name: "gemini",
        isConfigured: () => true,
        generate: async ({ userPrompt }) => {
            capturedPrompt = userPrompt;
            return JSON.stringify({
                projectTitle: "Multi-Doc Project",
                confirmed: ["Inventory tracking"],
                sourceEvidence: [
                    {
                        requirement: "Inventory tracking",
                        classification: "CONFIRMED",
                        sourcePhrase: "Track warehouse stock levels",
                        sourceType: "document",
                        filename: "specs.pdf",
                        pageNumber: 2
                    }
                ]
            });
        }
    };

    const res = await analyzeRequirements(
        {
            conversation: "Need a simple admin portal.",
            documents: [
                { filename: "specs.pdf", text: "Track warehouse stock levels in real time.", pages: 3, warnings: [] },
                { filename: "notes.txt", text: "Support CSV export.", pages: null, warnings: [] }
            ]
        },
        { providers: [mockProvider], providerOptions: { maxRetries: 0 } }
    );

    assert.equal(res.providerUsed, "gemini");
    assert.ok(capturedPrompt.includes("specs.pdf"));
    assert.ok(capturedPrompt.includes("notes.txt"));
    assert.equal(res.analysis.sourceEvidence[0].filename, "specs.pdf");
    assert.equal(res.analysis.sourceEvidence[0].pageNumber, "2");
});

test("parseAndValidateAnalysis rejects malformed AI output", () => {
    assert.throws(() => parseAndValidateAnalysis("not json at all"), /malformed JSON/i);
});

test("parseAndValidateAnalysis handles markdown code fences, numeric budget, and empty projectTitle fallback", () => {
    const fenced = "```json\n" + JSON.stringify({
        projectTitle: "",
        projectOverview: "A bakery showcase and WhatsApp order enquiry website.",
        budget: 15000,
        timeline: "2 weeks",
        confirmed: ["Showcase cakes and pastries", null],
        blueprint: {
            projectOverview: {
                projectName: "Sweet Cravings Bakery Website"
            }
        }
    }) + "\n```";

    const parsed = parseAndValidateAnalysis(fenced, {
        sourceContext: "Hi, I own a small bakery called Sweet Cravings in Chennai."
    });
    assert.equal(parsed.projectTitle, "Sweet Cravings Bakery Website");
    assert.equal(parsed.budget, "15000");
    assert.equal(parsed.confirmed.length, 1);
});

test("formatAnalysisBrief derives clientQuestions when missing is populated but questions are empty", () => {
    const formatted = formatAnalysisBrief({
        projectTitle: "Test",
        missing: ["Payment gateway preference"],
        unclear: ["Booking cancellation rules"],
        clientQuestions: []
    });
    assert.equal(formatted.clientQuestions.length, 2);
});

test("formatAnalysisBrief builds canonical mixed-format SRS report starting with 1. Project Explanation", () => {
    const formatted = formatAnalysisBrief({
        projectTitle: "Royal Heritage Residency Website",
        projectOverview: "A boutique hotel website with online room booking and restaurant showcase.",
        projectObjective: "Enable guests to view rooms, check availability, and reserve stays online.",
        confirmed: ["Online room booking", "Staff admin dashboard"],
        unclear: [],
        missing: ["Preferred payment gateway", "Room categories and nightly pricing"],
        functionalRequirements: ["Room availability search", "Online reservation checkout"],
        pagesAndModules: ["Home Page", "Rooms & Booking Page", "Staff Admin Dashboard"],
        deliverables: ["Responsive Web Application", "Backend API"],
        suggestionsNotConfirmed: ["Automated booking confirmation emails"],
        clientQuestions: []
    });

    assert.ok(formatted.report);
    assert.ok(Array.isArray(formatted.report.sections));
    assert.equal(formatted.report.sections[0].title, "1. Project Explanation");
    assert.equal(
        formatted.report.sections.some((s) => /executive\s+summary|project\s+summary/i.test(s.title)),
        false
    );

    const securitySection = formatted.report.sections.find((s) => s.title.includes("Security and Privacy"));
    assert.ok(securitySection);
    assert.ok(securitySection.blocks.some((b) => b.type === "paragraph"));
    assert.ok(securitySection.blocks.some((b) => b.type === "table"));
    assert.ok(securitySection.blocks.some((b) => b.type === "list" && b.ordered === true));
    assert.ok(securitySection.blocks.some((b) => b.type === "callout"));
});
