const env = require("../../config/env");

async function generateWithAstra({ systemPrompt, userPrompt, images = [] }) {
    const { apiKey, baseUrl, model } = env.ai.astra;

    if (!apiKey || !baseUrl || !model) {
        const missing = [];
        if (!apiKey) missing.push("ASTRA_API_KEY");
        if (!baseUrl) missing.push("ASTRA_BASE_URL");
        if (!model) missing.push("ASTRA_MODEL");
        throw new Error(`Astra AI configuration incomplete (missing: ${missing.join(", ")}).`);
    }

    const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;

    const userContent = [{ type: "text", text: userPrompt }];
    for (const img of images) {
        userContent.push({
            type: "image_url",
            image_url: {
                url: `data:${img.mime};base64,${img.base64}`
            }
        });
    }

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
        signal: AbortSignal.timeout(env.ai.timeoutMs)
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
    generate: generateWithAstra
};
