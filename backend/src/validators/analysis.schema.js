const { z } = require("zod");
const { verifySourceEvidence, formatUnverifiedRequirement } = require("../utils/sourceEvidence");
const { normalizeChecklistItem } = require("../utils/checklistUtils");

const stringListSchema = z.array(z.string().trim()).default([]);

const briefSchema = z.object({
    overview: z.string().trim().default(""),
    problemStatement: z.string().trim().default(""),
    proposedSolution: z.string().trim().default(""),
    objectives: stringListSchema,
    objective: z.string().trim().default(""),
    targetUsers: stringListSchema,
    scope: z.string().trim().default(""),
    functionalRequirements: stringListSchema,
    constraints: stringListSchema,
    deliverables: stringListSchema
}).refine(
    (brief) => (
        brief.overview.length > 0 ||
        brief.objective.length > 0 ||
        brief.objectives.length > 0 ||
        brief.problemStatement.length > 0
    ),
    { message: "brief must include a non-empty overview, problemStatement, or objective." }
);

const evidenceSchema = z.object({
    quote: z.string().trim().default(""),
    sourceType: z.enum(["conversation", "document", "image"]).default("conversation"),
    filename: z.string().trim().nullable().default(null),
    pageNumber: z.number().int().positive().nullable().default(null),
    evidenceKind: z.enum(["verbatim_text", "ocr_text", "visual_interpretation"]).optional()
}).superRefine((ev, ctx) => {
    if (ev.sourceType === "conversation") {
        if (ev.filename !== null && ev.filename !== "") {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["filename"],
                message: "conversation evidence cannot specify a filename."
            });
        }
        if (ev.pageNumber !== null) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["pageNumber"],
                message: "conversation evidence cannot specify a pageNumber."
            });
        }
    } else if (ev.sourceType === "document") {
        if (!ev.filename) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["filename"],
                message: "document evidence must include a non-empty filename."
            });
        }
    } else if (ev.sourceType === "image") {
        if (!ev.filename) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["filename"],
                message: "image evidence must include a non-empty filename."
            });
        }
        if (ev.pageNumber !== null) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["pageNumber"],
                message: "image evidence cannot specify a pageNumber."
            });
        }
    }
});

const confirmedItemSchema = z.object({
    id: z.string().trim().min(1, "Confirmed requirement id is required.").default("req-1"),
    text: z.string().trim().min(1, "Confirmed requirement text is required."),
    evidence: evidenceSchema
});

const requirementCreateSchema = z.object({
    text: z.string().trim().min(1, "Requirement text is required.").max(1000),
    quote: z.string().trim().max(2000).optional().default(""),
    sourceType: z.enum(["conversation", "document", "image"]).optional().default("conversation"),
    filename: z.string().trim().max(200).nullable().optional().default(null),
    pageNumber: z.number().int().positive().nullable().optional().default(null)
});

const requirementUpdateSchema = z.object({
    text: z.string().trim().min(1, "Requirement text cannot be empty.").max(1000).optional(),
    action: z.enum(["reverify"]).optional()
}).refine(
    (payload) => payload.text !== undefined || payload.action !== undefined,
    { message: "Provide updated requirement text or a reverify action." }
);

const checklistCategorySchema = z.enum(["deliverable", "pending_decision", "missing_requirement"]);
const checklistPrioritySchema = z.enum(["high", "medium", "low"]);
const checklistStatusSchema = z.enum(["pending", "in_progress", "completed"]);

const checklistItemSchema = z.object({
    id: z.string().trim().min(1, "Checklist item id is required.").max(80),
    title: z.string().trim().min(1, "Checklist item title is required.").max(200),
    description: z.string().trim().max(1500).default(""),
    category: checklistCategorySchema.default("deliverable"),
    priority: checklistPrioritySchema.default("medium"),
    status: checklistStatusSchema.default("pending"),
    sourceRequirementId: z.string().trim().max(80).nullable().default(null),
    reason: z.string().trim().max(600).default(""),
    isManual: z.boolean().optional(),
    isNew: z.boolean().optional()
});

const checklistCreateSchema = z.object({
    title: z.string().trim().min(1, "Task title is required.").max(200),
    description: z.string().trim().max(1500).optional().default(""),
    category: checklistCategorySchema.optional().default("deliverable"),
    priority: checklistPrioritySchema.optional().default("medium"),
    status: checklistStatusSchema.optional().default("pending"),
    sourceRequirementId: z.string().trim().max(80).nullable().optional().default(null),
    reason: z.string().trim().max(600).optional().default("")
});

const checklistUpdateSchema = z.object({
    title: z.string().trim().min(1, "Task title cannot be empty.").max(200).optional(),
    description: z.string().trim().max(1500).optional(),
    category: checklistCategorySchema.optional(),
    priority: checklistPrioritySchema.optional(),
    status: checklistStatusSchema.optional(),
    reason: z.string().trim().max(600).optional()
}).refine(
    (payload) => Object.keys(payload).length > 0,
    { message: "Provide at least one checklist field to update." }
);

const analysisOutputSchema = z.object({
    projectTitle: z.string().trim().min(1, "projectTitle is required."),
    brief: briefSchema,
    confirmed: z.array(confirmedItemSchema).default([]),
    unclear: z.array(z.string().trim()).default([]),
    missing: z.array(z.string().trim()).default([]),
    checklist: z.array(checklistItemSchema).default([]),
    questions: z.array(z.string().trim()).default([])
});

const briefEditSchema = z.object({
    projectTitle: z.string().trim().min(1, "Project title cannot be empty.").max(160).optional(),
    brief: z.object({
        overview: z.string().trim().max(4000).optional(),
        problemStatement: z.string().trim().max(3000).optional(),
        proposedSolution: z.string().trim().max(3000).optional(),
        objectives: z.array(z.string().trim().max(500)).max(30).optional(),
        objective: z.string().trim().max(2000).optional(),
        targetUsers: z.array(z.string().trim().max(300)).max(30).optional(),
        scope: z.string().trim().max(4000).optional(),
        functionalRequirements: z.array(z.string().trim().max(500)).max(50).optional(),
        constraints: z.array(z.string().trim().max(500)).max(30).optional(),
        deliverables: z.array(z.string().trim().max(500)).max(30).optional()
    }).optional(),
    checklist: z.array(checklistItemSchema).max(100).optional()
}).refine(
    (payload) => payload.projectTitle !== undefined || payload.brief !== undefined || payload.checklist !== undefined,
    { message: "Provide projectTitle, brief, or checklist fields to update." }
);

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
            try {
                return JSON.parse(fenceMatch[1].trim());
            } catch (_innerErr) {
                throw new Error("AI provider returned malformed JSON.");
            }
        }
        const firstBrace = trimmed.indexOf("{");
        const lastBrace = trimmed.lastIndexOf("}");
        if (firstBrace !== -1 && lastBrace > firstBrace) {
            try {
                return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
            } catch (_innerErr) {
                throw new Error("AI provider returned malformed JSON.");
            }
        }
        throw new Error("AI provider returned malformed JSON.");
    }
}

function deriveProjectTitleFromContext(sourceContext = "") {
    const clean = String(sourceContext || "")
        .replace(/<\/?CLIENT_SOURCE_DATA>/gi, " ")
        .replace(/\[SOURCE:[^\]]+\]/gi, " ")
        .replace(/\[UNREADABLE_ATTACHMENT:[^\]]+\]/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!clean) return "";
    const firstSentence = clean.split(/[.!?\n]/)[0].trim();
    const words = firstSentence.split(" ").filter(Boolean).slice(0, 7).join(" ");
    if (!words) return "";
    return words.length > 60 ? `${words.slice(0, 57).trim()}...` : words;
}

function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeStringVal(value) {
    if (value === null || value === undefined) return "";
    return typeof value === "string" ? value.trim() : value;
}

function normalizeStringArrayField(value, fallbackString = "") {
    if (Array.isArray(value)) {
        return value.map((item) => (typeof item === "string" ? item.trim() : item)).filter((item) => item !== "");
    }
    if (typeof value === "string" && value.trim()) {
        return value
            .split(/\n+/)
            .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
            .filter(Boolean);
    }
    if (value !== undefined && value !== null) {
        return value;
    }
    if (typeof fallbackString === "string" && fallbackString.trim()) {
        return [fallbackString.trim()];
    }
    return [];
}

function normalizeRawAnalysisPayload(raw, _options = {}) {
    if (!isPlainObject(raw)) {
        throw new Error("AI output failed schema validation: AI provider returned a non-object JSON payload.");
    }

    if (!isPlainObject(raw.brief)) {
        throw new Error("AI output failed schema validation: brief object is required.");
    }

    const overview = normalizeStringVal(raw.brief.overview);
    const problemStatement = normalizeStringVal(raw.brief.problemStatement);
    const proposedSolution = normalizeStringVal(raw.brief.proposedSolution);
    const rawObjective = normalizeStringVal(raw.brief.objective);
    const objectives = normalizeStringArrayField(raw.brief.objectives, typeof rawObjective === "string" ? rawObjective : "");
    const objective = (typeof rawObjective === "string" && rawObjective.length > 0)
        ? rawObjective
        : (Array.isArray(objectives) && objectives.length > 0 ? objectives.join("; ") : "");

    const targetUsers = normalizeStringArrayField(raw.brief.targetUsers);
    const scope = normalizeStringVal(raw.brief.scope);
    const functionalRequirements = normalizeStringArrayField(raw.brief.functionalRequirements);
    const constraints = normalizeStringArrayField(raw.brief.constraints);
    const deliverables = normalizeStringArrayField(raw.brief.deliverables);

    const explicitTitle = [raw.projectTitle, raw.title, raw.project_title]
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .find((v) => v.length > 0);

    const projectTitle = explicitTitle || "";

    const normalized = {
        projectTitle,
        brief: {
            overview,
            problemStatement,
            proposedSolution,
            objectives,
            objective,
            targetUsers,
            scope,
            functionalRequirements,
            constraints,
            deliverables
        }
    };

    const confirmedIds = new Set();
    if (raw.confirmed !== undefined && raw.confirmed !== null) {
        if (!Array.isArray(raw.confirmed)) {
            normalized.confirmed = raw.confirmed;
        } else {
            normalized.confirmed = raw.confirmed.map((item, idx) => {
                if (!isPlainObject(item)) return item;
                if (item.evidence !== undefined && !isPlainObject(item.evidence)) {
                    return item;
                }

                const ev = isPlainObject(item.evidence) ? item.evidence : {};
                const rawQuote = ev.quote !== undefined ? ev.quote : item.quote;

                if (typeof item.id === "string" && item.id.trim()) {
                    const cleanId = item.id.trim();
                    if (confirmedIds.has(cleanId)) {
                        throw new Error(`AI output failed schema validation: duplicate confirmed requirement ID "${cleanId}".`);
                    }
                    confirmedIds.add(cleanId);
                }

                const resolvedId = typeof item.id === "string" && item.id.trim()
                    ? item.id.trim()
                    : `req-${idx + 1}`;
                confirmedIds.add(resolvedId);

                // Do NOT coerce invalid sourceType or pageNumber values — pass through for strict Zod rejection
                const sourceType = ev.sourceType === undefined || ev.sourceType === null
                    ? "conversation"
                    : (typeof ev.sourceType === "string" ? ev.sourceType.trim().toLowerCase() : ev.sourceType);

                const filename = ev.filename === undefined || ev.filename === null
                    ? null
                    : (typeof ev.filename === "string" ? (ev.filename.trim() || null) : ev.filename);

                const pageNumber = ev.pageNumber === undefined ? null : ev.pageNumber;

                // Discard any AI-supplied verification flags; only keep id, text, and evidence
                return {
                    id: resolvedId,
                    text: item.text === null || item.text === undefined ? "" : item.text,
                    evidence: {
                        quote: rawQuote === null || rawQuote === undefined ? "" : rawQuote,
                        sourceType,
                        filename,
                        pageNumber
                    }
                };
            });
        }
    }

    if (raw.checklist !== undefined && raw.checklist !== null) {
        if (!Array.isArray(raw.checklist)) {
            normalized.checklist = raw.checklist;
        } else {
            const checklistIds = new Set();
            normalized.checklist = raw.checklist.map((item, idx) => {
                if (typeof item === "string") {
                    const trimmed = item.trim();
                    return trimmed ? normalizeChecklistItem(trimmed, idx) : "";
                }
                if (!isPlainObject(item)) {
                    return item;
                }
                if (typeof item.id === "string" && item.id.trim()) {
                    const cid = item.id.trim();
                    if (checklistIds.has(cid)) {
                        throw new Error(`AI output failed schema validation: duplicate checklist ID "${cid}".`);
                    }
                    checklistIds.add(cid);
                }
                if (
                    item.sourceRequirementId !== undefined &&
                    item.sourceRequirementId !== null &&
                    typeof item.sourceRequirementId === "string" &&
                    item.sourceRequirementId.trim() &&
                    confirmedIds.size > 0 &&
                    !confirmedIds.has(item.sourceRequirementId.trim())
                ) {
                    throw new Error(`AI output failed schema validation: checklist item references unknown sourceRequirementId "${item.sourceRequirementId}".`);
                }
                return {
                    id: item.id !== undefined ? item.id : `chk-${idx + 1}`,
                    title: item.title !== undefined ? item.title : item.text,
                    description: item.description === undefined || item.description === null ? "" : item.description,
                    category: item.category !== undefined ? item.category : "deliverable",
                    priority: item.priority !== undefined ? item.priority : "medium",
                    status: item.status !== undefined ? item.status : "pending",
                    sourceRequirementId: item.sourceRequirementId !== undefined ? item.sourceRequirementId : null,
                    reason: item.reason === undefined || item.reason === null ? "" : item.reason
                };
            });
        }
    }

    for (const key of ["unclear", "missing", "questions"]) {
        if (raw[key] !== undefined && raw[key] !== null) {
            normalized[key] = raw[key];
        }
    }

    return normalized;
}

function rejectEmptyQuotesWithoutSource(validated) {
    const confirmed = [];
    const movedToUnclear = [];

    for (let idx = 0; idx < validated.confirmed.length; idx += 1) {
        const item = validated.confirmed[idx];
        const text = item.text.trim();
        const quote = (item.evidence?.quote || "").trim();
        if (!text) continue;
        if (!quote) {
            movedToUnclear.push(formatUnverifiedRequirement(text, true));
        } else {
            confirmed.push({
                id: item.id || `req-${idx + 1}`,
                text,
                evidence: {
                    quote,
                    sourceType: item.evidence?.sourceType || "conversation",
                    filename: item.evidence?.filename || null,
                    pageNumber: item.evidence?.pageNumber || null
                }
            });
        }
    }

    return {
        ...validated,
        confirmed,
        unclear: [...validated.unclear, ...movedToUnclear]
    };
}

function parseAndValidateAnalysis(rawText, options = {}) {
    const parsedJson = extractJsonFromText(rawText);
    const normalized = normalizeRawAnalysisPayload(parsedJson, options);
    const result = analysisOutputSchema.safeParse(normalized);
    if (!result.success) {
        const issues = result.error.errors.map((e) => `${e.path.join(".") || "root"}: ${e.message}`).join("; ");
        throw new Error(`AI output failed schema validation: ${issues}`);
    }

    if (typeof options.sourceContext === "string" && options.sourceContext.trim().length > 0) {
        return verifySourceEvidence(result.data, options.sourceContext, {
            sourceSegments: options.sourceSegments
        });
    }

    return rejectEmptyQuotesWithoutSource(result.data);
}

module.exports = {
    analysisOutputSchema,
    briefSchema,
    briefEditSchema,
    checklistItemSchema,
    checklistCreateSchema,
    checklistUpdateSchema,
    confirmedItemSchema,
    requirementCreateSchema,
    requirementUpdateSchema,
    evidenceSchema,
    extractJsonFromText,
    normalizeRawAnalysisPayload,
    parseAndValidateAnalysis
};
