import {
  AthenaTransportError,
  appendTurn,
  archiveConversation,
  buildContextWindow,
  createConversation,
  createInMemoryConversationStore,
  deleteConversation,
  getConversationTurns,
  isAthenaConversationsEnabled,
  isAthenaPhotoIntakeEnabled,
  listConversations,
  normalizeDictation,
  resolveStoredPhotoForIntake,
  validateStoredPhotoRef,
} from "../modules/athena-transport/service";
import type { AthenaTransportActor } from "../modules/athena-transport/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const actor: AthenaTransportActor = { orgId: ORG, userId: "user-a" };
const sameOrgOtherUser: AthenaTransportActor = { orgId: ORG, userId: "user-b" };
const foreign: AthenaTransportActor = { orgId: OTHER_ORG, userId: "user-a" };
const NOW = new Date("2026-12-24T00:00:00Z");

function jpegBytes(extra = 16): Uint8Array {
  const bytes = new Uint8Array(4 + extra);
  bytes.set([0xff, 0xd8, 0xff], 0);
  bytes[bytes.length - 2] = 0xff;
  bytes[bytes.length - 1] = 0xd9;
  return bytes;
}

describe("athena transport flags", () => {
  test("photo intake and conversations ship dark", () => {
    expect(isAthenaPhotoIntakeEnabled({})).toBe(false);
    expect(isAthenaConversationsEnabled({})).toBe(false);
    expect(isAthenaPhotoIntakeEnabled({ ATHENA_PHOTO_INTAKE_ENABLED: "true" })).toBe(true);
    expect(isAthenaConversationsEnabled({ ATHENA_CONVERSATIONS_ENABLED: "TRUE" })).toBe(false);
  });
});

describe("stored-photo intake transport (#870: reference only, never a URL)", () => {
  const valid = {
    bucket: "project-files",
    path: `${ORG}/jobsite/photo-1.jpg`,
    contentType: "image/jpeg",
    sizeBytes: 1024,
  };

  test("accepts an org-scoped stored reference", () => {
    expect(validateStoredPhotoRef(actor, valid)).toEqual(valid);
  });

  test.each([
    ["https URL", { ...valid, path: "https://example.com/photo.jpg" }],
    ["protocol-relative URL", { ...valid, path: "//example.com/photo.jpg" }],
    ["data URL", { ...valid, path: "data:image/jpeg;base64,AAAA" }],
    ["traversal", { ...valid, path: `${ORG}/../${OTHER_ORG}/photo.jpg` }],
    ["foreign org prefix", { ...valid, path: `${OTHER_ORG}/jobsite/photo.jpg` }],
    ["wrong bucket", { ...valid, bucket: "public" }],
    ["type/extension mismatch", { ...valid, contentType: "image/png" }],
    ["oversize", { ...valid, sizeBytes: 5 * 1024 * 1024 }],
    ["svg", { ...valid, path: `${ORG}/logo.svg`, contentType: "image/svg+xml" }],
  ])("rejects %s", (_label, input) => {
    expect(() => validateStoredPhotoRef(actor, input)).toThrow(AthenaTransportError);
  });

  test("resolves stored JPEG bytes into extraction input via the reader", async () => {
    const bytes = jpegBytes();
    const input = await resolveStoredPhotoForIntake(actor, { ...valid, sizeBytes: bytes.length }, {
      read: async (ref) => {
        expect(ref).toEqual({ bucket: "project-files", path: valid.path });
        return bytes;
      },
    });
    expect(input.source).toBe("jobsite_photo");
    expect(input.mimeType).toBe("image/jpeg");
    expect(Buffer.from(input.photoBase64, "base64")).toEqual(Buffer.from(bytes));
  });

  test("missing object, non-JPEG bytes, and PNG intake fail closed", async () => {
    await expect(
      resolveStoredPhotoForIntake(actor, valid, { read: async () => null }),
    ).rejects.toMatchObject({ code: "photo_not_found" });
    await expect(
      resolveStoredPhotoForIntake(actor, valid, { read: async () => new Uint8Array([1, 2, 3, 4]) }),
    ).rejects.toMatchObject({ code: "photo_bytes_invalid" });
    await expect(
      resolveStoredPhotoForIntake(
        actor,
        { bucket: "project-files", path: `${ORG}/note.png`, contentType: "image/png", sizeBytes: 10 },
        { read: async () => jpegBytes() },
      ),
    ).rejects.toMatchObject({ code: "photo_intake_jpeg_only" });
  });
});

describe("voice dictation transport shape", () => {
  test("final transcript normalizes with provenance and no audio", () => {
    const transport = normalizeDictation(
      { transcript: "  Add  two squares of shingles ", source: "native_ios", locale: "en-US", confidence: 0.92, isFinal: true },
      "ios",
    );
    expect(transport.message).toBe("Add two squares of shingles");
    expect(transport.interaction).toEqual({ channel: "voice", platform: "ios" });
    expect(transport.provenance).toEqual({
      source: "native_ios",
      locale: "en-US",
      confidence: 0.92,
      audioStored: false,
    });
  });

  test("interim, empty, and bad-confidence dictation never transports", () => {
    expect(() =>
      normalizeDictation(
        { transcript: "partial", source: "web_speech", locale: "en-US", isFinal: false as never },
        "web",
      ),
    ).toThrow(AthenaTransportError);
    expect(() =>
      normalizeDictation({ transcript: "   ", source: "keyboard_mic", locale: "en-US", isFinal: true }, "ios"),
    ).toThrow(AthenaTransportError);
    expect(() =>
      normalizeDictation(
        { transcript: "hi", source: "web_speech", locale: "en-US", confidence: 2, isFinal: true },
        "web",
      ),
    ).toThrow(AthenaTransportError);
  });
});

describe("durable multi-turn conversation lifecycle", () => {
  test("create → append → read back, title derived, retention 90 days", async () => {
    const store = createInMemoryConversationStore();
    const conversation = await createConversation(store, actor, {}, NOW);
    expect(conversation.retentionExpiresAt).toBe("2027-03-24T00:00:00.000Z");

    const first = await appendTurn(store, actor, conversation.id, {
      role: "user",
      channel: "voice",
      text: "How many squares for the Mulberry roof?",
      dictation: { source: "native_ios", locale: "en-US", confidence: null, audioStored: false },
      clientTurnId: "turn-1",
    }, NOW);
    expect(first.conversation.title).toBe("How many squares for the Mulberry roof?");
    expect(first.conversation.turnCount).toBe(1);

    // Retry with the same clientTurnId dedupes instead of double-appending.
    const retry = await appendTurn(store, actor, conversation.id, {
      role: "user",
      channel: "voice",
      text: "How many squares for the Mulberry roof?",
      clientTurnId: "turn-1",
    }, NOW);
    expect(retry.deduplicated).toBe(true);
    expect(retry.turn.id).toBe(first.turn.id);

    await appendTurn(store, actor, conversation.id, {
      role: "athena",
      channel: "text",
      text: "I need the roof dimensions first.",
    }, NOW);
    const { turns } = await getConversationTurns(store, actor, conversation.id);
    expect(turns.map((t) => t.role)).toEqual(["user", "athena"]);
    expect((await listConversations(store, actor)).map((c) => c.id)).toEqual([conversation.id]);
  });

  test("same-org other user and foreign org cannot read, append, or delete", async () => {
    const store = createInMemoryConversationStore();
    const conversation = await createConversation(store, actor, {}, NOW);
    await appendTurn(store, actor, conversation.id, { role: "user", channel: "text", text: "private" }, NOW);

    for (const intruder of [sameOrgOtherUser, foreign]) {
      await expect(getConversationTurns(store, intruder, conversation.id)).rejects.toMatchObject({
        code: "conversation_not_found",
      });
      await expect(
        appendTurn(store, intruder, conversation.id, { role: "user", channel: "text", text: "inject" }, NOW),
      ).rejects.toMatchObject({ code: "conversation_not_found" });
      await expect(deleteConversation(store, intruder, conversation.id)).rejects.toMatchObject({
        code: "conversation_not_found",
      });
      expect(await listConversations(store, intruder)).toEqual([]);
    }
  });

  test("archived conversations refuse appends; delete is hard (S048)", async () => {
    const store = createInMemoryConversationStore();
    const conversation = await createConversation(store, actor, {}, NOW);
    await archiveConversation(store, actor, conversation.id, NOW);
    await expect(
      appendTurn(store, actor, conversation.id, { role: "user", channel: "text", text: "more" }, NOW),
    ).rejects.toMatchObject({ code: "conversation_archived" });

    await deleteConversation(store, actor, conversation.id);
    await expect(getConversationTurns(store, actor, conversation.id)).rejects.toMatchObject({
      code: "conversation_not_found",
    });
  });

  test("retention purge deletes only expired conversations", async () => {
    const store = createInMemoryConversationStore();
    const stale = await createConversation(store, actor, {}, new Date("2026-09-01T00:00:00Z"));
    const fresh = await createConversation(store, actor, {}, NOW);
    expect(await store.purgeExpired(NOW)).toBe(1);
    expect((await listConversations(store, actor)).map((c) => c.id)).toEqual([fresh.id]);
    expect(stale.id).not.toBe(fresh.id);
  });

  test("turn attachments re-validate: URL or foreign ref cannot persist", async () => {
    const store = createInMemoryConversationStore();
    const conversation = await createConversation(store, actor, {}, NOW);
    await expect(
      appendTurn(store, actor, conversation.id, {
        role: "user",
        channel: "photo",
        text: "see photo",
        attachment: {
          bucket: "project-files",
          path: `${OTHER_ORG}/photo.jpg`,
          contentType: "image/jpeg",
          sizeBytes: 10,
        },
      }, NOW),
    ).rejects.toMatchObject({ code: "photo_path_foreign_org" });
  });

  test("context window keeps newest turns under caps and reports truncation", async () => {
    const store = createInMemoryConversationStore();
    const conversation = await createConversation(store, actor, {}, NOW);
    for (let i = 0; i < 30; i += 1) {
      await appendTurn(store, actor, conversation.id, {
        role: i % 2 === 0 ? "user" : "athena",
        channel: "text",
        text: `turn ${i} ${"x".repeat(100)}`,
      }, NOW);
    }
    const { turns } = await getConversationTurns(store, actor, conversation.id, 100);
    const window = buildContextWindow(turns);
    expect(window.truncated).toBe(true);
    expect(window.turns.length).toBeLessThanOrEqual(20);
    expect(window.turns[window.turns.length - 1].text).toContain("turn 29");
    const totalChars = window.turns.reduce((sum, t) => sum + t.text.length, 0);
    expect(totalChars).toBeLessThanOrEqual(12_000);
  });
});
