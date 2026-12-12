const env = require("../../config/env");

function supportsVision() {
    if (process.env.ASTRA_SUPPORTS_VISION === "true") return true;
    if (process.env.ASTRA_SUPPORTS_VISION === "false") return false;
    return /vision|gpt-4o|gpt-4\.1|claude-3|claude-4|gemini|scout|maverick/i.test(String(env.ai.astra.model || ""));
}

function getCapabilities() {
    return {
        text: true,
        vision: supportsVision(),
        model: env.ai.astra.model || null
    };
}

async function generateWithAstra({ systemPrompt, userPrompt, images = [], timeoutMs }) {
    const { apiKey, baseUrl, model } = env.ai.astra;

    if (!apiKey || !baseUrl || !model) {
        const missing = [];
        if (!apiKey) missing.push("ASTRA_API_KEY");
        if (!baseUrl) missing.push("ASTRA_BASE_URL");
        if (!model) missing.push("ASTRA_MODEL");
        throw new Error(`Astra AI configuration incomplete (missing: ${missing.join(", ")}).`);
    }

    if (images.length > 0 && !supportsVision()) {
        throw new Error(`Astra AI model "${model}" does not support image inputs.`);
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
            response_format: { type: "json_object" },
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userContent }
            ]
        }),
        signal: AbortSignal.timeout(timeoutMs || env.ai.timeoutMs)
    });

    if (!response.ok) {
        throw new Error(`Astra AI HTTP ${response.status}`);
    }

    const data = await response.json();
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) {
        throw new Error("Astra AI returned an empty response.");
    }

    return content;
}

function isConfigured() {
    const { apiKey, baseUrl, model } = env.ai.astra;
    return Boolean(apiKey && baseUrl && model);
}

module.exports = {
    name: "astra",
    isConfigured,
    supportsVision,
    getCapabilities,
    generate: generateWithAstra
};
