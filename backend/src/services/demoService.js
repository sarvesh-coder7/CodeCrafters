const db = require("../config/database");
const { getUserOrAdminClient, classifySupabaseError } = require("../config/supabase");
const { parseAndValidateAnalysis } = require("../validators/analysis.schema");
const { formatAnalysisBrief } = require("../utils/briefFormatter");
const chatService = require("./chatService");
const developerBriefService = require("./developerBriefService");

const DEMO_CONVERSATION_TEXT = [
    "Client Intake Notes — BrightCare Dental Clinic Appointment Portal:",
    "New and returning patients should register with their email and book clinic time slots online.",
    "Reception staff need a daily appointment calendar showing confirmed bookings and patient phone numbers.",
    "Send automated email reminders 24 hours before each scheduled visit.",
    "Important note on payments: our finance lead asked for mandatory online card deposits for everyone, while our front desk manager wrote that deposits should only apply to first-time visits."
].join("\n\n");

function buildDemoSeedPayload() {
    const rawStructuredSeed = {
        projectTitle: "BrightCare Dental Appointment Portal (Sample Review)",
        brief: {
            overview: "A patient-facing online appointment portal paired with a reception daily schedule view and automated reminder emails for BrightCare Dental Clinic.",
            problemStatement: "Manual phone bookings cause missed patient inquiries and reception desk scheduling bottlenecks.",
            proposedSolution: "Allow patients to register by email and book available clinic slots online while giving reception staff a daily schedule view with automated 24-hour reminders.",
            objectives: [
                "Enable self-service online appointment booking for new and returning patients.",
                "Equip reception staff with a daily view of confirmed appointments and patient phone numbers.",
                "Reduce no-shows through automated 24-hour email reminders."
            ],
            targetUsers: [
                "New Patients",
                "Returning Patients",
                "Clinic Reception Staff"
            ],
            scope: "Phase 1 covers online patient registration/slot booking, a staff daily appointment calendar, and automated 24-hour email reminders. Online card deposit policy awaits final clinic confirmation.",
            functionalRequirements: [
                "Email registration and online clinic time-slot booking for patients.",
                "Daily reception appointment calendar displaying confirmed bookings and phone numbers.",
                "Automated email reminder dispatch 24 hours prior to scheduled appointments."
            ],
            constraints: [
                "Booking deposit applicability must match confirmed clinic intake policy before payment checkout implementation."
            ],
            deliverables: [
                "Patient Appointment Booking Web Portal",
                "Reception Daily Appointment Calendar",
                "Automated 24-Hour Email Reminder Workflow"
            ]
        },
        confirmed: [
            {
                id: "req-1",
                text: "Patients must register using their email address and book clinic appointment slots online.",
                evidence: {
                    quote: "New and returning patients should register with their email and book clinic time slots online.",
                    sourceType: "conversation",
                    filename: null,
                    pageNumber: null
                }
            },
            {
                id: "req-2",
                text: "Reception staff require a daily calendar displaying confirmed appointments alongside patient phone numbers.",
                evidence: {
                    quote: "Reception staff need a daily appointment calendar showing confirmed bookings and patient phone numbers.",
                    sourceType: "conversation",
                    filename: null,
                    pageNumber: null
                }
            },
            {
                id: "req-3",
                text: "The system must send automated email reminders 24 hours prior to each scheduled visit.",
                evidence: {
                    quote: "Send automated email reminders 24 hours before each scheduled visit.",
                    sourceType: "conversation",
                    filename: null,
                    pageNumber: null
                }
            }
        ],
        unclear: [
            "Conflicting deposit rule: Finance requested mandatory online card deposits for everyone, whereas Front Desk restricted deposits to first-time visits only.",
            "Reception reschedule/cancel permissions for same-day appointments are not defined."
        ],
        missing: [
            "Clinic timezone, working hours, and minimum cancellation notice period have not been specified.",
            "Target launch date and approved budget range were not provided."
        ],
        checklist: [
            {
                id: "chk-demo-1",
                title: "Confirm online card deposit applicability rule",
                description: "Align Finance and Front Desk on whether deposits apply to all bookings or only first-time patients.",
                category: "pending_decision",
                priority: "high",
                status: "completed",
                sourceRequirementId: null,
                reason: "High priority: Payment contradiction blocks booking confirmation workflow."
            },
            {
                id: "chk-demo-2",
                title: "Deliver patient email registration and online slot booking",
                description: "Implement self-service registration and available appointment slot booking for patients.",
                category: "deliverable",
                priority: "high",
                status: "completed",
                sourceRequirementId: "req-1",
                reason: "High priority: Primary patient-facing capability confirmed by clinic intake notes."
            },
            {
                id: "chk-demo-3",
                title: "Build reception daily calendar with confirmed bookings",
                description: "Provide daily schedule board displaying patient names, slots, and phone numbers.",
                category: "deliverable",
                priority: "medium",
                status: "in_progress",
                sourceRequirementId: "req-2",
                reason: "Medium priority: Essential staff workflow developed alongside booking engine."
            },
            {
                id: "chk-demo-4",
                title: "Obtain clinic timezone, business hours, and cancellation window",
                description: "Collect exact clinic hours and minimum notice window so 24-hour reminders and rescheduling rules stay accurate.",
                category: "missing_requirement",
                priority: "medium",
                status: "pending",
                sourceRequirementId: "req-3",
                reason: "Medium priority: Required before finalizing automated reminder timing."
            },
            {
                id: "chk-demo-5",
                title: "Add optional printable daily reception summary export",
                description: "Provide a clean printable summary of the daily appointment schedule for front-desk handoff.",
                category: "deliverable",
                priority: "low",
                status: "pending",
                sourceRequirementId: null,
                reason: "Low priority: Optional operational refinement after core portal delivery."
            }
        ],
        questions: [
            "Should online card booking deposits apply to all appointments or only first-time patient visits?",
            "What clinic timezone, daily operating hours, and public holiday rules should constrain bookable slots?",
            "What is the minimum notice window allowed for patient cancellations or reschedules?",
            "What is the target go-live date and approved budget range for Phase 1?"
        ]
    };

    const validated = parseAndValidateAnalysis(JSON.stringify(rawStructuredSeed), {
        sourceContext: DEMO_CONVERSATION_TEXT,
        sourceSegments: [
            {
                sourceType: "conversation",
                filename: null,
                pageNumber: null,
                text: DEMO_CONVERSATION_TEXT
            }
        ]
    });

    const formatted = formatAnalysisBrief({
        ...validated,
        analysisMode: "text",
        attachmentDiagnostics: { processed: [], unprocessed: [] },
        limitations: []
    }, {
        preserveChecklist: true
    });

    const originalSnapshot = {
        projectTitle: formatted.projectTitle,
        brief: JSON.parse(JSON.stringify(formatted.brief || {})),
        confirmed: JSON.parse(JSON.stringify(formatted.confirmed || [])),
        unclear: [...(formatted.unclear || [])],
        missing: [...(formatted.missing || [])],
        questions: [...(formatted.questions || [])]
    };

    return {
        conversation: DEMO_CONVERSATION_TEXT,
        attachmentNames: [],
        analysis: {
            ...formatted,
            originalSnapshot
        },
        providerUsed: "gemini",
        primaryProvider: "gemini",
        usedFallback: false,
        fallbackNotice: ""
    };
}

async function seedDemoWorkspaceForUser(userId, accessToken = null) {
    const seed = buildDemoSeedPayload();
    if (db.getDatabaseMode() === "supabase") {
        return developerBriefService.saveAnalysisWithChatExchange({
            accessToken,
            userId: String(userId),
            conversation: seed.conversation,
            attachmentNames: seed.attachmentNames,
            analysis: seed.analysis,
            providerUsed: seed.providerUsed,
            primaryProvider: seed.primaryProvider,
            usedFallback: seed.usedFallback,
            fallbackNotice: seed.fallbackNotice
        });
    }

    const conv = await chatService.createConversation({
        userId: String(userId),
        title: seed.analysis.projectTitle
    });
    const saved = await developerBriefService.saveAnalysisWithChatExchange({
        userId: String(userId),
        conversationId: conv.id,
        conversation: seed.conversation,
        attachmentNames: seed.attachmentNames,
        analysis: seed.analysis,
        providerUsed: seed.providerUsed,
        primaryProvider: seed.primaryProvider,
        usedFallback: seed.usedFallback,
        fallbackNotice: seed.fallbackNotice
    });
    await chatService.saveChatExchange({
        userId: String(userId),
        conversationId: conv.id,
        analysisId: saved.analysisId,
        attachmentNames: seed.attachmentNames,
        userMessageText: seed.conversation,
        assistantPayload: {
            analysisId: saved.analysisId,
            providerUsed: seed.providerUsed,
            primaryProvider: seed.primaryProvider,
            usedFallback: false,
            ...seed.analysis
        }
    });
    return {
        analysisId: saved.analysisId,
        conversation: conv
    };
}

async function ensureDemoWorkspaceSeeded(userId, accessToken = null) {
    const [conversations, analyses] = await Promise.all([
        chatService.listConversations({ accessToken, userId }),
        developerBriefService.getUserAnalyses({ accessToken, userId })
    ]);

    if (conversations.length > 0 || analyses.length > 0) {
        return {
            seeded: false,
            conversationId: conversations[0]?.id || null,
            analysisId: analyses[0]?.id || null
        };
    }

    const created = await seedDemoWorkspaceForUser(userId, accessToken);
    return {
        seeded: true,
        conversationId: created.conversation?.id || null,
        analysisId: created.analysisId || null
    };
}

async function deleteDemoWorkspaceDataOnly(userId, accessToken = null) {
    const mode = db.requirePersistentDatabase();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const uid = String(userId);
        for (const table of [
            "checklist_items",
            "brief_analyses",
            "chat_messages",
            "chat_conversations",
            "analysis_idempotency"
        ]) {
            const { error } = await client.from(table).delete().eq("user_id", uid);
            if (error) {
                throw classifySupabaseError(error, table);
            }
        }
        return;
    }

    db.exec("BEGIN IMMEDIATE");
    try {
        db.prepare("DELETE FROM checklist_items WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM analyses WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM chat_messages WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM chat_conversations WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM analysis_idempotency WHERE user_id = ?").run(String(userId));
        db.exec("COMMIT");
    } catch (err) {
        try {
            db.exec("ROLLBACK");
        } catch (_rbErr) {}
        throw err;
    }
}

async function resetDemoWorkspace(userId, accessToken = null) {
    await deleteDemoWorkspaceDataOnly(userId, accessToken);
    const created = await seedDemoWorkspaceForUser(userId, accessToken);
    return {
        conversation: created.conversation,
        analysisId: created.analysisId
    };
}

module.exports = {
    DEMO_CONVERSATION_TEXT,
    buildDemoSeedPayload,
    seedDemoWorkspaceForUser,
    ensureDemoWorkspaceSeeded,
    resetDemoWorkspace
};
