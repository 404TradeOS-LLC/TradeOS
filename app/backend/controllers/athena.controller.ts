import { randomUUID } from "node:crypto";
import { Request, Response } from "express";
import { z } from "zod";
import { createPrismaAthenaIdempotencyStore } from "../../db/athenaActionIdempotencyStore";
import { basePrisma } from "../../db/client";
import { runInDatabaseTransaction, runWithSessionActor } from "../../db/requestSession";
import { getRolePermissions, normalizeRole } from "../../domain";
import { athenaActionIdempotencyConflictError } from "../../modules/athena-action-engine/errors";
import { AthenaIdempotencyConflictError, type AthenaIdempotencyStore } from "../../modules/athena-action-engine/idempotency";
import { createPrismaAthenaAuditStore, createTerminalTrackingAthenaAuditStore } from "../../modules/athena-audit/store";
import { buildAthenaSecurityAuditEvent } from "../../modules/athena-audit/securityEvents";
import { ATHENA_MAX_MESSAGE_LENGTH, AthenaKernelService } from "../../modules/athena-kernel/service";
import { resolveAthenaConfiguration } from "../../modules/athena-kernel/configuration";
import {
  athenaOrganizationPolicyWriteSchema,
  getAthenaOrganizationPolicy,
  updateAthenaOrganizationPolicy,
} from "../../modules/athena-kernel/organizationPolicy";
import { isAthenaKernelEnabled, isAthenaTrustRailEnabled, isAthenaWebResearchEnabled } from "../../modules/athena-kernel/flags";
import { isAthenaVoiceEnabled } from "../../modules/athena-mobile/policy";
import {
  AthenaTransportError,
  isAthenaConversationsEnabled,
  isAthenaPhotoIntakeEnabled,
} from "../../modules/athena-transport/service";
import {
  persistChatTurns,
  prepareChatConversation,
  prepareChatDictation,
  type PreparedChatConversation,
} from "../../modules/athena-transport/chatIntegration";
import { createPrismaAthenaConversationStore } from "../../modules/athena-transport/store";
import type { DictationTransport, ProjectPhotoAttachmentRef } from "../../modules/athena-transport/types";
import { MaterialIntakeExtractionError } from "../../modules/athena-material-intake/extraction";
import {
  createSupabaseStoredObjectReader,
  resolveProjectPhotoForIntake,
} from "../../modules/athena-material-intake/storedPhoto";
import { isLiveExtractionEnabled } from "../../modules/athena-material-intake/extraction";
import { isTalkthroughEnabled } from "../../modules/athena-talkthrough/session";
import { isManualDiscountEnabled } from "../../modules/estimate-engine/manualDiscount";
import { createChannelAwareAthenaToolRegistry } from "../../modules/athena-mobile/toolRegistry";
import { createProductionAthenaToolRegistry } from "../../modules/athena-tools/registry";
import { requireAuthContext, requireOrgAdmin, requireOrgId, requireRoles } from "../requestContext";
import { ApiError } from "../middleware/errorHandler";
import { AthenaKernelResult } from "../../modules/athena-kernel/types";

const service = new AthenaKernelService();
const toolRegistry = createProductionAthenaToolRegistry();
const auditStore = createPrismaAthenaAuditStore();
const idempotencyStore = createPrismaAthenaIdempotencyStore();
const conversationStore = createPrismaAthenaConversationStore();

function createRequestIdempotencyStore(store: AthenaIdempotencyStore, correlationId: string): { store: AthenaIdempotencyStore; releaseIncomplete(): Promise<void> } {
  const claimed = new Set<string>();
  const requestStore: AthenaIdempotencyStore = {
    async reserve<TData = unknown>(scopeKey: string, inputHash: string) {
      try {
        const reservation = await store.reserve<TData>(scopeKey, inputHash);
        if (reservation.outcome === "new") claimed.add(scopeKey);
        return reservation;
      } catch (error) {
        if (error instanceof AthenaIdempotencyConflictError) throw athenaActionIdempotencyConflictError(correlationId);
        throw error;
      }
    },
    async complete(scopeKey, outcome) { await store.complete(scopeKey, outcome); claimed.delete(scopeKey); },
    async release(scopeKey) { await store.release(scopeKey); claimed.delete(scopeKey); },
  };
  return { store: requestStore, async releaseIncomplete() { for (const scopeKey of [...claimed]) await requestStore.release(scopeKey); } };
}

function resolveStatusCode(result: AthenaKernelResult): number {
  if (result.success) return 200;
  if (result.state === "denied") return 403;
  if (result.state === "expired") return 504;
  if (result.state === "cancelled") return 499;
  switch (result.error?.category) {
    case "validation": return 400;
    case "authorization": return 403;
    case "conflict": return 409;
    case "timeout": return 504;
    case "provider":
    case "service": return 502;
    default: return 500;
  }
}

const selectedScopeSchema = z.object({
  customerId: z.guid().optional(), projectId: z.guid().optional(), jobId: z.guid().optional(), estimateId: z.guid().optional(), invoiceId: z.guid().optional(), page: z.string().trim().max(200).optional(),
}).optional();
const voiceConfirmationSchema = z.object({
  toolId: z.string().trim().min(1).max(200), toolVersion: z.string().trim().min(1).max(100), inputHash: z.string().regex(/^[a-f0-9]{64}$/), confirmed: z.literal(true),
}).strict();
const interactionSchema = z.object({
  channel: z.enum(["text", "mobile", "voice"]), platform: z.enum(["ios", "android", "web"]).optional(), viewportClass: z.enum(["compact", "regular"]).optional(), connectivity: z.enum(["online", "degraded", "offline"]).optional(), voiceConfirmation: voiceConfirmationSchema.optional(),
}).strict().optional();

const photoSchema = z.string().min(16).max(700_000).refine((data) => {
  const bytes = Buffer.from(data, "base64");
  return bytes.toString("base64") === data && bytes[0] === 0xff && bytes[1] === 0xd8 &&
    bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
}, "Attach a valid JPEG photo.");

const dictationSchema = z.object({
  transcript: z.string().max(4_000),
  source: z.enum(["web_speech", "keyboard_mic", "native_ios"]),
  locale: z.string().trim().max(35),
  confidence: z.number().optional(),
  isFinal: z.literal(true),
  platform: z.enum(["ios", "android", "web"]),
}).strict();
// Stored-photo chat attachment: project/file ids only, never a URL or
// storage path (#870). The path is read from the org-scoped ProjectFile
// row and downloaded by reference server-side (material-intake resolver).
const storedPhotoSchema = z.object({
  projectId: z.guid(),
  fileId: z.guid(),
}).strict();

export const athenaChatRequestSchema = z.object({
  photo: photoSchema.optional(),
  storedPhoto: storedPhotoSchema.optional(),
  dictation: dictationSchema.optional(),
  message: z.string().trim().min(1).max(ATHENA_MAX_MESSAGE_LENGTH), conversationId: z.guid().optional(), selectedScope: selectedScopeSchema, interaction: interactionSchema, idempotencyKey: z.string().trim().min(1).max(200).optional(),
}).superRefine((body, ctx) => {
  if (body.photo && body.storedPhoto) {
    ctx.addIssue({ code: "custom", message: "Supply either an inline photo or a stored photo, not both." });
  }
  if (body.dictation && body.interaction?.channel !== "voice") {
    ctx.addIssue({ code: "custom", message: "Dictation provenance requires the voice channel." });
  }
});

export const athenaController = {
  async capabilities(req: Request, res: Response): Promise<void> {
    // This route is mounted behind the normal authenticated /api/v1 middleware.
    // Resolve auth explicitly as defense in depth, then report the same
    // deployment flag that gates POST /chat so web navigation can fail closed.
    requireAuthContext(req);
    const { version, flags, draftCapability } = resolveAthenaConfiguration();
    res.json({
      kernelEnabled: flags.kernelEnabled,
      draftConfiguration: { version, ...draftCapability },
      // Transport slices, all dark by default: web gates its voice/photo/
      // conversation affordances on these instead of probing 404s. Voice
      // channel sends are rejected server-side while voiceEnabled is false.
      transport: {
        voiceEnabled: isAthenaVoiceEnabled(),
        photoIntakeEnabled: isAthenaPhotoIntakeEnabled(),
        conversationsEnabled: isAthenaConversationsEnabled(),
        // Q2 material intake: surface gate is photoIntakeEnabled above;
        // this reports whether a live Gemini extraction can run, so the
        // panel can warn that results are labelled sample data while it
        // is off instead of implying the photo was read.
        materialIntakeLiveExtractionEnabled: isLiveExtractionEnabled(),
        // Talk-through estimate (Dec 26): workspace affordance renders
        // only while talkthroughEstimateEnabled; manualDiscountEnabled
        // lets it warn honestly that "make it $800" is gated dark.
        talkthroughEstimateEnabled: isTalkthroughEnabled(),
        manualDiscountEnabled: isManualDiscountEnabled(),
        // Q3 web research (Slice S-C): web hides the research panel and
        // the per-org opt-in toggle while this is false; the routes 404
        // and the service refuses independently of the UI.
        webResearchEnabled: isAthenaWebResearchEnabled(),
        // Trust rail (Figma 289:2): display-only right rail over existing
        // response metadata; web keeps the two-column layout while false.
        trustRailEnabled: isAthenaTrustRailEnabled(),
      },
    });
  },

  async getOrganizationPolicy(req: Request, res: Response): Promise<void> {
    const auth = requireOrgAdmin(req);
    res.json(await getAthenaOrganizationPolicy(auth));
  },

  async updateOrganizationPolicy(req: Request, res: Response): Promise<void> {
    const auth = requireRoles(req, ["owner", "admin"]);
    const input = athenaOrganizationPolicyWriteSchema.parse(req.body);
    res.json(await updateAthenaOrganizationPolicy(auth, input));
  },

  async chat(req: Request, res: Response): Promise<void> {
    if (!isAthenaKernelEnabled()) throw new ApiError(404, `Route not found: ${req.method} ${req.path}`);
    const auth = requireAuthContext(req);
    const orgId = requireOrgId(req);
    const body = athenaChatRequestSchema.parse(req.body);
    if ((body.interaction?.channel === "voice" || body.dictation) && !isAthenaVoiceEnabled()) {
      throw new ApiError(404, "Athena voice is not enabled in this environment");
    }
    if (body.storedPhoto && !isAthenaPhotoIntakeEnabled()) {
      throw new ApiError(404, `Route not found: ${req.method} ${req.path}`);
    }
    // Dictation provenance must match the reviewed message being sent;
    // raw audio is never accepted (S048 minimization).
    let dictationProvenance: DictationTransport["provenance"] | null = null;
    if (body.dictation) {
      try {
        dictationProvenance = prepareChatDictation(body.dictation, body.message);
      } catch (error) {
        if (error instanceof AthenaTransportError) throw new ApiError(400, error.message);
        throw error;
      }
    }
    // Durable conversations are dark: history loading + turn persistence
    // run only while ATHENA_CONVERSATIONS_ENABLED is on. While off, a
    // conversationId keeps its legacy echo-only behavior (no history, no
    // persistence) so existing clients do not break.
    const conversationsEnabled = isAthenaConversationsEnabled();

    // Fluid PR-4: this route runs outside the request-scoped RLS transaction
    // (mounted before databaseSession), so the Gemini wait holds no pool
    // connection. Establish the validated session actor — from requireAuth,
    // never from the request body — for this request's async context; every
    // Athena persist below opens its own short RLS session from it.
    await runWithSessionActor(auth, async () => {
      const canonicalRole = normalizeRole(auth.role);
      const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : randomUUID();
      const controller = new AbortController();
      const onResponseClose = () => { if (!res.writableEnded) controller.abort(); };
      res.once("close", onResponseClose);

      try {
        const requestAuditStore = createTerminalTrackingAthenaAuditStore(auditStore);
        try {
          await requestAuditStore.record(buildAthenaSecurityAuditEvent({
            eventType: "authentication_succeeded", organization: orgId, actor: { userId: auth.userId, role: canonicalRole }, outcome: "allowed", metadata: { eventSource: "athena_controller", channel: body.interaction?.channel ?? "text" }, requestId,
          }));
        } catch {}

        // Stored-photo resolution + conversation history load happen
        // before the kernel call, each in its own short boundary (storage
        // download / short RLS transaction) — never across the provider
        // wait (Fluid PR-4 posture).
        let photo = body.photo;
        let storedPhotoAttachment: ProjectPhotoAttachmentRef | null = null;
        if (body.storedPhoto) {
          try {
            const resolved = await resolveProjectPhotoForIntake(
              { orgId, userId: auth.userId },
              { ...body.storedPhoto, source: "jobsite_photo" },
              { readObject: createSupabaseStoredObjectReader() },
            );
            photo = resolved.photoBase64;
            storedPhotoAttachment = resolved.attachment;
          } catch (error) {
            if (error instanceof MaterialIntakeExtractionError) {
              throw new ApiError(error.code.endsWith("_not_found") ? 404 : 400, error.message);
            }
            throw error;
          }
        }
        let preparedConversation: PreparedChatConversation | null = null;
        if (conversationsEnabled && body.conversationId) {
          try {
            preparedConversation = await runInDatabaseTransaction(basePrisma, () =>
              prepareChatConversation(conversationStore, { orgId, userId: auth.userId }, body.conversationId!),
            );
          } catch (error) {
            if (error instanceof AthenaTransportError) {
              throw new ApiError(error.code === "conversation_archived" ? 409 : 404, error.message);
            }
            throw error;
          }
        }

        const requestIdempotency = createRequestIdempotencyStore(idempotencyStore, requestId);
        const requestToolRegistry = createChannelAwareAthenaToolRegistry(toolRegistry, body.interaction);
        const result = await service.handleRequest({
          request: { message: body.message, photo, conversationId: body.conversationId, conversationHistory: preparedConversation?.history, conversationHistoryTruncated: preparedConversation?.historyTruncated, selectedScope: body.selectedScope, requestSource: "http", interaction: body.interaction },
          actor: { userId: auth.userId, orgId, role: canonicalRole, permissions: [...(auth.permissions ?? getRolePermissions(auth.role))] },
          requestId,
          readOrganizationPolicy: () => getAthenaOrganizationPolicy(auth),
          clientSignal: controller.signal,
          toolRegistry: requestToolRegistry,
          idempotencyKey: body.idempotencyKey,
          idempotencyStore: requestIdempotency.store,
          auditStore: requestAuditStore,
        });

        await requestIdempotency.releaseIncomplete();

        // Persist the live exchange into the durable conversation (dark
        // slice). A persistence failure never fails the chat answer the
        // user already earned — it surfaces as a warning so the UI does
        // not claim the turn was preserved when it was not.
        if (preparedConversation) {
          try {
            await runInDatabaseTransaction(basePrisma, () =>
              persistChatTurns(conversationStore, { orgId, userId: auth.userId }, preparedConversation.conversationId, {
                userText: body.message,
                athenaText: result.message ?? result.summary,
                channel: body.dictation ? "voice" : photo ? "photo" : "text",
                attachment: storedPhotoAttachment,
                dictation: dictationProvenance,
                clientTurnId: body.idempotencyKey ?? requestId,
              }),
            );
          } catch {
            result.warnings.push({
              code: "athena_conversation_persist_failed",
              message: "This exchange could not be saved to the conversation history.",
            });
          }
        }
        if (!requestAuditStore.hasTerminalEvent(result.executionId)) {
          await requestAuditStore.record({
            id: randomUUID(), timestamp: new Date(), actor: { userId: auth.userId, role: canonicalRole }, organization: orgId, eventType: result.success ? "execution_completed" : "failure",
            metadata: { finalState: result.state, reasonCode: result.error?.code ?? (result.success ? "request_completed" : "athena_request_failed"), channel: body.interaction?.channel ?? "text" },
            requestId, traceId: result.traceId, executionId: result.executionId,
          });
        }
        res.status(resolveStatusCode(result)).json(result);
      } finally {
        res.removeListener("close", onResponseClose);
      }
    });
  },
};
