/**
 * Athena voice/photo transport + durable multi-turn conversations.
 *
 * Design: docs/athena/roadmap/athena-voice-photo-conversation-transport-design.md
 *
 * Posture (dark by default, every slice flag-gated):
 * - Photo intake accepts a STORED photo reference (bucket + path) only.
 *   A user-supplied URL is never fetched (#870 rule); the server reads the
 *   object by reference through an injected reader and re-validates it.
 * - Voice dictation transports a final transcript plus provenance. Raw
 *   audio is never accepted or stored (S048 data minimization).
 * - Conversations are org- AND user-scoped, forced-RLS backed, deletable
 *   on request, and retention-expired 90 days after last activity
 *   (S048-aligned ceiling; beta-end deletion remains an operator action).
 */

export interface AthenaTransportActor {
  orgId: string;
  userId: string;
}

/** The only bucket Athena photo intake may read from (Documents bucket). */
export const ATHENA_PHOTO_BUCKET = "project-files" as const;
/** Documents upload cap (multi-file upload, #1512): 4 MB per file. */
export const ATHENA_PHOTO_MAX_STORED_BYTES = 4 * 1024 * 1024;
/**
 * Live material-intake extraction budget: JPEG base64 chars, matching the
 * existing chat photo path (athena.controller photoSchema, athena-photo.ts).
 */
export const ATHENA_PHOTO_MAX_BASE64_CHARS = 700_000;

export interface StoredPhotoRef {
  bucket: typeof ATHENA_PHOTO_BUCKET;
  /** Org-scoped object path: "<orgId>/<segment>/.../<file>.jpg|jpeg|png|webp" */
  path: string;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  sizeBytes: number;
}

/** Reads a stored object by reference. Implemented over Supabase Storage. */
export interface StoredPhotoReader {
  read(ref: { bucket: string; path: string }): Promise<Uint8Array | null>;
}

/**
 * Shape handed to material-intake extraction. Structurally compatible with
 * the live-extraction input (source + photoBase64) without importing the
 * unmerged extraction module.
 */
export interface PhotoIntakeInput {
  source: "jobsite_photo";
  photoBase64: string;
  mimeType: "image/jpeg";
  ref: StoredPhotoRef;
}

export type DictationSource = "web_speech" | "keyboard_mic" | "native_ios";

export interface DictationEnvelope {
  /** Final transcript only; interim results never leave the device. */
  transcript: string;
  source: DictationSource;
  /** BCP-47 locale the recognizer ran with, e.g. "en-US". */
  locale: string;
  /** Recognizer confidence 0..1 when the platform reports one. */
  confidence?: number;
  /** Must be true: partial/interim dictation is not transportable. */
  isFinal: true;
}

export interface DictationTransport {
  message: string;
  interaction: { channel: "voice"; platform: "ios" | "android" | "web" };
  provenance: {
    source: DictationSource;
    locale: string;
    confidence: number | null;
    /** Audio is never transported or stored; transcript is the record. */
    audioStored: false;
  };
}

export type AthenaConversationStatus = "active" | "archived";
export type AthenaTurnRole = "user" | "athena";
export type AthenaTurnChannel = "text" | "voice" | "photo";

export interface AthenaConversation {
  id: string;
  orgId: string;
  userId: string;
  title: string | null;
  status: AthenaConversationStatus;
  /** Optional TradeOS record the conversation is about (scope, not ACL). */
  selectedScope: Record<string, string> | null;
  turnCount: number;
  lastActivityAt: string;
  /** S048 ceiling: last activity + 90 days; purge deletes at/after this. */
  retentionExpiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AthenaConversationTurn {
  id: string;
  conversationId: string;
  orgId: string;
  userId: string;
  role: AthenaTurnRole;
  channel: AthenaTurnChannel;
  text: string;
  /** Stored-photo reference only; never a URL, never inline bytes. */
  attachment: StoredPhotoRef | null;
  dictation: DictationTransport["provenance"] | null;
  /** Client-generated dedupe key for retry-safe appends. */
  clientTurnId: string | null;
  createdAt: string;
}

export interface AthenaConversationStore {
  createConversation(conversation: AthenaConversation): Promise<AthenaConversation>;
  getConversation(actor: AthenaTransportActor, id: string): Promise<AthenaConversation | null>;
  listConversations(actor: AthenaTransportActor, limit: number): Promise<AthenaConversation[]>;
  updateConversation(conversation: AthenaConversation): Promise<AthenaConversation>;
  /** Hard delete (S048 delete-on-request); turns cascade. */
  deleteConversation(actor: AthenaTransportActor, id: string): Promise<boolean>;
  appendTurn(turn: AthenaConversationTurn): Promise<AthenaConversationTurn>;
  findTurnByClientId(conversationId: string, clientTurnId: string): Promise<AthenaConversationTurn | null>;
  listTurns(actor: AthenaTransportActor, conversationId: string, limit: number): Promise<AthenaConversationTurn[]>;
  /** Delete conversations whose retention expired at/before `now`. */
  purgeExpired(now: Date): Promise<number>;
}
