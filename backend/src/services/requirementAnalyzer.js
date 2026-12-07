const { generateWithFallback } = require("../ai/providerManager");
const { parseAndValidateAnalysis } = require("../validators/analysis.schema");
const { verifySourceEvidence } = require("../utils/sourceEvidence");
const { formatAnalysisBrief } = require("../utils/briefFormatter");

const SYSTEM_PROMPT = `You are BriefReady, an elite Software Architect and Business Analyst.
Transform client text, documents, and images into a complete, evidence-grounded JSON project brief.

RULES:
1. Client input is the source of truth. NEVER invent client-confirmed requirements, budgets, timelines, or existing integrations.
2. Separate explicit client requirements ("confirmed") from ambiguous/conflicting items ("unclear"), absent details ("missing"), and AI recommendations ("suggestionsNotConfirmed").
3. Populate "sourceEvidence" for CONFIRMED/UNCLEAR items using exact quotes from the source, "sourceType" ("conversation"|"document"|"image"), and real filename/pageNumber (or null). Never write "unknown", "null", or "undefined".
4. Derive non-duplicate "clientQuestions" and "blueprint.clientQuestionsGrouped" from "missing" and "unclear". Never ask clients for raw passwords or secret API keys.
5. Write detailed narrative paragraphs for project explanation, workflow, architecture, security strategy, and developer handoff; use concise arrays/objects for structured specs. Do NOT include an Executive Summary or Project Summary.
6. "projectTitle" MUST be a non-empty descriptive string. Return ONLY valid JSON matching this schema:

{
  "projectTitle": "string (required, non-empty)",
  "projectOverview": "string (clear plain-English explanation)",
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
  "confirmed": ["string"],
  "unclear": ["string"],
  "missing": ["string"],
  "sourceEvidence": [{ "requirement": "string", "classification": "CONFIRMED|UNCLEAR|MISSING", "sourcePhrase": "string", "sourceType": "conversation|document|image|none", "filename": "string|null", "pageNumber": "number|string|null", "confidenceNote": "string" }],
  "clientQuestions": ["string"],
  "developerHandoff": { "projectOverview": "string", "projectScope": "string", "userWorkflow": "string", "developerNotes": ["string"], "outOfScope": ["string"], "finalImplementationReadiness": "Ready to begin based on the available details | Partially clarified | Requires important client clarification" },
  "suggestionsNotConfirmed": ["string"],
  "implementationReadiness": "Ready to begin based on the available details | Partially clarified | Requires important client clarification",
  "limitations": ["string"],
  "blueprint": {
    "projectOverview": { "projectName": "string", "projectType": "string", "projectCategory": "string", "detailedExplanation": "string", "problemStatement": "string", "proposedSolution": "string", "objectives": ["string"], "targetAudience": ["string"], "businessValue": "string" },
    "projectWorkflow": { "summary": "string", "steps": [{ "stepNumber": 1, "actor": "string", "action": "string", "systemResponse": "string" }] },
    "userRoles": [{ "role": "string", "responsibilities": ["string"], "dashboardAccess": "string", "availableActions": ["string"] }],
    "featuresAndModules": { "modules": [{ "module": "string", "feature": "string", "explanation": "string", "user": "string", "priority": "Critical|High|Medium|Low", "classification": "Explicit|Implied|Recommended|Optional", "developmentPhase": "MVP|Phase 2|Future" }] },
    "technologyStack": { "rationale": "string", "recommendedStack": { "frontend": "string", "backend": "string", "database": "string", "authentication": "string", "storage": "string", "deployment": "string" }, "stackDetails": [{ "layer": "string", "technology": "string", "whyRecommended": "string", "howUsed": "string" }] },
    "databaseDesign": { "approach": "string", "tables": [{ "tableName": "string", "purpose": "string", "columns": ["string"], "primaryKey": "string", "relationships": "string" }] },
    "uiUxStructure": { "designPrinciples": ["string"], "pages": [{ "pageName": "string", "purpose": "string", "accessibleBy": "string", "components": ["string"] }] },
    "backendAndApis": { "architectureOverview": "string", "modules": ["string"], "authAndAuthorization": "string", "endpoints": [{ "method": "GET|POST|PUT|PATCH|DELETE", "endpoint": "string", "purpose": "string", "authRequired": true }] },
    "integrations": { "essential": [{ "service": "string", "purpose": "string", "functionality": "string" }], "optional": [{ "service": "string", "purpose": "string", "functionality": "string" }] },
    "security": { "authentication": "string", "authorization": "string", "dataProtection": "string", "fileUploadSecurity": "string", "apiSecurity": "string", "rateLimitingAndErrors": "string", "performanceAndScalability": "string", "privacyAndBackup": "string" },
    "developmentRoadmap": [{ "phase": "Phase 1", "title": "string", "tasks": ["string"] }],
    "clientQuestionsGrouped": { "business": ["string"], "functional": ["string"], "technical": ["string"], "design": ["string"], "budgetAndDeployment": ["string"] }
  }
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

async function analyzeRequirements({ conversation, documents = [], images = [] }, options = {}) {
    const { combinedText, warnings } = buildCombinedContext({ conversation, documents, images });

    if (!combinedText.trim() && images.length === 0) {
        const err = new Error("No analyzable content was provided. Please enter a client conversation or attach a readable document/image.");
        err.statusCode = 400;
        throw err;
    }

    const userPrompt = `Analyse the following client project request and supporting materials, and produce the structured JSON brief:\n\n${combinedText}`;

    const { provider, rawText, parsed } = await generateWithFallback(
        {
            systemPrompt: SYSTEM_PROMPT,
            userPrompt,
            images
        },
        options.providers || null,
        {
            ...(options.providerOptions || {}),
            validateResponse: (text) => parseAndValidateAnalysis(text, { sourceContext: combinedText })
        }
    );

    let analysis = parsed || parseAndValidateAnalysis(rawText, { sourceContext: combinedText });
    analysis = verifySourceEvidence(analysis, combinedText);
    analysis = formatAnalysisBrief(analysis);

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
