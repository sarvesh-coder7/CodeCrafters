const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

// Use a dedicated test database
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-briefready.db");
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-key-for-e2e-testing";

if (fs.existsSync(process.env.DATABASE_URL)) {
    fs.unlinkSync(process.env.DATABASE_URL);
}

const app = require("../src/server");
const { generateWithFallback } = require("../src/ai/providerManager");
const { parseAndValidateAnalysis } = require("../src/validators/analysis.schema");
const { verifySourceEvidence } = require("../src/utils/sourceEvidence");
const { processDocument } = require("../src/services/documentProcessor");
const { saveAnalysis, getUserAnalysisById } = require("../src/services/developerBriefService");

async function runTests() {
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;
    const baseUrl = `http://localhost:${port}`;

    let passed = 0;
    const test = async (name, fn) => {
        try {
            await fn();
            console.log(`PASS: ${name}`);
            passed++;
        } catch (err) {
            console.error(`FAIL: ${name}\n  ${err.message}`);
            process.exitCode = 1;
        }
    };

    try {
        // 1. Health check
        await test("GET /api/health returns 200 ok", async () => {
            const res = await fetch(`${baseUrl}/api/health`);
            assert.equal(res.status, 200);
            const data = await res.json();
            assert.equal(data.success, true);
            assert.equal(data.status, "ok");
        });

        // 2. Register User A
        let cookieA = "";
        await test("POST /api/auth/register creates user and sets HttpOnly cookie", async () => {
            const res = await fetch(`${baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: "Alice Developer",
                    email: "alice@example.com",
                    password: "password123"
                })
            });
            assert.equal(res.status, 201);
            const data = await res.json();
            assert.equal(data.success, true);
            assert.equal(data.user.email, "alice@example.com");
            assert.equal(data.user.password_hash, undefined);
            cookieA = res.headers.get("set-cookie").split(";")[0];
            assert.ok(cookieA.includes("briefready_token="));
        });

        // 3. Duplicate email rejected
        await test("POST /api/auth/register rejects duplicate email", async () => {
            const res = await fetch(`${baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: "Alice 2",
                    email: "alice@example.com",
                    password: "password123"
                })
            });
            assert.equal(res.status, 409);
        });

        // 4. Login & /me
        await test("POST /api/auth/login and GET /api/auth/me work", async () => {
            const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    email: "alice@example.com",
                    password: "password123"
                })
            });
            assert.equal(loginRes.status, 200);

            const meRes = await fetch(`${baseUrl}/api/auth/me`, {
                headers: { Cookie: cookieA }
            });
            assert.equal(meRes.status, 200);
            const meData = await meRes.json();
            assert.equal(meData.user.email, "alice@example.com");
        });

        // 5. Unauthenticated access blocked
        await test("Protected routes return 401 when unauthenticated", async () => {
            const res = await fetch(`${baseUrl}/api/history`);
            assert.equal(res.status, 401);
        });

        // 6. Empty /api/analyse request rejected
        await test("POST /api/analyse rejects empty request", async () => {
            const form = new FormData();
            form.append("conversation", "   ");
            const res = await fetch(`${baseUrl}/api/analyse`, {
                method: "POST",
                headers: { Cookie: cookieA },
                body: form
            });
            assert.equal(res.status, 400);
        });

        // 7. Unsupported file rejected
        await test("POST /api/analyse rejects unsupported file type", async () => {
            const form = new FormData();
            form.append("conversation", "Build an app");
            form.append("files", new Blob(["MZfakeexe"], { type: "application/x-msdownload" }), "malware.exe");
            const res = await fetch(`${baseUrl}/api/analyse`, {
                method: "POST",
                headers: { Cookie: cookieA },
                body: form
            });
            assert.equal(res.status, 400);
        });

        // 8. Provider fallback: Astra -> Gemini
        await test("ProviderManager falls back from Astra to Gemini", async () => {
            const mockProviders = [
                { name: "astra", generate: async () => { throw new Error("Astra timeout"); } },
                { name: "gemini", generate: async () => '{"projectTitle":"Gemini Brief"}' },
                { name: "grok", generate: async () => '{"projectTitle":"Grok Brief"}' }
            ];
            const result = await generateWithFallback({ systemPrompt: "", userPrompt: "" }, mockProviders);
            assert.equal(result.provider, "gemini");
            assert.equal(result.fallbackErrors.length, 1);
        });

        // 9. Provider fallback: Astra + Gemini -> Grok
        await test("ProviderManager falls back from Astra + Gemini to Grok", async () => {
            const mockProviders = [
                { name: "astra", generate: async () => { throw new Error("Astra down"); } },
                { name: "gemini", generate: async () => { throw new Error("Gemini 429"); } },
                { name: "grok", generate: async () => '{"projectTitle":"Grok Brief"}' }
            ];
            const result = await generateWithFallback({ systemPrompt: "", userPrompt: "" }, mockProviders);
            assert.equal(result.provider, "grok");
            assert.equal(result.fallbackErrors.length, 2);
        });

        // 10. All providers failing returns 503 error
        await test("ProviderManager throws 503 when all providers fail", async () => {
            const mockProviders = [
                { name: "astra", generate: async () => { throw new Error("Astra fail"); } },
                { name: "gemini", generate: async () => { throw new Error("Gemini fail"); } },
                { name: "grok", generate: async () => { throw new Error("Grok fail"); } }
            ];
            await assert.rejects(
                () => generateWithFallback({ systemPrompt: "", userPrompt: "" }, mockProviders),
                err => err.statusCode === 503
            );
        });

        // 11. Schema validation & evidence verification
        await test("Schema validation and sourceEvidence verification work", () => {
            const raw = JSON.stringify({
                projectTitle: "E-Commerce Portal",
                sourceEvidence: [
                    {
                        requirement: "User login",
                        classification: "CONFIRMED",
                        sourcePhrase: "users must log in with email",
                        sourceType: "conversation"
                    },
                    {
                        requirement: "Fabricated quote",
                        classification: "CONFIRMED",
                        sourcePhrase: "this quote does not exist anywhere",
                        sourceType: "conversation"
                    }
                ]
            });
            const parsed = parseAndValidateAnalysis(raw);
            const verified = verifySourceEvidence(parsed, "The client said users must log in with email and password.");
            assert.equal(verified.sourceEvidence[0].verified, true);
            assert.equal(verified.sourceEvidence[1].verified, false);
            assert.ok(verified.limitations.some(l => l.includes("1 source evidence quote(s)")));
        });

        // 12. Document processor handles TXT and legacy DOC
        await test("DocumentProcessor handles TXT and flags legacy DOC", async () => {
            const tmpTxt = path.resolve(__dirname, "../data/test-sample.txt");
            fs.writeFileSync(tmpTxt, "Client needs a booking calendar.");
            const txtRes = await processDocument(tmpTxt, "sample.txt", "txt");
            assert.equal(txtRes.text, "Client needs a booking calendar.");
            fs.unlinkSync(tmpTxt);

            const docRes = await processDocument("dummy.doc", "old.doc", "doc");
            assert.equal(docRes.unsupported, true);
            assert.ok(docRes.warnings[0].includes("not supported"));
        });

        // 13. History isolation between User A and User B
        await test("User B cannot access User A's analysis history", async () => {
            const resB = await fetch(`${baseUrl}/api/auth/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: "Bob",
                    email: "bob@example.com",
                    password: "password123"
                })
            });
            const cookieB = resB.headers.get("set-cookie").split(";")[0];

            // Save analysis for User A (id 1)
            const analysisId = saveAnalysis({
                userId: 1,
                conversation: "Secret client project",
                attachmentNames: [],
                analysis: { projectTitle: "Secret Project" },
                providerUsed: "gemini"
            });

            // User B tries to fetch User A's analysis
            const getRes = await fetch(`${baseUrl}/api/history/${analysisId}`, {
                headers: { Cookie: cookieB }
            });
            assert.equal(getRes.status, 404);

            // User A can fetch it
            const getResA = await fetch(`${baseUrl}/api/history/${analysisId}`, {
                headers: { Cookie: cookieA }
            });
            assert.equal(getResA.status, 200);
        });

        // 14. Logout clears cookie
        await test("POST /api/auth/logout clears session", async () => {
            const res = await fetch(`${baseUrl}/api/auth/logout`, {
                method: "POST",
                headers: { Cookie: cookieA }
            });
            assert.equal(res.status, 200);
        });

        console.log(`\nTotal passed: ${passed}/14`);
    } finally {
        server.close();
    }
}

runTests();
