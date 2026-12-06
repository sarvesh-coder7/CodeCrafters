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
    if (/http (400|401|403|404)\b/.test(msg)) return false;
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
            const delayMs = Math.min(400 * Math.pow(2, attempt), 3000);
            logger.warn(`[AI ProviderManager] Transient error on "${provider.name}" (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delayMs}ms`);
            await sleep(delayMs);
        }
    }
    throw lastErr;
}

async function generateWithFallback(payload, customProviders = null, options = {}) {
    const providers = Array.isArray(customProviders) ? customProviders : getOrderedProviders();
    const maxRetries = options.maxRetries !== undefined ? options.maxRetries : env.ai.maxRetries;
    const errors = [];

    for (const provider of providers) {
        if (typeof provider.isConfigured === "function" && !provider.isConfigured()) {
            const reason = `${provider.name} is not configured`;
            errors.push({ provider: provider.name, reason });
            continue;
        }

        try {
            logger.info(`[AI ProviderManager] Attempting analysis with provider "${provider.name}"`);
            const rawText = await callWithRetries(provider, payload, maxRetries);
            logger.info(`[AI ProviderManager] Provider "${provider.name}" succeeded`);
            return {
                provider: provider.name,
                rawText,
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
        return {
            name: p.name,
            configured: typeof p.isConfigured === "function" ? p.isConfigured() : true,
            model: cfg.model || null
        };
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
