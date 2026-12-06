const { generateWithFallback } = require("../ai/providerManager");
const { parseAndValidateAnalysis } = require("../validators/analysis.schema");
const { verifySourceEvidence } = require("../utils/sourceEvidence");

const SYSTEM_PROMPT = `You are BriefReady, an expert AI Project Requirement Analyst and Technical Lead.
Your job is to transform unstructured client conversations, supporting documents, and UI/design screenshots into an accurate, evidence-based, developer-ready project brief.

STRICT RULES:
1. NEVER invent requirements, timelines, budgets, page counts, or features not supported by the provided sources.
2. Separate explicitly stated client requirements (CONFIRMED) from vague/ambiguous items (UNCLEAR) and absent critical details (MISSING).
3. If two sources (e.g., conversation vs. document or image) contradict each other, identify the contradiction, cite both sources, and classify it as UNCLEAR.
4. For every CONFIRMED and UNCLEAR item, include an entry in "sourceEvidence" with the exact "sourcePhrase" from the input, "sourceType" ("conversation", "document", or "image"), "filename" (or null), and "pageNumber" (or null).
5. For MISSING items, do NOT fabricate source quotations.
6. For images, describe only visible UI elements and extracted text; do not infer hidden backend functionality.
7. Separate AI technical suggestions into "suggestionsNotConfirmed" and "developerHandoff.developerNotes".
8. Return ONLY valid JSON matching the exact schema below.

REQUIRED JSON SCHEMA:
{
  "projectTitle": "string",
  "projectOverview": "string",
  "projectObjective": "string",
  "targetUsers": ["string"],
  "deliverables": ["string"],
  "functionalRequirements": ["string"],
  "nonFunctionalRequirements": ["string"],
  "pagesAndModules": ["string"],
  "designRequirements": ["string"],
  "constraints": ["string"],
  "timeline": "string or null",
  "budget": "string or null",
  "responsibilities": ["string"],
  "acceptanceCriteria": ["string"],
  "confirmed": ["string"],
  "unclear": ["string"],
  "missing": ["string"],
  "sourceEvidence": [
    {
      "requirement": "string",
      "classification": "CONFIRMED | UNCLEAR | MISSING",
      "sourcePhrase": "exact quote from source or empty if MISSING",
      "sourceType": "conversation | document | image | none",
      "filename": "string or null",
      "pageNumber": "number or string or null",
      "confidenceNote": "string"
    }
  ],
  "clientQuestions": ["clear, specific questions to send to the client"],
  "developerHandoff": {
    "projectOverview": "string",
    "projectScope": "string (included vs unresolved)",
    "functionalRequirements": ["string"],
    "nonFunctionalRequirements": ["string"],
    "pagesAndModules": ["string"],
    "userWorkflow": "string",
    "dataAndInputRequirements": ["string"],
    "deliverables": ["string"],
    "acceptanceCriteria": ["string"],
    "constraintsAndDependencies": ["string"],
    "openQuestions": ["string"],
    "developerNotes": ["technical observations clearly separated from client requirements"],
    "outOfScope": ["string"],
    "finalImplementationReadiness": "Ready to begin based on the available details | Partially clarified | Requires important client clarification"
  },
  "suggestionsNotConfirmed": ["string"],
  "implementationReadiness": "Ready to begin based on the available details | Partially clarified | Requires important client clarification",
  "limitations": ["string"]
}`;

function buildCombinedContext({ conversation, documents, images }) {
    const sections = [];
    const warnings = [];

    if (conversation && conversation.trim()) {
        sections.push(`[SOURCE: conversation]\n${conversation.trim()}`);
    }

    for (const doc of documents) {
        if (doc.warnings && doc.warnings.length > 0) {
            warnings.push(...doc.warnings);
        }
        if (doc.text) {
            const pageInfo = doc.pages ? ` | Pages: ${doc.pages}` : "";
            sections.push(`[SOURCE: document | Filename: ${doc.filename}${pageInfo}]\n${doc.text}`);
        }
    }

    for (const img of images) {
        if (img.warnings && img.warnings.length > 0) {
            warnings.push(...img.warnings);
        }
        const ocrSection = img.ocrText
            ? `Extracted OCR Text:\n${img.ocrText}`
            : "No OCR text extracted; inspect the attached image directly.";
        sections.push(`[SOURCE: image | Filename: ${img.filename}]\n${ocrSection}`);
    }

    return {
        combinedText: sections.join("\n\n---\n\n"),
        warnings
    };
}

async function analyzeRequirements({ conversation, documents = [], images = [] }) {
    const { combinedText, warnings } = buildCombinedContext({ conversation, documents, images });

    if (!combinedText.trim() && images.length === 0) {
        const err = new Error("No analyzable content was provided. Please enter a client conversation or attach a readable document/image.");
        err.statusCode = 400;
        throw err;
    }

    const userPrompt = `Analyse the following client project request and supporting materials, and produce the structured JSON brief:\n\n${combinedText}`;

    const { provider, rawText } = await generateWithFallback({
        systemPrompt: SYSTEM_PROMPT,
        userPrompt,
        images
    });

    let analysis = parseAndValidateAnalysis(rawText);
    analysis = verifySourceEvidence(analysis, combinedText);

    if (warnings.length > 0) {
        analysis.limitations = [...(analysis.limitations || []), ...warnings];
    }

    return {
        providerUsed: provider,
        analysis
    };
}

module.exports = {
    analyzeRequirements
};
