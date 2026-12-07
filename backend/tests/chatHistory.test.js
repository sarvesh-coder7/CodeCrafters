const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-chat-history.db");

const db = require("../src/config/database");
const app = require("../src/app");
const chatService = require("../src/services/chatService");
const { supabase } = require("../src/config/supabase");

let server;
let baseUrl;

// Stub chatService & supabase.auth.getUser for deterministic unit/HTTP tests
const mockStore = {
    conversations: new Map(),
    messages: []
};

const origGetUser = supabase.auth.getUser;
const origList = chatService.listConversations;
const origCreate = chatService.createConversation;
const origGetWithMsgs = chatService.getConversationWithMessages;
const origRename = chatService.renameConversation;
const origDelete = chatService.deleteConversation;
const origSaveExchange = chatService.saveChatExchange;

test.before(async () => {
    supabase.auth.getUser = async (token) => {
        if (token === "tok-u1") {
            return { data: { user: { id: "user-1", email: "u1@example.com", user_metadata: { full_name: "User One" } } }, error: null };
        }
        if (token === "tok-u2") {
            return { data: { user: { id: "user-2", email: "u2@example.com", user_metadata: { full_name: "User Two" } } }, error: null };
        }
        return { data: { user: null }, error: { message: "Invalid token" } };
    };

    const userIdFromToken = (t) => (t === "tok-u1" ? "user-1" : "user-2");

    chatService.listConversations = async ({ accessToken }) => {
        const uid = userIdFromToken(accessToken);
        return Array.from(mockStore.conversations.values())
            .filter((c) => c.user_id === uid)
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    };

    chatService.createConversation = async ({ accessToken, userId, title }) => {
        const id = "11111111-1111-4111-8111-" + String(mockStore.conversations.size + 1).padStart(12, "0");
        const now = new Date().toISOString();
        const conv = { id, user_id: userId || userIdFromToken(accessToken), title, created_at: now, updated_at: now };
        mockStore.conversations.set(id, conv);
        return conv;
    };

    chatService.getConversationWithMessages = async ({ accessToken, conversationId }) => {
        const uid = userIdFromToken(accessToken);
        const conv = mockStore.conversations.get(conversationId);
        if (!conv || conv.user_id !== uid) return null;
        const msgs = mockStore.messages
            .filter((m) => m.conversation_id === conversationId)
            .sort((a, b) => a.created_at.localeCompare(b.created_at));
        return { conversation: conv, messages: msgs };
    };

    chatService.renameConversation = async ({ accessToken, conversationId, title }) => {
        const uid = userIdFromToken(accessToken);
        const conv = mockStore.conversations.get(conversationId);
        if (!conv || conv.user_id !== uid) return null;
        conv.title = title;
        conv.updated_at = new Date().toISOString();
        return conv;
    };

    chatService.deleteConversation = async ({ accessToken, conversationId }) => {
        const uid = userIdFromToken(accessToken);
        const conv = mockStore.conversations.get(conversationId);
        if (!conv || conv.user_id !== uid) return false;
        mockStore.conversations.delete(conversationId);
        mockStore.messages = mockStore.messages.filter((m) => m.conversation_id !== conversationId);
        return true;
    };

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://localhost:${server.address().port}`;
});

test.after(async () => {
    supabase.auth.getUser = origGetUser;
    chatService.listConversations = origList;
    chatService.createConversation = origCreate;
    chatService.getConversationWithMessages = origGetWithMsgs;
    chatService.renameConversation = origRename;
    chatService.deleteConversation = origDelete;
    chatService.saveChatExchange = origSaveExchange;

    await new Promise((resolve) => server.close(resolve));
    try { db.close(); } catch (_err) {}
    for (const suffix of ["", "-shm", "-wal"]) {
        const file = `${process.env.DATABASE_URL}${suffix}`;
        if (fs.existsSync(file)) {
            try { fs.unlinkSync(file); } catch (_err) {}
        }
    }
});

test("generateConversationTitle creates short readable titles and handles empty text", () => {
    const title = chatService.generateConversationTitle("Build an e-commerce clothing website with admin panel and payments");
    assert.equal(title, "Build an e-commerce clothing website with admin");
    const fileTitle = chatService.generateConversationTitle("", ["spec.pdf", "mockup.png"]);
    assert.equal(fileTitle, "Files: spec.pdf, mockup.png");
});

test("Unauthenticated chat routes return 401", async () => {
    for (const [method, url] of [
        ["GET", "/api/chats"],
        ["POST", "/api/chats"],
        ["GET", "/api/chats/11111111-1111-4111-8111-000000000001"],
        ["PATCH", "/api/chats/11111111-1111-4111-8111-000000000001"],
        ["DELETE", "/api/chats/11111111-1111-4111-8111-000000000001"]
    ]) {
        const res = await fetch(`${baseUrl}${url}`, { method });
        assert.equal(res.status, 401);
    }
});

test("Chat CRUD, invalid UUID rejection, cross-user isolation, and cascade delete", async () => {
    // 1. Invalid UUID rejected with 400
    const badId = await fetch(`${baseUrl}/api/chats/not-a-uuid`, {
        headers: { Authorization: "Bearer tok-u1" }
    });
    assert.equal(badId.status, 400);

    // 2. Create conversation as User 1
    const createRes = await fetch(`${baseUrl}/api/chats`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-u1", "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Hotel Booking Brief" })
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).conversation;

    // Seed chronological messages
    mockStore.messages.push(
        { id: "m1", conversation_id: created.id, role: "user", content: "Hotel site requirements", created_at: "2026-12-07T01:00:00Z" },
        { id: "m2", conversation_id: created.id, role: "assistant", content: JSON.stringify({ projectTitle: "Hotel Site" }), created_at: "2026-12-07T01:00:01Z" }
    );

    // 3. List returns User 1 conversation
    const listU1 = await fetch(`${baseUrl}/api/chats`, { headers: { Authorization: "Bearer tok-u1" } });
    assert.equal(listU1.status, 200);
    assert.equal((await listU1.json()).conversations.length, 1);

    // 4. User 2 cannot read, rename, or delete User 1's conversation
    const u2Get = await fetch(`${baseUrl}/api/chats/${created.id}`, { headers: { Authorization: "Bearer tok-u2" } });
    assert.equal(u2Get.status, 404);
    const u2Rename = await fetch(`${baseUrl}/api/chats/${created.id}`, {
        method: "PATCH",
        headers: { Authorization: "Bearer tok-u2", "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Hijacked" })
    });
    assert.equal(u2Rename.status, 404);
    const u2Del = await fetch(`${baseUrl}/api/chats/${created.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer tok-u2" }
    });
    assert.equal(u2Del.status, 404);

    // 5. User 1 retrieves messages in chronological order
    const u1Get = await fetch(`${baseUrl}/api/chats/${created.id}`, { headers: { Authorization: "Bearer tok-u1" } });
    assert.equal(u1Get.status, 200);
    const u1Data = await u1Get.json();
    assert.equal(u1Data.messages.length, 2);
    assert.equal(u1Data.messages[0].role, "user");
    assert.equal(u1Data.messages[1].role, "assistant");

    // 6. User 1 renames conversation
    const u1Rename = await fetch(`${baseUrl}/api/chats/${created.id}`, {
        method: "PATCH",
        headers: { Authorization: "Bearer tok-u1", "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Royal Heritage Residency" })
    });
    assert.equal(u1Rename.status, 200);
    assert.equal((await u1Rename.json()).conversation.title, "Royal Heritage Residency");

    // 7. User 1 deletes conversation and messages cascade
    const u1Del = await fetch(`${baseUrl}/api/chats/${created.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer tok-u1" }
    });
    assert.equal(u1Del.status, 200);
    assert.equal(mockStore.messages.length, 0);
});
