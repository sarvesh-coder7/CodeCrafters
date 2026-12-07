const env = require("../../config/env");

function parseDurationMs(headerValue) {
    if (!headerValue) return 0;
    const str = String(headerValue).trim();
    if (/^\d+(\.\d+)?$/.test(str)) {
        return Math.ceil(Number(str) * 1000);
    }
    let totalMs = 0;
    const minMatch = str.match(/(\d+(?:\.\d+)?)m/i);
    const secMatch = str.match(/(\d+(?:\.\d+)?)s/i);
    if (minMatch) totalMs += Number(minMatch[1]) * 60000;
    if (secMatch) totalMs += Number(secMatch[1]) * 1000;
    return Math.ceil(totalMs);
}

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
            max_tokens: 4500,
            response_format: { type: "json_object" },
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userMessageContent }
            ]
        }),
        signal: AbortSignal.timeout(env.ai.timeoutMs)
    });

    if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        let detail = rawErr;
        try {
            const parsedErr = JSON.parse(rawErr);
            detail = parsedErr?.error?.message || rawErr;
        } catch (_err) {}

        const err = new Error(`Groq API HTTP ${response.status}${detail ? `: ${String(detail).slice(0, 180)}` : ""}`);
        err.status = response.status;

        if (response.status === 429) {
            const retryAfterMs =
                parseDurationMs(response.headers.get("retry-after")) ||
                parseDurationMs(response.headers.get("x-ratelimit-reset-tokens"));
            if (retryAfterMs > 0) {
                err.retryAfterMs = retryAfterMs;
            }
        }
        throw err;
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
