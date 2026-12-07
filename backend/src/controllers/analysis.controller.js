const crypto = require("crypto");
const { z } = require("zod");
const env = require("../config/env");
const { cleanupUploadedFiles } = require("../middleware/upload.middleware");
const { validateUploadedFile } = require("../utils/fileValidation");
const { processDocument } = require("../services/documentProcessor");
const { processImage } = require("../services/imageProcessor");
const { analyzeRequirements } = require("../services/requirementAnalyzer");
const { saveAnalysis } = require("../services/developerBriefService");
const chatService = require("../services/chatService");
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
            if (req.accessToken) {
                const existing = await chatService.getConversationWithMessages({
                    accessToken: req.accessToken,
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

        const documents = [];
        const images = [];
        const attachmentNames = [];

        for (const file of files) {
            const check = validateUploadedFile(file.path, file.mimetype, file.originalname);
            if (!check.valid) {
                return res.status(400).json({
                    success: false,
                    error: `Rejected file "${file.originalname}": ${check.reason}`
                });
            }

            attachmentNames.push(file.originalname);

            if (check.kind === "document") {
                const docResult = await processDocument(file.path, file.originalname, check.format);
                documents.push(docResult);
            } else if (check.kind === "image") {
                const imgResult = await processImage(file.path, file.originalname, check.mime);
                images.push(imgResult);
            }
        }

        const combinedConversation = buildConversationContext(existingMessages, conversation);
        const dedupeKey = crypto
            .createHash("sha256")
            .update(`${req.user.id}:${conversationId || "new"}:${conversation}:${attachmentNames.join(",")}`)
            .digest("hex");

        if (inFlightRequests.has(dedupeKey)) {
            return res.status(409).json({
                success: false,
                error: "An analysis for this exact request is already in progress. Please wait a moment."
            });
        }

        let providerUsed;
        let analysis;
        const analysisPromise = analyzeRequirements({
            conversation: combinedConversation,
            documents,
            images
        });
        inFlightRequests.set(dedupeKey, analysisPromise);

        try {
            const result = await analysisPromise;
            providerUsed = result.providerUsed;
            analysis = result.analysis;
        } finally {
            inFlightRequests.delete(dedupeKey);
        }

        const analysisId = saveAnalysis({
            userId: req.user.id,
            conversation,
            attachmentNames,
            analysis,
            providerUsed
        });

        let savedConversation = null;
        if (req.accessToken) {
            try {
                const chatResult = await chatService.saveChatExchange({
                    accessToken: req.accessToken,
                    userId: req.user.id,
                    conversationId,
                    titleSeed: analysis.projectTitle || conversation,
                    attachmentNames,
                    userMessageText: conversation,
                    assistantPayload: {
                        analysisId,
                        providerUsed,
                        ...analysis
                    }
                });
                savedConversation = chatResult.conversation;
            } catch (chatErr) {
                logger.error("[analysis] Failed to save chat history to Supabase", chatErr.message);
                throw chatErr;
            }
        }

        return res.json({
            success: true,
            analysisId,
            providerUsed,
            conversationId: savedConversation ? savedConversation.id : conversationId,
            conversationTitle: savedConversation ? savedConversation.title : null,
            ...analysis
        });
    } catch (err) {
        next(err);
    } finally {
        cleanupUploadedFiles(files);
    }
}

module.exports = {
    analyse
};
