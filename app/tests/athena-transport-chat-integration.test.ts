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

describe("project-photo attachment reconcile (Dec 25 gap closure)", () => {
  const PROJECT = "22222222-2222-4222-8222-222222222222";
  const FILE = "33333333-3333-4333-8333-333333333333";
  const attachment = {
    kind: "project_photo" as const,
    bucket: "project-files" as const,
    projectId: PROJECT,
    fileId: FILE,
    path: `${PROJECT}/44444444-4444-4444-8444-444444444444-deck.jpg`,
    contentType: "image/jpeg" as const,
    sizeBytes: 123_456,
  };

  test("stored-photo chat turn persists the reconciled attachment reference", async () => {
    const store = createInMemoryConversationStore();
    const conversation = await createConversation(store, actor, {});
    await persistChatTurns(store, actor, conversation.id, {
      userText: "what siding is this?",
      athenaText: "looks like lap siding",
      channel: "photo",
      attachment,
      clientTurnId: "photo-1",
    });
    const turns = await store.listTurns(actor, conversation.id, 10);
    expect(turns[0]?.channel).toBe("photo");
    expect(turns[0]?.attachment).toEqual(attachment);
    expect(turns[1]?.attachment).toBeNull();
  });

  test("forged project-photo references are rejected at turn write", async () => {
    const store = createInMemoryConversationStore();
    const conversation = await createConversation(store, actor, {});
    for (const forged of [
      { ...attachment, path: "https://example.com/deck.jpg" },
      { ...attachment, path: `${ORG}/44444444-4444-4444-8444-444444444444-deck.jpg` },
      { ...attachment, path: `${PROJECT}/../secret.jpg` },
      { ...attachment, sizeBytes: 5 * 1024 * 1024 },
    ]) {
      await expect(
        appendTurn(store, actor, conversation.id, {
          role: "user", channel: "photo", text: "look", attachment: forged,
        }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/^photo_/) });
    }
  });
});
