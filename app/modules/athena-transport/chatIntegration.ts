import {
  appendTurn,
  buildContextWindow,
  getConversationTurns,
  normalizeDictation,
  AthenaTransportError,
  ATHENA_TURN_MAX_TEXT_LENGTH,
} from "./service";
import type {
  AthenaConversationStore,
  AthenaTransportActor,
  AthenaTurnChannel,
  DictationEnvelope,
  DictationTransport,
} from "./types";

/**
 * Chat integration for the dark transport slices (#1581 follow-up):
 * durable conversation history into the kernel request, live turn
 * persistence after the kernel answers, and dictation provenance
 * normalization for voice-channel sends.
 *
 * Pure orchestration over the injected conversation store so it is
 * testable without Prisma; the controller owns flag gates, RLS session
 * boundaries (short transactions, never across the provider wait), and
 * HTTP error mapping. Nothing here runs while the flags are off — the
 * controller only calls in when ATHENA_CONVERSATIONS_ENABLED /
 * ATHENA_VOICE_ENABLED are on for the relevant slice.
 */

export interface ChatHistoryTurn {
  role: "user" | "athena";
  text: string;
}

export interface PreparedChatConversation {
  conversationId: string;
  /** Bounded prior turns (buildContextWindow), chronological. */
  history: ChatHistoryTurn[];
  historyTruncated: boolean;
}

/**
 * Load a conversation the actor owns and bound its turns for provider
 * context. Foreign / another user's / missing ids are indistinguishable
 * (conversation_not_found); archived conversations refuse new chat turns
 * the same way they refuse appends (conversation_archived).
 */
export async function prepareChatConversation(
  store: AthenaConversationStore,
  actor: AthenaTransportActor,
  conversationId: string,
): Promise<PreparedChatConversation> {
  const { conversation, turns } = await getConversationTurns(store, actor, conversationId, 200);
  if (conversation.status !== "active") {
    throw new AthenaTransportError(
      "conversation_archived",
      "This conversation is archived. Start a new one to continue.",
    );
  }
  const window = buildContextWindow(turns);
  return {
    conversationId,
    history: window.turns.map((turn) => ({ role: turn.role, text: turn.text })),
    historyTruncated: window.truncated,
  };
}

/**
 * Validate a dictation envelope riding a voice-channel chat send and
 * return its provenance. The reviewed transcript in `message` stays the
 * record; the envelope transcript must match it (whitespace-normalized)
 * so provenance can never be attached to text the user did not dictate.
 * Raw audio is never accepted (S048 minimization).
 */
export function prepareChatDictation(
  envelope: DictationEnvelope & { platform: "ios" | "android" | "web" },
  message: string,
): DictationTransport["provenance"] {
  const transport = normalizeDictation(envelope, envelope.platform);
  const normalizedMessage = message.trim().replace(/\s+/g, " ");
  if (transport.message !== normalizedMessage) {
    throw new AthenaTransportError(
      "dictation_transcript_mismatch",
      "Dictation provenance does not match the message being sent.",
    );
  }
  return transport.provenance;
}

export interface PersistChatTurnsInput {
  userText: string;
  athenaText: string;
  channel: AthenaTurnChannel;
  dictation?: DictationTransport["provenance"] | null;
  /**
   * Idempotency anchor for the exchange (chat idempotency key or request
   * id). Turn dedupe keys derive from it, so a retried chat request that
   * replays the same key cannot double-persist the exchange.
   */
  clientTurnId: string;
}

/**
 * Persist one live chat exchange (user turn + Athena turn). Attachment
 * references are intentionally not stored here: chat stored photos are
 * project-file ids whose storage paths are project-prefixed, while the
 * conversation attachment contract is org-prefixed StoredPhotoRef — the
 * turn records channel "photo" and the ids stay in the request/audit
 * trail until that contract is reconciled (see design doc gaps).
 */
export async function persistChatTurns(
  store: AthenaConversationStore,
  actor: AthenaTransportActor,
  conversationId: string,
  input: PersistChatTurnsInput,
): Promise<{ deduplicated: boolean }> {
  const user = await appendTurn(store, actor, conversationId, {
    role: "user",
    channel: input.channel,
    text: input.userText.slice(0, ATHENA_TURN_MAX_TEXT_LENGTH),
    dictation: input.dictation ?? null,
    clientTurnId: `${input.clientTurnId}:user`,
  });
  const athenaText = input.athenaText.trim().slice(0, ATHENA_TURN_MAX_TEXT_LENGTH);
  if (!athenaText) return { deduplicated: user.deduplicated };
  const athena = await appendTurn(store, actor, conversationId, {
    role: "athena",
    channel: "text",
    text: athenaText,
    clientTurnId: `${input.clientTurnId}:athena`,
  });
  return { deduplicated: user.deduplicated && athena.deduplicated };
}
