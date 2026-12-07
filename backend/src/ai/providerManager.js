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

const MAX_TRANSIENT_WAIT_MS = 8000;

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

async function callWithRetries(provider, payload, maxRetries) {
    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            return await provider.generate(payload);
        } catch (err) {
            lastErr = err;
            const canRetry = attempt < maxRetries && isTransientError(err);
            if (!canRetry) {
                throw err;
            }
            const backoffMs = Math.min(800 * Math.pow(2, attempt), MAX_TRANSIENT_WAIT_MS);
            const delayMs = err.retryAfterMs
                ? Math.min(Math.max(err.retryAfterMs, backoffMs), MAX_TRANSIENT_WAIT_MS)
                : backoffMs;
            logger.warn(`[AI ProviderManager] Transient error on "${provider.name}" (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delayMs}ms`);
            await sleep(delayMs);
        }
    }
    throw lastErr;
}

async function generateAndValidateWithProvider(provider, payload, maxRetries, validateResponse) {
    let rawText = await callWithRetries(provider, payload, maxRetries);

    if (typeof validateResponse !== "function") {
        return { rawText, parsed: null };
    }

    try {
        const parsed = validateResponse(rawText);
        return { rawText, parsed };
    } catch (validationErr) {
        logger.warn(`[AI ProviderManager] Output validation failed on "${provider.name}": ${validationErr.message}. Attempting single correction retry.`);
        const correctionPayload = {
            ...payload,
            userPrompt: `${payload.userPrompt}\n\nCORRECTION REQUIRED: Your previous JSON response failed schema validation (${validationErr.message}). Return ONLY valid JSON matching the required schema with a non-empty "projectTitle" and complete project brief fields.`
        };
        rawText = await provider.generate(correctionPayload);
        const parsed = validateResponse(rawText);
        return { rawText, parsed };
    }
}

async function generateWithFallback(payload, customProviders = null, options = {}) {
    const providers = Array.isArray(customProviders) ? customProviders : getOrderedProviders();
    const maxRetries = options.maxRetries !== undefined ? options.maxRetries : env.ai.maxRetries;
    const validateResponse = options.validateResponse;
    const errors = [];

    for (const provider of providers) {
        if (typeof provider.isConfigured === "function" && !provider.isConfigured()) {
            const reason = `${provider.name} is not configured`;
            errors.push({ provider: provider.name, reason });
            continue;
        }

        try {
            logger.info(`[AI ProviderManager] Attempting analysis with provider "${provider.name}"`);
            const { rawText, parsed } = await generateAndValidateWithProvider(
                provider,
                payload,
                maxRetries,
                validateResponse
            );
            logger.info(`[AI ProviderManager] Provider "${provider.name}" succeeded and passed validation`);
            return {
                provider: provider.name,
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
        }
    }

    const summary = errors.map((e) => `${e.provider}: ${e.reason}`).join(" | ");
    const error = new Error(
        `All AI providers are currently unavailable (${summary}). Please check your API configuration and try again.`
    );
    error.statusCode = 503;
    throw error;
}

function getAiHealth() {
    const ordered = getOrderedProviders();
    const providers = ordered.map((p) => {
        const cfg = env.ai[p.name] || {};
        const configured = typeof p.isConfigured === "function" ? p.isConfigured() : true;
        const entry = {
            name: p.name,
            configured,
            model: cfg.model || null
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
        primaryConfigured: env.ai.primaryProvider,
        activePrimary,
        fallbackOrder: ordered.map((p) => p.name),
        providers
    };
}

module.exports = {
    generateWithFallback,
    getAiHealth,
    getOrderedProviders,
    isTransientError
};
