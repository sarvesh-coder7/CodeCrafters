const env = require("../../config/env");

async function generateWithGroq({ systemPrompt, userPrompt, images = [] }) {
    const { apiKey, baseUrl, model } = env.ai.groq;

    if (!apiKey) {
        throw new Error("Groq API configuration incomplete (missing: GROQ_API_KEY).");
    }

    const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;

    // Use plain text when no images are attached (supported by all Groq text/reasoning models)
    let userMessageContent = userPrompt;
    if (images.length > 0 && /scout|maverick|vision/i.test(model)) {
        userMessageContent = [{ type: "text", text: userPrompt }];
        for (const img of images) {
            userMessageContent.push({
                type: "image_url",
                image_url: {
                    url: `data:${img.mime};base64,${img.base64}`
                }
            });
        }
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
                { role: "user", content: userMessageContent }
            ]
        }),
        signal: AbortSignal.timeout(env.ai.timeoutMs)
    });

    if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        throw new Error(`Groq API HTTP ${response.status}${errBody ? `: ${errBody.slice(0, 160)}` : ""}`);
    }

    const data = await response.json();
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) {
        throw new Error("Groq API returned an empty response.");
    }

    return content;
}

function isConfigured() {
    const { apiKey, baseUrl, model } = env.ai.groq;
    return Boolean(apiKey && baseUrl && model);
}

module.exports = {
    name: "groq",
    isConfigured,
    generate: generateWithGroq
};
