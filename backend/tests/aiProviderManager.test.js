const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";

const {
    generateWithFallback,
    getAiHealth,
    isTransientError
} = require("../src/ai/providerManager");

test("isTransientError classifies transient vs non-transient failures", () => {
    assert.equal(isTransientError(new Error("Groq API HTTP 429")), true);
    assert.equal(isTransientError(new Error("Gemini API HTTP 503")), true);
    assert.equal(isTransientError(new Error("Request timed out")), true);
    assert.equal(isTransientError(new Error("Gemini API HTTP 400")), false);
    assert.equal(isTransientError(new Error("Astra AI HTTP 401")), false);
    assert.equal(isTransientError(new Error("Astra AI configuration incomplete (missing: ASTRA_BASE_URL).")), false);
});

test("generateWithFallback uses primary provider when healthy", async () => {
    const mockPrimary = {
        name: "groq",
        isConfigured: () => true,
        generate: async () => JSON.stringify({ projectTitle: "Mock Project" })
    };
    const mockSecondary = {
        name: "gemini",
        isConfigured: () => true,
        generate: async () => {
            throw new Error("Should not be called");
        }
    };

    const res = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "usr" },
        [mockPrimary, mockSecondary],
        { maxRetries: 0 }
    );

    assert.equal(res.provider, "groq");
    assert.equal(JSON.parse(res.rawText).projectTitle, "Mock Project");
    assert.equal(res.fallbackErrors.length, 0);
});

test("generateWithFallback retries transient errors and succeeds", async () => {
    let calls = 0;
    const flakyProvider = {
        name: "groq",
        isConfigured: () => true,
        generate: async () => {
            calls += 1;
            if (calls === 1) {
                throw new Error("Groq API HTTP 503");
            }
            return JSON.stringify({ projectTitle: "Recovered" });
        }
    };

    const res = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "usr" },
        [flakyProvider],
        { maxRetries: 1 }
    );

    assert.equal(calls, 2);
    assert.equal(res.provider, "groq");
});

test("generateWithFallback does not retry 401 and falls back to next provider", async () => {
    let primaryCalls = 0;
    const failingAuth = {
        name: "gemini",
        isConfigured: () => true,
        generate: async () => {
            primaryCalls += 1;
            throw new Error("Gemini API HTTP 401");
        }
    };
    const fallbackOk = {
        name: "groq",
        isConfigured: () => true,
        generate: async () => JSON.stringify({ projectTitle: "Fallback Worked" })
    };

    const res = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "usr" },
        [failingAuth, fallbackOk],
        { maxRetries: 2 }
    );

    assert.equal(primaryCalls, 1);
    assert.equal(res.provider, "groq");
    assert.equal(res.fallbackErrors.length, 1);
    assert.equal(res.fallbackErrors[0].provider, "gemini");
});

test("generateWithFallback throws 503 when all providers fail or are unconfigured", async () => {
    const unconfigured = {
        name: "astra",
        isConfigured: () => false,
        generate: async () => "{}"
    };
    const failing = {
        name: "gemini",
        isConfigured: () => true,
        generate: async () => {
            throw new Error("Gemini API HTTP 400");
        }
    };

    await assert.rejects(
        () => generateWithFallback({ systemPrompt: "sys", userPrompt: "usr" }, [unconfigured, failing], { maxRetries: 0 }),
        (err) => err.statusCode === 503 && err.message.includes("All AI providers are currently unavailable")
    );
});

test("getAiHealth returns provider configuration without exposing secrets", () => {
    const health = getAiHealth();
    assert.ok(["ready", "unconfigured"].includes(health.status));
    assert.ok(Array.isArray(health.providers));
    const serialized = JSON.stringify(health);
    assert.equal(serialized.includes("gsk_"), false);
    assert.equal(serialized.includes("sb_secret"), false);
});

test("generateWithFallback retries once on schema validation failure then falls back to next provider", async () => {
    let p1Calls = 0;
    const badOutputProvider = {
        name: "groq",
        isConfigured: () => true,
        generate: async () => {
            p1Calls += 1;
            return "invalid json";
        }
    };
    const goodProvider = {
        name: "gemini",
        isConfigured: () => true,
        generate: async () => JSON.stringify({ projectTitle: "Sweet Cravings Bakery" })
    };

    const res = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "usr" },
        [badOutputProvider, goodProvider],
        {
            maxRetries: 0,
            validateResponse: (txt) => {
                const parsed = JSON.parse(txt);
                if (!parsed.projectTitle) throw new Error("Missing projectTitle");
                return parsed;
            }
        }
    );

    assert.equal(p1Calls, 2); // initial + 1 correction retry
    assert.equal(res.provider, "gemini");
    assert.equal(res.parsed.projectTitle, "Sweet Cravings Bakery");
});

test("generateWithFallback skips retry when 429 retryAfterMs exceeds 12s and falls back immediately", async () => {
    let groqCalls = 0;
    const rateLimited = {
        name: "groq",
        isConfigured: () => true,
        generate: async () => {
            groqCalls += 1;
            const err = new Error("Groq API HTTP 429: Rate limit reached");
            err.retryAfterMs = 25000;
            throw err;
        }
    };
    const backup = {
        name: "gemini",
        isConfigured: () => true,
        generate: async () => JSON.stringify({ projectTitle: "Recovered via Backup" })
    };

    const res = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "usr" },
        [rateLimited, backup],
        { maxRetries: 2 }
    );

    assert.equal(groqCalls, 1);
    assert.equal(res.provider, "gemini");
});
