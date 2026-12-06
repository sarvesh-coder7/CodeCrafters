const astraProvider = require("./providers/astraProvider");
const geminiProvider = require("./providers/geminiProvider");
const grokProvider = require("./providers/grokProvider");

const DEFAULT_PROVIDERS = [astraProvider, geminiProvider, grokProvider];

async function generateWithFallback(payload, providers = DEFAULT_PROVIDERS) {
    const errors = [];

    for (const provider of providers) {
        try {
            const rawText = await provider.generate(payload);
            return {
                provider: provider.name,
                rawText,
                fallbackErrors: errors
            };
        } catch (err) {
            const reason = err && err.message ? err.message : "Unknown provider error";
            console.warn(`[AI ProviderManager] Provider "${provider.name}" failed: ${reason}`);
            errors.push({
                provider: provider.name,
                reason
            });
        }
    }

    const summary = errors.map(e => `${e.provider}: ${e.reason}`).join(" | ");
    const error = new Error(
        `All AI providers are currently unavailable (${summary}). Please check your API configuration and try again.`
    );
    error.statusCode = 503;
    throw error;
}

module.exports = {
    generateWithFallback
};
