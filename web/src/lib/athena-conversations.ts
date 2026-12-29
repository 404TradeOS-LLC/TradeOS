// Athena durable-conversation list/resume helpers (dark transport slice).
// Pure shaping over the /athena/conversations API responses so the
// workspace stays a renderer and this logic is node-testable. Nothing
// here fetches; the workspace only calls the API while the capabilities
// transport flag conversationsEnabled is on (default off).
//
// Privacy: attachment references are never rendered as paths/URLs — a
// turn shows only that a photo was attached. The stored reference stays
// server-side authority (#870).

export interface AthenaConversationSummary {
  id: string;
  title: string | null;
  status: "active" | "archived";
  turnCount: number;
  lastActivityAt: string;
  retentionExpiresAt: string;
  createdAt: string;
}

export interface AthenaConversationTurnRecord {
  id: string;
  role: "user" | "athena";
  channel: "text" | "voice" | "photo";
  text: string;
  attachment: { kind?: string } | null;
  createdAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseConversationSummary(value: unknown): AthenaConversationSummary | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id.length === 0) return null;
  if (value.status !== "active" && value.status !== "archived") return null;
  return {
    id: value.id,
    title: typeof value.title === "string" && value.title.trim() ? value.title : null,
    status: value.status,
    turnCount: typeof value.turnCount === "number" ? value.turnCount : 0,
    lastActivityAt: typeof value.lastActivityAt === "string" ? value.lastActivityAt : "",
    retentionExpiresAt:
      typeof value.retentionExpiresAt === "string" ? value.retentionExpiresAt : "",
    createdAt: typeof value.createdAt === "string" ? value.createdAt : "",
  };
}

export function parseConversationList(body: unknown): AthenaConversationSummary[] {
  if (!isRecord(body) || !Array.isArray(body.conversations)) return [];
  return body.conversations
    .map(parseConversationSummary)
    .filter((entry): entry is AthenaConversationSummary => entry !== null)
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
}

export function parseConversationTurns(body: unknown): AthenaConversationTurnRecord[] {
  if (!isRecord(body) || !Array.isArray(body.turns)) return [];
  const turns: AthenaConversationTurnRecord[] = [];
  for (const value of body.turns) {
    if (!isRecord(value)) continue;
    if (typeof value.id !== "string" || typeof value.text !== "string") continue;
    if (value.role !== "user" && value.role !== "athena") continue;
    turns.push({
      id: value.id,
      role: value.role,
      channel:
        value.channel === "voice" || value.channel === "photo" ? value.channel : "text",
      text: value.text,
      attachment: isRecord(value.attachment)
        ? { kind: typeof value.attachment.kind === "string" ? value.attachment.kind : undefined }
        : null,
      createdAt: typeof value.createdAt === "string" ? value.createdAt : "",
    });
  }
  return turns;
}

export function conversationTitle(conversation: AthenaConversationSummary): string {
  return conversation.title ?? "Untitled conversation";
}

/** Display label for a turn's attachment — never a path or URL. */
export function attachmentLabel(turn: AthenaConversationTurnRecord): string | null {
  if (turn.channel !== "photo" && !turn.attachment) return null;
  return turn.attachment?.kind === "project_photo"
    ? "Project photo attached"
    : "Photo attached";
}
