const { z } = require("zod");

const nullableString = (fallback = "") =>
    z.preprocess((v) => (v === null || v === undefined ? fallback : String(v)), z.string());

const nullableStringArray = () =>
    z.preprocess(
        (v) => (Array.isArray(v) ? v.filter((x) => x !== null && x !== undefined).map((x) => String(x)) : []),
        z.array(z.string())
    );

const evidenceItemSchema = z.object({
    requirement: nullableString(""),
    classification: z.enum(["CONFIRMED", "UNCLEAR", "MISSING"]).default("CONFIRMED"),
    sourcePhrase: nullableString(""),
    sourceType: z.enum(["conversation", "document", "image", "none"]).default("conversation"),
    filename: z.string().nullable().default(null),
    pageNumber: z.union([z.number(), z.string()]).nullable().default(null),
    confidenceNote: nullableString("").optional().default("")
});

const blueprintSchema = z.object({
    projectOverview: z.object({
        projectName: z.string().default(""),
        projectType: z.string().default(""),
        projectCategory: z.string().default(""),
        oneLineDescription: z.string().default(""),
        detailedExplanation: z.string().default(""),
        problemStatement: z.string().default(""),
        proposedSolution: z.string().default(""),
        objectives: z.array(z.string()).default([]),
        targetAudience: z.array(z.string()).default([]),
        businessValue: z.string().default("")
    }).default({}),
    projectWorkflow: z.object({
        summary: z.string().default(""),
        steps: z.array(z.object({
            stepNumber: z.union([z.number(), z.string()]).default(1),
            actor: z.string().default(""),
            action: z.string().default(""),
            systemResponse: z.string().default("")
        })).default([]),
        roleWorkflows: z.array(z.object({
            role: z.string().default(""),
            steps: z.array(z.string()).default([])
        })).default([])
    }).default({}),
    userRoles: z.array(z.object({
        role: z.string().default(""),
        responsibilities: z.array(z.string()).default([]),
        dashboardAccess: z.string().default(""),
        availableActions: z.array(z.string()).default([]),
        restrictedActions: z.array(z.string()).default([]),
        dataPermissions: z.string().default("")
    })).default([]),
    featuresAndModules: z.object({
        modules: z.array(z.object({
            module: z.string().default(""),
            feature: z.string().default(""),
            explanation: z.string().default(""),
            user: z.string().default(""),
            priority: z.string().default("Medium"),
            classification: z.string().default("Recommended"),
            developmentPhase: z.string().default("MVP"),
            dependencies: z.string().default("")
        })).default([]),
        featureCategories: z.object({
            core: z.array(z.string()).default([]),
            supporting: z.array(z.string()).default([]),
            recommended: z.array(z.string()).default([]),
            advanced: z.array(z.string()).default([]),
            futureEnhancements: z.array(z.string()).default([])
        }).default({})
    }).default({}),
    technologyStack: z.object({
        rationale: z.string().default(""),
        recommendedStack: z.object({
            frontend: z.string().default(""),
            backend: z.string().default(""),
            database: z.string().default(""),
            authentication: z.string().default(""),
            storage: z.string().default(""),
            additionalTools: z.string().default(""),
            deployment: z.string().default("")
        }).default({}),
        stackDetails: z.array(z.object({
            layer: z.string().default(""),
            technology: z.string().default(""),
            whatItIs: z.string().default(""),
            whyRecommended: z.string().default(""),
            howUsed: z.string().default(""),
            advantages: z.string().default(""),
            tradeoffs: z.string().default("")
        })).default([]),
        alternatives: z.array(z.string()).default([])
    }).default({}),
    databaseDesign: z.object({
        approach: z.string().default(""),
        tables: z.array(z.object({
            tableName: z.string().default(""),
            purpose: z.string().default(""),
            columns: z.array(z.string()).default([]),
            primaryKey: z.string().default("id"),
            foreignKeys: z.array(z.string()).default([]),
            relationships: z.string().default(""),
            constraints: z.array(z.string()).default([]),
            indexes: z.array(z.string()).default([])
        })).default([]),
        relationshipSummary: z.array(z.string()).default([]),
        securityAndIntegrity: z.array(z.string()).default([])
    }).default({}),
    uiUxStructure: z.object({
        designPrinciples: z.array(z.string()).default([]),
        pages: z.array(z.object({
            pageName: z.string().default(""),
            purpose: z.string().default(""),
            accessibleBy: z.string().default(""),
            components: z.array(z.string()).default([]),
            mainActions: z.array(z.string()).default([]),
            dataDisplayed: z.array(z.string()).default([]),
            navigationFlow: z.string().default("")
        })).default([])
    }).default({}),
    backendAndApis: z.object({
        architectureOverview: z.string().default(""),
        modules: z.array(z.string()).default([]),
        authAndAuthorization: z.string().default(""),
        fileHandling: z.string().default(""),
        backgroundJobs: z.string().default(""),
        endpoints: z.array(z.object({
            method: z.string().default("GET"),
            endpoint: z.string().default(""),
            purpose: z.string().default(""),
            authRequired: z.union([z.boolean(), z.string()]).default(true),
            requestPayload: z.string().default(""),
            expectedResponse: z.string().default("")
        })).default([])
    }).default({}),
    userJourneys: z.array(z.object({
        title: z.string().default(""),
        role: z.string().default(""),
        steps: z.array(z.string()).default([])
    })).default([]),
    integrations: z.object({
        essential: z.array(z.object({
            service: z.string().default(""),
            purpose: z.string().default(""),
            functionality: z.string().default("")
        })).default([]),
        optional: z.array(z.object({
            service: z.string().default(""),
            purpose: z.string().default(""),
            functionality: z.string().default("")
        })).default([])
    }).default({}),
    security: z.object({
        authentication: z.string().default(""),
        authorization: z.string().default(""),
        dataProtection: z.string().default(""),
        fileUploadSecurity: z.string().default(""),
        apiSecurity: z.string().default(""),
        rateLimitingAndErrors: z.string().default(""),
        performanceAndScalability: z.string().default(""),
        privacyAndBackup: z.string().default("")
    }).default({}),
    developmentRoadmap: z.array(z.object({
        phase: z.string().default(""),
        title: z.string().default(""),
        tasks: z.array(z.string()).default([]),
        deliverables: z.array(z.string()).default([]),
        dependencies: z.string().default(""),
        priority: z.string().default("High"),
        estimatedDuration: z.string().default("Preliminary estimate pending confirmation")
    })).default([]),
    testing: z.array(z.object({
        category: z.string().default(""),
        scenarios: z.array(z.string()).default([])
    })).default([]),
    risks: z.array(z.object({
        risk: z.string().default(""),
        category: z.string().default(""),
        impact: z.string().default("Medium"),
        mitigation: z.string().default("")
    })).default([]),
    clientQuestionsGrouped: z.object({
        business: z.array(z.string()).default([]),
        functional: z.array(z.string()).default([]),
        technical: z.array(z.string()).default([]),
        design: z.array(z.string()).default([]),
        budgetAndDeployment: z.array(z.string()).default([])
    }).default({}),
    finalSummary: z.object({
        whatNeedsToBeDeveloped: z.string().default(""),
        essentialModules: z.array(z.string()).default([]),
        recommendedStackSummary: z.string().default(""),
        databaseApproach: z.string().default(""),
        mainPhases: z.array(z.string()).default([]),
        keyDecisions: z.array(z.string()).default([]),
        mvpRecommendation: z.string().default("")
    }).default({})
}).default({});

const reportBlockSchema = z.object({
    type: z.enum(["paragraph", "table", "list", "callout"]),
    text: z.string().optional(),
    content: z.string().optional(),
    label: z.string().optional(),
    intro: z.string().optional(),
    ordered: z.boolean().optional(),
    items: z.array(z.string()).optional(),
    title: z.string().optional(),
    note: z.string().optional(),
    columns: z.array(z.string()).optional(),
    rows: z.array(z.union([z.array(z.unknown()), z.record(z.unknown())])).optional()
});

const canonicalReportSchema = z.object({
    projectTitle: z.string().default(""),
    clientName: z.string().optional().default(""),
    generatedAt: z.string().optional().default(""),
    opening: z.array(reportBlockSchema).default([]),
    sections: z.array(z.object({
        title: z.string().min(1),
        blocks: z.array(reportBlockSchema).default([])
    })).default([])
}).optional();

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
    limitations: z.array(z.string()).default([]),
    blueprint: blueprintSchema,
    report: canonicalReportSchema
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

function deriveProjectTitleFromContext(sourceContext = "") {
    const clean = String(sourceContext || "")
        .replace(/\[SOURCE:[^\]]+\]/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!clean) return "";
    const firstSentence = clean.split(/[.!?\n]/)[0].trim();
    const words = firstSentence.split(" ").filter(Boolean).slice(0, 7).join(" ");
    if (!words) return "";
    return words.length > 60 ? `${words.slice(0, 57).trim()}...` : words;
}

function normalizeRawAnalysisPayload(raw, options = {}) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error("AI provider returned a non-object JSON payload.");
    }

    const normalized = { ...raw };

    const candidateTitle = [
        normalized.projectTitle,
        normalized.title,
        normalized.project_title,
        normalized.blueprint?.projectOverview?.projectName,
        normalized.report?.projectTitle,
        deriveProjectTitleFromContext(options.sourceContext)
    ]
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .find((v) => v.length > 0);

    if (candidateTitle) {
        normalized.projectTitle = candidateTitle;
    }

    if (normalized.projectOverview === null || normalized.projectOverview === undefined) {
        normalized.projectOverview = normalized.blueprint?.projectOverview?.detailedExplanation || "";
    }
    if (normalized.projectObjective === null || normalized.projectObjective === undefined) {
        normalized.projectObjective = normalized.blueprint?.projectOverview?.proposedSolution || "";
    }
    if (typeof normalized.budget === "number") {
        normalized.budget = String(normalized.budget);
    }
    if (typeof normalized.timeline === "number") {
        normalized.timeline = String(normalized.timeline);
    }
    for (const arrField of [
        "targetUsers", "deliverables", "functionalRequirements", "nonFunctionalRequirements",
        "pagesAndModules", "designRequirements", "constraints", "responsibilities",
        "acceptanceCriteria", "confirmed", "unclear", "missing", "clientQuestions",
        "suggestionsNotConfirmed", "limitations"
    ]) {
        if (normalized[arrField] === null) {
            normalized[arrField] = [];
        } else if (Array.isArray(normalized[arrField])) {
            normalized[arrField] = normalized[arrField]
                .filter((x) => x !== null && x !== undefined)
                .map((x) => (typeof x === "string" ? x : JSON.stringify(x)));
        }
    }
    if (normalized.developerHandoff && typeof normalized.developerHandoff === "object") {
        const dh = { ...normalized.developerHandoff };
        for (const strKey of ["projectOverview", "projectScope", "userWorkflow", "finalImplementationReadiness"]) {
            if (dh[strKey] === null) dh[strKey] = "";
        }
        normalized.developerHandoff = dh;
    }

    // Ensure the response actually contains meaningful brief data
    const hasCoreContent = Boolean(
        (typeof normalized.projectOverview === "string" && normalized.projectOverview.trim()) ||
        (Array.isArray(normalized.confirmed) && normalized.confirmed.length > 0) ||
        (Array.isArray(normalized.functionalRequirements) && normalized.functionalRequirements.length > 0)
    );
    if (!hasCoreContent && !normalized.projectTitle) {
        throw new Error("AI output failed schema validation: projectTitle and core brief content are empty.");
    }

    return normalized;
}

function parseAndValidateAnalysis(rawText, options = {}) {
    const parsedJson = extractJsonFromText(rawText);
    const normalized = normalizeRawAnalysisPayload(parsedJson, options);
    const result = analysisOutputSchema.safeParse(normalized);
    if (!result.success) {
        const issues = result.error.errors.map(e => `${e.path.join(".")}: ${e.message}`).join("; ");
        throw new Error(`AI output failed schema validation: ${issues}`);
    }
    return result.data;
}

module.exports = {
    analysisOutputSchema,
    extractJsonFromText,
    normalizeRawAnalysisPayload,
    parseAndValidateAnalysis
};
