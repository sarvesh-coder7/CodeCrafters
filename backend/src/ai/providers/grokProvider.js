const env = require("../../config/env");

async function generateWithGrok({ systemPrompt, userPrompt, images = [] }) {
    const { apiKey, baseUrl, model } = env.ai.grok;

    if (!apiKey) {
        throw new Error("Grok API configuration incomplete (missing: GROK_API_KEY).");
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
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userContent }
            ]
        }),
        signal: AbortSignal.timeout(env.ai.timeoutMs)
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
    generate: generateWithGrok
};
