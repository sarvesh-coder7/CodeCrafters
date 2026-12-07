const PLACEHOLDER_VALUE = /^(?:source\s*:\s*)?(?:unknown|null|undefined|n\/a|none|not available)$/i;

function cleanStringList(items) {
    if (!Array.isArray(items)) return [];
    const seen = new Set();
    const cleaned = [];
    for (const raw of items) {
        const val = typeof raw === "string" ? raw.trim() : "";
        if (!val || PLACEHOLDER_VALUE.test(val)) continue;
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
    if (!str || PLACEHOLDER_VALUE.test(str)) {
        return null;
    }
    return str;
}

function sanitizeText(value, fallback = "") {
    if (value === null || value === undefined) return fallback;
    const str = String(value).trim();
    if (!str || PLACEHOLDER_VALUE.test(str)) return fallback;
    return str;
}

function formatSourceLabel(evidence) {
    if (!evidence || typeof evidence !== "object") return "";
    const type = String(evidence.sourceType || "").trim().toLowerCase();
    const file = sanitizeNullableMeta(evidence.filename);
    const page = sanitizeNullableMeta(evidence.pageNumber);

    if (type === "conversation") return "Client-provided brief";
    if (type === "document") {
        if (file && page) return `${file}, Page ${page}`;
        if (file) return file;
        return page ? `Uploaded document, Page ${page}` : "Uploaded document";
    }
    if (type === "image") return file || "Uploaded image";
    return "";
}

function sanitizeBlock(block) {
    if (!block || typeof block !== "object") return null;
    const type = String(block.type || "").toLowerCase();
    if (type === "paragraph") {
        const text = sanitizeText(block.text ?? block.content);
        return text ? { type: "paragraph", text } : null;
    }
    if (type === "callout") {
        const text = sanitizeText(block.text ?? block.content);
        const label = sanitizeText(block.label, "Developer Note");
        return text ? { type: "callout", label, text } : null;
    }
    if (type === "list") {
        const intro = sanitizeText(block.intro);
        const items = cleanStringList(block.items || []);
        return items.length ? { type: "list", intro, ordered: Boolean(block.ordered), items } : null;
    }
    if (type === "table") {
        const columns = cleanStringList(block.columns || []);
        if (!columns.length || !Array.isArray(block.rows)) return null;
        const rows = block.rows
            .map((row) => {
                if (Array.isArray(row)) {
                    return columns.map((_, i) => sanitizeText(row[i]));
                }
                if (row && typeof row === "object") {
                    const lowerMap = new Map(Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v]));
                    return columns.map((col) => sanitizeText(lowerMap.get(col.trim().toLowerCase())));
                }
                return [sanitizeText(row)];
            })
            .filter((r) => r.some(Boolean));
        if (!rows.length) return null;
        return {
            type: "table",
            title: sanitizeText(block.title),
            note: sanitizeText(block.note),
            columns,
            rows
        };
    }
    return null;
}

function findMatchingEvidence(requirement, sourceEvidence, classification) {
    if (!Array.isArray(sourceEvidence)) return null;
    const target = String(requirement || "").trim().toLowerCase();
    if (!target) return null;
    const scoped = classification
        ? sourceEvidence.filter((e) => String(e.classification || "").toUpperCase() === classification)
        : sourceEvidence;
    return (
        scoped.find((e) => String(e.requirement || "").trim().toLowerCase() === target) ||
        scoped.find((e) => {
            const r = String(e.requirement || "").trim().toLowerCase();
            return r && (r.includes(target) || target.includes(r));
        }) ||
        null
    );
}

function buildCanonicalReport(analysis, normalizedLists) {
    const { confirmed, unclear, missing, clientQuestions, functionalRequirements, nonFunctionalRequirements, pagesAndModules, deliverables, suggestionsNotConfirmed, sourceEvidence } = normalizedLists;
    const bp = analysis.blueprint || {};
    const ov = bp.projectOverview || {};
    const wf = bp.projectWorkflow || {};
    const roles = Array.isArray(bp.userRoles) ? bp.userRoles : [];
    const fm = bp.featuresAndModules || {};
    const fmModules = Array.isArray(fm.modules) ? fm.modules : [];
    const tech = bp.technologyStack || {};
    const recStack = tech.recommendedStack || {};
    const stackDetails = Array.isArray(tech.stackDetails) ? tech.stackDetails : [];
    const dbDesign = bp.databaseDesign || {};
    const dbTables = Array.isArray(dbDesign.tables) ? dbDesign.tables : [];
    const uiux = bp.uiUxStructure || {};
    const uiPages = Array.isArray(uiux.pages) ? uiux.pages : [];
    const backend = bp.backendAndApis || {};
    const endpoints = Array.isArray(backend.endpoints) ? backend.endpoints : [];
    const integrations = bp.integrations || {};
    const sec = bp.security || {};
    const handoff = analysis.developerHandoff || {};
    const roadmap = Array.isArray(bp.developmentRoadmap) ? bp.developmentRoadmap : [];
    const cq = bp.clientQuestionsGrouped || {};

    const projectTitle = sanitizeText(analysis.projectTitle || ov.projectName, "Project Requirements & Technical Specification");
    const generatedAt = new Date().toISOString();

    // If the AI already returned a rich, non-summary canonical report (10+ sections), sanitize and preserve its structure
    const aiReport = analysis.report;
    if (aiReport && Array.isArray(aiReport.sections) && aiReport.sections.length >= 10) {
        const sanitizedSections = aiReport.sections
            .filter((s) => s && s.title && !/executive\s+summary|project\s+summary|final\s+summary/i.test(s.title))
            .map((s) => ({
                title: sanitizeText(s.title),
                blocks: Array.isArray(s.blocks) ? s.blocks.map(sanitizeBlock).filter(Boolean) : []
            }))
            .filter((s) => s.title && s.blocks.length > 0);

        if (sanitizedSections.length >= 10) {
            return {
                projectTitle: sanitizeText(aiReport.projectTitle, projectTitle),
                clientName: sanitizeText(aiReport.clientName),
                generatedAt: sanitizeText(aiReport.generatedAt, generatedAt),
                opening: Array.isArray(aiReport.opening) ? aiReport.opening.map(sanitizeBlock).filter(Boolean) : [],
                sections: sanitizedSections
            };
        }
    }

    const sections = [];
    const pushSection = (title, blocks) => {
        const cleanBlocks = blocks.map(sanitizeBlock).filter(Boolean);
        if (cleanBlocks.length > 0) {
            sections.push({ title, blocks: cleanBlocks });
        }
    };

    // 1. Project Explanation
    const explanationParagraphs = cleanStringList([
        ov.detailedExplanation,
        analysis.projectOverview,
        ov.problemStatement ? `Problem Context: ${ov.problemStatement}` : "",
        ov.proposedSolution ? `Proposed Solution: ${ov.proposedSolution}` : ""
    ]);
    const infoRows = [
        ["Project Name", projectTitle],
        ["Project Type", sanitizeText(ov.projectType, "Web Application")],
        ["Category / Domain", sanitizeText(ov.projectCategory, "Custom Software")],
        ["Target Audience", cleanStringList(ov.targetAudience?.length ? ov.targetAudience : analysis.targetUsers).join(", ") || "End users and administrators"],
        ["Implementation Readiness", sanitizeText(analysis.implementationReadiness, "Requires clarification")],
        ["Business Value", sanitizeText(ov.businessValue, "Streamlines core operations and user workflows")]
    ].filter(([, v]) => Boolean(v));

    pushSection("1. Project Explanation", [
        ...(explanationParagraphs.length ? explanationParagraphs.map((text) => ({ type: "paragraph", text })) : [{ type: "paragraph", text: `This specification defines the requirements, architecture, and implementation plan for ${projectTitle}.` }]),
        { type: "table", title: "Project Overview Details", columns: ["Field", "Details"], rows: infoRows }
    ]);

    // 2. Project Objectives and Scope
    const objectives = cleanStringList([analysis.projectObjective, ...(ov.objectives || [])]);
    const confirmedRows = confirmed.map((req) => {
        const ev = findMatchingEvidence(req, sourceEvidence, "CONFIRMED");
        const source = formatSourceLabel(ev);
        const quote = ev?.sourcePhrase ? `"${ev.sourcePhrase}"` : "";
        return [req, [quote, source].filter(Boolean).join(" — ") || "Explicitly stated in client input"];
    });
    pushSection("2. Project Objectives and Scope", [
        { type: "paragraph", text: sanitizeText(handoff.projectScope, "The project scope encompasses all client-confirmed capabilities below while clearly separating items that require client confirmation before implementation.") },
        ...(objectives.length ? [{ type: "list", intro: "Core business and technical objectives:", ordered: false, items: objectives }] : []),
        ...(confirmedRows.length ? [{ type: "table", title: "Client-Confirmed Requirements", columns: ["Confirmed Requirement", "Supporting Evidence"], rows: confirmedRows }] : []),
        ...(Array.isArray(handoff.outOfScope) && handoff.outOfScope.length ? [{ type: "callout", label: "Scope Boundary", text: `Items not confirmed or out of initial scope: ${cleanStringList(handoff.outOfScope).join("; ")}.` }] : [])
    ]);

    // 3. Functional Requirements
    const funcRows = fmModules.length
        ? fmModules.map((m) => [
            sanitizeText(m.feature || m.module, "Core Feature"),
            sanitizeText(m.module, "Core"),
            sanitizeText(m.explanation, "Supports primary user workflow"),
            sanitizeText(m.priority, "High")
        ])
        : functionalRequirements.map((req) => [req, "Core Module", "Client-requested capability", "High"]);
    pushSection("3. Functional Requirements", [
        { type: "paragraph", text: "Functional requirements define the concrete capabilities the software must deliver so end users and administrators can complete their intended tasks reliably." },
        ...(funcRows.length ? [{ type: "table", title: "Functional Requirements Specification", columns: ["Feature", "Purpose", "Functionality", "Priority"], rows: funcRows }] : []),
        ...(fmModules.length && functionalRequirements.length ? [{ type: "list", intro: "Confirmed functional requirements summary:", ordered: true, items: functionalRequirements }] : [])
    ]);

    // 4. Pages and Modules
    const pageList = cleanStringList([...pagesAndModules, ...uiPages.map((p) => (p.pageName ? `${p.pageName}: ${p.purpose || "Application screen"}` : ""))]);
    pushSection("4. Pages and Modules", [
        { type: "paragraph", text: "The application is structured into cohesive user-facing pages and administrative modules so navigation stays intuitive while separating public workflows from protected operations." },
        ...(pageList.length ? [{ type: "list", intro: "Identified application pages and functional modules:", ordered: true, items: pageList }] : [])
    ]);

    // 5. User Roles and Workflows
    const roleRows = roles.map((r) => [
        sanitizeText(r.role, "User"),
        cleanStringList(r.responsibilities).join("; ") || "Standard platform interactions",
        sanitizeText(r.dashboardAccess, "Role-specific interface"),
        cleanStringList(r.availableActions).join("; ") || "Perform authorized actions"
    ]);
    const workflowSteps = Array.isArray(wf.steps) && wf.steps.length
        ? wf.steps.map((s) => `${sanitizeText(s.actor, "User")}: ${sanitizeText(s.action)} — ${sanitizeText(s.systemResponse)}`)
        : (handoff.userWorkflow ? [handoff.userWorkflow] : []);
    pushSection("5. User Roles and Workflows", [
        { type: "paragraph", text: sanitizeText(wf.summary, "Each user role interacts with tailored interfaces and permissions so sensitive administrative operations remain isolated from general end-user workflows.") },
        ...(roleRows.length ? [{ type: "table", title: "User Roles & Access Matrix", columns: ["Role", "Responsibilities", "Access Scope", "Key Actions"], rows: roleRows }] : []),
        ...(workflowSteps.length ? [{ type: "list", intro: "Primary end-to-end operational workflow:", ordered: true, items: workflowSteps }] : [])
    ]);

    // 6. UI/UX Requirements
    const uiPrinciples = cleanStringList([...(uiux.designPrinciples || []), ...(analysis.designRequirements || [])]);
    const uiPageRows = uiPages.map((p) => [
        sanitizeText(p.pageName, "Screen"),
        sanitizeText(p.purpose),
        sanitizeText(p.accessibleBy, "Authenticated users"),
        cleanStringList(p.components).join(", ") || "Standard UI components"
    ]);
    pushSection("6. UI/UX Requirements", [
        { type: "paragraph", text: "The user interface should prioritize responsive layouts across desktop and mobile devices, clear visual hierarchy, accessible form controls with inline validation feedback, and minimal friction during core tasks." },
        ...(uiPrinciples.length ? [{ type: "list", intro: "Design and usability principles:", ordered: false, items: uiPrinciples }] : []),
        ...(uiPageRows.length ? [{ type: "table", title: "Key Screens & Components", columns: ["Page", "Purpose", "Access", "Core Components"], rows: uiPageRows }] : [])
    ]);

    // 7. System Architecture
    pushSection("7. System Architecture", [
        { type: "paragraph", text: sanitizeText(backend.architectureOverview, "The system follows a layered client-server architecture separating the responsive frontend presentation layer, a RESTful backend API server handling validation and business rules, and a managed database with authentication and file storage.") },
        { type: "paragraph", text: `Frontend requests communicate over HTTPS using structured JSON payloads and token/cookie authentication (${sanitizeText(backend.authAndAuthorization, "stateless session verification on protected endpoints")}). Business logic, third-party API calls, and secret credentials remain isolated on the backend server.` },
        ...(Array.isArray(backend.modules) && backend.modules.length ? [{ type: "list", intro: "Core backend architectural modules:", ordered: false, items: cleanStringList(backend.modules) }] : [])
    ]);

    // 8. Technology Stack
    const stackRows = stackDetails.length
        ? stackDetails.map((sd) => [sanitizeText(sd.layer), sanitizeText(sd.technology), sanitizeText(sd.howUsed || sd.whatItIs), sanitizeText(sd.whyRecommended)])
        : [
            ["Frontend", sanitizeText(recStack.frontend, "React.js / HTML5 + CSS3"), "User interface & client state", "Responsive UX and modular components"],
            ["Backend", sanitizeText(recStack.backend, "Node.js + Express.js"), "REST APIs, validation & business logic", "Fast I/O and unified JavaScript ecosystem"],
            ["Database", sanitizeText(recStack.database, "PostgreSQL / Supabase"), "Relational persistence & Row Level Security", "ACID integrity and structured queries"],
            ["Authentication", sanitizeText(recStack.authentication, "Supabase Auth / JWT"), "User identity & session management", "Secure password hashing and token verification"],
            ["Storage", sanitizeText(recStack.storage, "Cloud Object Storage"), "Images and uploaded documents", "Scalable asset delivery"],
            ["Deployment", sanitizeText(recStack.deployment, "Managed Cloud Hosting + SSL"), "Production availability", "Automated builds and TLS encryption"]
        ].filter(([, techVal]) => Boolean(techVal));
    pushSection("8. Technology Stack", [
        { type: "paragraph", text: sanitizeText(tech.rationale, "The recommended technology stack balances rapid development velocity, maintainability, strong security defaults, and cost-effective scaling for the project's expected workload.") },
        { type: "table", title: "Recommended Technology Stack", columns: ["Layer", "Technology", "Purpose", "Reason"], rows: stackRows }
    ]);

    // 9. Database Requirements
    const dbRows = dbTables.map((t) => [
        sanitizeText(t.tableName, "entity"),
        cleanStringList(t.columns).slice(0, 6).join(", ") || "id, created_at",
        sanitizeText(t.primaryKey, "UUID / BIGINT"),
        sanitizeText(t.purpose, "Stores core domain records"),
        sanitizeText(t.relationships, "Linked via foreign keys")
    ]);
    pushSection("9. Database Requirements", [
        { type: "paragraph", text: sanitizeText(dbDesign.approach, "The database should use a normalized relational schema with explicit primary keys, foreign key constraints, indexes on frequent lookup columns, and strict row-level access policies.") },
        ...(dbRows.length ? [{ type: "table", title: "Database Entities & Relationships", columns: ["Entity", "Fields", "Data Type", "Purpose", "Relationships"], rows: dbRows }] : []),
        ...(Array.isArray(dbDesign.relationshipSummary) && dbDesign.relationshipSummary.length ? [{ type: "list", intro: "Key entity relationships:", ordered: false, items: cleanStringList(dbDesign.relationshipSummary) }] : [])
    ]);

    // 10. Backend and API Requirements
    const apiRows = endpoints.map((ep) => [
        sanitizeText(ep.endpoint, "/api/resource"),
        sanitizeText(ep.method, "GET"),
        sanitizeText(ep.purpose, "Handles resource operation"),
        typeof ep.authRequired === "boolean" ? (ep.authRequired ? "Required" : "Public") : sanitizeText(ep.authRequired, "Required")
    ]);
    pushSection("10. Backend and API Requirements", [
        { type: "paragraph", text: "The backend API layer enforces schema validation on every incoming request, authenticates protected routes before running business logic, and returns consistent JSON envelopes with appropriate HTTP status codes." },
        ...(apiRows.length ? [{ type: "table", title: "Proposed API Endpoints", columns: ["Endpoint", "HTTP Method", "Purpose", "Authentication"], rows: apiRows }] : []),
        ...(backend.fileHandling ? [{ type: "callout", label: "File Processing Note", text: backend.fileHandling }] : [])
    ]);

    // 11. Security and Privacy (Theory + Table + Implementation Considerations)
    const securityRows = [
        ["Authentication", sanitizeText(sec.authentication, "Managed auth (e.g., Supabase Auth) with verified sessions"), "Verify user identity securely", "Critical"],
        ["Authorization", sanitizeText(sec.authorization, "Role-based access control (RBAC) & ownership checks"), "Prevent unauthorized data access", "Critical"],
        ["Password Hashing", "Bcrypt/Argon2 managed by auth provider (never store plaintext)", "Protect stored credentials", "Critical"],
        ["Encryption", sanitizeText(sec.dataProtection, "TLS/HTTPS in transit and encrypted storage at rest"), "Protect sensitive payloads", "Critical"],
        ["API Protection", sanitizeText(sec.apiSecurity, "Strict CORS allowlist, Helmet headers, auth middleware"), "Block cross-origin and injection abuse", "High"],
        ["Database Access", "Parameterized queries + Row Level Security (RLS)", "Isolate user and tenant data", "Critical"],
        ["Input Validation", "Server-side schema validation (Zod/Joi) on all payloads", "Reject malformed or malicious input", "High"],
        ["File Upload Security", sanitizeText(sec.fileUploadSecurity, "MIME/extension allowlist, size limits, temp cleanup"), "Prevent malicious file uploads", "High"],
        ["Rate Limiting", sanitizeText(sec.rateLimitingAndErrors, "Request rate limits on auth and compute endpoints"), "Mitigate brute-force and DoS", "Medium"],
        ["Secret Management", "Environment variables (.env) excluded from version control", "Prevent credential leakage", "Critical"]
    ];
    pushSection("11. Security and Privacy", [
        { type: "paragraph", text: "Security must be designed into every layer of the application rather than added as an afterthought. All authentication, authorization, input validation, and secret-handling controls must execute on the trusted backend server, while the client interface only holds non-sensitive session state." },
        { type: "table", title: "Security Implementation Controls", columns: ["Security Area", "Recommended Implementation", "Purpose", "Priority"], rows: securityRows },
        { type: "list", intro: "Recommended security implementation procedure for the development team:", ordered: true, items: [
            "Configure environment-based secret management so API keys and service-role credentials remain strictly on the backend.",
            "Enable Row Level Security (RLS) on user-owned database tables before exposing any direct data queries.",
            "Enforce server-side validation, rate limiting, and sanitized error responses across all public and authenticated endpoints."
        ] },
        { type: "callout", label: "Security Distinction", text: "The controls listed in the table above represent recommended architecture standards and developer implementation items requiring final approval; they must not be assumed already active until verified during security testing." }
    ]);

    // 12. Third-party Integrations
    const intRows = [
        ...(integrations.essential || []).map((i) => [sanitizeText(i.service), `${sanitizeText(i.purpose)} (${sanitizeText(i.functionality)})`, "Essential — API credentials via backend .env"]),
        ...(integrations.optional || []).map((i) => [sanitizeText(i.service), `${sanitizeText(i.purpose)} (${sanitizeText(i.functionality)})`, "Optional — Enable if approved by client"])
    ].filter(([s]) => Boolean(s));
    pushSection("12. Third-party Integrations", [
        { type: "paragraph", text: intRows.length ? "External services extend core capabilities such as payments, notifications, or media handling. Only explicitly confirmed integrations should be treated as committed; others remain recommendations pending client sign-off." : "No external third-party integrations were explicitly confirmed in the client brief; standard hosting, email notifications, and payment gateways can be integrated modularly if needed." },
        ...(intRows.length ? [{ type: "table", title: "Integrations & Configuration", columns: ["Service", "Purpose", "Required Configuration"], rows: intRows }] : [])
    ]);

    // 13. Non-Functional Requirements
    const nfrItems = cleanStringList([
        ...nonFunctionalRequirements,
        sec.performanceAndScalability ? `Performance & Scalability: ${sec.performanceAndScalability}` : "",
        sec.privacyAndBackup ? `Privacy & Backup: ${sec.privacyAndBackup}` : "",
        ...(analysis.constraints || [])
    ]);
    pushSection("13. Non-Functional Requirements", [
        { type: "paragraph", text: "Non-functional requirements govern system reliability, speed, SEO readiness, maintainability, and operational resilience under real-world traffic." },
        { type: "list", intro: "Key quality and operational standards:", ordered: false, items: nfrItems.length ? nfrItems : ["Responsive mobile-first design across modern browsers", "Fast page loads with optimized assets and indexed queries", "Centralized error handling and structured operational logging"] }
    ]);

    // 14. Missing Information
    const missingRows = missing.map((item) => [
        item,
        "Required to finalize technical design and business logic",
        "Blocks full implementation sign-off until confirmed"
    ]);
    pushSection("14. Missing Information", [
        { type: "paragraph", text: missingRows.length ? "The client brief left several business, content, or technical details unspecified. Confirming these items early prevents rework during development." : "All primary requirements needed to begin planning were provided in the source material." },
        ...(missingRows.length ? [{ type: "table", title: "Missing Information Tracker", columns: ["Missing Item", "Why Needed", "Impact"], rows: missingRows }] : [])
    ]);

    // 15. Unclear and Contradictory Requirements
    const unclearRows = unclear.map((item) => {
        const ev = findMatchingEvidence(item, sourceEvidence, "UNCLEAR");
        const src = formatSourceLabel(ev);
        const quote = ev?.sourcePhrase ? `"${ev.sourcePhrase}"` : "";
        return [item, [quote, src].filter(Boolean).join(" — ") || "Ambiguous scope in client brief", sanitizeText(ev?.confidenceNote, "Needs client confirmation")];
    });
    pushSection("15. Unclear and Contradictory Requirements", [
        unclearRows.length
            ? { type: "paragraph", text: "The following requirements contain ambiguities or potentially conflicting expectations that developers should clarify with the client prior to implementation." }
            : { type: "paragraph", text: "No clear contradictions identified." },
        ...(unclearRows.length ? [{ type: "table", title: "Ambiguities & Potential Contradictions", columns: ["Unclear Item", "Source Context", "Clarification Needed"], rows: unclearRows }] : [])
    ]);

    // 16. Client Clarification Questions
    const questionRows = [];
    const addGroupedQ = (category, items) => {
        for (const q of cleanStringList(items || [])) {
            questionRows.push([category, q, "Resolves open specification gap"]);
        }
    };
    addGroupedQ("Business", cq.business);
    addGroupedQ("Functional", cq.functional);
    addGroupedQ("Technical", cq.technical);
    addGroupedQ("Design", cq.design);
    addGroupedQ("Budget & Deployment", cq.budgetAndDeployment);
    if (questionRows.length === 0) {
        for (const q of clientQuestions) {
            questionRows.push(["General", q, "Confirms missing or unclear requirement"]);
        }
    }
    pushSection("16. Client Clarification Questions", [
        { type: "paragraph", text: questionRows.length ? "Before beginning sprint execution, review these prioritized questions with the client to lock down open business rules and integrations." : "No additional clarification required." },
        ...(questionRows.length ? [{ type: "table", title: "Client Clarification Questions", columns: ["Category", "Question", "Purpose"], rows: questionRows }] : [])
    ]);

    // 17. Budget and Timeline
    const budgetRows = [
        ["Budget", sanitizeText(analysis.budget, "Not specified by client"), analysis.budget ? "Client-stated" : "Requires confirmation"],
        ["Timeline", sanitizeText(analysis.timeline, "Not specified by client"), analysis.timeline ? "Client-stated" : "Requires confirmation"]
    ];
    pushSection("17. Budget and Timeline", [
        { type: "paragraph", text: "Budget and timeline constraints directly determine MVP scope, third-party service selection, and phased delivery milestones." },
        { type: "table", title: "Budget & Timeline Status", columns: ["Item", "Client Information", "Status"], rows: budgetRows }
    ]);

    // 18. Deliverables
    const delivList = cleanStringList(deliverables);
    const delivRows = (delivList.length ? delivList : ["Frontend Web Application", "Backend REST API & Database Schema", "Deployment & Documentation"])
        .map((d) => [d, "Production-ready implementation aligned with approved scope", "Verified build and handoff package"]);
    pushSection("18. Deliverables", [
        { type: "paragraph", text: "The delivery package encompasses all software artifacts, database migrations, and operational documentation required to launch and maintain the platform." },
        { type: "table", title: "Project Deliverables", columns: ["Deliverable", "Description", "Expected Output"], rows: delivRows }
    ]);

    // 19. AI-Generated Technical Recommendations
    pushSection("19. AI-Generated Technical Recommendations", [
        { type: "paragraph", text: "The following recommendations are AI-generated architectural and product suggestions based on the project domain. They were not explicitly mandated by the client and should be treated as optional proposals for discussion." },
        ...(suggestionsNotConfirmed.length ? [{ type: "list", intro: "Recommended enhancements and technical practices:", ordered: false, items: suggestionsNotConfirmed }] : [{ type: "paragraph", text: "Adopt modular service layers, automated input validation, and environment-based configuration from day one." }]),
        ...(Array.isArray(handoff.developerNotes) && handoff.developerNotes.length ? [{ type: "callout", label: "Technical Advisory", text: cleanStringList(handoff.developerNotes).join(" ") }] : [])
    ]);

    // 20. Developer Handoff and Implementation Approach
    const implSteps = roadmap.length
        ? roadmap.map((rm) => `${sanitizeText(rm.phase)} (${sanitizeText(rm.title)}): ${cleanStringList(rm.tasks).join("; ") || "Execute phase deliverables"}`)
        : [
            "Initialize repository structure, environment variable validation, and database schema with Row Level Security.",
            "Implement authentication, user roles, and core API endpoints with server-side validation.",
            "Build responsive frontend views and integrate API workflows with proper loading and error states.",
            "Execute functional, security, and end-to-end verification tests before production deployment."
        ];
    pushSection("20. Developer Handoff and Implementation Approach", [
        { type: "paragraph", text: "Developers should execute implementation incrementally, starting with core data models and authentication before layering domain workflows, third-party integrations, and automated testing." },
        { type: "list", intro: "Recommended step-by-step development procedure:", ordered: true, items: implSteps },
        { type: "callout", label: "Handoff Readiness", text: `Current assessment: ${sanitizeText(handoff.finalImplementationReadiness || analysis.implementationReadiness, "Requires important client clarification")}. Resolve all items in Section 16 before locking final sprint estimates.` }
    ]);

    return {
        projectTitle,
        clientName: "",
        generatedAt,
        opening: [],
        sections
    };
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

    const formatted = {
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

    formatted.report = buildCanonicalReport(formatted, formatted);
    return formatted;
}

module.exports = {
    cleanStringList,
    sanitizeNullableMeta,
    buildCanonicalReport,
    formatAnalysisBrief
};
