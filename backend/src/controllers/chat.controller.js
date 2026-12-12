const { z } = require("zod");
const chatService = require("../services/chatService");
const { sendSuccess, sendError } = require("../utils/response");

const uuidSchema = z.string().trim().uuid("Invalid conversation ID.");

const createChatSchema = z.object({
    title: z.string().trim().min(1).max(120).optional().default("New Chat")
});

const renameChatSchema = z.object({
    title: z.string().trim().min(1, "Title cannot be empty.").max(120)
});

async function listChats(req, res, next) {
    try {
        const conversations = await chatService.listConversations({
            accessToken: req.accessToken,
            userId: req.user.id
        });
        return sendSuccess(res, {
            message: "Conversations retrieved.",
            data: { conversations },
            extra: { conversations }
        });
    } catch (err) {
        next(err);
    }
}

async function createChat(req, res, next) {
    try {
        const parsed = createChatSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return sendError(res, {
                status: 400,
                message: parsed.error.errors[0].message,
                code: "VALIDATION_ERROR"
            });
        }

        const conversation = await chatService.createConversation({
            accessToken: req.accessToken,
            userId: req.user.id,
            title: parsed.data.title
        });

        return sendSuccess(res, {
            status: 201,
            message: "Conversation created.",
            data: { conversation },
            extra: { conversation }
        });
    } catch (err) {
        next(err);
    }
}

async function getChat(req, res, next) {
    try {
        const idParsed = uuidSchema.safeParse(req.params.id);
        if (!idParsed.success) {
            return sendError(res, {
                status: 400,
                message: "Invalid conversation ID.",
                code: "VALIDATION_ERROR"
            });
        }

        const result = await chatService.getConversationWithMessages({
            accessToken: req.accessToken,
            userId: req.user.id,
            conversationId: idParsed.data
        });

        if (!result) {
            return sendError(res, {
                status: 404,
                message: "Conversation not found.",
                code: "NOT_FOUND"
            });
        }

        return sendSuccess(res, {
            message: "Conversation retrieved.",
            data: result,
            extra: result
        });
    } catch (err) {
        next(err);
    }
}

async function renameChat(req, res, next) {
    try {
        const idParsed = uuidSchema.safeParse(req.params.id);
        if (!idParsed.success) {
            return sendError(res, {
                status: 400,
                message: "Invalid conversation ID.",
                code: "VALIDATION_ERROR"
            });
        }

        const bodyParsed = renameChatSchema.safeParse(req.body || {});
        if (!bodyParsed.success) {
            return sendError(res, {
                status: 400,
                message: bodyParsed.error.errors[0].message,
                code: "VALIDATION_ERROR"
            });
        }

        const updated = await chatService.renameConversation({
            accessToken: req.accessToken,
            userId: req.user.id,
            conversationId: idParsed.data,
            title: bodyParsed.data.title
        });

        if (!updated) {
            return sendError(res, {
                status: 404,
                message: "Conversation not found.",
                code: "NOT_FOUND"
            });
        }

        return sendSuccess(res, {
            message: "Conversation renamed.",
            data: { conversation: updated },
            extra: { conversation: updated }
        });
    } catch (err) {
        next(err);
    }
}

async function deleteChat(req, res, next) {
    try {
        const idParsed = uuidSchema.safeParse(req.params.id);
        if (!idParsed.success) {
            return sendError(res, {
                status: 400,
                message: "Invalid conversation ID.",
                code: "VALIDATION_ERROR"
            });
        }

        const deleted = await chatService.deleteConversation({
            accessToken: req.accessToken,
            userId: req.user.id,
            conversationId: idParsed.data
        });

        if (!deleted) {
            return sendError(res, {
                status: 404,
                message: "Conversation not found.",
                code: "NOT_FOUND"
            });
        }

        return sendSuccess(res, {
            message: "Conversation deleted."
        });
    } catch (err) {
        next(err);
    }
}

module.exports = {
    listChats,
    createChat,
    getChat,
    renameChat,
    deleteChat
};
