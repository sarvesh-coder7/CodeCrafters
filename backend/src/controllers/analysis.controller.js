const fs = require("fs");
const crypto = require("crypto");
const { z } = require("zod");
const env = require("../config/env");
const { cleanupUploadedFiles } = require("../middleware/upload.middleware");
const { validateUploadedFile, sanitizeFilename } = require("../utils/fileValidation");
const { processDocument } = require("../services/documentProcessor");
const { processImage } = require("../services/imageProcessor");
const { analyzeRequirements } = require("../services/requirementAnalyzer");
const db = require("../config/database");
const {
    saveAnalysis,
    saveAnalysisWithChatExchange,
    linkAnalysisToConversation,
    getLatestAnalysisByConversation
} = require("../services/developerBriefService");
const { mergeChecklistOnReanalysis, calculateChecklistProgress } = require("../utils/checklistUtils");
const { buildCanonicalReport } = require("../utils/briefFormatter");
const chatService = require("../services/chatService");
const idempotencyService = require("../services/idempotencyService");
const logger = require("../utils/logger");

const uuidSchema = z.string().trim().uuid();
const inFlightRequests = new Map();

function buildConversationContext(existingMessages, latestMessage) {
    if (!Array.isArray(existingMessages) || existingMessages.length === 0) {
        return latestMessage;
    }

    const priorNotes = existingMessages
        .filter((m) => m.role === "user")
        .slice(-5)
        .map((m, idx) => `[Previous client message ${idx + 1}]: ${m.content}`);

    if (!priorNotes.length) return latestMessage;
    return `${priorNotes.join("\n\n")}\n\n[Latest client message]: ${latestMessage}`;
}

async function analyse(req, res, next) {
    const files = req.files || [];
    if (req.telemetry) {
        req.telemetry.operation = "analyse";
    }
    const requestAbort = new AbortController();
    const abortListener = () => {
        if (!res.writableEnded) {
            requestAbort.abort();
        }
    };
    req.on("aborted", abortListener);
    res.on("close", abortListener);
    try {
        const conversation = typeof req.body.conversation === "string" ? req.body.conversation.trim() : "";
        const rawConversationId = typeof req.body.conversationId === "string" ? req.body.conversationId.trim() : "";

        let conversationId = null;
        let existingMessages = [];

        if (rawConversationId) {
            const parsedId = uuidSchema.safeParse(rawConversationId);
            if (!parsedId.success) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid conversation ID."
                });
            }
            conversationId = parsedId.data;
            if (req.user?.id) {
                const existing = await chatService.getConversationWithMessages({
                    accessToken: req.accessToken,
                    userId: req.user.id,
                    conversationId
                });
                if (!existing) {
                    return res.status(404).json({
                        success: false,
                        error: "Conversation not found or access denied."
                    });
                }
                existingMessages = existing.messages || [];
            }
        }

        if (!conversation && files.length === 0) {
            return res.status(400).json({
                success: false,
                error: "Please enter a client conversation or attach at least one supported file."
            });
        }

        const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);
        if (totalSize > env.upload.maxTotalSizeBytes) {
            return res.status(400).json({
                success: false,
                error: "Total attachment size exceeds the 30 MB request limit."
            });
        }

        const rawIdempotencyKey =
            req.get("x-idempotency-key") ||
            req.get("idempotency-key") ||
            (typeof req.body.idempotencyKey === "string" ? req.body.idempotencyKey : "");
        const idempotencyKey = idempotencyService.normalizeIdempotencyKey(rawIdempotencyKey);

        const validatedFiles = [];
        const attachmentNames = [];
        const attachmentWarnings = [];
        const seenFileHashes = new Set();

        for (const file of files) {
            const safeName = sanitizeFilename(file.originalname);
            if (!file.size) {
                return res.status(400).json({
                    success: false,
                    error: `Rejected file "${safeName}": File is empty.`
                });
            }

            const check = validateUploadedFile(file.path, file.mimetype, safeName);
            if (!check.valid) {
                return res.status(400).json({
                    success: false,
                    error: `Rejected file "${safeName}": ${check.reason}`
                });
            }

            const fileHash = crypto
                .createHash("sha256")
                .update(fs.readFileSync(file.path))
                .digest("hex");
            if (seenFileHashes.has(fileHash)) {
                attachmentWarnings.push(`Skipped duplicate attachment "${safeName}" (identical content already attached).`);
                continue;
            }
            seenFileHashes.add(fileHash);

            attachmentNames.push(safeName);
            validatedFiles.push({ file, safeName, check });
        }

        let idempotencyStarted = false;
        if (idempotencyKey) {
            const requestFingerprint = idempotencyService.computeRequestFingerprint({
                userId: req.user.id,
                conversationId,
                conversation,
                fileHashes: Array.from(seenFileHashes)
            });

            const idemState = await idempotencyService.beginRequest({
                accessToken: req.accessToken,
                userId: req.user.id,
                idempotencyKey,
                requestFingerprint
            });

            if (idemState.action === "replay") {
                if (req.telemetry) {
                    req.telemetry.outcome = "idempotent_replay";
                    req.telemetry.provider = idemState.response?.providerUsed;
                }
                return res.status(200).json({
                    ...idemState.response,
                    ...(req.requestId ? { requestId: req.requestId } : {}),
                    idempotentReplay: true
                });
            }

            if (idemState.action === "in_progress") {
                return res.status(409).json({
                    success: false,
                    code: "ANALYSIS_IN_PROGRESS",
                    error: "An analysis for this request is already in progress. Please wait a moment."
                });
            }

            idempotencyStarted = true;
        }

        const wantsStream = String(req.get("accept") || "").includes("application/x-ndjson") || req.query.stream === "1";
        let streamActive = false;
        const emitStage = (stage, label) => {
            if (!streamActive || res.writableEnded) return;
            try {
                res.write(`${JSON.stringify({ type: "stage", stage, label })}\n`);
            } catch (_err) {}
        };

        if (wantsStream) {
            res.status(200);
            res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache, no-transform");
            res.setHeader("X-Accel-Buffering", "no");
            streamActive = true;
            emitStage("uploading", validatedFiles.length ? `Uploaded and validated ${validatedFiles.length} attachment(s).` : "Validated client notes.");
        }

        try {
            const documents = [];
            const images = [];

            if (validatedFiles.length > 0) {
                emitStage("extracting", `Extracting content from ${validatedFiles.length} attachment(s)...`);
            }

            for (const { file, safeName, check } of validatedFiles) {
                if (check.kind === "document") {
                    const docResult = await processDocument(file.path, safeName, check.format);
                    if (Array.isArray(docResult.warnings) && docResult.warnings.length > 0) {
                        attachmentWarnings.push(...docResult.warnings);
                    }
                    documents.push(docResult);
                } else if (check.kind === "image") {
                    const imgResult = await processImage(file.path, safeName, check.mime);
                    if (Array.isArray(imgResult.warnings) && imgResult.warnings.length > 0) {
                        attachmentWarnings.push(...imgResult.warnings);
                    }
                    images.push(imgResult);
                }
            }

            const combinedConversation = buildConversationContext(existingMessages, conversation);
            const dedupeKey = crypto
                .createHash("sha256")
                .update(`${req.user.id}:${conversationId || "new"}:${conversation}:${attachmentNames.join(",")}`)
                .digest("hex");

            if (!idempotencyKey && inFlightRequests.has(dedupeKey)) {
                const conflictErr = new Error("An analysis for this exact request is already in progress. Please wait a moment.");
                conflictErr.statusCode = 409;
                conflictErr.code = "ANALYSIS_IN_PROGRESS";
                throw conflictErr;
            }

            let providerUsed;
            let primaryProvider;
            let usedFallback = false;
            let fallbackNotice = "";
            let analysis;
            const analysisPromise = analyzeRequirements({
                conversation: combinedConversation,
                documents,
                images
            }, {
                onProgress: emitStage,
                signal: requestAbort.signal
            });
            inFlightRequests.set(dedupeKey, analysisPromise);

            try {
                const result = await analysisPromise;
                providerUsed = result.providerUsed;
                primaryProvider = result.primaryProvider;
                usedFallback = Boolean(result.usedFallback);
                fallbackNotice = result.fallbackNotice || "";
                analysis = result.analysis;
            } finally {
                inFlightRequests.delete(dedupeKey);
            }

            if (conversationId) {
                let priorChecklist = null;
                for (let i = existingMessages.length - 1; i >= 0; i -= 1) {
                    const m = existingMessages[i];
                    if (m?.role !== "assistant") continue;
                    try {
                        const parsedMsg = typeof m.content === "string" ? JSON.parse(m.content) : m.content;
                        if (parsedMsg && Array.isArray(parsedMsg.checklist)) {
                            priorChecklist = parsedMsg.checklist;
                            break;
                        }
                    } catch (_err) {}
                }
                if (!priorChecklist) {
                    const prevSaved = await getLatestAnalysisByConversation({
                        accessToken: req.accessToken,
                        userId: req.user.id,
                        conversationId
                    }).catch(() => null);
                    if (prevSaved?.analysis && Array.isArray(prevSaved.analysis.checklist)) {
                        priorChecklist = prevSaved.analysis.checklist;
                    }
                }
                if (Array.isArray(priorChecklist) && priorChecklist.length > 0) {
                    const mergedChecklist = mergeChecklistOnReanalysis(priorChecklist, analysis.checklist);
                    analysis = {
                        ...analysis,
                        checklist: mergedChecklist,
                        checklistProgress: calculateChecklistProgress(mergedChecklist)
                    };
                    analysis.report = buildCanonicalReport(analysis);
                }
            }

            const originalSnapshot = {
                projectTitle: analysis.projectTitle,
                brief: JSON.parse(JSON.stringify(analysis.brief || {})),
                confirmed: JSON.parse(JSON.stringify(analysis.confirmed || [])),
                unclear: [...(analysis.unclear || [])],
                missing: [...(analysis.missing || [])],
                questions: [...(analysis.questions || [])]
            };

            const persistedAnalysis = {
                ...analysis,
                originalSnapshot,
                providerUsed,
                primaryProvider,
                usedFallback,
                ...(fallbackNotice ? { fallbackNotice } : {})
            };

            emitStage("saving", "Saving project brief and conversation history...");

            let analysisId;
            let savedConversation = null;

            if (db.getDatabaseMode() === "supabase") {
                const txResult = await saveAnalysisWithChatExchange({
                    accessToken: req.accessToken,
                    userId: req.user.id,
                    conversationId,
                    conversation,
                    attachmentNames,
                    analysis: persistedAnalysis,
                    providerUsed,
                    primaryProvider,
                    usedFallback,
                    fallbackNotice
                });
                analysisId = txResult.analysisId;
                savedConversation = txResult.conversation;
            } else {
                analysisId = await saveAnalysis({
                    accessToken: req.accessToken,
                    userId: req.user.id,
                    conversationId,
                    conversation,
                    attachmentNames,
                    analysis: persistedAnalysis,
                    providerUsed
                });

                if (req.accessToken || req.user?.id) {
                    try {
                        const chatResult = await chatService.saveChatExchange({
                            accessToken: req.accessToken,
                            userId: req.user.id,
                            conversationId,
                            titleSeed: analysis.projectTitle || conversation,
                            attachmentNames,
                            analysisId,
                            userMessageText: conversation,
                            assistantPayload: {
                                analysisId,
                                providerUsed,
                                primaryProvider,
                                usedFallback,
                                fallbackNotice,
                                originalSnapshot,
                                ...analysis
                            }
                        });
                        savedConversation = chatResult.conversation;
                        if (savedConversation && savedConversation.id && savedConversation.id !== conversationId) {
                            await linkAnalysisToConversation({
                                accessToken: req.accessToken,
                                userId: req.user.id,
                                analysisId,
                                conversationId: savedConversation.id
                            }).catch((linkErr) => {
                                logger.warn("[analysis] Failed to link analysis to conversation", linkErr.message);
                            });
                        }
                    } catch (chatErr) {
                        logger.error("[analysis] Failed to save chat history", chatErr.message);
                        throw chatErr;
                    }
                }
            }

            const responsePayload = {
                success: true,
                ...(req.requestId ? { requestId: req.requestId } : {}),
                analysisId,
                providerUsed,
                primaryProvider,
                usedFallback,
                ...(fallbackNotice ? { fallbackNotice } : {}),
                ...(attachmentWarnings.length ? { attachmentWarnings } : {}),
                conversationId: savedConversation ? savedConversation.id : conversationId,
                conversationTitle: savedConversation ? savedConversation.title : null,
                originalSnapshot,
                ...analysis
            };

            if (req.telemetry) {
                req.telemetry.outcome = "success";
                req.telemetry.provider = providerUsed;
                req.telemetry.usedFallback = usedFallback;
            }

            if (idempotencyStarted) {
                await idempotencyService.completeRequest({
                    accessToken: req.accessToken,
                    userId: req.user.id,
                    idempotencyKey,
                    responsePayload
                }).catch((idemErr) => {
                    logger.warn("[analysis] Failed to store idempotency completion", idemErr.message);
                });
            }

            if (streamActive) {
                res.write(`${JSON.stringify({ type: "result", data: responsePayload })}\n`);
                return res.end();
            }

            return res.json(responsePayload);
        } catch (err) {
            if (idempotencyStarted) {
                await idempotencyService.abortRequest({
                    accessToken: req.accessToken,
                    userId: req.user.id,
                    idempotencyKey
                }).catch(() => {});
            }
            if (req.telemetry && err?.code) {
                req.telemetry.errorCode = String(err.code);
            }
            if (streamActive) {
                const status = err?.statusCode || 500;
                const safeMsg = logger.redactString(
                    status >= 500 && !err?.statusCode
                        ? "An internal server error occurred while analysing requirements. Please try again."
                        : (err?.message || "Analysis failed.")
                );
                if (!res.writableEnded) {
                    res.write(`${JSON.stringify({ type: "error", status, ...(req.requestId ? { requestId: req.requestId } : {}), ...(err?.code ? { code: String(err.code) } : {}), error: safeMsg })}\n`);
                    return res.end();
                }
                return undefined;
            }
            throw err;
        }
    } catch (err) {
        next(err);
    } finally {
        req.off?.("aborted", abortListener);
        res.off?.("close", abortListener);
        cleanupUploadedFiles(files);
    }
}

module.exports = {
    analyse
};
