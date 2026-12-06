const env = require("../../config/env");

async function generateWithGemini({ systemPrompt, userPrompt, images = [] }) {
    const { apiKey, model } = env.ai.gemini;

    if (!apiKey) {
        throw new Error("Gemini API configuration incomplete (missing: GEMINI_API_KEY).");
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const parts = [{ text: userPrompt }];
    for (const img of images) {
        parts.push({
            inlineData: {
                mimeType: img.mime,
                data: img.base64
            }
        });
    }

    const response = await fetch(endpoint, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            systemInstruction: {
                parts: [{ text: systemPrompt }]
            },
            contents: [
                {
                    role: "user",
                    parts
                }
            ],
            generationConfig: {
                temperature: 0.2,
                responseMimeType: "application/json"
            }
        }),
        signal: AbortSignal.timeout(env.ai.timeoutMs)
    });

    if (!response.ok) {
        throw new Error(`Gemini API HTTP ${response.status}`);
    }

    const data = await response.json();
    const text =
        data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        data.candidates[0].content.parts &&
        data.candidates[0].content.parts[0] &&
        data.candidates[0].content.parts[0].text;

    if (!text) {
        throw new Error("Gemini API returned an empty response.");
    }

    return text;
}

function isConfigured() {
    const { apiKey, model } = env.ai.gemini;
    return Boolean(apiKey && model);
}

module.exports = {
    name: "gemini",
    isConfigured,
    generate: generateWithGemini
};
