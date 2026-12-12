function stripSourceWrapperMetadata(sourceText) {
    return String(sourceText || "")
        .replace(/<\/?CLIENT_SOURCE_DATA>/gi, " ")
        .replace(/\[SOURCE:[^\]]+\]/gi, " ")
        .replace(/\[UNREADABLE_ATTACHMENT:[^\]]+\]/gi, " ")
        .replace(/^Extracted OCR Text:\s*$/gim, " ")
        .replace(/^No OCR text extracted; inspect the attached image directly\.\s*$/gim, " ");
}

function normalizeWhitespace(text) {
    return String(text || "")
        .replace(/\r\n|\r|\n/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

function parseSourceSegmentsFromText(combinedSourceText) {
    const raw = String(combinedSourceText || "");
    if (!raw.trim()) return [];

    const headerRegex = /\[SOURCE:\s*([^\]]+)\]/gi;
    const matches = [];
    let match;
    while ((match = headerRegex.exec(raw)) !== null) {
        matches.push({
            index: match.index,
            headerEnd: match.index + match[0].length,
            metaRaw: match[1]
        });
    }

    if (matches.length === 0) {
        return [{
            sourceType: "conversation",
            filename: null,
            pageNumber: null,
            text: raw
        }];
    }

    const segments = [];
    for (let i = 0; i < matches.length; i += 1) {
        const current = matches[i];
        const nextIndex = i + 1 < matches.length ? matches[i + 1].index : raw.length;
        const body = raw.slice(current.headerEnd, nextIndex).replace(/\n---\n/g, "\n").trim();
        const parts = current.metaRaw.split("|").map((p) => p.trim());
        const sourceTypeRaw = (parts[0] || "conversation").toLowerCase();
        const sourceType = ["conversation", "document", "image"].includes(sourceTypeRaw)
            ? sourceTypeRaw
            : "conversation";

        let filename = null;
        let pageNumber = null;
        for (const part of parts.slice(1)) {
            const fileMatch = part.match(/^Filename:\s*(.+)$/i);
            if (fileMatch) {
                filename = fileMatch[1].trim() || null;
                continue;
            }
            const pageMatch = part.match(/^Page:\s*(\d+)$/i);
            if (pageMatch) {
                const parsedPage = Number(pageMatch[1]);
                if (Number.isInteger(parsedPage) && parsedPage > 0) {
                    pageNumber = parsedPage;
                }
            }
        }

        if (body) {
            segments.push({ sourceType, filename, pageNumber, text: body });
        }
    }

    return segments;
}

function isExactQuoteInSource(quote, combinedSourceText) {
    const normalizedQuote = normalizeWhitespace(quote);
    if (!normalizedQuote || normalizedQuote.length < 3 || !/[a-z0-9]/i.test(normalizedQuote)) {
        return false;
    }

    const normalizedSource = normalizeWhitespace(stripSourceWrapperMetadata(combinedSourceText));
    if (!normalizedSource) {
        return false;
    }

    return normalizedSource.includes(normalizedQuote);
}

function findMatchingSourceSegment(quote, segments, claimedEvidence = {}) {
    const normalizedQuote = normalizeWhitespace(quote);
    if (!normalizedQuote || normalizedQuote.length < 3 || !/[a-z0-9]/i.test(normalizedQuote)) {
        return { matched: null, failureReason: "The quote is empty or too short to verify." };
    }

    const claimedFile = typeof claimedEvidence.filename === "string" ? claimedEvidence.filename.trim().toLowerCase() : "";
    const claimedPage = Number.isInteger(claimedEvidence.pageNumber) ? claimedEvidence.pageNumber : null;
    const claimedType = typeof claimedEvidence.sourceType === "string" ? claimedEvidence.sourceType.trim().toLowerCase() : "";

    let candidateSegments = segments;
    if (claimedEvidence.explicit && claimedType === "document" && claimedFile) {
        candidateSegments = segments.filter((seg) => {
            if (seg.sourceType !== "document") return false;
            if ((seg.filename || "").toLowerCase() !== claimedFile) return false;
            if (claimedPage && seg.pageNumber && seg.pageNumber !== claimedPage) return false;
            return true;
        });
    } else if (claimedEvidence.explicit && claimedType === "image" && claimedFile) {
        candidateSegments = segments.filter(
            (seg) => seg.sourceType === "image" && (seg.filename || "").toLowerCase() === claimedFile
        );
    }

    const matchingSegments = [];
    for (const seg of candidateSegments) {
        const normalizedSeg = normalizeWhitespace(stripSourceWrapperMetadata(seg.text));
        if (normalizedSeg && normalizedSeg.includes(normalizedQuote)) {
            matchingSegments.push(seg);
        }
    }

    if (matchingSegments.length === 0) {
        if (claimedEvidence.explicit && claimedType === "document" && claimedFile) {
            return {
                matched: null,
                failureReason: `The quote was not found in the claimed document "${claimedEvidence.filename}"${claimedPage ? ` (page ${claimedPage})` : ""}.`
            };
        }
        if (claimedEvidence.explicit && claimedType === "image" && claimedFile) {
            return {
                matched: null,
                failureReason: `The quote was not found in extracted OCR text for image "${claimedEvidence.filename}"; visual interpretation cannot be marked as a verified verbatim quote.`
            };
        }
        return {
            matched: null,
            failureReason: "The original wording could not be verified against the source material."
        };
    }

    const exactMetaMatch = matchingSegments.find((seg) => {
        const segFile = (seg.filename || "").toLowerCase();
        const fileOk = !claimedFile || segFile === claimedFile;
        const pageOk = !claimedPage || seg.pageNumber === claimedPage;
        const typeOk = !claimedType || seg.sourceType === claimedType;
        return fileOk && pageOk && typeOk;
    });

    return { matched: exactMetaMatch || matchingSegments[0], failureReason: "" };
}

const STOPWORDS = new Set([
    "the", "and", "for", "with", "that", "this", "from", "into", "must", "should",
    "will", "shall", "able", "can", "users", "user", "system", "application", "app", "website"
]);

function extractMeaningTokens(text) {
    return normalizeWhitespace(text)
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function detectMaterialRequirementEdit(originalText, editedText) {
    const origNorm = normalizeWhitespace(originalText);
    const editNorm = normalizeWhitespace(editedText);
    if (!origNorm || !editNorm) return true;
    if (origNorm === editNorm) return false;

    const negPattern = /\b(not|never|no|without|cannot|cant|wont|disable|disabled|optional|only)\b/g;
    const origNegs = (origNorm.match(negPattern) || []).sort().join(",");
    const editNegs = (editNorm.match(negPattern) || []).sort().join(",");
    if (origNegs !== editNegs) return true;

    const origNums = (origNorm.match(/\d+(?:\.\d+)?/g) || []).join(",");
    const editNums = (editNorm.match(/\d+(?:\.\d+)?/g) || []).join(",");
    if (origNums !== editNums) return true;

    const origTokens = new Set(extractMeaningTokens(originalText));
    const editTokens = new Set(extractMeaningTokens(editedText));
    if (origTokens.size === 0 || editTokens.size === 0) return origNorm !== editNorm;

    let intersection = 0;
    for (const tok of origTokens) {
        if (editTokens.has(tok)) intersection += 1;
    }
    const union = new Set([...origTokens, ...editTokens]).size;
    const jaccard = union > 0 ? intersection / union : 0;
    return jaccard < 0.65;
}

function formatUnverifiedRequirement(text, reasonInput = false) {
    const cleanText = String(text || "").trim();
    if (!cleanText) return "";
    if (/Status:\s*Unverified/i.test(cleanText)) {
        return cleanText;
    }
    let reason;
    if (typeof reasonInput === "string" && reasonInput.trim()) {
        reason = reasonInput.trim().replace(/^[A-Z]/, (c) => c.toLowerCase());
    } else {
        reason = reasonInput
            ? "no supporting source quote was provided; original wording could not be verified."
            : "the original wording could not be verified against the source material.";
    }
    return `${cleanText} (Status: Unverified — ${reason})`;
}

function extractConfirmedCandidate(item) {
    if (typeof item === "string") {
        return { id: "", text: item.trim(), quote: "", claimedEvidence: {} };
    }
    if (!item || typeof item !== "object") {
        return null;
    }

    const id = typeof item.id === "string" ? item.id.trim() : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    const hasExplicitEvidence = Boolean(item.evidence && typeof item.evidence === "object");
    const ev = hasExplicitEvidence ? item.evidence : {};
    const quote = typeof ev.quote === "string"
        ? ev.quote.trim()
        : (typeof item.quote === "string" ? item.quote.trim() : "");

    const claimedEvidence = {
        explicit: hasExplicitEvidence,
        sourceType: typeof ev.sourceType === "string" ? ev.sourceType.trim().toLowerCase() : "",
        filename: typeof ev.filename === "string" && ev.filename.trim() ? ev.filename.trim() : null,
        pageNumber: Number.isInteger(ev.pageNumber) && ev.pageNumber > 0 ? ev.pageNumber : null
    };

    return { id, text, quote, claimedEvidence };
}

function verifyConfirmedRequirements(analysis, combinedSourceText, options = {}) {
    const rawConfirmed = Array.isArray(analysis.confirmed) ? analysis.confirmed : [];
    const existingUnclear = Array.isArray(analysis.unclear) ? [...analysis.unclear] : [];
    const missingItems = Array.isArray(analysis.missing) ? analysis.missing : [];
    const priorAudit = Array.isArray(analysis.evidenceVerification) ? analysis.evidenceVerification : [];

    const segments = Array.isArray(options.sourceSegments) && options.sourceSegments.length > 0
        ? options.sourceSegments
        : parseSourceSegmentsFromText(combinedSourceText);

    const verifiedConfirmed = [];
    const newlyMovedToUnclear = [];
    const verificationEntries = [];
    const seenAuditKeys = new Set();
    const usedIds = new Set();

    const allocateId = (preferredId, index) => {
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

    const addAuditEntry = (entry) => {
        const key = `${entry.status}:${String(entry.requirement || "").trim().toLowerCase()}`;
        if (seenAuditKeys.has(key)) return;
        seenAuditKeys.add(key);
        verificationEntries.push(entry);
    };

    for (const prev of priorAudit) {
        if (prev && prev.requirement && prev.status === "UNVERIFIED") {
            addAuditEntry({
                requirement: String(prev.requirement).trim(),
                status: "UNVERIFIED",
                verified: false,
                reason: prev.reason || "The original wording could not be verified against the source material."
            });
        }
    }

    for (let idx = 0; idx < rawConfirmed.length; idx += 1) {
        const candidate = extractConfirmedCandidate(rawConfirmed[idx]);
        if (!candidate || !candidate.text) continue;

        const { id, text, quote: originalQuote, claimedEvidence } = candidate;

        if (!originalQuote) {
            newlyMovedToUnclear.push(formatUnverifiedRequirement(text, true));
            addAuditEntry({
                requirement: text,
                status: "UNVERIFIED",
                verified: false,
                reason: "No supporting source quote was provided; original wording could not be verified."
            });
            continue;
        }

        const { matched: matchedSegment, failureReason } = findMatchingSourceSegment(originalQuote, segments, claimedEvidence);
        const exactInCombined = matchedSegment
            ? true
            : (!claimedEvidence.explicit && isExactQuoteInSource(originalQuote, combinedSourceText));

        if (!exactInCombined) {
            const failMsg = failureReason || "The original wording could not be verified against the source material.";
            newlyMovedToUnclear.push(formatUnverifiedRequirement(text, failMsg));
            addAuditEntry({
                requirement: text,
                status: "UNVERIFIED",
                verified: false,
                reason: failMsg
            });
            continue;
        }

        const resolvedSourceType = matchedSegment
            ? matchedSegment.sourceType
            : (["conversation", "document", "image"].includes(claimedEvidence.sourceType) ? claimedEvidence.sourceType : "conversation");
        const resolvedFilename = matchedSegment
            ? (matchedSegment.filename || null)
            : (resolvedSourceType === "conversation" ? null : (claimedEvidence.filename || null));
        const resolvedPageNumber = matchedSegment
            ? (matchedSegment.pageNumber || null)
            : (resolvedSourceType === "document" ? (claimedEvidence.pageNumber || null) : null);
        const evidenceOut = {
            quote: originalQuote,
            sourceType: resolvedSourceType,
            filename: resolvedFilename,
            pageNumber: resolvedPageNumber
        };
        if (resolvedSourceType === "image") {
            evidenceOut.evidenceKind = "ocr_text";
        }

        // Exact quote verified — retain structured object with verified source metadata
        verifiedConfirmed.push({
            id: allocateId(id, idx),
            text,
            evidence: evidenceOut
        });
        addAuditEntry({
            requirement: text,
            status: "VERIFIED",
            verified: true,
            sourceType: resolvedSourceType,
            filename: resolvedFilename,
            pageNumber: resolvedPageNumber,
            ...(resolvedSourceType === "image" ? { evidenceKind: "ocr_text" } : {})
        });
    }

    // Missing requirements must never be treated as quoted evidence
    for (const missingItem of missingItems) {
        const text = typeof missingItem === "string" ? missingItem.trim() : "";
        if (!text) continue;
        addAuditEntry({
            requirement: text,
            status: "MISSING",
            verified: false,
            reason: "Missing information is not quoted evidence."
        });
    }

    return {
        ...analysis,
        confirmed: verifiedConfirmed,
        unclear: [...existingUnclear, ...newlyMovedToUnclear],
        evidenceVerification: verificationEntries
    };
}

function verifySourceEvidence(analysis = {}, combinedSourceText = "", options = {}) {
    const result = verifyConfirmedRequirements(analysis, combinedSourceText, options);

    if (Array.isArray(analysis.sourceEvidence)) {
        result.sourceEvidence = analysis.sourceEvidence.map((item) => {
            if (!item || typeof item !== "object") return item;
            const classification = String(item.classification || "").toUpperCase();
            if (classification === "MISSING" || !item.sourcePhrase) {
                return {
                    ...item,
                    verified: false
                };
            }
            return {
                ...item,
                verified: isExactQuoteInSource(item.sourcePhrase, combinedSourceText)
            };
        });
    }

    return result;
}

module.exports = {
    normalizeWhitespace,
    stripSourceWrapperMetadata,
    parseSourceSegmentsFromText,
    isExactQuoteInSource,
    detectMaterialRequirementEdit,
    formatUnverifiedRequirement,
    verifyConfirmedRequirements,
    verifySourceEvidence
};
