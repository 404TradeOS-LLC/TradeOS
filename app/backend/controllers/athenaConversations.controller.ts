import type { Request, Response } from "express";
import { z } from "zod";
import {
  AthenaTransportError,
  appendTurn,
  archiveConversation,
  createConversation,
  deleteConversation,
  getConversationTurns,
  isAthenaConversationsEnabled,
  listConversations,
  normalizeDictation,
  validateStoredPhotoRef,
} from "../../modules/athena-transport/service";
import { createPrismaAthenaConversationStore } from "../../modules/athena-transport/store";
import { ApiError } from "../middleware/errorHandler";
import { requireAuthContext, requireOrgId } from "../requestContext";

// Durable multi-turn conversation transport (dark behind
// ATHENA_CONVERSATIONS_ENABLED). Mounted on athenaRouter, i.e. behind the
// normal authenticated + databaseSession RLS middleware — unlike /chat,
// these handlers hold no provider wait, so the request-scoped transaction
// is the right posture. Chat integration (persisting live turns, feeding
// buildContextWindow to the provider) is the next slice; this surface is
// the lifecycle: create/list/read/append/archive/delete.
const store = createPrismaAthenaConversationStore();

const selectedScopeSchema = z
  .object({
    customerId: z.guid().optional(),
    projectId: z.guid().optional(),
    jobId: z.guid().optional(),
    estimateId: z.guid().optional(),
    invoiceId: z.guid().optional(),
    page: z.string().trim().max(200).optional(),
  })
  .strict()
  .optional();

const createSchema = z
  .object({
    title: z.string().trim().max(120).optional(),
    selectedScope: selectedScopeSchema,
  })
  .strict();

const storedPhotoRefSchema = z
  .object({
    bucket: z.string().trim().max(100),
    path: z.string().trim().max(512),
    contentType: z.string().trim().max(100),
    sizeBytes: z.number().int(),
  })
  .strict();

const dictationSchema = z
  .object({
    transcript: z.string().max(4_000),
    source: z.enum(["web_speech", "keyboard_mic", "native_ios"]),
    locale: z.string().trim().max(35),
    confidence: z.number().optional(),
    isFinal: z.literal(true),
    platform: z.enum(["ios", "android", "web"]),
  })
  .strict();

const appendTurnSchema = z
  .object({
    role: z.enum(["user", "athena"]),
    channel: z.enum(["text", "voice", "photo"]).default("text"),
    text: z.string().trim().min(1).max(8_000),
    attachment: storedPhotoRefSchema.optional(),
    dictation: dictationSchema.optional(),
    clientTurnId: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

function actor(req: Request): { orgId: string; userId: string } {
  if (!isAthenaConversationsEnabled()) {
    throw new ApiError(404, `Route not found: ${req.method} ${req.path}`);
  }
  const auth = requireAuthContext(req);
  const orgId = requireOrgId(req);
  if (auth.orgId !== orgId) throw new ApiError(403, "Workspace access is required");
  return { orgId, userId: auth.userId };
}

function mapTransportError(error: unknown): never {
  if (error instanceof AthenaTransportError) {
    const status = error.code === "conversation_not_found" ? 404 : error.code === "conversation_archived" ? 409 : 400;
    throw new ApiError(status, error.message);
  }
  throw error;
}

export const athenaConversationsController = {
  async create(req: Request, res: Response): Promise<void> {
    const who = actor(req);
    const body = createSchema.parse(req.body ?? {});
    const scope = body.selectedScope
      ? (Object.fromEntries(Object.entries(body.selectedScope).filter(([, v]) => v !== undefined)) as Record<string, string>)
      : null;
    try {
      const conversation = await createConversation(store, who, { title: body.title, selectedScope: scope });
      res.set("Cache-Control", "private, no-store");
      res.status(201).json({ conversation });
    } catch (error) {
      mapTransportError(error);
    }
  },

  async list(req: Request, res: Response): Promise<void> {
    const who = actor(req);
    const conversations = await listConversations(store, who);
    res.set("Cache-Control", "private, no-store");
    res.json({ conversations });
  },

  async get(req: Request, res: Response): Promise<void> {
    const who = actor(req);
    try {
      const result = await getConversationTurns(store, who, req.params.conversationId);
      res.set("Cache-Control", "private, no-store");
      res.json(result);
    } catch (error) {
      mapTransportError(error);
    }
  },

  async appendTurn(req: Request, res: Response): Promise<void> {
    const who = actor(req);
    const body = appendTurnSchema.parse(req.body ?? {});
    try {
      const attachment = body.attachment ? validateStoredPhotoRef(who, body.attachment) : null;
      const dictation = body.dictation
        ? normalizeDictation(
            {
              transcript: body.dictation.transcript,
              source: body.dictation.source,
              locale: body.dictation.locale,
              confidence: body.dictation.confidence,
              isFinal: body.dictation.isFinal,
            },
            body.dictation.platform,
          ).provenance
        : null;
      const result = await appendTurn(store, who, req.params.conversationId, {
        role: body.role,
        channel: body.dictation ? "voice" : body.channel,
        text: body.text,
        attachment,
        dictation,
        clientTurnId: body.clientTurnId ?? null,
      });
      res.set("Cache-Control", "private, no-store");
      res.status(result.deduplicated ? 200 : 201).json(result);
    } catch (error) {
      mapTransportError(error);
    }
  },

  async archive(req: Request, res: Response): Promise<void> {
    const who = actor(req);
    try {
      const conversation = await archiveConversation(store, who, req.params.conversationId);
      res.set("Cache-Control", "private, no-store");
      res.json({ conversation });
    } catch (error) {
      mapTransportError(error);
    }
  },

  async remove(req: Request, res: Response): Promise<void> {
    const who = actor(req);
    try {
      await deleteConversation(store, who, req.params.conversationId);
      res.set("Cache-Control", "private, no-store");
      res.status(204).send();
    } catch (error) {
      mapTransportError(error);
    }
  },
};
