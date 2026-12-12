const env = require("../config/env");
const logger = require("../utils/logger");
const astraProvider = require("./providers/astraProvider");
const geminiProvider = require("./providers/geminiProvider");
const groqProvider = require("./providers/groqProvider");
const grokProvider = require("./providers/grokProvider");

const PROVIDER_REGISTRY = {
    groq: groqProvider,
    gemini: geminiProvider,
    astra: astraProvider,
    grok: grokProvider
};

const MAX_TRANSIENT_WAIT_MS = 5000;
const MIN_ATTEMPT_BUDGET_MS = 200;

function providerSupportsVision(provider) {
    if (!provider) return false;
    if (typeof provider.supportsVision === "function") {
        return Boolean(provider.supportsVision());
    }
    if (typeof provider.getCapabilities === "function") {
        return Boolean(provider.getCapabilities()?.vision);
    }
    return Boolean(provider.capabilities && provider.capabilities.vision);
}

function getOrderedProviders() {
    const order = [env.ai.primaryProvider, ...env.ai.fallbackProviders];
    const seen = new Set();
    const ordered = [];

    for (const key of order) {
        if (!key || seen.has(key) || !PROVIDER_REGISTRY[key]) continue;
        seen.add(key);
        ordered.push(PROVIDER_REGISTRY[key]);
    }

    for (const [key, provider] of Object.entries(PROVIDER_REGISTRY)) {
        if (!seen.has(key)) {
            seen.add(key);
            ordered.push(provider);
        }
    }

    return ordered;
}

function isTransientError(err) {
    const msg = String(err && err.message ? err.message : "").toLowerCase();
    if (msg.includes("configuration incomplete")) return false;
    if (msg.includes("does not support image inputs")) return false;
    if (msg.includes("quota exceeded") || msg.includes("insufficient_quota")) return false;
    if (/http (400|401|403|404)\b/.test(msg)) return false;
    if (err && err.retryAfterMs && err.retryAfterMs > 12000) return false;
    if (/http (408|429|500|502|503|504)\b/.test(msg)) return true;
    if (msg.includes("timeout") || msg.includes("timed out") || msg.includes("aborted")) return true;
    if (msg.includes("fetch failed") || msg.includes("network") || msg.includes("econnreset") || msg.includes("enotfound")) return true;
    return false;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function createDeadlineError() {
    const err = new Error("Analysis exceeded the overall processing time limit. Please try again.");
    err.statusCode = 504;
    err.code = "AI_DEADLINE_EXCEEDED";
    return err;
}

function createAbortedError() {
    const err = new Error("Analysis request was cancelled before completion.");
    err.statusCode = 499;
    err.code = "REQUEST_ABORTED";
    return err;
}

async function runProviderWithBudget(provider, payload, timeoutMs, signal = null) {
    if (signal?.aborted) {
        throw createAbortedError();
    }
    let timer = null;
    let onAbort = null;
    try {
        const timeoutPromise = new Promise((_, reject) => {
            timer = setTimeout(() => {
                const err = new Error(`${provider.name} timed out after ${timeoutMs}ms`);
                err.statusCode = 504;
                reject(err);
            }, timeoutMs);
        });

        const raceList = [
            provider.generate({ ...payload, timeoutMs, ...(signal ? { signal } : {}) }),
            timeoutPromise
        ];

        if (signal) {
            raceList.push(new Promise((_, reject) => {
                onAbort = () => reject(createAbortedError());
                signal.addEventListener("abort", onAbort, { once: true });
            }));
        }

        return await Promise.race(raceList);
    } finally {
        clearTimeout(timer);
        if (signal && onAbort) {
            signal.removeEventListener("abort", onAbort);
        }
    }
}

async function callWithRetries(provider, payload, maxRetries, deadlineAt, perProviderTimeoutMs, signal = null) {
    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (signal?.aborted) {
            throw createAbortedError();
        }
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= MIN_ATTEMPT_BUDGET_MS) {
            throw createDeadlineError();
        }

        const attemptTimeoutMs = Math.min(perProviderTimeoutMs, remainingMs);
        try {
            return await runProviderWithBudget(provider, payload, attemptTimeoutMs, signal);
        } catch (err) {
            if (err && err.code === "REQUEST_ABORTED") {
                throw err;
            }
            lastErr = err;
            const postRemainingMs = deadlineAt - Date.now();
            const canRetry = !signal?.aborted && attempt < maxRetries && isTransientError(err) && postRemainingMs > 1200;
            if (!canRetry) {
                throw err;
            }
            const backoffMs = Math.min(800 * Math.pow(2, attempt), MAX_TRANSIENT_WAIT_MS);
            const rawDelayMs = err.retryAfterMs
                ? Math.min(Math.max(err.retryAfterMs, backoffMs), MAX_TRANSIENT_WAIT_MS)
                : backoffMs;
            const delayMs = Math.min(rawDelayMs, Math.max(50, postRemainingMs - MIN_ATTEMPT_BUDGET_MS));
            logger.warn(`[AI ProviderManager] Transient error on "${provider.name}" (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delayMs}ms`);
            await sleep(delayMs);
        }
    }
    throw lastErr;
}

async function generateAndValidateWithProvider(provider, payload, maxRetries, validateResponse, deadlineAt, perProviderTimeoutMs, signal = null) {
    let rawText = await callWithRetries(provider, payload, maxRetries, deadlineAt, perProviderTimeoutMs, signal);

    if (typeof validateResponse !== "function") {
        return { rawText, parsed: null };
    }

    try {
        const parsed = validateResponse(rawText);
        return { rawText, parsed };
    } catch (validationErr) {
        if (signal?.aborted) {
            throw createAbortedError();
        }
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= MIN_ATTEMPT_BUDGET_MS) {
            throw validationErr;
        }
        logger.warn(`[AI ProviderManager] Output validation failed on "${provider.name}": ${validationErr.message}. Attempting single correction retry.`);
        const correctionPayload = {
            ...payload,
            userPrompt: `${payload.userPrompt}\n\nCORRECTION REQUIRED: Your previous JSON response failed schema validation (${validationErr.message}). Return ONLY valid JSON matching the required schema with a non-empty "projectTitle" and complete project brief fields.`
        };
        rawText = await runProviderWithBudget(provider, correctionPayload, Math.min(perProviderTimeoutMs, remainingMs), signal);
        const parsed = validateResponse(rawText);
        return { rawText, parsed };
    }
}

async function generateWithFallback(payload, customProviders = null, options = {}) {
    const providers = Array.isArray(customProviders) ? customProviders : getOrderedProviders();
    const primaryProviderName = Array.isArray(customProviders)
        ? (providers[0]?.name || env.ai.primaryProvider)
        : env.ai.primaryProvider;
    const maxRetries = options.maxRetries !== undefined ? options.maxRetries : env.ai.maxRetries;
    const perProviderTimeoutMs = options.timeoutMs !== undefined ? options.timeoutMs : env.ai.timeoutMs;
    const totalDeadlineMs = options.totalDeadlineMs !== undefined ? options.totalDeadlineMs : env.ai.totalDeadlineMs;
    const deadlineAt = Date.now() + totalDeadlineMs;
    const validateResponse = options.validateResponse;
    const signal = options.signal || null;
    const requiresVision = Boolean(options.requireVision || (Array.isArray(payload?.images) && payload.images.length > 0));
    const errors = [];

    for (const provider of providers) {
        if (signal?.aborted) {
            throw createAbortedError();
        }
        if (Date.now() >= deadlineAt - MIN_ATTEMPT_BUDGET_MS) {
            errors.push({ provider: provider.name, reason: "Skipped: overall deadline reached" });
            break;
        }

        if (typeof provider.isConfigured === "function" && !provider.isConfigured()) {
            const reason = provider.name === "gemini"
                ? "gemini credentials are missing (configure GEMINI_API_KEY and GEMINI_MODEL)"
                : `${provider.name} is not configured`;
            errors.push({ provider: provider.name, reason });
            continue;
        }

        if (requiresVision && !providerSupportsVision(provider)) {
            const reason = `${provider.name} does not support image inputs`;
            errors.push({ provider: provider.name, reason });
            continue;
        }

        try {
            logger.info(`[AI ProviderManager] Attempting analysis with provider "${provider.name}"`);
            const { rawText, parsed } = await generateAndValidateWithProvider(
                provider,
                payload,
                maxRetries,
                validateResponse,
                deadlineAt,
                perProviderTimeoutMs,
                signal
            );
            const usedFallback = Boolean(primaryProviderName && provider.name !== primaryProviderName);
            const primaryFailure = usedFallback
                ? errors.find((e) => e.provider === primaryProviderName)
                : null;
            const fallbackNotice = usedFallback
                ? `Primary provider (${primaryProviderName}) was unavailable${primaryFailure ? ` (${primaryFailure.reason})` : ""}; this analysis was generated by fallback provider "${provider.name}".`
                : "";
            logger.info(`[AI ProviderManager] Provider "${provider.name}" succeeded and passed validation`);
            return {
                provider: provider.name,
                primaryProvider: primaryProviderName,
                usedFallback,
                fallbackNotice,
                usedVision: requiresVision,
                rawText,
                parsed,
                fallbackErrors: errors
            };
        } catch (err) {
            const reason = err && err.message ? err.message : "Unknown provider error";
            logger.warn(`[AI ProviderManager] Provider "${provider.name}" failed: ${reason}`);
            errors.push({
                provider: provider.name,
                reason
            });
            if (err && (err.code === "AI_DEADLINE_EXCEEDED" || err.code === "REQUEST_ABORTED")) {
                if (err.code === "REQUEST_ABORTED") throw err;
                break;
            }
        }
    }

    const deadlineHit = errors.some((e) => /deadline|timed out/i.test(e.reason)) && Date.now() >= deadlineAt - MIN_ATTEMPT_BUDGET_MS;
    const allUnconfigured = errors.length > 0 && errors.every((e) => /not configured|credentials are missing/i.test(e.reason));
    const geminiMissingOnly = allUnconfigured && primaryProviderName === "gemini";

    const error = deadlineHit
        ? createDeadlineError()
        : geminiMissingOnly
            ? Object.assign(
                new Error("Gemini API credentials are missing (GEMINI_API_KEY). Configure GEMINI_API_KEY or a fallback AI provider in backend/.env."),
                { statusCode: 503, code: "GEMINI_CONFIG_MISSING" }
            )
            : new Error(
                requiresVision
                    ? "No vision-capable AI provider succeeded for the attached image(s)."
                    : "All AI providers are currently unavailable. Please check your API configuration and try again."
            );
    if (!error.statusCode) {
        error.statusCode = 503;
    }
    if (!error.code) {
        error.code = requiresVision ? "AI_VISION_UNAVAILABLE" : "AI_PROVIDERS_UNAVAILABLE";
    }
    error.providerErrors = errors;
    throw error;
}

function getAiHealth() {
    const ordered = getOrderedProviders();
    const providers = ordered.map((p) => {
        const cfg = env.ai[p.name] || {};
        const configured = typeof p.isConfigured === "function" ? p.isConfigured() : true;
        const capabilities = typeof p.getCapabilities === "function"
            ? p.getCapabilities()
            : { text: true, vision: providerSupportsVision(p), model: cfg.model || null };
        const entry = {
            name: p.name,
            configured,
            model: cfg.model || null,
            capabilities
        };
        if (configured && typeof p.isKeyFormatValid === "function" && !p.isKeyFormatValid()) {
            entry.warning = `${p.name.toUpperCase()}_API_KEY format appears invalid.`;
        }
        return entry;
    });

    const configuredProviders = providers.filter((p) => p.configured).map((p) => p.name);
    const activePrimary = configuredProviders.includes(env.ai.primaryProvider)
        ? env.ai.primaryProvider
        : (configuredProviders[0] || null);

    return {
        status: configuredProviders.length > 0 ? "ready" : "unconfigured",
        visionReady: providers.some((p) => p.configured && p.capabilities.vision),
        primaryConfigured: env.ai.primaryProvider,
        activePrimary,
        timeoutMs: env.ai.timeoutMs,
        totalDeadlineMs: env.ai.totalDeadlineMs,
        fallbackOrder: ordered.map((p) => p.name),
        providers
    };
}

module.exports = {
    generateWithFallback,
    getAiHealth,
    getOrderedProviders,
    providerSupportsVision,
    isTransientError
};
