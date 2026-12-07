const { createUserClient } = require("../config/supabase");

function generateConversationTitle(text, attachmentNames = []) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (clean) {
        const words = clean.split(" ").slice(0, 7).join(" ");
        return words.length > 55 ? `${words.slice(0, 52).trim()}...` : words;
    }
    if (Array.isArray(attachmentNames) && attachmentNames.length > 0) {
        const label = `Files: ${attachmentNames.join(", ")}`;
        return label.length > 55 ? `${label.slice(0, 52).trim()}...` : label;
    }
    return "New Chat";
}

async function listConversations({ accessToken }) {
    const client = createUserClient(accessToken);
    const { data, error } = await client
        .from("chat_conversations")
        .select("id, title, created_at, updated_at")
        .order("updated_at", { ascending: false });

    if (error) {
        const err = new Error(`Failed to load conversations: ${error.message}`);
        err.statusCode = 500;
        throw err;
    }

    return data || [];
}

async function createConversation({ accessToken, userId, title = "New Chat" }) {
    const client = createUserClient(accessToken);
    const cleanTitle = String(title || "New Chat").trim().slice(0, 120) || "New Chat";

    const { data, error } = await client
        .from("chat_conversations")
        .insert({
            user_id: userId,
            title: cleanTitle
        })
        .select("id, title, created_at, updated_at")
        .single();

    if (error || !data) {
        const err = new Error(`Failed to create conversation: ${error?.message || "Unknown error"}`);
        err.statusCode = 500;
        throw err;
    }

    return data;
}

async function getConversationWithMessages({ accessToken, conversationId }) {
    const client = createUserClient(accessToken);

    const { data: conversation, error: convError } = await client
        .from("chat_conversations")
        .select("id, title, created_at, updated_at")
        .eq("id", conversationId)
        .maybeSingle();

    if (convError) {
        const err = new Error(`Failed to load conversation: ${convError.message}`);
        err.statusCode = 500;
        throw err;
    }

    if (!conversation) {
        return null;
    }

    const { data: messages, error: msgError } = await client
        .from("chat_messages")
        .select("id, conversation_id, role, content, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });

    if (msgError) {
        const err = new Error(`Failed to load messages: ${msgError.message}`);
        err.statusCode = 500;
        throw err;
    }

    return {
        conversation,
        messages: messages || []
    };
}

async function renameConversation({ accessToken, conversationId, title }) {
    const client = createUserClient(accessToken);
    const cleanTitle = String(title || "").trim().slice(0, 120);
    if (!cleanTitle) {
        const err = new Error("Conversation title cannot be empty.");
        err.statusCode = 400;
        throw err;
    }

    const { data, error } = await client
        .from("chat_conversations")
        .update({
            title: cleanTitle,
            updated_at: new Date().toISOString()
        })
        .eq("id", conversationId)
        .select("id, title, created_at, updated_at")
        .maybeSingle();

    if (error) {
        const err = new Error(`Failed to rename conversation: ${error.message}`);
        err.statusCode = 500;
        throw err;
    }

    return data || null;
}

async function deleteConversation({ accessToken, conversationId }) {
    const client = createUserClient(accessToken);
    const { data, error } = await client
        .from("chat_conversations")
        .delete()
        .eq("id", conversationId)
        .select("id");

    if (error) {
        const err = new Error(`Failed to delete conversation: ${error.message}`);
        err.statusCode = 500;
        throw err;
    }

    return Array.isArray(data) && data.length > 0;
}

async function saveChatExchange({
    accessToken,
    userId,
    conversationId = null,
    titleSeed = "",
    attachmentNames = [],
    userMessageText,
    assistantPayload
}) {
    const client = createUserClient(accessToken);
    let activeConversation = null;

    if (conversationId) {
        const existing = await getConversationWithMessages({ accessToken, conversationId });
        if (!existing) {
            const err = new Error("Conversation not found or access denied.");
            err.statusCode = 404;
            throw err;
        }
        activeConversation = existing.conversation;
    } else {
        const title = generateConversationTitle(titleSeed || userMessageText, attachmentNames);
        activeConversation = await createConversation({ accessToken, userId, title });
    }

    const userDisplayContent = userMessageText || (attachmentNames.length ? `Uploaded files: ${attachmentNames.join(", ")}` : "Project requirements");
    const serializedAssistant = typeof assistantPayload === "string"
        ? assistantPayload
        : JSON.stringify(assistantPayload);

    const now = new Date().toISOString();
    const userTime = now;
    const assistantTime = new Date(Date.now() + 1).toISOString();

    const { data: insertedMessages, error: msgError } = await client
        .from("chat_messages")
        .insert([
            {
                conversation_id: activeConversation.id,
                user_id: userId,
                role: "user",
                content: userDisplayContent,
                created_at: userTime
            },
            {
                conversation_id: activeConversation.id,
                user_id: userId,
                role: "assistant",
                content: serializedAssistant,
                created_at: assistantTime
            }
        ])
        .select("id, conversation_id, role, content, created_at");

    if (msgError) {
        const err = new Error(`Failed to save chat messages: ${msgError.message}`);
        err.statusCode = 500;
        throw err;
    }

    const { data: updatedConv, error: updError } = await client
        .from("chat_conversations")
        .update({ updated_at: assistantTime })
        .eq("id", activeConversation.id)
        .select("id, title, created_at, updated_at")
        .single();

    if (updError) {
        const err = new Error(`Failed to update conversation timestamp: ${updError.message}`);
        err.statusCode = 500;
        throw err;
    }

    return {
        conversation: updatedConv || activeConversation,
        messages: insertedMessages || []
    };
}

module.exports = {
    generateConversationTitle,
    listConversations,
    createConversation,
    getConversationWithMessages,
    renameConversation,
    deleteConversation,
    saveChatExchange
};
