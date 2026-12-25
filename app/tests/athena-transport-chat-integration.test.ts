import { athenaChatRequestSchema } from "../backend/controllers/athena.controller";
import { athenaStoredPhotoResolveSchema } from "../backend/controllers/athenaTransport.controller";
import { buildMinimalAthenaContext } from "../modules/athena-kernel/context";
import {
  persistChatTurns,
  prepareChatConversation,
  prepareChatDictation,
} from "../modules/athena-transport/chatIntegration";
import {
  appendTurn,
  createConversation,
  createInMemoryConversationStore,
} from "../modules/athena-transport/service";
import { createSupabaseStoredPhotoReader } from "../modules/athena-transport/storageReader";

const ORG = "11111111-1111-4111-8111-111111111111";
const actor = { orgId: ORG, userId: "user-a" };
const otherUser = { orgId: ORG, userId: "user-b" };

describe("chat conversation integration (dark slice)", () => {
  test("history is bounded, chronological, and owner-only", async () => {
    const store = createInMemoryConversationStore();
    const conversation = await createConversation(store, actor, {});
    await appendTurn(store, actor, conversation.id, { role: "user", channel: "text", text: "price the deck" });
    await appendTurn(store, actor, conversation.id, { role: "athena", channel: "text", text: "which deck?" });

    const prepared = await prepareChatConversation(store, actor, conversation.id);
    expect(prepared.history).toEqual([
      { role: "user", text: "price the deck" },
      { role: "athena", text: "which deck?" },
    ]);
    expect(prepared.historyTruncated).toBe(false);
    await expect(prepareChatConversation(store, otherUser, conversation.id)).rejects.toMatchObject({
      code: "conversation_not_found",
    });
  });

  test("persistChatTurns dedupes a replayed exchange on the client key", async () => {
    const store = createInMemoryConversationStore();
    const conversation = await createConversation(store, actor, {});
    const input = {
      userText: "hello",
      athenaText: "hi",
      channel: "voice" as const,
      dictation: { source: "web_speech" as const, locale: "en-US", confidence: 0.9, audioStored: false as const },
      clientTurnId: "key-1",
    };
    expect((await persistChatTurns(store, actor, conversation.id, input)).deduplicated).toBe(false);
    expect((await persistChatTurns(store, actor, conversation.id, input)).deduplicated).toBe(true);
    const prepared = await prepareChatConversation(store, actor, conversation.id);
    expect(prepared.history).toHaveLength(2);
  });

  test("dictation provenance must match the sent message", () => {
    const envelope = {
      transcript: "price the deck",
      source: "web_speech" as const,
      locale: "en-US",
      isFinal: true as const,
      platform: "web" as const,
    };
    expect(prepareChatDictation(envelope, "price  the deck")).toMatchObject({ audioStored: false });
    expect(() => prepareChatDictation(envelope, "delete the deck")).toThrow(
      expect.objectContaining({ code: "dictation_transcript_mismatch" }),
    );
  });

  test("kernel context carries bounded history only with a conversation id", () => {
    const base = {
      requestId: "r", traceId: "t", executionId: "e",
      actor: { userId: "u", orgId: ORG, role: "owner" as const, permissions: [] },
    };
    const withHistory = buildMinimalAthenaContext({
      ...base,
      request: {
        message: "and the stairs?",
        requestSource: "http",
        conversationId: conversationId(),
        conversationHistory: [{ role: "user", text: "price the deck" }],
        conversationHistoryTruncated: true,
      },
    });
    expect(withHistory.conversation?.history).toEqual([{ role: "user", text: "price the deck" }]);
    expect(withHistory.conversation?.historyTruncated).toBe(true);
    const without = buildMinimalAthenaContext({
      ...base,
      request: { message: "hi", requestSource: "http", conversationHistory: [{ role: "user", text: "x" }] },
    });
    expect(without.conversation).toBeUndefined();
  });
});

function conversationId(): string {
  return "22222222-2222-4222-8222-222222222222";
}

describe("chat request schema transport gates", () => {
  test("dictation requires voice channel; stored photo excludes inline photo", () => {
    const dictation = {
      transcript: "hi there", source: "web_speech", locale: "en-US", isFinal: true, platform: "web",
    };
    expect(athenaChatRequestSchema.safeParse({ message: "hi there", dictation }).success).toBe(false);
    expect(
      athenaChatRequestSchema.safeParse({
        message: "hi there", dictation, interaction: { channel: "voice", platform: "web" },
      }).success,
    ).toBe(true);
    const storedPhoto = { projectId: ORG, fileId: conversationId() };
    expect(athenaChatRequestSchema.safeParse({ message: "look", storedPhoto }).success).toBe(true);
    // A URL can never ride in as a stored photo (#870).
    expect(
      athenaChatRequestSchema.safeParse({
        message: "look", storedPhoto: { projectId: ORG, fileId: "https://example.com/x.jpg" },
      }).success,
    ).toBe(false);
  });

  test("stored-photo resolve schema is strict reference-only", () => {
    expect(
      athenaStoredPhotoResolveSchema.safeParse({
        bucket: "project-files", path: `${ORG}/a/b.jpg`, contentType: "image/jpeg", sizeBytes: 10,
      }).success,
    ).toBe(true);
    expect(
      athenaStoredPhotoResolveSchema.safeParse({
        bucket: "project-files", path: `${ORG}/a/b.jpg`, contentType: "image/jpeg", sizeBytes: 10,
        url: "https://example.com/b.jpg",
      }).success,
    ).toBe(false);
  });
});

describe("supabase stored-photo reader adapter", () => {
  test("foreign bucket returns null without a fetch; unconfigured returns null", async () => {
    let fetches = 0;
    const reader = createSupabaseStoredPhotoReader({}, (async () => {
      fetches += 1;
      return new Response(null, { status: 500 });
    }) as typeof fetch);
    await expect(reader.read({ bucket: "other", path: `${ORG}/a.jpg` })).resolves.toBeNull();
    await expect(reader.read({ bucket: "project-files", path: `${ORG}/a.jpg` })).resolves.toBeNull();
    expect(fetches).toBe(0);
  });
});
