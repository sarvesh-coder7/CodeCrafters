const { formatUnverifiedRequirement } = require("./sourceEvidence");
const {
    normalizeChecklistList,
    deriveStructuredChecklist,
    calculateChecklistProgress
} = require("./checklistUtils");

const PLACEHOLDER_VALUE = /^(?:source\s*:\s*)?(?:unknown|null|undefined|n\/a|none|not available)$/i;

function normalizeDedupeKey(value) {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/[\s]+/g, " ")
        .replace(/[.!?,;:]+$/, "");
}

function cleanStringList(items, excludedKeys = null) {
    if (!Array.isArray(items)) return [];
    const seen = new Set();
    const cleaned = [];
    for (const raw of items) {
        const val = typeof raw === "string" ? raw.trim() : "";
        if (!val || PLACEHOLDER_VALUE.test(val)) continue;
        const key = normalizeDedupeKey(val);
        if (!key || seen.has(key)) continue;
        if (excludedKeys && excludedKeys.has(key)) continue;
        seen.add(key);
        cleaned.push(val);
    }
    return cleaned;
}

function sanitizeText(value, fallback = "") {
    if (value === null || value === undefined) return fallback;
    const str = String(value).trim();
    if (!str || PLACEHOLDER_VALUE.test(str)) return fallback;
    return str;
}

function formatEvidenceSourceLabel(evidence) {
    if (!evidence || typeof evidence !== "object") return "Conversation";
    if (evidence.sourceType === "document") {
        const filePart = evidence.filename || "Uploaded Document";
        return evidence.pageNumber ? `${filePart} (Page ${evidence.pageNumber})` : filePart;
    }
    if (evidence.sourceType === "image") {
        return evidence.filename ? `Image: ${evidence.filename}` : "Uploaded Image";
    }
    return "Conversation";
}

function normalizeConfirmedItems(items) {
    if (!Array.isArray(items)) {
        return { confirmed: [], movedToUnclear: [] };
    }

    const seenText = new Set();
    const usedIds = new Set();
    const confirmed = [];
    const movedToUnclear = [];

    const nextId = (preferredId, index) => {
        if (preferredId && !usedIds.has(preferredId)) {
            usedIds.add(preferredId);
            return preferredId;
        }
        let seq = index + 1;
        while (usedIds.has(`req-${seq}`)) {
            seq += 1;
        }
        const generated = `req-${seq}`;
        usedIds.add(generated);
        return generated;
    };

    for (let idx = 0; idx < items.length; idx += 1) {
        const raw = items[idx];
        if (typeof raw === "string") {
            const text = sanitizeText(raw);
            if (text) movedToUnclear.push(formatUnverifiedRequirement(text, true));
            continue;
        }
        if (!raw || typeof raw !== "object") continue;

        const text = sanitizeText(raw.text);
        if (!text) continue;

        const ev = raw.evidence && typeof raw.evidence === "object" ? raw.evidence : {};
        const quote = sanitizeText(ev.quote !== undefined ? ev.quote : raw.quote);
        if (!quote && !raw.isManual) {
            movedToUnclear.push(formatUnverifiedRequirement(text, true));
            continue;
        }

        const key = normalizeDedupeKey(text);
        if (!key || seenText.has(key)) continue;
        seenText.add(key);

        const rawType = typeof ev.sourceType === "string" ? ev.sourceType.trim().toLowerCase() : "conversation";
        const sourceType = ["conversation", "document", "image"].includes(rawType) ? rawType : "conversation";
        const filename = sanitizeText(ev.filename) || null;
        const pageNumRaw = ev.pageNumber !== undefined && ev.pageNumber !== null ? Number(ev.pageNumber) : null;
        const pageNumber = Number.isInteger(pageNumRaw) && pageNumRaw > 0 ? pageNumRaw : null;

        const evidence = {
            quote,
            sourceType,
            filename: sourceType === "conversation" ? null : filename,
            pageNumber: sourceType === "document" ? pageNumber : null
        };
        if (ev.evidenceKind) {
            evidence.evidenceKind = ev.evidenceKind;
        }

        const confirmedEntry = {
            id: nextId(sanitizeText(raw.id), idx),
            text,
            evidence
        };
        if (typeof raw.originalText === "string" && raw.originalText.trim()) {
            confirmedEntry.originalText = raw.originalText.trim();
        }
        if (raw.userEdited) {
            confirmedEntry.userEdited = true;
        }
        if (raw.needsReverification) {
            confirmedEntry.needsReverification = true;
        }
        if (raw.verificationStatus) {
            confirmedEntry.verificationStatus = raw.verificationStatus;
        }
        if (raw.verificationReason) {
            confirmedEntry.verificationReason = raw.verificationReason;
        }
        if (raw.isManual) {
            confirmedEntry.isManual = true;
        }
        confirmed.push(confirmedEntry);
    }

    return { confirmed, movedToUnclear };
}

function formatChecklistLine(item) {
    if (typeof item === "string") return item;
    const catMap = {
        deliverable: "Deliverable",
        pending_decision: "Pending Decision",
        missing_requirement: "Missing Requirement"
    };
    const statusMap = {
        pending: "Pending",
        in_progress: "In Progress",
        completed: "Completed"
    };
    const cat = catMap[item.category] || "Deliverable";
    const pri = String(item.priority || "medium").toUpperCase();
    const st = statusMap[item.status] || "Pending";
    const detail = item.description && item.description !== item.title ? ` — ${item.description}` : "";
    return `[${cat} | ${pri} | ${st}] ${item.title}${detail}`;
}

function deriveQuestions({ unclear, missing }) {
    const derived = [
        ...unclear.map((item) => `Could you clarify what is expected for: ${item.replace(/[.?!]+$/, "")}?`),
        ...missing.map((item) => `Could you provide details regarding: ${item.replace(/[.?!]+$/, "")}?`)
    ];
    return cleanStringList(derived).slice(0, 10);
}

function buildCanonicalReport({ projectTitle, generatedAt, brief, confirmed, unclear, missing, checklist, questions }) {
    const briefBlocks = [];
    if (brief.overview) {
        briefBlocks.push({ type: "paragraph", text: brief.overview });
    }
    if (brief.problemStatement) {
        briefBlocks.push({ type: "paragraph", text: `Problem Statement: ${brief.problemStatement}` });
    }
    if (brief.proposedSolution) {
        briefBlocks.push({ type: "paragraph", text: `Proposed Solution: ${brief.proposedSolution}` });
    }
    if (Array.isArray(brief.objectives) && brief.objectives.length > 0) {
        briefBlocks.push({ type: "list", intro: "Project Objectives:", ordered: false, items: brief.objectives });
    } else if (brief.objective) {
        briefBlocks.push({ type: "paragraph", text: `Objective & Expected Outcome: ${brief.objective}` });
    }
    if (Array.isArray(brief.targetUsers) && brief.targetUsers.length > 0) {
        briefBlocks.push({ type: "list", intro: "Target Users:", ordered: false, items: brief.targetUsers });
    }
    if (brief.scope) {
        briefBlocks.push({ type: "paragraph", text: `Project Scope: ${brief.scope}` });
    }
    if (Array.isArray(brief.functionalRequirements) && brief.functionalRequirements.length > 0) {
        briefBlocks.push({ type: "list", intro: "Major Functional Requirements:", ordered: true, items: brief.functionalRequirements });
    }
    if (Array.isArray(brief.constraints) && brief.constraints.length > 0) {
        briefBlocks.push({ type: "list", intro: "Important Constraints:", ordered: false, items: brief.constraints });
    }
    if (Array.isArray(brief.deliverables) && brief.deliverables.length > 0) {
        briefBlocks.push({ type: "list", intro: "Project Deliverables:", ordered: false, items: brief.deliverables });
    }
    if (briefBlocks.length === 0) {
        briefBlocks.push({ type: "paragraph", text: `Project requirement review for ${projectTitle}.` });
    }

    const confirmedBlock = confirmed.length > 0
        ? {
            type: "table",
            title: "Confirmed Requirements & Source Quotes",
            columns: ["Requirement", "Client Source Quote", "Source"],
            rows: confirmed.map((item) => [
                item.text,
                `"${item.evidence?.quote || ""}"`,
                formatEvidenceSourceLabel(item.evidence)
            ])
        }
        : { type: "paragraph", text: "No confirmed requirements with verified source quotes were found in the provided source material." };

    const sections = [
        {
            title: "1. Project Brief",
            blocks: briefBlocks
        },
        {
            title: "2. Confirmed Requirements",
            blocks: [confirmedBlock]
        },
        {
            title: "3. Unclear Requirements",
            blocks: [
                unclear.length > 0
                    ? { type: "list", ordered: false, items: unclear }
                    : { type: "paragraph", text: "No ambiguous or conflicting requirements were identified." }
            ]
        },
        {
            title: "4. Missing Requirements",
            blocks: [
                missing.length > 0
                    ? { type: "list", ordered: false, items: missing }
                    : { type: "paragraph", text: "No critical missing requirements were identified." }
            ]
        },
        {
            title: "5. Development Checklist",
            blocks: [
                checklist.length > 0
                    ? { type: "list", ordered: true, items: checklist.map(formatChecklistLine) }
                    : { type: "paragraph", text: "No pre-development checklist items are pending." }
            ]
        },
        {
            title: "6. Client Questions",
            blocks: [
                questions.length > 0
                    ? { type: "list", ordered: true, items: questions }
                    : { type: "paragraph", text: "No additional client questions are required." }
            ]
        }
    ];

    return {
        projectTitle,
        clientName: "",
        generatedAt: generatedAt || new Date().toISOString(),
        opening: [],
        sections
    };
}

function normalizeBriefFields(rawBrief = {}, rootAnalysis = {}) {
    const overview = sanitizeText(rawBrief.overview ?? rootAnalysis.projectOverview);
    const problemStatement = sanitizeText(rawBrief.problemStatement);
    const proposedSolution = sanitizeText(rawBrief.proposedSolution);

    const rawObjective = sanitizeText(rawBrief.objective ?? rootAnalysis.projectObjective);
    let objectives = cleanStringList(
        Array.isArray(rawBrief.objectives)
            ? rawBrief.objectives
            : (typeof rawBrief.objectives === "string" ? rawBrief.objectives.split(/\n+/) : [])
    );
    if (objectives.length === 0 && rawObjective) {
        objectives = [rawObjective];
    }
    const objective = rawObjective || (objectives.length > 0 ? objectives.join("; ") : "");

    const targetUsers = cleanStringList(rawBrief.targetUsers);
    const scope = sanitizeText(rawBrief.scope);
    const functionalRequirements = cleanStringList(rawBrief.functionalRequirements);
    const constraints = cleanStringList(rawBrief.constraints);
    const deliverables = cleanStringList(rawBrief.deliverables);

    return {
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
    };
}

function formatAnalysisBrief(analysis = {}, options = {}) {
    const projectTitle = sanitizeText(analysis.projectTitle, "Untitled Project Brief");
    const rawBrief = analysis.brief && typeof analysis.brief === "object" ? analysis.brief : {};
    const brief = normalizeBriefFields(rawBrief, analysis);

    const { confirmed, movedToUnclear } = normalizeConfirmedItems(analysis.confirmed);
    const seenRequirements = new Set(confirmed.map((item) => normalizeDedupeKey(item.text)));

    const unclear = cleanStringList(
        [...(Array.isArray(analysis.unclear) ? analysis.unclear : []), ...movedToUnclear],
        seenRequirements
    );
    for (const item of unclear) {
        seenRequirements.add(normalizeDedupeKey(item));
    }

    const missing = cleanStringList(analysis.missing, seenRequirements);
    for (const item of missing) {
        seenRequirements.add(normalizeDedupeKey(item));
    }

    const validReqIds = new Set(confirmed.map((c) => c.id).filter(Boolean));
    let checklist = normalizeChecklistList(analysis.checklist, {
        validRequirementIds: validReqIds,
        skipCalibration: Boolean(options.preserveChecklist || analysis.editedAt)
    });
    const preserveEmpty = Boolean(options.preserveEmptyChecklist || analysis.checklistCustomized);
    if (checklist.length === 0 && !preserveEmpty && (confirmed.length > 0 || unclear.length > 0 || missing.length > 0 || brief.deliverables.length > 0)) {
        checklist = deriveStructuredChecklist({ brief, confirmed, unclear, missing });
    }
    const checklistProgress = calculateChecklistProgress(checklist);

    let questions = cleanStringList(analysis.questions ?? analysis.clientQuestions);
    if (questions.length === 0 && (unclear.length > 0 || missing.length > 0)) {
        questions = deriveQuestions({ unclear, missing });
    }

    const generatedAt = sanitizeText(analysis.generatedAt || analysis.report?.generatedAt) || new Date().toISOString();
    const limitations = cleanStringList(analysis.limitations);

    const formatted = {
        projectTitle,
        generatedAt,
        brief,
        confirmed,
        unclear,
        missing,
        checklist,
        checklistProgress,
        questions
    };

    if (analysis.checklistCustomized || options.preserveEmptyChecklist) {
        formatted.checklistCustomized = true;
    }

    if (analysis.analysisMode) {
        formatted.analysisMode = analysis.analysisMode;
    }

    if (limitations.length > 0) {
        formatted.limitations = limitations;
    }

    if (Array.isArray(analysis.evidenceVerification)) {
        formatted.evidenceVerification = analysis.evidenceVerification;
    }

    if (analysis.attachmentDiagnostics) {
        formatted.attachmentDiagnostics = analysis.attachmentDiagnostics;
    }

    if (analysis.editedAt) {
        formatted.editedAt = analysis.editedAt;
    }

    if (analysis.briefEdited) {
        formatted.briefEdited = true;
    }

    if (analysis.originalSnapshot && typeof analysis.originalSnapshot === "object") {
        formatted.originalSnapshot = analysis.originalSnapshot;
    }

    formatted.report = buildCanonicalReport(formatted);
    return formatted;
}

module.exports = {
    cleanStringList,
    normalizeConfirmedItems,
    normalizeBriefFields,
    formatEvidenceSourceLabel,
    buildCanonicalReport,
    formatAnalysisBrief
};
