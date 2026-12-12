const crypto = require("crypto");

const ALLOWED_CATEGORIES = ["deliverable", "pending_decision", "missing_requirement"];
const ALLOWED_PRIORITIES = ["high", "medium", "low"];
const ALLOWED_STATUSES = ["pending", "in_progress", "completed"];

function normalizeTitleKey(value) {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/[\s]+/g, " ")
        .replace(/[.!?,;:]+$/, "");
}

function inferCategoryFromText(text = "", rawCategory = "") {
    const cat = String(rawCategory || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (ALLOWED_CATEGORIES.includes(cat)) return cat;
    if (cat.includes("missing")) return "missing_requirement";
    if (cat.includes("decision") || cat.includes("clarif") || cat.includes("unclear")) return "pending_decision";
    if (cat.includes("deliverable") || cat.includes("task") || cat.includes("dev")) return "deliverable";

    const lower = String(text || "").toLowerCase();
    if (/obtain missing|missing|not supplied|unspecified|absent|define missing/.test(lower)) {
        return "missing_requirement";
    }
    if (/clarify|decide|confirm whether|pending decision|contradict|ambig|choose between|unresolved/.test(lower)) {
        return "pending_decision";
    }
    return "deliverable";
}

function inferPriorityFromContext(text = "", category = "deliverable", index = 0) {
    const lower = String(text || "").toLowerCase();
    if (/optional|nice to have|polish|later phase|future|minor|refinement|cosmetic/.test(lower)) {
        return "low";
    }
    if (category === "missing_requirement") {
        if (/privacy|hipaa|security|auth|payment|checkout|core|compliance|budget|timeline|scope/.test(lower) || index === 0) {
            return "high";
        }
        return "medium";
    }
    if (category === "pending_decision") {
        if (/auth|login|payment|security|contradiction|access|role|core/.test(lower) || index === 0) {
            return "high";
        }
        return "medium";
    }
    if (/core|authentication|login|checkout|payment|intake|registration/.test(lower) && index === 0) {
        return "high";
    }
    return index > 4 ? "low" : "medium";
}

function defaultReasonForPriority(category, priority) {
    if (priority === "high") {
        if (category === "missing_requirement") {
            return "Missing critical detail blocks implementation or introduces major scope risk.";
        }
        if (category === "pending_decision") {
            return "Unresolved client decision affects core behavior and must be settled before coding.";
        }
        return "Core deliverable required for primary system workflow.";
    }
    if (priority === "low") {
        return "Lower-impact or optional refinement that can follow core implementation.";
    }
    return category === "deliverable"
        ? "Necessary deliverable that can be built during normal implementation."
        : "Needs client confirmation during implementation planning.";
}

function normalizeChecklistItem(raw, index = 0, options = {}) {
    if (typeof raw === "string") {
        const clean = raw.trim();
        if (!clean) return null;
        const category = inferCategoryFromText(clean);
        const priority = inferPriorityFromContext(clean, category, index);
        const shortTitle = clean.length > 90 ? `${clean.slice(0, 87).trim()}...` : clean;
        return {
            id: `chk-${index + 1}`,
            title: shortTitle,
            description: clean,
            category,
            priority,
            status: "pending",
            sourceRequirementId: null,
            reason: defaultReasonForPriority(category, priority)
        };
    }

    if (!raw || typeof raw !== "object") return null;

    const title = String(raw.title || raw.text || "").trim();
    if (!title) return null;

    const description = String(raw.description !== undefined && raw.description !== null ? raw.description : title).trim();
    const category = inferCategoryFromText(`${title} ${description}`, raw.category);

    const rawPriority = String(raw.priority || "").trim().toLowerCase();
    const priority = ALLOWED_PRIORITIES.includes(rawPriority)
        ? rawPriority
        : inferPriorityFromContext(`${title} ${description}`, category, index);

    const rawStatus = String(raw.status || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const status = ALLOWED_STATUSES.includes(rawStatus) ? rawStatus : "pending";

    let sourceRequirementId = typeof raw.sourceRequirementId === "string" && raw.sourceRequirementId.trim()
        ? raw.sourceRequirementId.trim()
        : null;
    if (options.validRequirementIds instanceof Set && sourceRequirementId && !options.validRequirementIds.has(sourceRequirementId)) {
        sourceRequirementId = null;
    }

    const reason = String(raw.reason || "").trim() || defaultReasonForPriority(category, priority);
    const preferredId = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `chk-${index + 1}`;

    const item = {
        id: preferredId,
        title,
        description,
        category,
        priority,
        status,
        sourceRequirementId,
        reason
    };

    if (raw.isManual) item.isManual = true;
    if (raw.isNew !== undefined) item.isNew = Boolean(raw.isNew);
    return item;
}

function calibrateChecklistPriorities(items) {
    if (!Array.isArray(items) || items.length < 3) return items;
    const allHigh = items.every((item) => item.priority === "high");
    if (!allHigh) return items;

    // Prevent "everything is HIGH" inflation by calibrating non-blocking deliverables/later items
    let nonHighCount = 0;
    return items.map((item, idx) => {
        if (item.category === "deliverable" && idx > 0) {
            nonHighCount += 1;
            const nextPriority = idx === items.length - 1 && items.length >= 4 ? "low" : "medium";
            return {
                ...item,
                priority: nextPriority,
                reason: item.reason && !/blocks|critical/i.test(item.reason)
                    ? item.reason
                    : defaultReasonForPriority(item.category, nextPriority)
            };
        }
        if (idx >= Math.ceil(items.length / 2) && nonHighCount === 0) {
            nonHighCount += 1;
            return {
                ...item,
                priority: "medium",
                reason: defaultReasonForPriority(item.category, "medium")
            };
        }
        return item;
    });
}

function normalizeChecklistList(rawItems, options = {}) {
    if (!Array.isArray(rawItems)) return [];
    const seenTitles = new Set();
    const usedIds = new Set();
    const normalized = [];

    for (let idx = 0; idx < rawItems.length; idx += 1) {
        const item = normalizeChecklistItem(rawItems[idx], idx, options);
        if (!item) continue;

        const key = normalizeTitleKey(item.title);
        if (!key || seenTitles.has(key)) continue;
        seenTitles.add(key);

        let id = item.id;
        if (usedIds.has(id)) {
            let seq = normalized.length + 1;
            while (usedIds.has(`chk-${seq}`)) seq += 1;
            id = `chk-${seq}`;
        }
        usedIds.add(id);

        normalized.push({ ...item, id });
    }

    return options.skipCalibration ? normalized : calibrateChecklistPriorities(normalized);
}

function deriveStructuredChecklist({ brief = {}, confirmed = [], unclear = [], missing = [] }) {
    const derived = [];

    confirmed.slice(0, 5).forEach((item, idx) => {
        const text = typeof item === "string" ? item : item?.text;
        const reqId = typeof item === "object" && item?.id ? item.id : null;
        if (!text) return;
        const clean = text.replace(/\.$/, "");
        const priority = idx === 0 ? "high" : (idx < 3 ? "medium" : "low");
        derived.push({
            id: `chk-deliv-${idx + 1}`,
            title: `Deliverable: ${clean}`,
            description: `Implement and verify confirmed requirement: ${clean}.`,
            category: "deliverable",
            priority,
            status: "pending",
            sourceRequirementId: reqId,
            reason: defaultReasonForPriority("deliverable", priority)
        });
    });

    const deliverablesList = Array.isArray(brief.deliverables) ? brief.deliverables : [];
    deliverablesList.slice(0, 4).forEach((deliv, idx) => {
        const clean = String(deliv || "").trim();
        if (!clean) return;
        derived.push({
            id: `chk-brief-deliv-${idx + 1}`,
            title: `Complete deliverable: ${clean}`,
            description: `Deliver agreed project output: ${clean}.`,
            category: "deliverable",
            priority: "medium",
            status: "pending",
            sourceRequirementId: null,
            reason: defaultReasonForPriority("deliverable", "medium")
        });
    });

    unclear.slice(0, 5).forEach((item, idx) => {
        const clean = String(item || "").replace(/\.$/, "").trim();
        if (!clean) return;
        const priority = inferPriorityFromContext(clean, "pending_decision", idx);
        derived.push({
            id: `chk-dec-${idx + 1}`,
            title: `Resolve decision: ${clean.length > 72 ? `${clean.slice(0, 69)}...` : clean}`,
            description: `Clarify ambiguous or unverified requirement with client: ${clean}.`,
            category: "pending_decision",
            priority,
            status: "pending",
            sourceRequirementId: null,
            reason: defaultReasonForPriority("pending_decision", priority)
        });
    });

    missing.slice(0, 5).forEach((item, idx) => {
        const clean = String(item || "").replace(/\.$/, "").trim();
        if (!clean) return;
        const priority = inferPriorityFromContext(clean, "missing_requirement", idx);
        derived.push({
            id: `chk-miss-${idx + 1}`,
            title: `Obtain missing requirement: ${clean.length > 64 ? `${clean.slice(0, 61)}...` : clean}`,
            description: `Request missing detail from client before finalizing implementation: ${clean}.`,
            category: "missing_requirement",
            priority,
            status: "pending",
            sourceRequirementId: null,
            reason: defaultReasonForPriority("missing_requirement", priority)
        });
    });

    return normalizeChecklistList(derived);
}

function calculateChecklistProgress(checklist = []) {
    const list = Array.isArray(checklist) ? checklist : [];
    const total = list.length;
    let completed = 0;
    let inProgress = 0;
    let pending = 0;

    for (const item of list) {
        const st = item?.status || "pending";
        if (st === "completed") completed += 1;
        else if (st === "in_progress") inProgress += 1;
        else pending += 1;
    }

    const completionPercentage = total > 0 ? Math.round((completed / total) * 100) : 0;
    return {
        total,
        completed,
        inProgress,
        pending,
        completionPercentage
    };
}

function mergeChecklistOnReanalysis(previousChecklist = [], newlyGeneratedChecklist = []) {
    const prevList = normalizeChecklistList(previousChecklist, { skipCalibration: true });
    const nextList = normalizeChecklistList(newlyGeneratedChecklist, { skipCalibration: true });

    if (prevList.length === 0) {
        return nextList.map((item) => ({ ...item, isNew: true }));
    }

    const nextByTitle = new Map(nextList.map((item) => [normalizeTitleKey(item.title), item]));
    const merged = [];
    const seenTitles = new Set();
    const usedIds = new Set();

    const reserveId = (candidateId) => {
        let id = candidateId || `chk-${crypto.randomUUID().slice(0, 8)}`;
        while (usedIds.has(id)) {
            id = `chk-${crypto.randomUUID().slice(0, 8)}`;
        }
        usedIds.add(id);
        return id;
    };

    // 1. Preserve completed/in_progress work, manual tasks, and matching existing tasks
    for (const prev of prevList) {
        const key = normalizeTitleKey(prev.title);
        if (!key || seenTitles.has(key)) continue;

        const isActiveWork = prev.isManual || prev.status === "completed" || prev.status === "in_progress";
        const matchedNext = nextByTitle.get(key);

        if (isActiveWork || matchedNext) {
            seenTitles.add(key);
            merged.push({
                ...(matchedNext && prev.status === "pending" && !prev.isManual ? matchedNext : prev),
                id: reserveId(prev.id),
                status: prev.status,
                ...(prev.isManual ? { isManual: true } : {}),
                isNew: false
            });
        }
    }

    // 2. Append genuinely new AI-generated tasks marked isNew: true
    for (const nextItem of nextList) {
        const key = normalizeTitleKey(nextItem.title);
        if (!key || seenTitles.has(key)) continue;
        seenTitles.add(key);
        merged.push({
            ...nextItem,
            id: reserveId(nextItem.id),
            isNew: true
        });
    }

    return merged;
}

module.exports = {
    ALLOWED_CATEGORIES,
    ALLOWED_PRIORITIES,
    ALLOWED_STATUSES,
    normalizeTitleKey,
    normalizeChecklistItem,
    normalizeChecklistList,
    deriveStructuredChecklist,
    calculateChecklistProgress,
    mergeChecklistOnReanalysis
};
