const env = require("../../config/env");

function supportsVision() {
    if (process.env.GROK_SUPPORTS_VISION === "true") return true;
    if (process.env.GROK_SUPPORTS_VISION === "false") return false;
    return /vision|grok-4/i.test(String(env.ai.grok.model || ""));
}

function getCapabilities() {
    return {
        text: true,
        vision: supportsVision(),
        model: env.ai.grok.model || null
    };
}

async function generateWithGrok({ systemPrompt, userPrompt, images = [], timeoutMs }) {
    const { apiKey, baseUrl, model } = env.ai.grok;

    if (!apiKey) {
        throw new Error("Grok API configuration incomplete (missing: GROK_API_KEY).");
    }

    if (images.length > 0 && !supportsVision()) {
        throw new Error(`Grok model "${model}" does not support image inputs.`);
    }

    const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;

    const userContent = images.length > 0
        ? [
            { type: "text", text: userPrompt },
            ...images.map((img) => ({
                type: "image_url",
                image_url: { url: `data:${img.mime};base64,${img.base64}` }
            }))
        ]
        : userPrompt;

    const response = await fetch(endpoint, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model,
            temperature: 0.2,
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userContent }
            ]
        }),
        signal: AbortSignal.timeout(timeoutMs || env.ai.timeoutMs)
    });

    if (!response.ok) {
        throw new Error(`Grok API HTTP ${response.status}`);
    }

    const data = await response.json();
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) {
        throw new Error("Grok API returned an empty response.");
    }

    return content;
}

function isConfigured() {
    const { apiKey, baseUrl, model } = env.ai.grok;
    return Boolean(apiKey && baseUrl && model);
}

module.exports = {
    name: "grok",
    isConfigured,
    supportsVision,
    getCapabilities,
    generate: generateWithGrok
};
