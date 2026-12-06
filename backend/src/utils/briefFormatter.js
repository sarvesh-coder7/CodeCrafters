function cleanStringList(items) {
    if (!Array.isArray(items)) return [];
    const seen = new Set();
    const cleaned = [];
    for (const raw of items) {
        const val = typeof raw === "string" ? raw.trim() : "";
        if (!val) continue;
        const key = val.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        cleaned.push(val);
    }
    return cleaned;
}

function sanitizeNullableMeta(value) {
    if (value === null || value === undefined) return null;
    const str = String(value).trim();
    if (!str || /^(unknown|null|undefined|n\/a|none)$/i.test(str)) {
        return null;
    }
    return str;
}

function formatAnalysisBrief(analysis) {
    const confirmed = cleanStringList(analysis.confirmed);
    const unclear = cleanStringList(analysis.unclear);
    const missing = cleanStringList(analysis.missing);
    const functionalRequirements = cleanStringList(analysis.functionalRequirements);
    const nonFunctionalRequirements = cleanStringList(analysis.nonFunctionalRequirements);
    const pagesAndModules = cleanStringList(analysis.pagesAndModules);
    const deliverables = cleanStringList(analysis.deliverables);
    const suggestionsNotConfirmed = cleanStringList(analysis.suggestionsNotConfirmed);

    const grouped = analysis.blueprint?.clientQuestionsGrouped || {};
    const groupedFlat = cleanStringList([
        ...(grouped.business || []),
        ...(grouped.functional || []),
        ...(grouped.technical || []),
        ...(grouped.design || []),
        ...(grouped.budgetAndDeployment || [])
    ]);

    let clientQuestions = cleanStringList([
        ...(analysis.clientQuestions || []),
        ...groupedFlat
    ]);

    if (clientQuestions.length === 0 && (missing.length > 0 || unclear.length > 0)) {
        const derived = [
            ...missing.map((item) => `Could you clarify or provide details regarding: ${item.replace(/\.$/, "")}?`),
            ...unclear.map((item) => `Could you confirm the intended behavior for: ${item.replace(/\.$/, "")}?`)
        ];
        clientQuestions = cleanStringList(derived).slice(0, 10);
    }

    const sourceEvidence = (analysis.sourceEvidence || [])
        .filter((item) => item && typeof item.requirement === "string" && item.requirement.trim().length > 0)
        .map((item) => ({
            ...item,
            requirement: item.requirement.trim(),
            sourcePhrase: typeof item.sourcePhrase === "string" ? item.sourcePhrase.trim() : "",
            filename: sanitizeNullableMeta(item.filename),
            pageNumber: sanitizeNullableMeta(item.pageNumber),
            confidenceNote: typeof item.confidenceNote === "string" ? item.confidenceNote.trim() : ""
        }));

    return {
        ...analysis,
        projectTitle: (analysis.projectTitle || "Untitled Project Brief").trim(),
        projectOverview: (analysis.projectOverview || "").trim(),
        projectObjective: (analysis.projectObjective || "").trim(),
        confirmed,
        unclear,
        missing,
        functionalRequirements,
        nonFunctionalRequirements,
        pagesAndModules,
        deliverables,
        suggestionsNotConfirmed,
        clientQuestions,
        sourceEvidence,
        limitations: cleanStringList(analysis.limitations)
    };
}

module.exports = {
    cleanStringList,
    sanitizeNullableMeta,
    formatAnalysisBrief
};
