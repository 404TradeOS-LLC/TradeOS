import { randomUUID } from "node:crypto";
import { isAthenaVoiceEnabled } from "../athena-mobile/policy";
import type {
  AthenaConversation,
  AthenaConversationStore,
  AthenaConversationTurn,
  AthenaTransportActor,
  AthenaTurnChannel,
  AthenaTurnRole,
  DictationEnvelope,
  DictationTransport,
  AthenaTurnAttachment,
  PhotoIntakeInput,
  ProjectPhotoAttachmentRef,
  StoredPhotoReader,
  StoredPhotoRef,
} from "./types";
import {
  ATHENA_PHOTO_BUCKET,
  ATHENA_PHOTO_MAX_BASE64_CHARS,
  ATHENA_PHOTO_MAX_STORED_BYTES,
} from "./types";

export class AthenaTransportError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AthenaTransportError";
  }
}

/** Dark by default, re-read per call like every Athena flag. */
export function isAthenaPhotoIntakeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ATHENA_PHOTO_INTAKE_ENABLED === "true";
}

export function isAthenaConversationsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ATHENA_CONVERSATIONS_ENABLED === "true";
}

export { isAthenaVoiceEnabled };

/** S048: delete on request, or 90 days after beta ends. Per-conversation
 * ceiling is 90 days after last activity so nothing outlives that bound
 * by inactivity; beta-end deletion is an operator purge on top. */
export const ATHENA_CONVERSATION_RETENTION_DAYS = 90;
export const ATHENA_CONVERSATION_MAX_TITLE_LENGTH = 120;
export const ATHENA_TURN_MAX_TEXT_LENGTH = 8_000;
/** Provider context window bounds (newest turns win). */
export const ATHENA_CONTEXT_MAX_TURNS = 20;
export const ATHENA_CONTEXT_MAX_CHARS = 12_000;

const CONTENT_TYPE_BY_EXTENSION: Record<string, StoredPhotoRef["contentType"]> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/**
 * Validate a stored-photo reference for `actor`. This is the #870 boundary:
 * bucket + org-scoped path only. URLs (any scheme, protocol-relative, or
 * data:), traversal, cross-org prefixes, and content-type/extension
 * mismatches are rejected before any storage read happens.
 */
export function validateStoredPhotoRef(
  actor: AthenaTransportActor,
  input: { bucket: string; path: string; contentType: string; sizeBytes: number },
): StoredPhotoRef {
  if (input.bucket !== ATHENA_PHOTO_BUCKET) {
    throw new AthenaTransportError("photo_bucket_not_allowed", "Photo must be stored in the project-files bucket.");
  }
  const path = input.path.trim();
  if (
    path.length === 0 ||
    path.length > 512 ||
    path.includes("://") ||
    path.startsWith("//") ||
    path.startsWith("/") ||
    path.toLowerCase().startsWith("data:") ||
    path.includes("\\") ||
    path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new AthenaTransportError("photo_path_invalid", "Photo path must be a stored object path, not a URL.");
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(path)) {
    throw new AthenaTransportError("photo_path_invalid", "Photo path contains unsupported characters.");
  }
  // Tenant isolation at the reference layer (RLS + storage policy remain
  // the enforcement layers): an actor may only reference its own org's
  // prefix, so a leaked foreign path is useless through this transport.
  if (!path.startsWith(`${actor.orgId}/`)) {
    throw new AthenaTransportError("photo_path_foreign_org", "Photo does not belong to your organization.");
  }
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const expectedContentType = CONTENT_TYPE_BY_EXTENSION[extension];
  if (!expectedContentType || input.contentType !== expectedContentType) {
    throw new AthenaTransportError("photo_type_not_allowed", "Attach a JPEG, PNG, or WebP photo.");
  }
  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > ATHENA_PHOTO_MAX_STORED_BYTES) {
    throw new AthenaTransportError("photo_size_not_allowed", "Photo must be 4 MB or smaller.");
  }
  return { bucket: ATHENA_PHOTO_BUCKET, path, contentType: expectedContentType, sizeBytes: input.sizeBytes };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Mirror of athena-material-intake/storedPhoto.ts GENERATED_OBJECT_PATTERN
// (importing it here would pull Prisma/storage into this pure module).
const GENERATED_PROJECT_OBJECT_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[a-zA-Z0-9._-]+$/;

/**
 * Validate a server-constructed project-photo attachment reference.
 * Shape only: org ownership was proven by the org-scoped ProjectFile
 * lookup that minted the reference, and any reader must re-prove it by
 * ids. A path that is not the generated project-prefixed form, a URL,
 * or a non-JPEG is rejected — the same #870 boundary as StoredPhotoRef.
 */
export function validateProjectPhotoAttachmentRef(
  input: ProjectPhotoAttachmentRef,
): ProjectPhotoAttachmentRef {
  if (input.kind !== "project_photo" || input.bucket !== ATHENA_PHOTO_BUCKET) {
    throw new AthenaTransportError("photo_bucket_not_allowed", "Photo must be stored in the project-files bucket.");
  }
  if (!UUID_PATTERN.test(input.projectId) || !UUID_PATTERN.test(input.fileId)) {
    throw new AthenaTransportError("photo_path_invalid", "Project photo reference is not recognized.");
  }
  const prefix = `${input.projectId}/`;
  if (
    !input.path.startsWith(prefix) ||
    !GENERATED_PROJECT_OBJECT_PATTERN.test(input.path.slice(prefix.length)) ||
    !/\.jpe?g$/i.test(input.path) ||
    input.contentType !== "image/jpeg"
  ) {
    throw new AthenaTransportError("photo_path_invalid", "Project photo reference is not recognized.");
  }
  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > ATHENA_PHOTO_MAX_STORED_BYTES) {
    throw new AthenaTransportError("photo_size_not_allowed", "Photo must be 4 MB or smaller.");
  }
  return { ...input };
}

/** Validate either attachment kind at turn-write time. */
export function validateAthenaTurnAttachment(
  actor: AthenaTransportActor,
  attachment: AthenaTurnAttachment,
): AthenaTurnAttachment {
  return "kind" in attachment && attachment.kind === "project_photo"
    ? validateProjectPhotoAttachmentRef(attachment)
    : validateStoredPhotoRef(actor, attachment as StoredPhotoRef);
}

function isJpeg(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9
  );
}

/**
 * Resolve a stored photo into material-intake extraction input. Reads by
 * reference through the injected reader (never a user URL), re-validates
 * the actual bytes, and enforces the extraction JPEG budget. PNG/WebP
 * stored photos are valid attachments but intake v1 extraction is
 * JPEG-only (same budget as the chat photo path); converting them is the
 * upload/downscale slice, not a silent transcode here.
 */
export async function resolveStoredPhotoForIntake(
  actor: AthenaTransportActor,
  input: { bucket: string; path: string; contentType: string; sizeBytes: number },
  reader: StoredPhotoReader,
): Promise<PhotoIntakeInput> {
  const ref = validateStoredPhotoRef(actor, input);
  if (ref.contentType !== "image/jpeg") {
    throw new AthenaTransportError(
      "photo_intake_jpeg_only",
      "Material intake currently reads JPEG photos. Re-attach this photo as a JPEG.",
    );
  }
  const bytes = await reader.read({ bucket: ref.bucket, path: ref.path });
  if (!bytes) {
    throw new AthenaTransportError("photo_not_found", "That stored photo could not be found.");
  }
  if (bytes.length > ATHENA_PHOTO_MAX_STORED_BYTES || !isJpeg(bytes)) {
    throw new AthenaTransportError("photo_bytes_invalid", "Stored photo bytes are not a valid JPEG within the size limit.");
  }
  const photoBase64 = Buffer.from(bytes).toString("base64");
  if (photoBase64.length > ATHENA_PHOTO_MAX_BASE64_CHARS) {
    throw new AthenaTransportError(
      "photo_too_large_for_intake",
      "This photo is too large for material intake. Attach a smaller JPEG.",
    );
  }
  return { source: "jobsite_photo", photoBase64, mimeType: "image/jpeg", ref };
}

const LOCALE_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/**
 * Normalize a dictation envelope into the chat transport shape. The
 * transcript becomes the message (reviewed on-device before send, per the
 * existing composer); provenance rides along so a voice-originated turn is
 * never indistinguishable from typed text. Sending with channel "voice"
 * still passes the athena-mobile voice policy (ATHENA_VOICE_ENABLED +
 * confirmation rules) — this shape grants no tool authority by itself.
 */
export function normalizeDictation(
  envelope: DictationEnvelope,
  platform: "ios" | "android" | "web",
): DictationTransport {
  if (envelope.isFinal !== true) {
    throw new AthenaTransportError("dictation_not_final", "Only final dictation can be sent.");
  }
  const message = envelope.transcript.trim().replace(/\s+/g, " ");
  if (message.length === 0) {
    throw new AthenaTransportError("dictation_empty", "Dictation produced no text. Try again or type your message.");
  }
  if (message.length > 4_000) {
    throw new AthenaTransportError("dictation_too_long", "Dictated messages must be 4,000 characters or fewer.");
  }
  if (!LOCALE_PATTERN.test(envelope.locale)) {
    throw new AthenaTransportError("dictation_locale_invalid", "Dictation locale is not recognized.");
  }
  if (
    envelope.confidence !== undefined &&
    (!Number.isFinite(envelope.confidence) || envelope.confidence < 0 || envelope.confidence > 1)
  ) {
    throw new AthenaTransportError("dictation_confidence_invalid", "Dictation confidence must be between 0 and 1.");
  }
  return {
    message,
    interaction: { channel: "voice", platform },
    provenance: {
      source: envelope.source,
      locale: envelope.locale,
      confidence: envelope.confidence ?? null,
      audioStored: false,
    },
  };
}

function retentionExpiry(from: Date): string {
  return new Date(from.getTime() + ATHENA_CONVERSATION_RETENTION_DAYS * 86_400_000).toISOString();
}

export async function createConversation(
  store: AthenaConversationStore,
  actor: AthenaTransportActor,
  input: { title?: string; selectedScope?: Record<string, string> | null } = {},
  now: Date = new Date(),
): Promise<AthenaConversation> {
  const title = input.title?.trim().slice(0, ATHENA_CONVERSATION_MAX_TITLE_LENGTH) || null;
  return store.createConversation({
    id: randomUUID(),
    orgId: actor.orgId,
    userId: actor.userId,
    title,
    status: "active",
    selectedScope: input.selectedScope ?? null,
    turnCount: 0,
    lastActivityAt: now.toISOString(),
    retentionExpiresAt: retentionExpiry(now),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
}

async function requireConversation(
  store: AthenaConversationStore,
  actor: AthenaTransportActor,
  id: string,
): Promise<AthenaConversation> {
  // Org+user scoping in the service is defense in depth; forced RLS on
  // athena_conversations is the enforcement layer. A foreign or another
  // user's conversation is indistinguishable from a missing one.
  const conversation = await store.getConversation(actor, id);
  if (!conversation) {
    throw new AthenaTransportError("conversation_not_found", "Conversation not found.");
  }
  return conversation;
}

export async function appendTurn(
  store: AthenaConversationStore,
  actor: AthenaTransportActor,
  conversationId: string,
  input: {
    role: AthenaTurnRole;
    channel: AthenaTurnChannel;
    text: string;
    attachment?: AthenaTurnAttachment | null;
    dictation?: DictationTransport["provenance"] | null;
    clientTurnId?: string | null;
  },
  now: Date = new Date(),
): Promise<{ turn: AthenaConversationTurn; conversation: AthenaConversation; deduplicated: boolean }> {
  const conversation = await requireConversation(store, actor, conversationId);
  if (conversation.status !== "active") {
    throw new AthenaTransportError("conversation_archived", "This conversation is archived. Start a new one to continue.");
  }
  const text = input.text.trim();
  if (text.length === 0 || text.length > ATHENA_TURN_MAX_TEXT_LENGTH) {
    throw new AthenaTransportError("turn_text_invalid", `Turn text must be 1–${ATHENA_TURN_MAX_TEXT_LENGTH} characters.`);
  }
  if (input.attachment) {
    // Re-validate at write time: a stored turn must never carry a URL or
    // a foreign-org reference, even if the caller skipped validation.
    validateAthenaTurnAttachment(actor, input.attachment);
  }
  if (input.clientTurnId) {
    const existing = await store.findTurnByClientId(conversationId, input.clientTurnId);
    if (existing) return { turn: existing, conversation, deduplicated: true };
  }
  const turn = await store.appendTurn({
    id: randomUUID(),
    conversationId,
    orgId: actor.orgId,
    userId: actor.userId,
    role: input.role,
    channel: input.channel,
    text,
    attachment: input.attachment ?? null,
    dictation: input.dictation ?? null,
    clientTurnId: input.clientTurnId ?? null,
    createdAt: now.toISOString(),
  });
  const updated = await store.updateConversation({
    ...conversation,
    title: conversation.title ?? (input.role === "user" ? text.slice(0, ATHENA_CONVERSATION_MAX_TITLE_LENGTH) : null),
    turnCount: conversation.turnCount + 1,
    lastActivityAt: now.toISOString(),
    retentionExpiresAt: retentionExpiry(now),
    updatedAt: now.toISOString(),
  });
  return { turn, conversation: updated, deduplicated: false };
}

export async function listConversations(
  store: AthenaConversationStore,
  actor: AthenaTransportActor,
  limit = 50,
): Promise<AthenaConversation[]> {
  return store.listConversations(actor, Math.min(Math.max(limit, 1), 100));
}

export async function getConversationTurns(
  store: AthenaConversationStore,
  actor: AthenaTransportActor,
  conversationId: string,
  limit = 100,
): Promise<{ conversation: AthenaConversation; turns: AthenaConversationTurn[] }> {
  const conversation = await requireConversation(store, actor, conversationId);
  const turns = await store.listTurns(actor, conversationId, Math.min(Math.max(limit, 1), 200));
  return { conversation, turns };
}

export async function archiveConversation(
  store: AthenaConversationStore,
  actor: AthenaTransportActor,
  conversationId: string,
  now: Date = new Date(),
): Promise<AthenaConversation> {
  const conversation = await requireConversation(store, actor, conversationId);
  if (conversation.status === "archived") return conversation;
  return store.updateConversation({ ...conversation, status: "archived", updatedAt: now.toISOString() });
}

/** S048 delete-on-request: hard delete, turns cascade, no tombstone text. */
export async function deleteConversation(
  store: AthenaConversationStore,
  actor: AthenaTransportActor,
  conversationId: string,
): Promise<void> {
  const deleted = await store.deleteConversation(actor, conversationId);
  if (!deleted) {
    throw new AthenaTransportError("conversation_not_found", "Conversation not found.");
  }
}

/**
 * Bounded provider context from durable turns: newest turns win under both
 * caps, returned chronologically. This is what a future chat slice feeds
 * the provider instead of today's single-message request; truncation is
 * reported, never silent.
 */
export function buildContextWindow(
  turns: readonly AthenaConversationTurn[],
  options: { maxTurns?: number; maxChars?: number } = {},
): { turns: AthenaConversationTurn[]; truncated: boolean } {
  const maxTurns = options.maxTurns ?? ATHENA_CONTEXT_MAX_TURNS;
  const maxChars = options.maxChars ?? ATHENA_CONTEXT_MAX_CHARS;
  const selected: AthenaConversationTurn[] = [];
  let chars = 0;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (selected.length >= maxTurns || chars + turn.text.length > maxChars) break;
    selected.unshift(turn);
    chars += turn.text.length;
  }
  return { turns: selected, truncated: selected.length < turns.length };
}

/** In-memory store for tests/eval fixtures. Not a production path. */
export function createInMemoryConversationStore(): AthenaConversationStore {
  const conversations = new Map<string, AthenaConversation>();
  const turns: AthenaConversationTurn[] = [];
  const owned = (actor: AthenaTransportActor, c: AthenaConversation) =>
    c.orgId === actor.orgId && c.userId === actor.userId;
  return {
    async createConversation(conversation) {
      conversations.set(conversation.id, { ...conversation });
      return { ...conversation };
    },
    async getConversation(actor, id) {
      const found = conversations.get(id);
      return found && owned(actor, found) ? { ...found } : null;
    },
    async listConversations(actor, limit) {
      return [...conversations.values()]
        .filter((c) => owned(actor, c))
        .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
        .slice(0, limit)
        .map((c) => ({ ...c }));
    },
    async updateConversation(conversation) {
      conversations.set(conversation.id, { ...conversation });
      return { ...conversation };
    },
    async deleteConversation(actor, id) {
      const found = conversations.get(id);
      if (!found || !owned(actor, found)) return false;
      conversations.delete(id);
      for (let i = turns.length - 1; i >= 0; i -= 1) {
        if (turns[i].conversationId === id) turns.splice(i, 1);
      }
      return true;
    },
    async appendTurn(turn) {
      turns.push({ ...turn });
      return { ...turn };
    },
    async findTurnByClientId(conversationId, clientTurnId) {
      const found = turns.find((t) => t.conversationId === conversationId && t.clientTurnId === clientTurnId);
      return found ? { ...found } : null;
    },
    async listTurns(actor, conversationId, limit) {
      return turns
        .filter((t) => t.conversationId === conversationId && t.orgId === actor.orgId && t.userId === actor.userId)
        .slice(-limit)
        .map((t) => ({ ...t }));
    },
    async purgeExpired(now) {
      let purged = 0;
      for (const conversation of [...conversations.values()]) {
        if (new Date(conversation.retentionExpiresAt).getTime() <= now.getTime()) {
          conversations.delete(conversation.id);
          for (let i = turns.length - 1; i >= 0; i -= 1) {
            if (turns[i].conversationId === conversation.id) turns.splice(i, 1);
          }
          purged += 1;
        }
      }
      return purged;
    },
  };
}
