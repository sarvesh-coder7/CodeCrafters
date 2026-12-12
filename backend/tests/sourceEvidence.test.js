const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";

const {
    isExactQuoteInSource,
    verifySourceEvidence
} = require("../src/utils/sourceEvidence");
const { parseAndValidateAnalysis } = require("../src/validators/analysis.schema");
const { analyzeRequirements } = require("../src/services/requirementAnalyzer");

test("Case 1: Exact quote exists -> VERIFIED and original quote preserved", () => {
    const source = "Customers should be able to pay online using credit cards.";
    const quote = "Customers should be able to pay online.";
    const source2 = "Customers should be able to pay online. Admin can view orders.";

    assert.equal(isExactQuoteInSource(quote, source2), true);
    assert.equal(isExactQuoteInSource("Customers should be able to pay online using credit cards.", source), true);

    const res = verifySourceEvidence(
        {
            confirmed: [{ text: "The system must support online payments.", quote }],
            unclear: [],
            missing: []
        },
        source2
    );

    assert.equal(res.confirmed.length, 1);
    assert.deepEqual(res.confirmed[0], {
        id: "req-1",
        text: "The system must support online payments.",
        evidence: {
            quote: "Customers should be able to pay online.",
            sourceType: "conversation",
            filename: null,
            pageNumber: null
        }
    });
    assert.equal(res.unclear.length, 0);
    assert.equal(res.evidenceVerification[0].status, "VERIFIED");
    assert.equal(res.evidenceVerification[0].verified, true);
});

test("Case 2: Same quote with different line breaks -> VERIFIED", () => {
    const source = "The client stated:\nCustomers should\r\nbe able to\npay online.";
    const quote = "Customers should be able to pay online.";

    assert.equal(isExactQuoteInSource(quote, source), true);
    const res = verifySourceEvidence(
        { confirmed: [{ text: "Support online payments", quote }], unclear: [], missing: [] },
        source
    );
    assert.equal(res.confirmed.length, 1);
    assert.equal(res.confirmed[0].evidence.quote, quote);
    assert.equal(res.evidenceVerification[0].verified, true);
});

test("Case 3: Same quote with extra spaces -> VERIFIED", () => {
    const source = "Customers    should   be    able  to   pay   online.";
    const quote = "Customers should be able to pay online.";

    assert.equal(isExactQuoteInSource(quote, source), true);
    const res = verifySourceEvidence(
        { confirmed: [{ text: "Support online payments", quote }], unclear: [], missing: [] },
        source
    );
    assert.equal(res.confirmed.length, 1);
    assert.equal(res.evidenceVerification[0].verified, true);
});

test("Case 4: Same quote with different letter casing -> VERIFIED and original quote casing preserved", () => {
    const source = "CUSTOMERS SHOULD BE ABLE TO PAY ONLINE.";
    const quote = "Customers should be able to pay online.";

    assert.equal(isExactQuoteInSource(quote, source), true);
    const res = verifySourceEvidence(
        { confirmed: [{ text: "Support online payments", quote }], unclear: [], missing: [] },
        source
    );
    assert.equal(res.confirmed.length, 1);
    assert.equal(res.confirmed[0].evidence.quote, quote);
    assert.equal(res.evidenceVerification[0].verified, true);
});

test("Case 5: Only 70% of the words exist -> UNVERIFIED (fuzzy token matching removed)", () => {
    const source = "Users can browse products, add items to cart, and track shipping updates from their dashboard.";
    // 8 of 10 (>70%) content words appear in source, but the complete phrase does NOT exist
    const fuzzyQuote = "Users can browse products, track shipping updates, and download PDF invoices from dashboard.";

    assert.equal(isExactQuoteInSource(fuzzyQuote, source), false);

    const res = verifySourceEvidence(
        {
            confirmed: [{ text: "Download PDF invoices", quote: fuzzyQuote }],
            unclear: [],
            missing: []
        },
        source
    );

    assert.equal(res.confirmed.length, 0);
    assert.equal(res.unclear.length, 1);
    assert.match(res.unclear[0], /Download PDF invoices/);
    assert.match(res.unclear[0], /Unverified/i);
    assert.match(res.unclear[0], /original wording could not be verified/i);
    assert.equal(res.unclear[0].includes(fuzzyQuote), false);
    assert.equal(res.evidenceVerification[0].status, "UNVERIFIED");
    assert.equal(res.evidenceVerification[0].verified, false);
});

test("Case 6: Only a partial sentence exists -> UNVERIFIED", () => {
    const source = "Users can log in with email.";
    const extendedQuote = "Users can log in with email and biometric face unlock.";

    assert.equal(isExactQuoteInSource(extendedQuote, source), false);

    const res = verifySourceEvidence(
        {
            confirmed: [{ text: "Email and biometric login", quote: extendedQuote }],
            unclear: [],
            missing: []
        },
        source
    );

    assert.equal(res.confirmed.length, 0);
    assert.equal(res.unclear.length, 1);
    assert.match(res.unclear[0], /Unverified/i);
    assert.equal(res.evidenceVerification[0].verified, false);
});

test("Case 7: Completely fabricated quote -> UNVERIFIED and moved to unclear without unsupported quote", () => {
    const source = "We need a simple portfolio website for our photography studio.";
    const fabricated = "The platform requires multi-tenant enterprise SSO with SAML 2.0.";

    const res = verifySourceEvidence(
        {
            confirmed: [{ text: "Enterprise SAML SSO", quote: fabricated }],
            unclear: [],
            missing: []
        },
        source
    );

    assert.equal(res.confirmed.length, 0);
    assert.equal(res.unclear.length, 1);
    assert.match(res.unclear[0], /Enterprise SAML SSO/);
    assert.match(res.unclear[0], /Status:\s*Unverified/i);
    assert.match(res.unclear[0], /original wording could not be verified/i);
    assert.equal(res.unclear[0].includes(fabricated), false);
    assert.equal(res.evidenceVerification[0].verified, false);
});

test("Case 8: Empty quote -> moved to unclear with Unverified status", () => {
    const source = "The site must have a contact form.";
    const res = verifySourceEvidence(
        {
            confirmed: [{ text: "Contact form", quote: "   " }],
            unclear: [],
            missing: []
        },
        source
    );

    assert.equal(res.confirmed.length, 0);
    assert.equal(res.unclear.length, 1);
    assert.match(res.unclear[0], /Contact form/);
    assert.match(res.unclear[0], /Unverified/i);
    assert.equal(res.evidenceVerification[0].status, "UNVERIFIED");
    assert.equal(res.evidenceVerification[0].verified, false);
});

test("Case 9: Fabricated confirmed requirement and AI-asserted verified flag must not remain confirmed", async () => {
    const mockProvider = {
        name: "groq",
        isConfigured: () => true,
        generate: async () => JSON.stringify({
            projectTitle: "Studio Portfolio",
            brief: {
                overview: "A photography portfolio website.",
                objective: "Showcase studio photography work."
            },
            confirmed: [
                {
                    text: "Showcase photography gallery",
                    quote: "showcase our photography work"
                },
                {
                    text: "Blockchain NFT minting",
                    quote: "mint photography NFTs on Ethereum",
                    verified: true
                }
            ],
            unclear: [],
            missing: ["Contact email for inquiries"],
            checklist: [],
            questions: []
        })
    };

    const result = await analyzeRequirements(
        { conversation: "We want a website to showcase our photography work." },
        { providers: [mockProvider], providerOptions: { maxRetries: 0 } }
    );

    assert.equal(result.analysis.confirmed.length, 1);
    assert.equal(result.analysis.confirmed[0].text, "Showcase photography gallery");
    assert.ok(result.analysis.unclear.some((u) => /Blockchain NFT minting/i.test(u) && /Unverified/i.test(u)));
    assert.equal(result.analysis.report.sections[1].blocks[0].rows.length, 1);
});

test("Case 10: Original valid source quote is not modified", () => {
    const originalQuote = "Guests can book Rooms Online, and pay via Card!";
    const source = "Client note:   guests can book rooms online,   and pay via card!  ";

    const validated = parseAndValidateAnalysis(
        JSON.stringify({
            projectTitle: "Hotel Site",
            brief: {
                overview: "Hotel booking site.",
                objective: "Allow online room booking."
            },
            confirmed: [
                {
                    text: "Online room booking and card payment",
                    quote: originalQuote
                }
            ]
        }),
        { sourceContext: source }
    );

    assert.equal(validated.confirmed.length, 1);
    assert.equal(validated.confirmed[0].evidence.quote, originalQuote);
});

test("Case D: Missing requirements are never treated as quoted evidence", () => {
    const res = verifySourceEvidence(
        {
            confirmed: [],
            unclear: [],
            missing: ["Payment gateway provider", "Hosting budget"],
            sourceEvidence: [
                {
                    requirement: "Payment gateway provider",
                    classification: "MISSING",
                    sourcePhrase: "",
                    sourceType: "none"
                }
            ]
        },
        "We need an e-commerce store."
    );

    assert.equal(res.confirmed.length, 0);
    assert.equal(res.sourceEvidence[0].verified, false);
    assert.ok(res.evidenceVerification.every((e) => e.status === "MISSING" && e.verified === false));
});

test("Source wrapper metadata tags cannot be quoted as client evidence", () => {
    const source = "[SOURCE: conversation]\nWe need a blog.";
    assert.equal(isExactQuoteInSource("SOURCE: conversation", source), false);
    assert.equal(isExactQuoteInSource("We need a blog.", source), true);
});
