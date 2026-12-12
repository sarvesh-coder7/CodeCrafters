const env = require("../../config/env");

const GEMINI_API_BASE_URL = (process.env.GEMINI_API_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");

const GEMINI_RESPONSE_SCHEMA = {
    type: "OBJECT",
    required: ["projectTitle", "brief", "confirmed", "unclear", "missing", "checklist", "questions"],
    properties: {
        projectTitle: { type: "STRING" },
        brief: {
            type: "OBJECT",
            required: [
                "overview",
                "problemStatement",
                "proposedSolution",
                "objectives",
                "targetUsers",
                "scope",
                "functionalRequirements",
                "constraints",
                "deliverables"
            ],
            properties: {
                overview: { type: "STRING" },
                problemStatement: { type: "STRING" },
                proposedSolution: { type: "STRING" },
                objectives: { type: "ARRAY", items: { type: "STRING" } },
                targetUsers: { type: "ARRAY", items: { type: "STRING" } },
                scope: { type: "STRING" },
                functionalRequirements: { type: "ARRAY", items: { type: "STRING" } },
                constraints: { type: "ARRAY", items: { type: "STRING" } },
                deliverables: { type: "ARRAY", items: { type: "STRING" } }
            }
        },
        confirmed: {
            type: "ARRAY",
            items: {
                type: "OBJECT",
                required: ["id", "text", "evidence"],
                properties: {
                    id: { type: "STRING" },
                    text: { type: "STRING" },
                    evidence: {
                        type: "OBJECT",
                        required: ["quote", "sourceType", "filename", "pageNumber"],
                        properties: {
                            quote: { type: "STRING" },
                            sourceType: { type: "STRING", enum: ["conversation", "document", "image"] },
                            filename: { type: "STRING", nullable: true },
                            pageNumber: { type: "INTEGER", nullable: true }
                        }
                    }
                }
            }
        },
        unclear: { type: "ARRAY", items: { type: "STRING" } },
        missing: { type: "ARRAY", items: { type: "STRING" } },
        checklist: {
            type: "ARRAY",
            items: {
                type: "OBJECT",
                required: ["id", "title", "description", "category", "priority", "status", "sourceRequirementId", "reason"],
                properties: {
                    id: { type: "STRING" },
                    title: { type: "STRING" },
                    description: { type: "STRING" },
                    category: { type: "STRING", enum: ["deliverable", "pending_decision", "missing_requirement"] },
                    priority: { type: "STRING", enum: ["high", "medium", "low"] },
                    status: { type: "STRING", enum: ["pending", "in_progress", "completed"] },
                    sourceRequirementId: { type: "STRING", nullable: true },
                    reason: { type: "STRING" }
                }
            }
        },
        questions: { type: "ARRAY", items: { type: "STRING" } }
    }
};

function parseRetryAfterMs(headerValue) {
    if (!headerValue) return 0;
    const str = String(headerValue).trim();
    if (/^\d+(\.\d+)?$/.test(str)) {
        return Math.ceil(Number(str) * 1000);
    }
    const parsedDate = Date.parse(str);
    if (!Number.isNaN(parsedDate)) {
        return Math.max(0, parsedDate - Date.now());
    }
    return 0;
}

function supportsVision() {
    if (process.env.GEMINI_SUPPORTS_VISION === "false") return false;
    if (process.env.GEMINI_SUPPORTS_VISION === "true") return true;
    return /gemini-(?:1\.5|2\.|3\.|pro-vision)/i.test(String(env.ai.gemini.model || ""));
}

function getCapabilities() {
    return {
        text: true,
        vision: supportsVision(),
        structuredJson: true,
        model: env.ai.gemini.model || null
    };
}

function createMissingConfigError(missingField) {
    const err = new Error(
        `Gemini API credentials are missing (${missingField}). Configure GEMINI_API_KEY and GEMINI_MODEL in backend/.env.`
    );
    err.statusCode = 503;
    err.code = "GEMINI_CONFIG_MISSING";
    return err;
}

async function generateWithGemini({ systemPrompt, userPrompt, images = [], timeoutMs }) {
    const { apiKey, model } = env.ai.gemini;

    if (!String(apiKey || "").trim()) {
        throw createMissingConfigError("GEMINI_API_KEY");
    }

    if (!String(model || "").trim()) {
        throw createMissingConfigError("GEMINI_MODEL");
    }

    if (images.length > 0 && !supportsVision()) {
        throw new Error(`Gemini model "${model}" does not support image inputs.`);
    }

    const baseUrl = (process.env.GEMINI_API_BASE_URL || GEMINI_API_BASE_URL).replace(/\/+$/, "");
    const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

    const parts = [{ text: userPrompt }];
    for (const img of images) {
        parts.push({
            inlineData: {
                mimeType: img.mime,
                data: img.base64
            }
        });
    }

    const effectiveTimeoutMs = timeoutMs || env.ai.timeoutMs;
    let response;
    try {
        response = await fetch(endpoint, {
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
                    responseMimeType: "application/json",
                    responseSchema: GEMINI_RESPONSE_SCHEMA
                }
            }),
            signal: AbortSignal.timeout(effectiveTimeoutMs)
        });
    } catch (fetchErr) {
        if (fetchErr && (fetchErr.name === "TimeoutError" || fetchErr.name === "AbortError")) {
            const timeoutErr = new Error(`gemini timed out after ${effectiveTimeoutMs}ms`);
            timeoutErr.statusCode = 504;
            timeoutErr.code = "GEMINI_TIMEOUT";
            throw timeoutErr;
        }
        throw fetchErr;
    }

    if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        let detail = rawErr;
        try {
            const parsedErr = JSON.parse(rawErr);
            detail = parsedErr?.error?.message || rawErr;
        } catch (_err) {}

        const safeDetail = String(detail || "").slice(0, 200);
        const err = new Error(`Gemini API HTTP ${response.status}${safeDetail ? `: ${safeDetail}` : ""}`);
        err.status = response.status;
        if (response.status === 429) {
            const retryAfterMs = parseRetryAfterMs(response.headers?.get?.("retry-after"));
            if (retryAfterMs > 0) {
                err.retryAfterMs = retryAfterMs;
            }
        }
        throw err;
    }

    const data = await response.json();
    const candidate = data?.candidates?.[0];
    const responseParts = candidate?.content?.parts;
    const text = Array.isArray(responseParts)
        ? responseParts
            .map((part) => (!part?.thought && typeof part?.text === "string" ? part.text : ""))
            .filter(Boolean)
            .join("")
        : "";

    if (!text) {
        const finishReason = candidate?.finishReason || data?.promptFeedback?.blockReason || "";
        throw new Error(
            finishReason
                ? `Gemini API returned an empty response (${finishReason}).`
                : "Gemini API returned an empty response."
        );
    }

    return text;
}

function isConfigured() {
    const { apiKey, model } = env.ai.gemini;
    return Boolean(String(apiKey || "").trim() && String(model || "").trim());
}

function isKeyFormatValid() {
    const { apiKey } = env.ai.gemini;
    return /^AIza/.test(String(apiKey || "").trim());
}

module.exports = {
    name: "gemini",
    GEMINI_RESPONSE_SCHEMA,
    isConfigured,
    isKeyFormatValid,
    supportsVision,
    getCapabilities,
    generate: generateWithGemini
};
