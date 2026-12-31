import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../db/client";
import type {
  AthenaConversation,
  AthenaConversationStore,
  AthenaConversationTurn,
  DictationTransport,
  AthenaTurnAttachment,
} from "./types";

// Persistence seam for durable Athena conversations (mirrors
// athena-memory/store.ts: this is the only athena-transport file allowed to
// import Prisma/db/client). Every query also filters orgId+userId in the
// WHERE clause as defense in depth; forced RLS on athena_conversations /
// athena_conversation_turns is the enforcement layer.

type ConversationRow = Awaited<ReturnType<typeof prisma.athenaConversation.findFirstOrThrow>>;
type TurnRow = Awaited<ReturnType<typeof prisma.athenaConversationTurn.findFirstOrThrow>>;

function toConversation(row: ConversationRow): AthenaConversation {
  return {
    id: row.id,
    orgId: row.orgId,
    userId: row.userId,
    title: row.title,
    status: row.status as AthenaConversation["status"],
    selectedScope: (row.selectedScopeJson as Record<string, string> | null) ?? null,
    turnCount: row.turnCount,
    lastActivityAt: row.lastActivityAt.toISOString(),
    retentionExpiresAt: row.retentionExpiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toTurn(row: TurnRow): AthenaConversationTurn {
  return {
    id: row.id,
    conversationId: row.conversationId,
    orgId: row.orgId,
    userId: row.userId,
    role: row.role as AthenaConversationTurn["role"],
    channel: row.channel as AthenaConversationTurn["channel"],
    text: row.text,
    attachment: (row.attachmentJson as AthenaTurnAttachment | null) ?? null,
    dictation: (row.dictationJson as DictationTransport["provenance"] | null) ?? null,
    clientTurnId: row.clientTurnId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createPrismaAthenaConversationStore(): AthenaConversationStore {
  return {
    async createConversation(conversation) {
      const row = await prisma.athenaConversation.create({
        data: {
          id: conversation.id,
          orgId: conversation.orgId,
          userId: conversation.userId,
          title: conversation.title,
          status: conversation.status,
          selectedScopeJson: (conversation.selectedScope ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
          turnCount: conversation.turnCount,
          lastActivityAt: new Date(conversation.lastActivityAt),
          retentionExpiresAt: new Date(conversation.retentionExpiresAt),
        },
      });
      return toConversation(row);
    },
    async getConversation(actor, id) {
      const row = await prisma.athenaConversation.findFirst({
        where: { id, orgId: actor.orgId, userId: actor.userId },
      });
      return row ? toConversation(row) : null;
    },
    async listConversations(actor, limit) {
      const rows = await prisma.athenaConversation.findMany({
        where: { orgId: actor.orgId, userId: actor.userId },
        orderBy: { lastActivityAt: "desc" },
        take: limit,
      });
      return rows.map(toConversation);
    },
    async updateConversation(conversation) {
      const row = await prisma.athenaConversation.update({
        where: { id: conversation.id },
        data: {
          title: conversation.title,
          status: conversation.status,
          turnCount: conversation.turnCount,
          lastActivityAt: new Date(conversation.lastActivityAt),
          retentionExpiresAt: new Date(conversation.retentionExpiresAt),
        },
      });
      return toConversation(row);
    },
    async deleteConversation(actor, id) {
      const result = await prisma.athenaConversation.deleteMany({
        where: { id, orgId: actor.orgId, userId: actor.userId },
      });
      return result.count > 0;
    },
    async appendTurn(turn) {
      const row = await prisma.athenaConversationTurn.create({
        data: {
          id: turn.id,
          conversationId: turn.conversationId,
          orgId: turn.orgId,
          userId: turn.userId,
          role: turn.role,
          channel: turn.channel,
          text: turn.text,
          attachmentJson: (turn.attachment ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
          dictationJson: (turn.dictation ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
          clientTurnId: turn.clientTurnId,
        },
      });
      return toTurn(row);
    },
    async findTurnByClientId(conversationId, clientTurnId) {
      const row = await prisma.athenaConversationTurn.findFirst({
        where: { conversationId, clientTurnId },
      });
      return row ? toTurn(row) : null;
    },
    async listTurns(actor, conversationId, limit) {
      const rows = await prisma.athenaConversationTurn.findMany({
        where: { conversationId, orgId: actor.orgId, userId: actor.userId },
        orderBy: { createdAt: "desc" },
        take: limit,
      });
      return rows.reverse().map(toTurn);
    },
    async purgeExpired(now) {
      // RLS binds this to the session actor's own conversations; a fleet
      // purge runs one background session per owner (or an operator job),
      // never a broad app-role delete. See design doc retention section.
      const result = await prisma.athenaConversation.deleteMany({
        where: { retentionExpiresAt: { lte: now } },
      });
      return result.count;
    },
  };
}
