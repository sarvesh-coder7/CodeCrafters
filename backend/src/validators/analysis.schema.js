const { z } = require("zod");

const evidenceItemSchema = z.object({
    requirement: z.string().default(""),
    classification: z.enum(["CONFIRMED", "UNCLEAR", "MISSING"]).default("CONFIRMED"),
    sourcePhrase: z.string().default(""),
    sourceType: z.enum(["conversation", "document", "image", "none"]).default("conversation"),
    filename: z.string().nullable().default(null),
    pageNumber: z.union([z.number(), z.string()]).nullable().default(null),
    confidenceNote: z.string().optional().default("")
});

const analysisOutputSchema = z.object({
    projectTitle: z.string().min(1).default("Untitled Project Brief"),
    projectOverview: z.string().default(""),
    projectObjective: z.string().default(""),
    targetUsers: z.array(z.string()).default([]),
    deliverables: z.array(z.string()).default([]),
    functionalRequirements: z.array(z.string()).default([]),
    nonFunctionalRequirements: z.array(z.string()).default([]),
    pagesAndModules: z.array(z.string()).default([]),
    designRequirements: z.array(z.string()).default([]),
    constraints: z.array(z.string()).default([]),
    timeline: z.string().nullable().default(null),
    budget: z.string().nullable().default(null),
    responsibilities: z.array(z.string()).default([]),
    acceptanceCriteria: z.array(z.string()).default([]),
    confirmed: z.array(z.string()).default([]),
    unclear: z.array(z.string()).default([]),
    missing: z.array(z.string()).default([]),
    sourceEvidence: z.array(evidenceItemSchema).default([]),
    clientQuestions: z.array(z.string()).default([]),
    developerHandoff: z.object({
        projectOverview: z.string().default(""),
        projectScope: z.string().default(""),
        functionalRequirements: z.array(z.string()).default([]),
        nonFunctionalRequirements: z.array(z.string()).default([]),
        pagesAndModules: z.array(z.string()).default([]),
        userWorkflow: z.string().default(""),
        dataAndInputRequirements: z.array(z.string()).default([]),
        deliverables: z.array(z.string()).default([]),
        acceptanceCriteria: z.array(z.string()).default([]),
        constraintsAndDependencies: z.array(z.string()).default([]),
        openQuestions: z.array(z.string()).default([]),
        developerNotes: z.array(z.string()).default([]),
        outOfScope: z.array(z.string()).default([]),
        finalImplementationReadiness: z.string().default("Requires important client clarification.")
    }).default({}),
    suggestionsNotConfirmed: z.array(z.string()).default([]),
    implementationReadiness: z.string().default("Requires important client clarification."),
    limitations: z.array(z.string()).default([])
});

function extractJsonFromText(rawText) {
    if (!rawText || typeof rawText !== "string") {
        throw new Error("AI provider returned an empty response.");
    }

    const trimmed = rawText.trim();
    try {
        return JSON.parse(trimmed);
    } catch (_err) {
        const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (fenceMatch && fenceMatch[1]) {
            return JSON.parse(fenceMatch[1].trim());
        }
        const firstBrace = trimmed.indexOf("{");
        const lastBrace = trimmed.lastIndexOf("}");
        if (firstBrace !== -1 && lastBrace > firstBrace) {
            return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
        }
        throw new Error("AI provider returned malformed JSON.");
    }
}

function parseAndValidateAnalysis(rawText) {
    const parsedJson = extractJsonFromText(rawText);
    const result = analysisOutputSchema.safeParse(parsedJson);
    if (!result.success) {
        const issues = result.error.errors.map(e => `${e.path.join(".")}: ${e.message}`).join("; ");
        throw new Error(`AI output failed schema validation: ${issues}`);
    }
    return result.data;
}

module.exports = {
    analysisOutputSchema,
    parseAndValidateAnalysis
};
