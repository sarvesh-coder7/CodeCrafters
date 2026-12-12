/**
 * BriefReady: Requirement Review & Legacy Report renderer + PDF exporter.
 *
 * Supports both:
 *  1) Current 6-section Requirement Review contract ({ projectTitle, brief, confirmed: [{ text, quote }], unclear, missing, checklist, questions })
 *  2) Legacy saved reports ({ sections: [...] })
 *
 * Screen rendering, clipboard copy, and PDF export share the same normalized data model.
 */

import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

const PLACEHOLDER_ONLY = /^(?:source\s*:\s*)?(?:unknown|null|undefined|n\/a|not available)$/i;
const VALID_BLOCK_TYPES = new Set(["paragraph", "list", "table", "callout"]);
const UNVERIFIED_PATTERN = /\s*\(Status:\s*Unverified\s*[—–-]\s*([^)]+)\)\s*$/i;

function cellToText(value) {
    if (value === null || value === undefined) return "";
    if (Array.isArray(value)) return value.map(cellToText).filter(Boolean).join("; ");
    if (typeof value === "object") {
        return Object.entries(value)
            .map(([key, item]) => {
                const text = cellToText(item);
                return text ? `${key}: ${text}` : "";
            })
            .filter(Boolean)
            .join(" | ");
    }
    const text = String(value).trim();
    return PLACEHOLDER_ONLY.test(text) ? "" : text;
}

function formatDateLabel(rawDate) {
    const clean = cellToText(rawDate);
    if (!clean) return "";
    const parsed = new Date(clean);
    if (Number.isNaN(parsed.getTime())) return clean;
    try {
        return parsed.toLocaleString("en-US", {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        });
    } catch (_err) {
        return parsed.toISOString();
    }
}

export function isRequirementReviewFormat(input) {
    if (!input || typeof input !== "object") return false;
    if (input.developerHandoff || input.blueprint) return false;
    if (Array.isArray(input.report?.sections) && input.report.sections.length > 6) return false;
    return Boolean(
        (input.brief && typeof input.brief === "object") ||
        Array.isArray(input.checklist) ||
        Array.isArray(input.questions)
    );
}

function parseUnclearEntry(rawEntry) {
    if (!rawEntry) return null;
    if (typeof rawEntry === "object") {
        const text = cellToText(rawEntry.text ?? rawEntry.requirement ?? rawEntry.issue ?? rawEntry.description);
        if (!text) {
            const fallbackText = cellToText(rawEntry);
            return fallbackText
                ? {
                    text: fallbackText,
                    reason: "Needs clarification with the client before development.",
                    unverified: Boolean(rawEntry.unverified)
                }
                : null;
        }
        return {
            text,
            reason: cellToText(rawEntry.reason) || "Needs clarification with the client before development.",
            unverified: Boolean(rawEntry.unverified)
        };
    }
    const clean = cellToText(rawEntry);
    if (!clean) return null;
    const unverifiedMatch = clean.match(UNVERIFIED_PATTERN);
    if (unverifiedMatch) {
        const text = clean.replace(UNVERIFIED_PATTERN, "").trim();
        const reason = unverifiedMatch[1].trim();
        return {
            text: text || clean,
            reason: `Unverified — ${reason}`,
            unverified: true
        };
    }

    const dashParts = clean.split(/\s+[—–]\s+/);
    if (dashParts.length > 1) {
        return {
            text: dashParts[0].trim(),
            reason: dashParts.slice(1).join(" — ").trim(),
            unverified: false
        };
    }

    return {
        text: clean,
        reason: "Needs clarification with the client before development.",
        unverified: false
    };
}

const CHECKLIST_CATEGORY_LABELS = {
    deliverable: "Deliverable",
    pending_decision: "Pending Decision",
    missing_requirement: "Missing Requirement"
};

const CHECKLIST_STATUS_LABELS = {
    pending: "Pending",
    in_progress: "In Progress",
    completed: "Completed"
};

function normalizeChecklistCategory(rawCategory, text = "") {
    const cat = String(rawCategory || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (CHECKLIST_CATEGORY_LABELS[cat]) return cat;
    const lower = String(text || "").toLowerCase();
    if (cat.includes("missing") || /obtain missing|missing|not supplied/.test(lower)) return "missing_requirement";
    if (cat.includes("decision") || cat.includes("clarif") || /clarify|decide|confirm whether|ambigu/.test(lower)) return "pending_decision";
    return "deliverable";
}

function normalizeChecklistPriority(rawPriority) {
    const p = String(rawPriority || "").trim().toLowerCase();
    return ["high", "medium", "low"].includes(p) ? p : "medium";
}

function normalizeChecklistStatus(rawStatus) {
    const s = String(rawStatus || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    return ["pending", "in_progress", "completed"].includes(s) ? s : "pending";
}

export function calculateChecklistProgress(checklist = []) {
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
    return {
        total,
        completed,
        inProgress,
        pending,
        completionPercentage: total > 0 ? Math.round((completed / total) * 100) : 0
    };
}

function normalizeChecklistEntry(raw, index = 0) {
    if (typeof raw === "string") {
        const text = cellToText(raw);
        if (!text) return null;
        const category = normalizeChecklistCategory("", text);
        return {
            id: `chk-${index + 1}`,
            title: text,
            description: text,
            category,
            priority: category === "missing_requirement" ? "high" : "medium",
            status: "pending",
            sourceRequirementId: null,
            reason: "Derived from project requirement review.",
            label: CHECKLIST_CATEGORY_LABELS[category],
            text
        };
    }
    if (!raw || typeof raw !== "object") return null;
    const title = cellToText(raw.title ?? raw.text);
    if (!title) return null;
    const description = cellToText(raw.description) || title;
    const category = normalizeChecklistCategory(raw.category, `${title} ${description}`);
    const priority = normalizeChecklistPriority(raw.priority);
    const status = normalizeChecklistStatus(raw.status);
    const reason = cellToText(raw.reason);
    const id = cellToText(raw.id) || `chk-${index + 1}`;
    const sourceRequirementId = cellToText(raw.sourceRequirementId) || null;
    return {
        id,
        title,
        description,
        category,
        priority,
        status,
        sourceRequirementId,
        reason,
        isManual: Boolean(raw.isManual),
        isNew: Boolean(raw.isNew),
        label: CHECKLIST_CATEGORY_LABELS[category],
        text: title
    };
}

function lookupVerificationFlag(text, evidenceVerification) {
    if (!Array.isArray(evidenceVerification) || !text) return null;
    const target = text.trim().toLowerCase();
    const match = evidenceVerification.find(
        (entry) => entry && typeof entry.requirement === "string" && entry.requirement.trim().toLowerCase() === target
    );
    return match ? Boolean(match.verified) : null;
}

function normalizeStringArray(raw, fallbackSingle = "") {
    if (Array.isArray(raw)) {
        return raw.map(cellToText).filter(Boolean);
    }
    const single = cellToText(raw);
    if (single) {
        return single.split(/\n+/).map((s) => s.replace(/^[-*•]\s*/, "").trim()).filter(Boolean);
    }
    const fb = cellToText(fallbackSingle);
    return fb ? [fb] : [];
}

export async function copyTextWithFallback(text) {
    const value = String(text ?? "");
    if (!value) throw new Error("Nothing to copy.");

    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        try {
            await navigator.clipboard.writeText(value);
            return true;
        } catch (_clipboardErr) {
            // Fall through to execCommand fallback
        }
    }

    if (typeof document !== "undefined" && typeof document.createElement === "function" && document.body) {
        const textarea = document.createElement("textarea");
        textarea.value = value;
        textarea.setAttribute?.("readonly", "");
        if (textarea.style) {
            textarea.style.position = "fixed";
            textarea.style.top = "-9999px";
            textarea.style.left = "-9999px";
            textarea.style.opacity = "0";
        }
        document.body.appendChild(textarea);
        textarea.focus?.();
        textarea.select?.();
        const copied = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
        document.body.removeChild(textarea);
        if (copied) return true;
    }

    throw new Error("Clipboard copy is unavailable in this browser.");
}

function formatEvidenceSourceLabel(evidence) {
    if (!evidence || typeof evidence !== "object") return "Conversation";
    if (evidence.sourceType === "document") {
        const name = cellToText(evidence.filename) || "Uploaded Document";
        return evidence.pageNumber ? `${name} (Page ${evidence.pageNumber})` : name;
    }
    if (evidence.sourceType === "image") {
        const name = cellToText(evidence.filename);
        return name ? `Image OCR (${name})` : "Uploaded Image OCR";
    }
    return "Conversation";
}

function formatSourceTypeDisplay(sourceType) {
    if (sourceType === "document") return "Document";
    if (sourceType === "image") return "Image OCR";
    return "Conversation";
}

/** Normalize the 6-section Requirement Review contract for screen, copy, editing, and PDF. */
export function normalizeBriefReview(input) {
    if (!input || typeof input !== "object") {
        throw new TypeError("A structured BriefReady review object is required.");
    }

    const rawBrief = input.brief && typeof input.brief === "object" ? input.brief : {};
    const overview = cellToText(rawBrief.overview ?? input.projectOverview);
    const problemStatement = cellToText(rawBrief.problemStatement);
    const proposedSolution = cellToText(rawBrief.proposedSolution);
    const rawObjective = cellToText(rawBrief.objective ?? input.projectObjective);
    const objectives = normalizeStringArray(rawBrief.objectives, rawObjective);
    const objective = rawObjective || (objectives.length ? objectives.join("; ") : "");
    const targetUsers = normalizeStringArray(rawBrief.targetUsers);
    const scope = cellToText(rawBrief.scope);
    const functionalRequirements = normalizeStringArray(rawBrief.functionalRequirements);
    const constraints = normalizeStringArray(rawBrief.constraints);
    const deliverables = normalizeStringArray(rawBrief.deliverables);

    const rawConfirmed = Array.isArray(input.confirmed) ? input.confirmed : [];
    const confirmed = [];
    const demotedUnclear = [];

    for (let idx = 0; idx < rawConfirmed.length; idx += 1) {
        const item = rawConfirmed[idx];
        if (typeof item === "string") {
            const text = cellToText(item);
            if (text) {
                demotedUnclear.push({
                    text,
                    reason: "Unverified — no supporting source quote was provided.",
                    unverified: true
                });
            }
            continue;
        }
        if (!item || typeof item !== "object") continue;

        const text = cellToText(item.text ?? item.requirement);
        const ev = item.evidence && typeof item.evidence === "object" ? item.evidence : {};
        const quote = cellToText(ev.quote ?? item.quote ?? item.sourcePhrase);
        if (!text) continue;

        const backendFlag = lookupVerificationFlag(text, input.evidenceVerification);
        const isManual = Boolean(item.isManual);
        const needsReverification = Boolean(item.needsReverification);
        const explicitStatus = String(item.verificationStatus || "").toLowerCase();

        if (!isManual && (!quote || backendFlag === false)) {
            demotedUnclear.push({
                text,
                reason: "Unverified — original wording could not be verified against the source material.",
                unverified: true
            });
            continue;
        }

        const rawType = String(ev.sourceType || "conversation").trim().toLowerCase();
        const sourceType = ["conversation", "document", "image"].includes(rawType) ? rawType : "conversation";
        const filename = sourceType === "conversation" ? null : (cellToText(ev.filename) || null);
        const rawPage = ev.pageNumber !== undefined && ev.pageNumber !== null ? Number(ev.pageNumber) : null;
        const pageNumber = sourceType === "document" && Number.isInteger(rawPage) && rawPage > 0 ? rawPage : null;
        const evidence = {
            quote,
            sourceType,
            filename,
            pageNumber,
            ...(ev.evidenceKind ? { evidenceKind: ev.evidenceKind } : {})
        };

        const isVerified = !isManual && !needsReverification && explicitStatus !== "unverified" && explicitStatus !== "needs_reverification" && Boolean(quote);
        const statusLabel = isVerified
            ? "Verified"
            : (explicitStatus === "needs_reverification" || needsReverification ? "Needs Re-verification" : "Unverified");

        confirmed.push({
            id: cellToText(item.id) || `req-${idx + 1}`,
            text,
            originalText: cellToText(item.originalText),
            userEdited: Boolean(item.userEdited),
            isManual,
            needsReverification: Boolean(needsReverification || !isVerified),
            verificationStatus: isVerified ? "verified" : (explicitStatus || (isManual ? "unverified" : "needs_reverification")),
            verificationReason: cellToText(item.verificationReason),
            quote,
            evidence,
            sourceLabel: formatEvidenceSourceLabel(evidence),
            verified: isVerified,
            statusLabel
        });
    }

    const rawUnclear = Array.isArray(input.unclear) ? input.unclear : [];
    const unclear = [
        ...rawUnclear.map(parseUnclearEntry).filter(Boolean),
        ...demotedUnclear
    ];

    const missing = (Array.isArray(input.missing) ? input.missing : [])
        .map(cellToText)
        .filter(Boolean);

    const checklist = (Array.isArray(input.checklist) ? input.checklist : [])
        .map((item, idx) => normalizeChecklistEntry(item, idx))
        .filter(Boolean);
    const checklistProgress = calculateChecklistProgress(checklist);

    const rawQuestions = Array.isArray(input.questions)
        ? input.questions
        : (Array.isArray(input.clientQuestions) ? input.clientQuestions : []);
    const questions = rawQuestions.map(cellToText).filter(Boolean);

    const rawGeneratedAt = input.generatedAt || input.report?.generatedAt || input.createdAt || "";
    const limitations = (Array.isArray(input.limitations) ? input.limitations : [])
        .map(cellToText)
        .filter(Boolean);

    return {
        kind: "review",
        analysisId: input.analysisId || input.id || "",
        projectTitle: cellToText(input.projectTitle || input.title) || "Project Requirement Review",
        generatedAt: cellToText(rawGeneratedAt),
        generatedAtLabel: formatDateLabel(rawGeneratedAt) || formatDateLabel(new Date().toISOString()),
        editedAt: cellToText(input.editedAt),
        editedAtLabel: input.editedAt ? formatDateLabel(input.editedAt) : "",
        briefEdited: Boolean(input.briefEdited),
        originalSnapshot: input.originalSnapshot && typeof input.originalSnapshot === "object" ? input.originalSnapshot : null,
        providerUsed: cellToText(input.providerUsed),
        primaryProvider: cellToText(input.primaryProvider),
        usedFallback: Boolean(input.usedFallback),
        fallbackNotice: cellToText(input.fallbackNotice),
        analysisMode: cellToText(input.analysisMode),
        limitations,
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
        },
        confirmed,
        unclear,
        missing,
        checklist,
        checklistProgress,
        checklistCustomized: Boolean(input.checklistCustomized),
        questions
    };
}

export function formatCopyQuestionsText(input) {
    const review = input?.kind === "review" ? input : normalizeBriefReview(input);
    if (!review.questions.length) return "";
    return review.questions.map((q, idx) => `${idx + 1}. ${q}`).join("\n");
}

export function formatCopyBriefText(input) {
    if (!isRequirementReviewFormat(input) && input?.kind !== "review") {
        const legacy = normalizeBriefReport(input);
        const lines = [legacy.projectTitle];
        if (legacy.generatedAt) lines.push(`Generated: ${formatDateLabel(legacy.generatedAt)}`);
        for (const section of legacy.sections) {
            lines.push("", section.title);
            for (const block of section.blocks) {
                if (block.type === "paragraph" || block.type === "callout") lines.push(block.text);
                if (block.type === "list") {
                    block.items.forEach((item, i) => lines.push(block.ordered ? `${i + 1}. ${item}` : `- ${item}`));
                }
                if (block.type === "table") {
                    lines.push(block.columns.join(" | "));
                    block.rows.forEach((r) => lines.push(r.join(" | ")));
                }
            }
        }
        return lines.join("\n");
    }

    const review = input?.kind === "review" ? input : normalizeBriefReview(input);
    const lines = [
        review.projectTitle,
        `Generated: ${review.generatedAtLabel}`
    ];

    if (review.limitations?.length) {
        lines.push("", "PROCESSING NOTES & LIMITATIONS");
        review.limitations.forEach((note) => lines.push(`- ${note}`));
    }

    const hasBriefFields = Boolean(
        review.brief.overview ||
        review.brief.problemStatement ||
        review.brief.proposedSolution ||
        review.brief.objectives.length ||
        review.brief.objective ||
        review.brief.targetUsers.length ||
        review.brief.scope ||
        review.brief.functionalRequirements.length ||
        review.brief.constraints.length ||
        review.brief.deliverables.length
    );

    if (hasBriefFields) {
        lines.push("", "1. PROJECT BRIEF");
        if (review.brief.overview) lines.push(`Overview: ${review.brief.overview}`);
        if (review.brief.problemStatement) lines.push(`Problem Statement: ${review.brief.problemStatement}`);
        if (review.brief.proposedSolution) lines.push(`Proposed Solution: ${review.brief.proposedSolution}`);
        if (review.brief.objectives.length) {
            lines.push(`Project Objectives: ${review.brief.objectives.join("; ")}`);
        } else if (review.brief.objective) {
            lines.push(`Objective & Expected Outcome: ${review.brief.objective}`);
        }
        if (review.brief.targetUsers.length) lines.push(`Target Users: ${review.brief.targetUsers.join(", ")}`);
        if (review.brief.scope) lines.push(`Project Scope: ${review.brief.scope}`);
        if (review.brief.functionalRequirements.length) {
            lines.push("Major Functional Requirements:");
            review.brief.functionalRequirements.forEach((req, idx) => lines.push(`  ${idx + 1}. ${req}`));
        }
        if (review.brief.constraints.length) {
            lines.push(`Important Constraints: ${review.brief.constraints.join("; ")}`);
        }
        if (review.brief.deliverables.length) {
            lines.push(`Project Deliverables: ${review.brief.deliverables.join("; ")}`);
        }
    }

    if (review.confirmed.length) {
        lines.push("", "2. CONFIRMED REQUIREMENTS");
        review.confirmed.forEach((item, idx) => {
            const tags = [item.statusLabel];
            if (item.userEdited) tags.push("User Edited");
            lines.push(`${idx + 1}. [${tags.join(" | ")}] ${item.text}`);
            if (item.quote) {
                lines.push(`   Client Quote (${item.sourceLabel || "Conversation"}): "${item.quote}"`);
            }
        });
    }

    if (review.unclear.length) {
        lines.push("", "3. UNCLEAR REQUIREMENTS");
        review.unclear.forEach((item, idx) => {
            lines.push(`${idx + 1}. [${item.unverified ? "Unverified" : "Needs Clarification"}] ${item.text}`);
            lines.push(`   Why clarification is needed: ${item.reason}`);
        });
    }

    if (review.missing.length) {
        lines.push("", "4. MISSING REQUIREMENTS");
        review.missing.forEach((item, idx) => {
            lines.push(`${idx + 1}. ${item}`);
        });
    }

    if (review.checklist.length) {
        const prog = review.checklistProgress || calculateChecklistProgress(review.checklist);
        lines.push("", `5. DEVELOPMENT CHECKLIST (${prog.completionPercentage}% Complete — ${prog.completed}/${prog.total} done)`);
        review.checklist.forEach((item, idx) => {
            const catLabel = CHECKLIST_CATEGORY_LABELS[item.category] || item.label || "Deliverable";
            const priLabel = String(item.priority || "medium").toUpperCase();
            const stLabel = CHECKLIST_STATUS_LABELS[item.status] || "Pending";
            lines.push(`${idx + 1}. [${catLabel} | ${priLabel} | ${stLabel}] ${item.title}`);
            if (item.description && item.description !== item.title) {
                lines.push(`   Detail: ${item.description}`);
            }
            if (item.reason) {
                lines.push(`   Priority Reason: ${item.reason}`);
            }
        });
    }

    if (review.questions.length) {
        lines.push("", "6. QUESTIONS TO ASK THE CLIENT");
        lines.push(formatCopyQuestionsText(review));
    }

    return lines.join("\n");
}

function normalizeTable(block) {
    const columns = Array.isArray(block.columns) ? block.columns.map(cellToText).filter(Boolean) : [];
    if (!columns.length || !Array.isArray(block.rows)) return null;

    const rows = block.rows
        .map((row) => {
            let cells;
            if (Array.isArray(row)) {
                cells = row.map(cellToText);
            } else if (row && typeof row === "object") {
                const entries = new Map(
                    Object.entries(row).map(([key, value]) => [key.trim().toLowerCase(), value])
                );
                cells = columns.map((column) => cellToText(entries.get(column.trim().toLowerCase())));
            } else {
                cells = [cellToText(row)];
            }
            return columns.map((_, index) => cells[index] ?? "");
        })
        .filter((row) => row.some(Boolean));

    if (!rows.length) return null;
    return {
        type: "table",
        title: cellToText(block.title),
        note: cellToText(block.note),
        columns,
        rows
    };
}

function normalizeBlock(block) {
    if (!block || typeof block !== "object") return null;
    const type = String(block.type || "").toLowerCase();
    if (!VALID_BLOCK_TYPES.has(type)) return null;

    if (type === "paragraph") {
        const text = cellToText(block.text ?? block.content);
        return text ? { type, text } : null;
    }

    if (type === "list") {
        const items = Array.isArray(block.items) ? block.items.map(cellToText).filter(Boolean) : [];
        const intro = cellToText(block.intro);
        if (!items.length && !intro) return null;
        return { type, intro, ordered: Boolean(block.ordered), items };
    }

    if (type === "callout") {
        const label = cellToText(block.label);
        const text = cellToText(block.text ?? block.content);
        return text ? { type, label, text } : null;
    }

    if (type === "table") return normalizeTable(block);
    return null;
}

function normalizeSection(section) {
    if (!section || typeof section !== "object") return null;
    const title = cellToText(section.title);
    if (!title) return null;

    let blocks = Array.isArray(section.blocks)
        ? section.blocks.map(normalizeBlock).filter(Boolean)
        : [];

    if (!Array.isArray(section.blocks)) {
        const description = cellToText(section.description);
        if (description) blocks.push({ type: "paragraph", text: description });
        if (Array.isArray(section.columns) && Array.isArray(section.rows)) {
            const table = normalizeTable({
                type: "table",
                title: section.tableTitle,
                columns: section.columns,
                rows: section.rows
            });
            if (table) blocks.push(table);
        }
        if (Array.isArray(section.paragraphs)) {
            for (const paragraph of section.paragraphs) {
                const normalized = normalizeBlock({ type: "paragraph", text: paragraph });
                if (normalized) blocks.push(normalized);
            }
        }
    }

    if (!blocks.length) return null;
    return { title, blocks };
}

/** Normalize and validate legacy mixed-format reports. */
export function normalizeBriefReport(input) {
    if (!input || typeof input !== "object") {
        throw new TypeError("A structured BriefReady report object is required.");
    }

    const opening = Array.isArray(input.opening)
        ? input.opening.map(normalizeBlock).filter(Boolean)
        : [];
    const openingText = cellToText(input.projectExplanation || input.introduction);
    if (openingText) opening.unshift({ type: "paragraph", text: openingText });

    const sections = Array.isArray(input.sections)
        ? input.sections.map(normalizeSection).filter(Boolean)
        : [];
    if (!sections.length) {
        throw new Error("The report contains no populated sections to display or export.");
    }

    return {
        projectTitle: cellToText(input.projectTitle || input.title) || "Project Requirements & Technical Specification",
        clientName: cellToText(input.clientName),
        generatedAt: cellToText(input.generatedAt),
        opening,
        sections
    };
}

function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = text;
    return element;
}

function renderBlock(parent, block) {
    if (block.type === "paragraph") {
        parent.appendChild(createElement("p", "brief-report__paragraph", block.text));
        return;
    }

    if (block.type === "callout") {
        const aside = createElement("aside", "brief-report__callout");
        if (block.label) aside.appendChild(createElement("strong", "brief-report__callout-label", block.label));
        aside.appendChild(createElement("p", "brief-report__paragraph", block.text));
        parent.appendChild(aside);
        return;
    }

    if (block.type === "list") {
        if (block.intro) parent.appendChild(createElement("p", "brief-report__paragraph", block.intro));
        const list = createElement(block.ordered ? "ol" : "ul", "brief-report__list");
        for (const item of block.items) list.appendChild(createElement("li", "", item));
        if (block.items.length) parent.appendChild(list);
        return;
    }

    if (block.type === "table") {
        if (block.title) parent.appendChild(createElement("h3", "brief-report__table-title", block.title));
        if (block.note) parent.appendChild(createElement("p", "brief-report__table-note", block.note));

        const wrapper = createElement("div", "brief-report__table-wrap");
        const table = createElement("table", "brief-report__table");
        const thead = createElement("thead");
        const headerRow = createElement("tr");
        for (const column of block.columns) headerRow.appendChild(createElement("th", "", column));
        thead.appendChild(headerRow);
        table.appendChild(thead);

        const tbody = createElement("tbody");
        for (const row of block.rows) {
            const tr = createElement("tr");
            for (const value of row) tr.appendChild(createElement("td", "", value));
            tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        wrapper.appendChild(table);
        parent.appendChild(wrapper);
    }
}

/** Render a legacy mixed narrative + table report. */
export function renderBriefTables(container, reportInput) {
    if (!(container instanceof HTMLElement)) {
        throw new TypeError("renderBriefTables requires a valid HTML container element.");
    }
    const report = normalizeBriefReport(reportInput);
    const root = createElement("article", "brief-report");
    root.appendChild(createElement("h1", "brief-report__title", report.projectTitle));

    const metadata = [
        report.clientName ? `Client: ${report.clientName}` : "",
        report.generatedAt ? `Generated: ${formatDateLabel(report.generatedAt)}` : ""
    ].filter(Boolean);
    if (metadata.length) root.appendChild(createElement("p", "brief-report__metadata", metadata.join("  •  ")));

    for (const block of report.opening) renderBlock(root, block);

    for (const section of report.sections) {
        const sectionElement = createElement("section", "brief-report__section");
        sectionElement.appendChild(createElement("h2", "brief-report__section-title", section.title));
        for (const block of section.blocks) renderBlock(sectionElement, block);
        root.appendChild(sectionElement);
    }

    container.replaceChildren(root);
    return report;
}

export const renderMixedBriefReport = renderBriefTables;

function createReviewSection(title, countText) {
    const section = createElement("section", "brief-review__section");
    const header = createElement("div", "brief-review__section-header");
    header.appendChild(createElement("h3", "brief-review__section-title", title));
    if (countText) {
        header.appendChild(createElement("span", "brief-review__section-count", countText));
    }
    section.appendChild(header);
    return { section, header };
}

function appendBriefTextCard(grid, label, text, fullWidth = false) {
    if (!text) return;
    const card = createElement("div", fullWidth ? "brief-subcard brief-subcard--wide" : "brief-subcard");
    card.appendChild(createElement("h4", "brief-subcard__label", label));
    card.appendChild(createElement("p", "brief-subcard__text", text));
    grid.appendChild(card);
}

function appendBriefListCard(grid, label, items, fullWidth = false) {
    if (!Array.isArray(items) || !items.length) return;
    const card = createElement("div", fullWidth ? "brief-subcard brief-subcard--wide" : "brief-subcard");
    card.appendChild(createElement("h4", "brief-subcard__label", label));
    const ul = createElement("ul", "brief-subcard__list");
    items.forEach((item) => ul.appendChild(createElement("li", "", item)));
    card.appendChild(ul);
    grid.appendChild(card);
}

function buildBriefEditField({ id, label, type = "textarea", value = "", rows = 2, hint = "" }) {
    const group = createElement("div", "brief-edit-field");
    const labelEl = createElement("label", "brief-edit-field__label", label);
    labelEl.setAttribute("for", id);
    group.appendChild(labelEl);

    const input = type === "input"
        ? createElement("input", "brief-edit-field__input")
        : createElement("textarea", "brief-edit-field__textarea");
    input.id = id;
    if (type === "input") {
        input.type = "text";
    } else {
        input.rows = rows;
    }
    input.value = value;
    group.appendChild(input);

    if (hint) {
        group.appendChild(createElement("small", "brief-edit-field__hint", hint));
    }
    return { group, input };
}

function parseLinesInput(raw) {
    return String(raw || "")
        .split(/\n+/)
        .map((line) => line.replace(/^[-*•]\s*/, "").trim())
        .filter(Boolean);
}

/** Render the 6-section evidence-focused Requirement Review UI with inline brief editing. */
export function renderRequirementReview(container, reviewInput, options = {}) {
    if (!(container instanceof HTMLElement)) {
        throw new TypeError("renderRequirementReview requires a valid HTML container element.");
    }

    const review = normalizeBriefReview(reviewInput);
    const root = createElement("article", "brief-review");

    // 1. Project Title & Metadata
    const hero = createElement("header", "brief-review__header");
    hero.appendChild(createElement("h2", "brief-review__title", review.projectTitle));
    const providerLabel = review.providerUsed
        ? `Provider: ${review.providerUsed}${review.usedFallback ? " (Fallback)" : ""}`
        : "";
    const metaParts = [
        review.generatedAtLabel ? `Generated: ${review.generatedAtLabel}` : "",
        review.editedAtLabel ? `Edited: ${review.editedAtLabel}` : "",
        providerLabel
    ].filter(Boolean);
    if (metaParts.length) {
        hero.appendChild(createElement("p", "brief-review__meta", metaParts.join("  •  ")));
    }
    root.appendChild(hero);

    if (review.limitations?.length) {
        const notice = createElement("aside", "brief-review__limitations");
        notice.appendChild(createElement("strong", "brief-review__limitations-title", "Processing Notes & Limitations"));
        const ul = createElement("ul", "brief-review__limitations-list");
        review.limitations.forEach((note) => {
            ul.appendChild(createElement("li", "", note));
        });
        notice.appendChild(ul);
        root.appendChild(notice);
    }

    // 2. Editable Project Brief
    const { section: briefSec, header: briefHeader } = createReviewSection("Project Brief");
    if (review.briefEdited) {
        briefHeader.appendChild(createElement("span", "brief-badge brief-badge--missing", "User Edited"));
    }
    const briefContentHost = createElement("div", "brief-brief-content");

    if (review.briefEdited && review.originalSnapshot) {
        const origWrap = createElement("div", "brief-original-compare");
        const toggleOrigBtn = createElement("button", "secondary-btn brief-toggle-original-btn", "View Original AI Brief");
        toggleOrigBtn.type = "button";
        const origPanel = createElement("div", "brief-original-panel");
        origPanel.hidden = true;
        const origSnap = review.originalSnapshot;
        const origBrief = origSnap.brief || {};
        origPanel.appendChild(createElement("p", "brief-original-panel__title", `Original AI Title: ${origSnap.projectTitle || ""}`));
        if (origBrief.overview) {
            origPanel.appendChild(createElement("p", "brief-original-panel__item", `Original Overview: ${origBrief.overview}`));
        }
        if (origBrief.scope) {
            origPanel.appendChild(createElement("p", "brief-original-panel__item", `Original Scope: ${origBrief.scope}`));
        }
        if (Array.isArray(origBrief.objectives) && origBrief.objectives.length) {
            origPanel.appendChild(createElement("p", "brief-original-panel__item", `Original Objectives: ${origBrief.objectives.join("; ")}`));
        }
        toggleOrigBtn.addEventListener("click", () => {
            origPanel.hidden = !origPanel.hidden;
            toggleOrigBtn.textContent = origPanel.hidden ? "View Original AI Brief" : "Hide Original AI Brief";
        });
        origWrap.appendChild(toggleOrigBtn);
        origWrap.appendChild(origPanel);
        briefSec.appendChild(origWrap);
    }

    const renderBriefReadView = () => {
        const b = review.brief;
        const hasAny = Boolean(
            b.overview || b.problemStatement || b.proposedSolution || b.objectives.length ||
            b.objective || b.targetUsers.length || b.scope || b.functionalRequirements.length ||
            b.constraints.length || b.deliverables.length
        );
        if (!hasAny) {
            briefContentHost.replaceChildren(
                createElement("p", "brief-empty-state", "No project brief overview was provided.")
            );
            return;
        }
        const briefGrid = createElement("div", "brief-brief-grid");
        appendBriefTextCard(briefGrid, "Project Overview", b.overview, true);
        appendBriefTextCard(briefGrid, "Problem Statement", b.problemStatement);
        appendBriefTextCard(briefGrid, "Proposed Solution", b.proposedSolution);
        appendBriefListCard(
            briefGrid,
            "Project Objectives",
            b.objectives.length ? b.objectives : (b.objective ? [b.objective] : [])
        );
        appendBriefListCard(briefGrid, "Target Users", b.targetUsers);
        appendBriefTextCard(briefGrid, "Project Scope", b.scope, true);
        appendBriefListCard(briefGrid, "Major Functional Requirements", b.functionalRequirements, true);
        appendBriefListCard(briefGrid, "Important Constraints", b.constraints);
        appendBriefListCard(briefGrid, "Project Deliverables", b.deliverables);
        briefContentHost.replaceChildren(briefGrid);
    };

    renderBriefReadView();
    briefSec.appendChild(briefContentHost);

    if (typeof options.onSaveBrief === "function" && typeof document.createElement === "function") {
        const editBriefBtn = createElement("button", "secondary-btn brief-edit-btn", "Edit Brief");
        editBriefBtn.type = "button";
        briefHeader.appendChild(editBriefBtn);

        editBriefBtn.addEventListener("click", () => {
            editBriefBtn.hidden = true;
            const form = createElement("form", "brief-edit-form");
            const b = review.brief;
            const uid = Math.random().toString(36).slice(2, 7);

            const titleField = buildBriefEditField({ id: `edit-title-${uid}`, label: "1. Project Title", type: "input", value: review.projectTitle });
            const overviewField = buildBriefEditField({ id: `edit-overview-${uid}`, label: "2. Project Overview", value: b.overview, rows: 3 });
            const problemField = buildBriefEditField({ id: `edit-problem-${uid}`, label: "3. Problem Statement", value: b.problemStatement, rows: 2 });
            const solutionField = buildBriefEditField({ id: `edit-solution-${uid}`, label: "4. Proposed Solution", value: b.proposedSolution, rows: 2 });
            const objectivesField = buildBriefEditField({
                id: `edit-objectives-${uid}`,
                label: "5. Project Objectives",
                value: (b.objectives.length ? b.objectives : (b.objective ? [b.objective] : [])).join("\n"),
                rows: 3,
                hint: "One objective per line"
            });
            const usersField = buildBriefEditField({ id: `edit-users-${uid}`, label: "6. Target Users", value: b.targetUsers.join("\n"), rows: 2, hint: "One user group per line" });
            const scopeField = buildBriefEditField({ id: `edit-scope-${uid}`, label: "7. Project Scope", value: b.scope, rows: 2 });
            const funcField = buildBriefEditField({ id: `edit-func-${uid}`, label: "8. Major Functional Requirements", value: b.functionalRequirements.join("\n"), rows: 3, hint: "One requirement per line" });
            const constraintsField = buildBriefEditField({ id: `edit-constraints-${uid}`, label: "9. Important Constraints", value: b.constraints.join("\n"), rows: 2, hint: "One constraint per line" });
            const deliverablesField = buildBriefEditField({ id: `edit-deliverables-${uid}`, label: "10. Project Deliverables", value: b.deliverables.join("\n"), rows: 2, hint: "One deliverable per line" });

            [
                titleField, overviewField, problemField, solutionField, objectivesField,
                usersField, scopeField, funcField, constraintsField, deliverablesField
            ].forEach((f) => form.appendChild(f.group));

            const statusEl = createElement("p", "brief-edit-status muted", "");
            statusEl.hidden = true;

            const actions = createElement("div", "brief-edit-actions");
            const saveBtn = createElement("button", "main-btn brief-save-btn", "Save Brief");
            saveBtn.type = "submit";
            const cancelBtn = createElement("button", "secondary-btn brief-cancel-btn", "Cancel");
            cancelBtn.type = "button";
            actions.appendChild(saveBtn);
            actions.appendChild(cancelBtn);
            form.appendChild(actions);
            form.appendChild(statusEl);

            cancelBtn.addEventListener("click", () => {
                editBriefBtn.hidden = false;
                renderBriefReadView();
            });

            form.addEventListener("submit", async (event) => {
                event.preventDefault();
                const nextTitle = titleField.input.value.trim();
                if (!nextTitle) {
                    statusEl.textContent = "Project title cannot be empty.";
                    statusEl.hidden = false;
                    return;
                }
                const nextObjectives = parseLinesInput(objectivesField.input.value);
                const updates = {
                    projectTitle: nextTitle,
                    brief: {
                        overview: overviewField.input.value.trim(),
                        problemStatement: problemField.input.value.trim(),
                        proposedSolution: solutionField.input.value.trim(),
                        objectives: nextObjectives,
                        objective: nextObjectives.join("; "),
                        targetUsers: parseLinesInput(usersField.input.value),
                        scope: scopeField.input.value.trim(),
                        functionalRequirements: parseLinesInput(funcField.input.value),
                        constraints: parseLinesInput(constraintsField.input.value),
                        deliverables: parseLinesInput(deliverablesField.input.value)
                    }
                };

                saveBtn.disabled = true;
                saveBtn.textContent = "Saving...";
                statusEl.hidden = true;

                try {
                    const savedPayload = await options.onSaveBrief(updates, review);
                    const updatedReview = normalizeBriefReview({
                        ...reviewInput,
                        ...updates,
                        ...(savedPayload || {}),
                        analysisId: review.analysisId || savedPayload?.analysisId || savedPayload?.id || ""
                    });
                    if (typeof options.onReviewUpdated === "function") {
                        options.onReviewUpdated(updatedReview);
                    }
                    renderRequirementReview(container, updatedReview, options);
                } catch (err) {
                    statusEl.textContent = err?.message || "Unable to save project brief changes.";
                    statusEl.hidden = false;
                    saveBtn.disabled = false;
                    saveBtn.textContent = "Save Brief";
                }
            });

            briefContentHost.replaceChildren(form);
            titleField.input.focus?.();
        });
    }

    root.appendChild(briefSec);

    // 3. Confirmed Requirements & Evidence Review (Editable)
    const { section: confirmedSec, header: confirmedHeader } = createReviewSection(
        "Confirmed Requirements",
        `${review.confirmed.length} ${review.confirmed.length === 1 ? "item" : "items"}`
    );
    renderConfirmedSection(confirmedSec, confirmedHeader, review, options);
    root.appendChild(confirmedSec);

    // 4. Unclear Requirements
    const { section: unclearSec } = createReviewSection(
        "Unclear Requirements",
        `${review.unclear.length} ${review.unclear.length === 1 ? "item" : "items"}`
    );
    if (review.unclear.length) {
        const list = createElement("div", "brief-unclear-list");
        review.unclear.forEach((item) => {
            const row = createElement("div", "brief-unclear-card");
            const top = createElement("div", "brief-unclear-card__top");
            const badgeClass = item.unverified ? "brief-badge brief-badge--unverified" : "brief-badge brief-badge--unclear";
            const badgeText = item.unverified ? "Unverified" : "Needs Clarification";
            top.appendChild(createElement("span", badgeClass, badgeText));
            row.appendChild(top);
            row.appendChild(createElement("p", "brief-unclear-card__text", item.text));
            row.appendChild(createElement("p", "brief-unclear-card__reason", `Why clarification is needed: ${item.reason}`));
            list.appendChild(row);
        });
        unclearSec.appendChild(list);
    } else {
        unclearSec.appendChild(createElement("p", "brief-empty-state", "No ambiguous or conflicting requirements were identified."));
    }
    root.appendChild(unclearSec);

    // 5. Missing Requirements
    const { section: missingSec } = createReviewSection(
        "Missing Requirements",
        `${review.missing.length} ${review.missing.length === 1 ? "item" : "items"}`
    );
    if (review.missing.length) {
        missingSec.appendChild(
            createElement("p", "brief-review__intro", "The client has not supplied the following important details yet:")
        );
        const list = createElement("ul", "brief-missing-list");
        review.missing.forEach((item) => {
            const li = createElement("li", "brief-missing-list__item");
            li.appendChild(createElement("span", "brief-badge brief-badge--missing", "Absent"));
            li.appendChild(createElement("span", "brief-missing-list__text", item));
            list.appendChild(li);
        });
        missingSec.appendChild(list);
    } else {
        missingSec.appendChild(createElement("p", "brief-empty-state", "No critical missing information was identified."));
    }
    root.appendChild(missingSec);

    // 6. Interactive Development Checklist
    const { section: checklistSec, header: checklistHeader } = createReviewSection(
        "Development Checklist",
        `${review.checklist.length} ${review.checklist.length === 1 ? "task" : "tasks"}`
    );
    renderChecklistSection(checklistSec, checklistHeader, review, options);
    root.appendChild(checklistSec);

    // 7. Questions to Ask the Client
    const { section: questionsSec, header: questionsHeader } = createReviewSection(
        "Questions to Ask the Client",
        `${review.questions.length} ${review.questions.length === 1 ? "question" : "questions"}`
    );
    if (review.questions.length) {
        const qStatus = createElement("p", "brief-questions-status muted", "");
        qStatus.hidden = true;
        const showQuestionCopyStatus = (msg) => {
            qStatus.textContent = msg;
            qStatus.hidden = !msg;
        };

        const copyQBtn = createElement("button", "secondary-btn brief-copy-questions-btn", "Copy All Questions");
        copyQBtn.type = "button";
        copyQBtn.addEventListener("click", async () => {
            const text = formatCopyQuestionsText(review);
            try {
                await copyTextWithFallback(text);
                copyQBtn.textContent = "Copied All Questions!";
                showQuestionCopyStatus(`Copied all ${review.questions.length} clarification questions.`);
                setTimeout(() => { copyQBtn.textContent = "Copy All Questions"; }, 2000);
            } catch (_err) {
                copyQBtn.textContent = "Copy failed";
                showQuestionCopyStatus("Unable to copy questions automatically. Select and copy manually.");
                setTimeout(() => { copyQBtn.textContent = "Copy All Questions"; }, 2000);
            }
        });
        questionsHeader.appendChild(copyQBtn);
        questionsSec.appendChild(qStatus);

        const ol = createElement("ol", "brief-questions-list");
        review.questions.forEach((q, idx) => {
            const li = createElement("li", "brief-questions-list__item");
            const row = createElement("div", "brief-question-row");
            row.appendChild(createElement("span", "brief-question-row__text", q));
            const copySingleBtn = createElement("button", "secondary-btn brief-copy-question-btn", "Copy");
            copySingleBtn.type = "button";
            copySingleBtn.setAttribute?.("aria-label", `Copy question ${idx + 1}`);
            copySingleBtn.addEventListener("click", async () => {
                try {
                    await copyTextWithFallback(q);
                    copySingleBtn.textContent = "Copied!";
                    showQuestionCopyStatus(`Copied question ${idx + 1}.`);
                    setTimeout(() => { copySingleBtn.textContent = "Copy"; }, 2000);
                } catch (_err) {
                    copySingleBtn.textContent = "Copy failed";
                    showQuestionCopyStatus("Unable to copy question automatically.");
                    setTimeout(() => { copySingleBtn.textContent = "Copy"; }, 2000);
                }
            });
            row.appendChild(copySingleBtn);
            li.appendChild(row);
            ol.appendChild(li);
        });
        questionsSec.appendChild(ol);
    } else {
        questionsSec.appendChild(
            createElement(
                "p",
                "brief-empty-state",
                "No additional client clarification questions are needed — all supplied requirements are clear."
            )
        );
    }
    root.appendChild(questionsSec);

    container.replaceChildren(root);
    return review;
}

function renderConfirmedSection(confirmedSec, confirmedHeader, review, options) {
    const headerCountEl = confirmedHeader.children?.[1] || null;
    const isInteractive = Boolean(
        options.onAddRequirementItem ||
        options.onUpdateRequirementItem ||
        options.onDeleteRequirementItem
    );

    let showAddForm = false;
    let editingReqId = null;
    let confirmDeleteReqId = null;
    const bodyHost = createElement("div", "brief-confirmed-body");

    let addReqBtn = null;
    if (isInteractive && typeof options.onAddRequirementItem === "function") {
        addReqBtn = createElement("button", "secondary-btn brief-req-add-btn", "+ Add Requirement");
        addReqBtn.type = "button";
        confirmedHeader.appendChild(addReqBtn);
    }

    const syncRequirements = (nextConfirmed) => {
        const normalized = normalizeBriefReview({ ...review, confirmed: nextConfirmed });
        review.confirmed = normalized.confirmed;
        if (headerCountEl) {
            headerCountEl.textContent = `${review.confirmed.length} ${review.confirmed.length === 1 ? "item" : "items"}`;
        }
        if (typeof options.onReviewUpdated === "function") {
            options.onReviewUpdated(review);
        }
    };

    const redrawConfirmed = () => {
        const nodes = [];
        const feedbackEl = createElement("p", "brief-checklist-feedback muted", "");
        feedbackEl.hidden = true;
        nodes.push(feedbackEl);

        const showFeedback = (msg) => {
            feedbackEl.textContent = msg;
            feedbackEl.hidden = !msg;
        };

        if (isInteractive && showAddForm) {
            const addForm = createElement("form", "brief-checklist-add-form brief-req-add-form");
            const uid = Math.random().toString(36).slice(2, 7);
            const textField = buildBriefEditField({ id: `req-add-text-${uid}`, label: "Requirement Text", value: "", rows: 2 });
            const noteField = buildBriefEditField({
                id: `req-add-quote-${uid}`,
                label: "Optional Source Reference Quote",
                value: "",
                rows: 2,
                hint: "Manually added requirements are marked Unverified unless backed by verified source extraction."
            });
            const actions = createElement("div", "brief-edit-actions");
            const saveBtn = createElement("button", "main-btn brief-req-save-add-btn", "Save Requirement");
            saveBtn.type = "submit";
            const cancelBtn = createElement("button", "secondary-btn", "Cancel");
            cancelBtn.type = "button";
            actions.appendChild(saveBtn);
            actions.appendChild(cancelBtn);
            addForm.appendChild(textField.group);
            addForm.appendChild(noteField.group);
            addForm.appendChild(actions);

            cancelBtn.addEventListener("click", () => {
                showAddForm = false;
                redrawConfirmed();
            });
            addForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                const text = textField.input.value.trim();
                if (!text) {
                    showFeedback("Requirement text is required.");
                    return;
                }
                saveBtn.disabled = true;
                saveBtn.textContent = "Saving...";
                try {
                    const updatedConfirmed = await options.onAddRequirementItem({
                        text,
                        quote: noteField.input.value.trim()
                    }, review);
                    showAddForm = false;
                    syncRequirements(updatedConfirmed);
                    redrawConfirmed();
                } catch (err) {
                    showFeedback(err?.message || "Unable to add requirement.");
                    saveBtn.disabled = false;
                    saveBtn.textContent = "Save Requirement";
                }
            });
            nodes.push(addForm);
        }

        if (review.confirmed.length) {
            const cardsGrid = createElement("div", "brief-confirmed-grid");
            review.confirmed.forEach((item, index) => {
                const card = createElement("article", "brief-confirmed-card");
                card.dataset.id = item.id;
                const cardTop = createElement("div", "brief-confirmed-card__top");
                cardTop.appendChild(createElement("span", "brief-confirmed-card__index", `#${index + 1}`));

                const badgesWrap = createElement("div", "brief-confirmed-card__badges");
                const badgeClass = item.verified
                    ? "brief-badge brief-badge--verified"
                    : (item.verificationStatus === "needs_reverification" ? "brief-badge brief-badge--unclear" : "brief-badge brief-badge--unverified");
                const badgeLabel = item.verified
                    ? "✓ Verified Quote"
                    : (item.verificationStatus === "needs_reverification" ? "Needs Re-verification" : "Unverified");
                const badge = createElement("span", badgeClass, badgeLabel);
                badge.title = item.verified
                    ? "Exact wording verified against the provided client source"
                    : (item.verificationReason || "Not currently verified against original wording");
                badgesWrap.appendChild(badge);

                if (item.userEdited) {
                    badgesWrap.appendChild(createElement("span", "brief-badge brief-badge--missing", "User Edited"));
                }
                cardTop.appendChild(badgesWrap);
                card.appendChild(cardTop);

                if (isInteractive && editingReqId === item.id) {
                    const editForm = createElement("form", "brief-req-edit-form");
                    const uid = Math.random().toString(36).slice(2, 7);
                    const reqField = buildBriefEditField({
                        id: `req-ed-${uid}`,
                        label: "Edit Requirement Text",
                        value: item.text,
                        rows: 2,
                        hint: "Original client quote is preserved unchanged. Material changes mark this item for re-verification."
                    });
                    const actions = createElement("div", "brief-edit-actions");
                    const saveEditBtn = createElement("button", "main-btn brief-req-save-edit-btn", "Save");
                    saveEditBtn.type = "submit";
                    const cancelEditBtn = createElement("button", "secondary-btn", "Cancel");
                    cancelEditBtn.type = "button";
                    actions.appendChild(saveEditBtn);
                    actions.appendChild(cancelEditBtn);
                    editForm.appendChild(reqField.group);
                    editForm.appendChild(actions);

                    cancelEditBtn.addEventListener("click", () => {
                        editingReqId = null;
                        redrawConfirmed();
                    });
                    editForm.addEventListener("submit", async (ev) => {
                        ev.preventDefault();
                        const nextText = reqField.input.value.trim();
                        if (!nextText) {
                            showFeedback("Requirement text cannot be empty.");
                            return;
                        }
                        saveEditBtn.disabled = true;
                        saveEditBtn.textContent = "Saving...";
                        try {
                            const updatedConfirmed = await options.onUpdateRequirementItem(item.id, { text: nextText }, review);
                            editingReqId = null;
                            syncRequirements(updatedConfirmed);
                            redrawConfirmed();
                        } catch (err) {
                            showFeedback(err?.message || "Unable to update requirement.");
                            saveEditBtn.disabled = false;
                            saveEditBtn.textContent = "Save";
                        }
                    });
                    card.appendChild(editForm);
                } else {
                    card.appendChild(createElement("p", "brief-confirmed-card__text", item.text));
                    if (item.originalText && item.originalText !== item.text) {
                        card.appendChild(
                            createElement("p", "brief-confirmed-card__orig", `Original AI text: ${item.originalText}`)
                        );
                    }
                    if (item.verificationReason) {
                        card.appendChild(createElement("p", "brief-confirmed-card__reason", item.verificationReason));
                    }
                }

                // Detailed Evidence Traceability Box
                const ev = item.evidence || {};
                const quoteBox = createElement("div", "brief-confirmed-card__quote-box");
                const evMeta = createElement("div", "brief-confirmed-card__meta-grid");
                evMeta.appendChild(createElement("span", "brief-evidence-chip", `Source: ${formatSourceTypeDisplay(ev.sourceType)}`));
                evMeta.appendChild(createElement("span", "brief-evidence-chip", `File: ${ev.filename || "N/A"}`));
                evMeta.appendChild(createElement("span", "brief-evidence-chip", `Page: ${ev.pageNumber || "N/A"}`));
                quoteBox.appendChild(evMeta);

                quoteBox.appendChild(
                    createElement(
                        "span",
                        "brief-confirmed-card__quote-label",
                        item.quote ? `Original Client Quote • ${item.sourceLabel || "Conversation"}` : "No Verified Source Quote"
                    )
                );
                if (item.quote) {
                    quoteBox.appendChild(createElement("blockquote", "brief-confirmed-card__quote", `"${item.quote}"`));
                }
                card.appendChild(quoteBox);

                if (isInteractive && editingReqId !== item.id) {
                    const controls = createElement("div", "brief-checklist__controls");
                    if (typeof options.onUpdateRequirementItem === "function") {
                        const editBtn = createElement("button", "secondary-btn brief-req-edit-btn", "Edit");
                        editBtn.type = "button";
                        editBtn.addEventListener("click", () => {
                            editingReqId = item.id;
                            confirmDeleteReqId = null;
                            redrawConfirmed();
                        });
                        controls.appendChild(editBtn);
                    }
                    if (typeof options.onDeleteRequirementItem === "function") {
                        if (confirmDeleteReqId === item.id) {
                            const confirmBtn = createElement("button", "secondary-btn brief-checklist-confirm-delete-btn brief-req-confirm-delete-btn", "Confirm Remove");
                            confirmBtn.type = "button";
                            const keepBtn = createElement("button", "secondary-btn", "Keep");
                            keepBtn.type = "button";
                            confirmBtn.addEventListener("click", async () => {
                                confirmBtn.disabled = true;
                                try {
                                    const updatedConfirmed = await options.onDeleteRequirementItem(item.id, review);
                                    confirmDeleteReqId = null;
                                    syncRequirements(updatedConfirmed);
                                    redrawConfirmed();
                                } catch (err) {
                                    showFeedback(err?.message || "Unable to remove requirement.");
                                    confirmBtn.disabled = false;
                                }
                            });
                            keepBtn.addEventListener("click", () => {
                                confirmDeleteReqId = null;
                                redrawConfirmed();
                            });
                            controls.appendChild(confirmBtn);
                            controls.appendChild(keepBtn);
                        } else {
                            const delBtn = createElement("button", "secondary-btn brief-req-delete-btn", "Remove");
                            delBtn.type = "button";
                            delBtn.addEventListener("click", () => {
                                confirmDeleteReqId = item.id;
                                redrawConfirmed();
                            });
                            controls.appendChild(delBtn);
                        }
                    }
                    card.appendChild(controls);
                }

                cardsGrid.appendChild(card);
            });
            nodes.push(cardsGrid);
        } else {
            nodes.push(
                createElement(
                    "p",
                    "brief-empty-state",
                    "No confirmed requirements had an exact, verifiable quote in the provided input. Review Unclear Requirements below for items awaiting confirmation."
                )
            );
        }

        bodyHost.replaceChildren(...nodes);
    };

    if (addReqBtn) {
        addReqBtn.addEventListener("click", () => {
            showAddForm = !showAddForm;
            editingReqId = null;
            redrawConfirmed();
        });
    }

    redrawConfirmed();
    confirmedSec.appendChild(bodyHost);
}

function createSelectControl(className, ariaLabel, items, selectedValue) {
    const select = createElement("select", className);
    select.setAttribute?.("aria-label", ariaLabel);
    for (const opt of items) {
        const optionEl = createElement("option", "", opt.label);
        optionEl.value = opt.value;
        if (opt.value === selectedValue) {
            optionEl.selected = true;
        }
        select.appendChild(optionEl);
    }
    select.value = selectedValue;
    return select;
}

function renderChecklistSection(checklistSec, checklistHeader, review, options) {
    const headerCountEl = checklistHeader.children?.[1] || null;
    const isInteractive = Boolean(
        options.onAddChecklistItem ||
        options.onUpdateChecklistItem ||
        options.onDeleteChecklistItem
    );

    const filterState = {
        category: "all",
        priority: "all",
        status: "all"
    };
    let showAddForm = false;
    let editingItemId = null;
    let confirmDeleteItemId = null;

    const checklistBodyHost = createElement("div", "brief-checklist-body");

    let addTaskBtn = null;
    if (isInteractive) {
        addTaskBtn = createElement("button", "secondary-btn brief-checklist-add-btn", "+ Add Task");
        addTaskBtn.type = "button";
        checklistHeader.appendChild(addTaskBtn);
    }

    const syncReviewChecklist = (nextChecklist) => {
        review.checklist = (Array.isArray(nextChecklist) ? nextChecklist : [])
            .map((item, idx) => normalizeChecklistEntry(item, idx))
            .filter(Boolean);
        review.checklistProgress = calculateChecklistProgress(review.checklist);
        if (headerCountEl) {
            headerCountEl.textContent = `${review.checklist.length} ${review.checklist.length === 1 ? "task" : "tasks"}`;
        }
        if (typeof options.onReviewUpdated === "function") {
            options.onReviewUpdated(review);
        }
    };

    const redrawChecklist = () => {
        const nodes = [];
        const progress = calculateChecklistProgress(review.checklist);
        review.checklistProgress = progress;

        // Progress Tracking Summary
        const progressBox = createElement("div", "brief-checklist-progress");
        const progressTop = createElement("div", "brief-checklist-progress__top");
        progressTop.appendChild(
            createElement(
                "strong",
                "brief-checklist-progress__pct",
                `${progress.completionPercentage}% Complete`
            )
        );
        const statsRow = createElement("div", "brief-checklist-progress__stats");
        statsRow.appendChild(createElement("span", "brief-checklist-stat", `Total: ${progress.total}`));
        statsRow.appendChild(createElement("span", "brief-checklist-stat", `Completed: ${progress.completed}`));
        statsRow.appendChild(createElement("span", "brief-checklist-stat", `In Progress: ${progress.inProgress}`));
        statsRow.appendChild(createElement("span", "brief-checklist-stat", `Pending: ${progress.pending}`));
        progressTop.appendChild(statsRow);
        progressBox.appendChild(progressTop);

        const track = createElement("div", "brief-checklist-progress__track");
        track.setAttribute?.("role", "progressbar");
        track.setAttribute?.("aria-valuemin", "0");
        track.setAttribute?.("aria-valuemax", "100");
        track.setAttribute?.("aria-valuenow", String(progress.completionPercentage));
        const fill = createElement("div", "brief-checklist-progress__fill");
        if (fill.style) {
            fill.style.width = `${progress.completionPercentage}%`;
        }
        track.appendChild(fill);
        progressBox.appendChild(track);
        if (progress.total > 0 && progress.completed === progress.total) {
            progressBox.appendChild(
                createElement(
                    "p",
                    "brief-checklist-all-done",
                    `All ${progress.total} development checklist ${progress.total === 1 ? "task is" : "tasks are"} completed.`
                )
            );
        }
        nodes.push(progressBox);

        // Filters & Add Task Form (shown when tasks exist or interactive mode is active)
        if (isInteractive || review.checklist.length > 0) {
            const filtersBar = createElement("div", "brief-checklist-filters");

            const catSelect = createSelectControl(
                "brief-checklist-filter brief-checklist-filter-category",
                "Filter checklist by category",
                [
                    { value: "all", label: "All Categories" },
                    { value: "deliverable", label: "Deliverable" },
                    { value: "pending_decision", label: "Pending Decision" },
                    { value: "missing_requirement", label: "Missing Requirement" }
                ],
                filterState.category
            );
            const priSelect = createSelectControl(
                "brief-checklist-filter brief-checklist-filter-priority",
                "Filter checklist by priority",
                [
                    { value: "all", label: "All Priorities" },
                    { value: "high", label: "High Priority" },
                    { value: "medium", label: "Medium Priority" },
                    { value: "low", label: "Low Priority" }
                ],
                filterState.priority
            );
            const statusSelect = createSelectControl(
                "brief-checklist-filter brief-checklist-filter-status",
                "Filter checklist by status",
                [
                    { value: "all", label: "All Statuses" },
                    { value: "pending", label: "Pending" },
                    { value: "in_progress", label: "In Progress" },
                    { value: "completed", label: "Completed" }
                ],
                filterState.status
            );

            catSelect.addEventListener("change", () => {
                filterState.category = catSelect.value;
                redrawChecklist();
            });
            priSelect.addEventListener("change", () => {
                filterState.priority = priSelect.value;
                redrawChecklist();
            });
            statusSelect.addEventListener("change", () => {
                filterState.status = statusSelect.value;
                redrawChecklist();
            });

            filtersBar.appendChild(catSelect);
            filtersBar.appendChild(priSelect);
            filtersBar.appendChild(statusSelect);

            if (filterState.category !== "all" || filterState.priority !== "all" || filterState.status !== "all") {
                const resetBtn = createElement("button", "secondary-btn brief-checklist-reset-filters", "Reset Filters");
                resetBtn.type = "button";
                resetBtn.addEventListener("click", () => {
                    filterState.category = "all";
                    filterState.priority = "all";
                    filterState.status = "all";
                    redrawChecklist();
                });
                filtersBar.appendChild(resetBtn);
            }

            nodes.push(filtersBar);
        }

        const feedbackEl = createElement("p", "brief-checklist-feedback muted", "");
        feedbackEl.hidden = true;
        nodes.push(feedbackEl);

        const showFeedback = (msg) => {
            feedbackEl.textContent = msg;
            feedbackEl.hidden = !msg;
        };

        if (isInteractive && showAddForm) {
            const addForm = createElement("form", "brief-checklist-add-form");
            const uid = Math.random().toString(36).slice(2, 7);
            const titleField = buildBriefEditField({ id: `chk-add-title-${uid}`, label: "Task Title", type: "input", value: "" });
            const descField = buildBriefEditField({ id: `chk-add-desc-${uid}`, label: "Description", value: "", rows: 2 });
            const reasonField = buildBriefEditField({ id: `chk-add-reason-${uid}`, label: "Priority Reason (Optional)", type: "input", value: "" });

            const addMetaRow = createElement("div", "brief-checklist-form-row");
            const catGroup = createElement("div", "brief-edit-field");
            catGroup.appendChild(createElement("label", "brief-edit-field__label", "Category"));
            const catSelect = createSelectControl("brief-edit-field__input", "New task category", [
                { value: "deliverable", label: "Deliverable" },
                { value: "pending_decision", label: "Pending Decision" },
                { value: "missing_requirement", label: "Missing Requirement" }
            ], "deliverable");
            catGroup.appendChild(catSelect);

            const priGroup = createElement("div", "brief-edit-field");
            priGroup.appendChild(createElement("label", "brief-edit-field__label", "Priority"));
            const priSelect = createSelectControl("brief-edit-field__input", "New task priority", [
                { value: "high", label: "High" },
                { value: "medium", label: "Medium" },
                { value: "low", label: "Low" }
            ], "medium");
            priGroup.appendChild(priSelect);
            addMetaRow.appendChild(catGroup);
            addMetaRow.appendChild(priGroup);

            const formActions = createElement("div", "brief-edit-actions");
            const submitAddBtn = createElement("button", "main-btn brief-checklist-save-add-btn", "Add Task");
            submitAddBtn.type = "submit";
            const cancelAddBtn = createElement("button", "secondary-btn brief-checklist-cancel-add-btn", "Cancel");
            cancelAddBtn.type = "button";
            formActions.appendChild(submitAddBtn);
            formActions.appendChild(cancelAddBtn);

            addForm.appendChild(titleField.group);
            addForm.appendChild(descField.group);
            addForm.appendChild(addMetaRow);
            addForm.appendChild(reasonField.group);
            addForm.appendChild(formActions);

            cancelAddBtn.addEventListener("click", () => {
                showAddForm = false;
                redrawChecklist();
            });

            addForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                const title = titleField.input.value.trim();
                if (!title) {
                    showFeedback("Task title is required.");
                    return;
                }
                const payload = {
                    title,
                    description: descField.input.value.trim() || title,
                    category: catSelect.value,
                    priority: priSelect.value,
                    status: "pending",
                    reason: reasonField.input.value.trim()
                };
                submitAddBtn.disabled = true;
                submitAddBtn.textContent = "Adding...";
                try {
                    const updatedChecklist = await options.onAddChecklistItem(payload, review);
                    showAddForm = false;
                    syncReviewChecklist(updatedChecklist);
                    redrawChecklist();
                } catch (err) {
                    showFeedback(err?.message || "Unable to add checklist task.");
                    submitAddBtn.disabled = false;
                    submitAddBtn.textContent = "Add Task";
                }
            });

            nodes.push(addForm);
        }

        const filtered = review.checklist.filter((item) => {
            if (filterState.category !== "all" && item.category !== filterState.category) return false;
            if (filterState.priority !== "all" && item.priority !== filterState.priority) return false;
            if (filterState.status !== "all" && item.status !== filterState.status) return false;
            return true;
        });

        if (review.checklist.length === 0) {
            nodes.push(createElement("p", "brief-empty-state", "No development checklist tasks yet. Add a task to start tracking progress."));
        } else if (filtered.length === 0) {
            nodes.push(createElement("p", "brief-empty-state", "No checklist tasks match the selected filters."));
        } else {
            const list = createElement("ol", "brief-checklist");
            filtered.forEach((item) => {
                const li = createElement("li", `brief-checklist__item brief-checklist__item--${item.status}`);
                li.dataset.id = item.id;

                const topRow = createElement("div", "brief-checklist__top");
                const badges = createElement("div", "brief-checklist__badges");
                badges.appendChild(
                    createElement("span", "brief-checklist__label", CHECKLIST_CATEGORY_LABELS[item.category] || item.label)
                );
                badges.appendChild(
                    createElement("span", `brief-badge brief-badge--priority-${item.priority}`, `${item.priority.toUpperCase()} Priority`)
                );
                badges.appendChild(
                    createElement("span", `brief-badge brief-badge--status-${item.status}`, CHECKLIST_STATUS_LABELS[item.status] || "Pending")
                );
                if (item.isManual) {
                    badges.appendChild(createElement("span", "brief-badge brief-badge--missing", "Manual"));
                } else if (item.isNew) {
                    badges.appendChild(createElement("span", "brief-badge brief-badge--verified", "New"));
                }
                topRow.appendChild(badges);
                li.appendChild(topRow);

                if (isInteractive && editingItemId === item.id) {
                    const editForm = createElement("form", "brief-checklist-edit-form");
                    const uid = Math.random().toString(36).slice(2, 7);
                    const eTitle = buildBriefEditField({ id: `chk-ed-title-${uid}`, label: "Title", type: "input", value: item.title });
                    const eDesc = buildBriefEditField({ id: `chk-ed-desc-${uid}`, label: "Description", value: item.description, rows: 2 });
                    const eReason = buildBriefEditField({ id: `chk-ed-reason-${uid}`, label: "Priority Reason", type: "input", value: item.reason || "" });

                    const eMeta = createElement("div", "brief-checklist-form-row");
                    const eCatGroup = createElement("div", "brief-edit-field");
                    eCatGroup.appendChild(createElement("label", "brief-edit-field__label", "Category"));
                    const eCat = createSelectControl("brief-edit-field__input", "Task category", [
                        { value: "deliverable", label: "Deliverable" },
                        { value: "pending_decision", label: "Pending Decision" },
                        { value: "missing_requirement", label: "Missing Requirement" }
                    ], item.category);
                    eCatGroup.appendChild(eCat);

                    const ePriGroup = createElement("div", "brief-edit-field");
                    ePriGroup.appendChild(createElement("label", "brief-edit-field__label", "Priority"));
                    const ePri = createSelectControl("brief-edit-field__input", "Task priority", [
                        { value: "high", label: "High" },
                        { value: "medium", label: "Medium" },
                        { value: "low", label: "Low" }
                    ], item.priority);
                    ePriGroup.appendChild(ePri);
                    eMeta.appendChild(eCatGroup);
                    eMeta.appendChild(ePriGroup);

                    const eActions = createElement("div", "brief-edit-actions");
                    const saveEditBtn = createElement("button", "main-btn brief-checklist-save-edit-btn", "Save Task");
                    saveEditBtn.type = "submit";
                    const cancelEditBtn = createElement("button", "secondary-btn brief-checklist-cancel-edit-btn", "Cancel");
                    cancelEditBtn.type = "button";
                    eActions.appendChild(saveEditBtn);
                    eActions.appendChild(cancelEditBtn);

                    editForm.appendChild(eTitle.group);
                    editForm.appendChild(eDesc.group);
                    editForm.appendChild(eMeta);
                    editForm.appendChild(eReason.group);
                    editForm.appendChild(eActions);

                    cancelEditBtn.addEventListener("click", () => {
                        editingItemId = null;
                        redrawChecklist();
                    });
                    editForm.addEventListener("submit", async (ev) => {
                        ev.preventDefault();
                        const nextTitle = eTitle.input.value.trim();
                        if (!nextTitle) {
                            showFeedback("Task title cannot be empty.");
                            return;
                        }
                        saveEditBtn.disabled = true;
                        saveEditBtn.textContent = "Saving...";
                        try {
                            const updatedChecklist = await options.onUpdateChecklistItem(item.id, {
                                title: nextTitle,
                                description: eDesc.input.value.trim(),
                                category: eCat.value,
                                priority: ePri.value,
                                reason: eReason.input.value.trim()
                            }, review);
                            editingItemId = null;
                            syncReviewChecklist(updatedChecklist);
                            redrawChecklist();
                        } catch (err) {
                            showFeedback(err?.message || "Unable to save task updates.");
                            saveEditBtn.disabled = false;
                            saveEditBtn.textContent = "Save Task";
                        }
                    });
                    li.appendChild(editForm);
                } else {
                    li.appendChild(createElement("p", "brief-checklist__title", item.title));
                    if (item.description && item.description !== item.title) {
                        li.appendChild(createElement("p", "brief-checklist__desc", item.description));
                    }
                    if (item.reason) {
                        li.appendChild(createElement("p", "brief-checklist__reason", `Priority reason: ${item.reason}`));
                    }

                    if (isInteractive) {
                        const controls = createElement("div", "brief-checklist__controls");

                        const toggleBtn = createElement(
                            "button",
                            "secondary-btn brief-checklist-toggle-btn",
                            item.status === "completed" ? "Reopen Pending" : "Mark Completed"
                        );
                        toggleBtn.type = "button";
                        toggleBtn.addEventListener("click", async () => {
                            const nextStatus = item.status === "completed" ? "pending" : "completed";
                            toggleBtn.disabled = true;
                            try {
                                const updatedChecklist = await options.onUpdateChecklistItem(item.id, { status: nextStatus }, review);
                                syncReviewChecklist(updatedChecklist);
                                redrawChecklist();
                            } catch (err) {
                                showFeedback(err?.message || "Unable to update task status.");
                                toggleBtn.disabled = false;
                            }
                        });

                        const statusSel = createSelectControl(
                            "brief-checklist-status-select",
                            `Status for ${item.title}`,
                            [
                                { value: "pending", label: "Status: Pending" },
                                { value: "in_progress", label: "Status: In Progress" },
                                { value: "completed", label: "Status: Completed" }
                            ],
                            item.status
                        );
                        statusSel.addEventListener("change", async () => {
                            statusSel.disabled = true;
                            try {
                                const updatedChecklist = await options.onUpdateChecklistItem(item.id, { status: statusSel.value }, review);
                                syncReviewChecklist(updatedChecklist);
                                redrawChecklist();
                            } catch (err) {
                                showFeedback(err?.message || "Unable to update task status.");
                                statusSel.disabled = false;
                            }
                        });

                        const priSel = createSelectControl(
                            "brief-checklist-priority-select",
                            `Priority for ${item.title}`,
                            [
                                { value: "high", label: "Priority: High" },
                                { value: "medium", label: "Priority: Medium" },
                                { value: "low", label: "Priority: Low" }
                            ],
                            item.priority
                        );
                        priSel.addEventListener("change", async () => {
                            priSel.disabled = true;
                            try {
                                const updatedChecklist = await options.onUpdateChecklistItem(item.id, { priority: priSel.value }, review);
                                syncReviewChecklist(updatedChecklist);
                                redrawChecklist();
                            } catch (err) {
                                showFeedback(err?.message || "Unable to update task priority.");
                                priSel.disabled = false;
                            }
                        });

                        const editBtn = createElement("button", "secondary-btn brief-checklist-edit-btn", "Edit");
                        editBtn.type = "button";
                        editBtn.addEventListener("click", () => {
                            editingItemId = item.id;
                            confirmDeleteItemId = null;
                            redrawChecklist();
                        });

                        controls.appendChild(toggleBtn);
                        controls.appendChild(statusSel);
                        controls.appendChild(priSel);
                        controls.appendChild(editBtn);

                        const isImportant = item.priority === "high" || item.status === "completed";
                        if (confirmDeleteItemId === item.id) {
                            const confirmBtn = createElement("button", "secondary-btn brief-checklist-confirm-delete-btn", "Confirm Delete");
                            confirmBtn.type = "button";
                            const cancelDelBtn = createElement("button", "secondary-btn brief-checklist-cancel-delete-btn", "Keep Task");
                            cancelDelBtn.type = "button";
                            confirmBtn.addEventListener("click", async () => {
                                confirmBtn.disabled = true;
                                try {
                                    const updatedChecklist = await options.onDeleteChecklistItem(item.id, review);
                                    confirmDeleteItemId = null;
                                    syncReviewChecklist(updatedChecklist);
                                    redrawChecklist();
                                } catch (err) {
                                    showFeedback(err?.message || "Unable to delete task.");
                                    confirmBtn.disabled = false;
                                }
                            });
                            cancelDelBtn.addEventListener("click", () => {
                                confirmDeleteItemId = null;
                                redrawChecklist();
                            });
                            controls.appendChild(confirmBtn);
                            controls.appendChild(cancelDelBtn);
                        } else {
                            const deleteBtn = createElement("button", "secondary-btn brief-checklist-delete-btn", "Delete");
                            deleteBtn.type = "button";
                            deleteBtn.addEventListener("click", async () => {
                                if (isImportant) {
                                    confirmDeleteItemId = item.id;
                                    redrawChecklist();
                                    return;
                                }
                                deleteBtn.disabled = true;
                                try {
                                    const updatedChecklist = await options.onDeleteChecklistItem(item.id, review);
                                    syncReviewChecklist(updatedChecklist);
                                    redrawChecklist();
                                } catch (err) {
                                    showFeedback(err?.message || "Unable to delete task.");
                                    deleteBtn.disabled = false;
                                }
                            });
                            controls.appendChild(deleteBtn);
                        }

                        li.appendChild(controls);
                    }
                }

                list.appendChild(li);
            });
            nodes.push(list);
        }

        checklistBodyHost.replaceChildren(...nodes);
    };

    if (addTaskBtn) {
        addTaskBtn.addEventListener("click", () => {
            showAddForm = !showAddForm;
            editingItemId = null;
            redrawChecklist();
        });
    }

    redrawChecklist();
    checklistSec.appendChild(checklistBodyHost);
}

function safeFilename(value) {
    const base = String(value || "BriefReady-Project-Report")
        .normalize("NFKD")
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80);
    return `${base || "BriefReady-Project-Report"}.pdf`;
}

function addPageIfNeeded(doc, y, neededHeight, margin, pageHeight) {
    if (y + neededHeight <= pageHeight - margin.bottom) return y;
    doc.addPage();
    return margin.top + 3;
}

function writeParagraph(doc, text, options) {
    const { x, y, width, margin, pageHeight, fontSize = 9.5, lineHeight = 4.8, color = [55, 64, 76], bold = false } = options;
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(fontSize);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(text, width);
    let cursorY = y;
    for (const line of lines) {
        cursorY = addPageIfNeeded(doc, cursorY, lineHeight, margin, pageHeight);
        doc.text(line, x, cursorY);
        cursorY += lineHeight;
    }
    return cursorY + 1.8;
}

function writeSectionHeading(doc, title, options) {
    const { x, y, width, margin, pageHeight } = options;
    let cursorY = addPageIfNeeded(doc, y, 14, margin, pageHeight);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(24, 34, 48);
    const headingLines = doc.splitTextToSize(title, width);
    doc.text(headingLines, x, cursorY);
    cursorY += headingLines.length * 5.4 + 2.5;
    return cursorY;
}

function writeCallout(doc, block, options) {
    const { x, y, width, margin, pageHeight } = options;
    const label = block.label ? `${block.label}: ` : "";
    const text = `${label}${block.text}`;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    const lines = doc.splitTextToSize(text, width - 10);
    const boxHeight = Math.max(12, lines.length * 4.7 + 6);
    let cursorY = addPageIfNeeded(doc, y, boxHeight, margin, pageHeight);
    doc.setFillColor(244, 247, 250);
    doc.setDrawColor(210, 218, 228);
    doc.roundedRect(x, cursorY - 4, width, boxHeight, 1.5, 1.5, "FD");
    doc.setTextColor(55, 64, 76);
    doc.text(lines, x + 5, cursorY + 1);
    return cursorY + boxHeight + 4;
}

function writeList(doc, block, options) {
    const { x, y, width, margin, pageHeight } = options;
    let cursorY = y;
    if (block.intro) {
        cursorY = writeParagraph(doc, block.intro, { ...options, y: cursorY });
    }
    for (let index = 0; index < block.items.length; index += 1) {
        const marker = block.ordered ? `${index + 1}.` : "•";
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9.5);
        doc.setTextColor(42, 49, 59);
        const lines = doc.splitTextToSize(block.items[index], width - 12);
        for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
            cursorY = addPageIfNeeded(doc, cursorY, 4.8, margin, pageHeight);
            if (lineIndex === 0) doc.text(marker, x + 2, cursorY);
            doc.text(lines[lineIndex], x + 10, cursorY);
            cursorY += 4.8;
        }
        cursorY += 1.4;
    }
    return cursorY + 1.5;
}

function writeTable(doc, block, options) {
    const { x, y, margin, pageHeight, columnStyles } = options;
    let cursorY = y;
    if (block.title) {
        cursorY = addPageIfNeeded(doc, cursorY, 9, margin, pageHeight);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(42, 52, 66);
        doc.text(block.title, x, cursorY);
        cursorY += 5;
    }
    if (block.note) {
        cursorY = writeParagraph(doc, block.note, { ...options, y: cursorY, fontSize: 8, lineHeight: 4, color: [100, 108, 119] });
    }
    cursorY = addPageIfNeeded(doc, cursorY, 14, margin, pageHeight);

    autoTable(doc, {
        startY: cursorY,
        head: [block.columns],
        body: block.rows,
        theme: "grid",
        margin,
        tableWidth: "auto",
        showHead: "everyPage",
        pageBreak: "auto",
        rowPageBreak: "auto",
        styles: {
            font: "helvetica",
            fontSize: 8.5,
            cellPadding: 2.5,
            overflow: "linebreak",
            valign: "top",
            textColor: [42, 49, 59],
            lineColor: [218, 224, 231],
            lineWidth: 0.15
        },
        headStyles: {
            fillColor: [35, 48, 66],
            textColor: [255, 255, 255],
            fontStyle: "bold",
            halign: "left"
        },
        alternateRowStyles: { fillColor: [246, 248, 251] },
        columnStyles: columnStyles || { 0: { fontStyle: "bold" } }
    });

    return (doc.lastAutoTable?.finalY || cursorY) + 7;
}

function writeBlockToPDF(doc, block, options) {
    if (block.type === "paragraph") return writeParagraph(doc, block.text, options);
    if (block.type === "callout") return writeCallout(doc, block, options);
    if (block.type === "list") return writeList(doc, block, options);
    if (block.type === "table") return writeTable(doc, block, options);
    return options.y;
}

function applyBrandingAndPageNumbers(doc, headerText, margin) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const pageCount = doc.internal.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
        doc.setPage(page);
        doc.setDrawColor(220, 225, 232);
        doc.setLineWidth(0.2);
        doc.line(margin.left, 17, pageWidth - margin.right, 17);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.5);
        doc.setTextColor(75, 85, 99);
        doc.text(headerText, margin.left, 13);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(115, 123, 133);
        doc.text(`Page ${page} of ${pageCount}`, pageWidth - margin.right, pageHeight - 8, { align: "right" });
    }
}

function buildReviewPDFDocument(reviewInput) {
    const review = reviewInput?.kind === "review" ? reviewInput : normalizeBriefReview(reviewInput);
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = { left: 14, right: 14, top: 25, bottom: 20 };
    const contentWidth = pageWidth - margin.left - margin.right;
    const baseOptions = { x: margin.left, width: contentWidth, margin, pageHeight };

    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.setTextColor(24, 32, 45);
    const titleLines = doc.splitTextToSize(review.projectTitle, contentWidth);
    let cursorY = 23;
    doc.text(titleLines, margin.left, cursorY);
    cursorY += titleLines.length * 7 + 2;

    const metaLine = [
        `Generated: ${review.generatedAtLabel}`,
        review.providerUsed ? `Provider: ${review.providerUsed}` : ""
    ].filter(Boolean).join("  |  ");
    cursorY = writeParagraph(doc, metaLine, {
        ...baseOptions,
        y: cursorY,
        fontSize: 8.5,
        lineHeight: 4.2,
        color: [100, 110, 122]
    });
    cursorY += 3;

    if (review.limitations?.length) {
        cursorY = writeCallout(
            doc,
            {
                label: "Processing Notes & Limitations",
                text: review.limitations.join(" | ")
            },
            { ...baseOptions, y: cursorY }
        );
    }

    // 1. Project Brief (only if non-empty)
    const hasBriefData = Boolean(
        review.brief.overview || review.brief.problemStatement || review.brief.proposedSolution ||
        review.brief.objectives.length || review.brief.objective || review.brief.targetUsers.length ||
        review.brief.scope || review.brief.functionalRequirements.length ||
        review.brief.constraints.length || review.brief.deliverables.length
    );
    if (hasBriefData) {
        cursorY = writeSectionHeading(doc, "1. Project Brief", { ...baseOptions, y: cursorY });
        if (review.brief.overview) {
            cursorY = writeParagraph(doc, `Project Overview: ${review.brief.overview}`, { ...baseOptions, y: cursorY });
        }
        if (review.brief.problemStatement) {
            cursorY = writeParagraph(doc, `Problem Statement: ${review.brief.problemStatement}`, { ...baseOptions, y: cursorY });
        }
        if (review.brief.proposedSolution) {
            cursorY = writeParagraph(doc, `Proposed Solution: ${review.brief.proposedSolution}`, { ...baseOptions, y: cursorY });
        }
        if (review.brief.objectives.length > 0) {
            cursorY = writeList(doc, { intro: "Project Objectives:", ordered: false, items: review.brief.objectives }, { ...baseOptions, y: cursorY });
        } else if (review.brief.objective) {
            cursorY = writeParagraph(doc, `Objective & Expected Outcome: ${review.brief.objective}`, {
                ...baseOptions,
                y: cursorY,
                color: [42, 52, 66]
            });
        }
        if (review.brief.targetUsers.length > 0) {
            cursorY = writeList(doc, { intro: "Target Users:", ordered: false, items: review.brief.targetUsers }, { ...baseOptions, y: cursorY });
        }
        if (review.brief.scope) {
            cursorY = writeParagraph(doc, `Project Scope: ${review.brief.scope}`, { ...baseOptions, y: cursorY });
        }
        if (review.brief.functionalRequirements.length > 0) {
            cursorY = writeList(doc, { intro: "Major Functional Requirements:", ordered: true, items: review.brief.functionalRequirements }, { ...baseOptions, y: cursorY });
        }
        if (review.brief.constraints.length > 0) {
            cursorY = writeList(doc, { intro: "Important Constraints:", ordered: false, items: review.brief.constraints }, { ...baseOptions, y: cursorY });
        }
        if (review.brief.deliverables.length > 0) {
            cursorY = writeList(doc, { intro: "Project Deliverables:", ordered: false, items: review.brief.deliverables }, { ...baseOptions, y: cursorY });
        }
        cursorY += 3;
    }

    // 2. Confirmed Requirements (only if non-empty)
    if (review.confirmed.length > 0) {
        cursorY = writeSectionHeading(doc, "2. Confirmed Requirements", { ...baseOptions, y: cursorY });
        cursorY = writeTable(
            doc,
            {
                columns: ["Requirement", "Original Client Quote", "Source & Status"],
                rows: review.confirmed.map((item) => [
                    `${item.text}${item.userEdited ? " [User Edited]" : ""}`,
                    item.quote ? `"${item.quote}"` : "No verified source quote",
                    `${item.sourceLabel || "Conversation"} (${item.statusLabel})`
                ])
            },
            {
                ...baseOptions,
                y: cursorY,
                columnStyles: {
                    0: { cellWidth: 62, fontStyle: "bold" },
                    1: { cellWidth: 84 },
                    2: { cellWidth: 36, fontStyle: "bold", textColor: [21, 128, 61] }
                }
            }
        );
    }

    // 3. Unclear Requirements (only if non-empty)
    if (review.unclear.length > 0) {
        cursorY = writeSectionHeading(doc, "3. Unclear Requirements", { ...baseOptions, y: cursorY });
        cursorY = writeTable(
            doc,
            {
                columns: ["Requirement", "Why Clarification Is Needed", "Status"],
                rows: review.unclear.map((item) => [
                    item.text,
                    item.reason,
                    item.unverified ? "Unverified" : "Needs Clarification"
                ])
            },
            {
                ...baseOptions,
                y: cursorY,
                columnStyles: {
                    0: { cellWidth: 68, fontStyle: "bold" },
                    1: { cellWidth: 84 },
                    2: { cellWidth: 30, fontStyle: "bold", textColor: [180, 83, 9] }
                }
            }
        );
    }

    // 4. Missing Requirements (only if non-empty)
    if (review.missing.length > 0) {
        cursorY = writeSectionHeading(doc, "4. Missing Requirements", { ...baseOptions, y: cursorY });
        cursorY = writeList(
            doc,
            {
                intro: "Important information not yet supplied by the client:",
                ordered: false,
                items: review.missing
            },
            { ...baseOptions, y: cursorY }
        );
        cursorY += 2;
    }

    // 5. Development Checklist (only if non-empty)
    if (review.checklist.length > 0) {
        const prog = review.checklistProgress || calculateChecklistProgress(review.checklist);
        cursorY = writeSectionHeading(
            doc,
            `5. Development Checklist (${prog.completionPercentage}% Complete — ${prog.completed}/${prog.total})`,
            { ...baseOptions, y: cursorY }
        );
        cursorY = writeTable(
            doc,
            {
                columns: ["Task & Detail", "Category", "Priority", "Status"],
                rows: review.checklist.map((item) => [
                    item.description && item.description !== item.title
                        ? `${item.title}\n${item.description}`
                        : item.title,
                    CHECKLIST_CATEGORY_LABELS[item.category] || item.label || "Deliverable",
                    String(item.priority || "medium").toUpperCase(),
                    CHECKLIST_STATUS_LABELS[item.status] || "Pending"
                ])
            },
            {
                ...baseOptions,
                y: cursorY,
                columnStyles: {
                    0: { cellWidth: 96, fontStyle: "bold" },
                    1: { cellWidth: 34 },
                    2: { cellWidth: 24 },
                    3: { cellWidth: 28 }
                }
            }
        );
    }

    // 6. Client Questions (only if non-empty)
    if (review.questions.length > 0) {
        cursorY = writeSectionHeading(doc, "6. Client Questions", { ...baseOptions, y: cursorY });
        cursorY = writeList(
            doc,
            {
                ordered: true,
                items: review.questions
            },
            { ...baseOptions, y: cursorY }
        );
    }

    applyBrandingAndPageNumbers(doc, "BRIEFREADY  |  PROJECT REQUIREMENT REVIEW", margin);
    return { doc, filename: safeFilename(review.projectTitle) };
}

function buildLegacyPDFDocument(reportInput) {
    const report = normalizeBriefReport(reportInput);
    const tableBlocks = [
        ...report.opening,
        ...report.sections.flatMap((section) => section.blocks)
    ].filter((block) => block.type === "table");
    const maxColumns = Math.max(0, ...tableBlocks.map((table) => table.columns.length));
    const orientation = maxColumns > 3 ? "landscape" : "portrait";
    const doc = new jsPDF({ orientation, unit: "mm", format: "a4", compress: true });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = { left: 14, right: 14, top: 25, bottom: 20 };
    const contentWidth = pageWidth - margin.left - margin.right;
    const baseOptions = { x: margin.left, width: contentWidth, margin, pageHeight };

    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.setTextColor(24, 32, 45);
    const titleLines = doc.splitTextToSize(report.projectTitle, contentWidth);
    let cursorY = 21;
    doc.text(titleLines, margin.left, cursorY);
    cursorY += titleLines.length * 7 + 3;

    const metadata = [
        report.clientName ? `Client: ${report.clientName}` : "",
        report.generatedAt ? `Generated: ${formatDateLabel(report.generatedAt)}` : ""
    ].filter(Boolean).join("  |  ");
    if (metadata) {
        cursorY = writeParagraph(doc, metadata, {
            ...baseOptions,
            y: cursorY,
            fontSize: 8,
            lineHeight: 4,
            color: [105, 113, 124]
        });
    }
    cursorY += 2;

    for (const block of report.opening) {
        cursorY = writeBlockToPDF(doc, block, { ...baseOptions, y: cursorY });
    }

    for (const section of report.sections) {
        cursorY = addPageIfNeeded(doc, cursorY, 13, margin, pageHeight);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(34, 44, 58);
        const headingLines = doc.splitTextToSize(section.title, contentWidth);
        doc.text(headingLines, margin.left, cursorY);
        cursorY += headingLines.length * 5.5 + 2.5;

        for (const block of section.blocks) {
            cursorY = writeBlockToPDF(doc, block, { ...baseOptions, y: cursorY });
        }
        cursorY += 2;
    }

    applyBrandingAndPageNumbers(doc, "BRIEFREADY  |  PROJECT REQUIREMENTS & TECHNICAL SPECIFICATION", margin);
    return { doc, filename: safeFilename(report.projectTitle) };
}

/** Build the jsPDF document for either the new Requirement Review or a legacy report. */
export function buildBriefPDFDocument(reportInput) {
    if (reportInput?.kind === "review" || isRequirementReviewFormat(reportInput)) {
        return buildReviewPDFDocument(reportInput).doc;
    }
    return buildLegacyPDFDocument(reportInput).doc;
}

/** Export the exact report shown in the browser. */
export function exportBriefPDF(reportInput, filename) {
    const built = (reportInput?.kind === "review" || isRequirementReviewFormat(reportInput))
        ? buildReviewPDFDocument(reportInput)
        : buildLegacyPDFDocument(reportInput);
    built.doc.save(filename || built.filename);
    return built.doc;
}

/** Attach once to an export button; exports the latest successfully generated report. */
export function attachBriefPDFExport(button, getCurrentReport, options = {}) {
    if (!(button instanceof HTMLElement) || typeof getCurrentReport !== "function") {
        throw new TypeError("attachBriefPDFExport requires a button element and a report getter.");
    }

    if (button.dataset.briefPdfBound === "true") return;
    button.dataset.briefPdfBound = "true";

    const originalLabel = button.textContent || "Export Project Report PDF";

    button.addEventListener("click", () => {
        try {
            const report = getCurrentReport();
            if (!report) throw new Error("Generate a project brief before exporting the PDF.");
            exportBriefPDF(report);
            if (typeof options.onSuccess === "function") {
                options.onSuccess();
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : "Unable to export the PDF.";
            console.error("BriefReady PDF export failed:", error);
            button.textContent = "PDF Export Failed";
            setTimeout(() => { button.textContent = originalLabel; }, 2500);
            if (typeof options.onError === "function") {
                options.onError(message);
            } else {
                const container = button.closest(".brief-report__toolbar");
                const statusEl = container ? container.querySelector(".brief-export-status") : null;
                if (statusEl) {
                    statusEl.textContent = `PDF export failed: ${message}`;
                    statusEl.hidden = false;
                }
            }
        }
    });
}
