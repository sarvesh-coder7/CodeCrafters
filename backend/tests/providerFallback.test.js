const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";

const { generateWithFallback } = require("../src/ai/providerManager");

function makeProvider(name, fn, extra = {}) {
    return {
        name,
        isConfigured: () => true,
        supportsVision: false,
        getCapabilities: () => ({ text: true, vision: Boolean(extra.supportsVision), model: `${name}-test` }),
        generate: fn,
        ...extra
    };
}

test("Primary provider success returns without calling secondary providers", async () => {
    let secondaryCalls = 0;
    const primary = makeProvider("primary", async () => "{\"ok\":true}");
    const secondary = makeProvider("secondary", async () => {
        secondaryCalls += 1;
        return "{\"ok\":false}";
    });

    const result = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "usr" },
        [primary, secondary],
        { maxRetries: 1, timeoutMs: 1000, totalDeadlineMs: 3000 }
    );

    assert.equal(result.provider, "primary");
    assert.equal(result.rawText, "{\"ok\":true}");
    assert.equal(secondaryCalls, 0);
});

test("Primary provider timeout triggers fallback to fast secondary provider", async () => {
    let primaryCalls = 0;
    const primary = makeProvider("primary", ({ timeoutMs }) => new Promise((_resolve, reject) => {
        primaryCalls += 1;
        // Simulate hung network call that only cleans up if aborted cleanly later
        const timer = setTimeout(() => reject(new Error("primary timed out late")), timeoutMs * 10);
        timer.unref();
    }));
    const secondary = makeProvider("secondary", async () => "{\"recovered\":true}");

    const startedAt = Date.now();
    const result = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "usr" },
        [primary, secondary],
        { maxRetries: 0, timeoutMs: 80, totalDeadlineMs: 2500 }
    );
    const elapsed = Date.now() - startedAt;

    assert.equal(primaryCalls, 1);
    assert.equal(result.provider, "secondary");
    assert.equal(result.rawText, "{\"recovered\":true}");
    assert.ok(elapsed < 1500, `Expected fast fallback under 1500ms, got ${elapsed}ms`);
});

test("Overall analysis deadline enforces 504 timeout when all providers stall", async () => {
    const slowPrimary = makeProvider("slow-primary", () => new Promise(() => {}));
    const slowSecondary = makeProvider("slow-secondary", () => new Promise(() => {}));

    const startedAt = Date.now();
    await assert.rejects(
        () => generateWithFallback(
            { systemPrompt: "sys", userPrompt: "usr" },
            [slowPrimary, slowSecondary],
            { maxRetries: 1, timeoutMs: 120, totalDeadlineMs: 260 }
        ),
        (err) => {
            assert.equal(err.statusCode, 504);
            assert.equal(err.code, "AI_DEADLINE_EXCEEDED");
            assert.match(err.message, /time limit|deadline|timed out/i);
            return true;
        }
    );
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed < 1000, `Expected bounded overall deadline under 1000ms, took ${elapsed}ms`);
});

test("Primary provider 429 rate limit falls back cleanly to secondary provider", async () => {
    let secondaryCalls = 0;
    const rateLimitedPrimary = makeProvider("primary", async () => {
        const err = new Error("429 Too Many Requests: Rate limit reached");
        err.statusCode = 429;
        throw err;
    });
    const secondary = makeProvider("secondary", async () => {
        secondaryCalls += 1;
        return "{\"ok\":\"secondary\"}";
    });

    const result = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "usr" },
        [rateLimitedPrimary, secondary],
        { maxRetries: 0, timeoutMs: 1000, totalDeadlineMs: 3000 }
    );

    assert.equal(result.provider, "secondary");
    assert.equal(secondaryCalls, 1);
    assert.equal(result.fallbackErrors.length, 1);
    assert.match(result.fallbackErrors[0].reason, /429|rate limit/i);
});

test("Secondary provider succeeds after primary 503 transient failure", async () => {
    const primary = makeProvider("primary", async () => {
        throw new Error("503 Service Unavailable");
    });
    const secondary = makeProvider("secondary", async () => "{\"secondarySuccess\":true}");

    const result = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "usr" },
        [primary, secondary],
        { maxRetries: 0, timeoutMs: 1000, totalDeadlineMs: 3000 }
    );

    assert.equal(result.provider, "secondary");
    assert.equal(result.rawText, "{\"secondarySuccess\":true}");
});

test("All providers unavailable throws controlled 503 AI_PROVIDERS_UNAVAILABLE", async () => {
    const p1 = makeProvider("p1", async () => {
        throw new Error("500 upstream error");
    });
    const p2 = makeProvider("p2", async () => {
        throw new Error("502 bad gateway");
    });

    await assert.rejects(
        () => generateWithFallback(
            { systemPrompt: "sys", userPrompt: "usr" },
            [p1, p2],
            { maxRetries: 0, timeoutMs: 500, totalDeadlineMs: 2000 }
        ),
        (err) => {
            assert.equal(err.statusCode, 503);
            assert.equal(err.code, "AI_PROVIDERS_UNAVAILABLE");
            assert.equal(err.providerErrors.length, 2);
            return true;
        }
    );
});

test("Malformed output triggers correction retry and succeeds when valid JSON follows", async () => {
    let attempts = 0;
    const promptsSeen = [];
    const primary = makeProvider("primary", async ({ userPrompt }) => {
        attempts += 1;
        promptsSeen.push(userPrompt);
        if (attempts === 1) {
            return "not-json-at-all";
        }
        return JSON.stringify({ projectTitle: "Valid Project" });
    });

    const result = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "initial prompt" },
        [primary],
        {
            maxRetries: 1,
            timeoutMs: 1000,
            totalDeadlineMs: 3000,
            validateResponse: (raw) => {
                const parsed = JSON.parse(raw);
                if (!parsed.projectTitle) throw new Error("Missing projectTitle");
                return parsed;
            }
        }
    );

    assert.equal(attempts, 2);
    assert.match(promptsSeen[1], /CORRECTION REQUIRED/);
    assert.equal(result.provider, "primary");
    assert.deepEqual(result.parsed, { projectTitle: "Valid Project" });
});

test("Malformed output exhausting retries falls back cleanly to secondary provider", async () => {
    const brokenPrimary = makeProvider("primary", async () => "still invalid");
    const healthySecondary = makeProvider("secondary", async () => JSON.stringify({ projectTitle: "Recovered" }));

    const result = await generateWithFallback(
        { systemPrompt: "sys", userPrompt: "initial prompt" },
        [brokenPrimary, healthySecondary],
        {
            maxRetries: 1,
            timeoutMs: 1000,
            totalDeadlineMs: 3000,
            validateResponse: (raw) => {
                const parsed = JSON.parse(raw);
                if (!parsed.projectTitle) throw new Error("Invalid output");
                return parsed;
            }
        }
    );

    assert.equal(result.provider, "secondary");
    assert.deepEqual(result.parsed, { projectTitle: "Recovered" });
});
