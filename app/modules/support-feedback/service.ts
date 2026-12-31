import { ApiError } from "../../backend/middleware/errorHandler";
import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";

/**
 * S093 in-product feedback and support triage (dark). Contextual beta
 * feedback into a governed, org-scoped queue: severity, workflow
 * location, owner, resolution, append-only triage audit, and P0/P1
 * escalation due-times. Diagnostics are stored ONLY with explicit
 * consent and ONLY allowlisted keys — never secrets, tokens, or
 * customer data; the DTO states exactly what was shared.
 * Dark behind SUPPORT_FEEDBACK_ENABLED (exact "true"),
 * production-fenced; 404 while OFF (controller). Nothing is sent.
 */
type Env = Record<string, string | undefined>;
export const isSupportFeedbackEnabled = (env: Env = process.env) =>
  env.SUPPORT_FEEDBACK_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" && env.TRADEOS_ENVIRONMENT !== "production";

export const feedbackSeverities = ["P0","P1","P2","P3"] as const;
export type FeedbackSeverity = (typeof feedbackSeverities)[number];
export const feedbackCategories = ["bug","usability","data","performance","other"] as const;
export const feedbackStatuses = ["open","triaged","in_progress","resolved","wont_fix"] as const;
export type FeedbackStatus = (typeof feedbackStatuses)[number];

/** The only diagnostic keys that may ever be stored, with consent. */
export const DIAGNOSTIC_KEYS = ["appVersion","viewportWidth","viewportHeight","browserFamily","osFamily"] as const;
export const DIAGNOSTICS_DISCLOSURE =
  "With your consent we store only: app version, viewport size, browser family, and OS family. No passwords, tokens, customer records, or message content beyond what you wrote above.";

const ESCALATION_HOURS: Record<FeedbackSeverity, number | null> = { P0: 4, P1: 24, P2: 72, P3: null };
export function escalationDueAt(severity: FeedbackSeverity, from = new Date()): Date | null {
  const hours = ESCALATION_HOURS[severity];
  return hours === null ? null : new Date(from.getTime() + hours * 3600_000);
}

export function sanitizeDiagnostics(
  consent: boolean, diagnostics: Record<string, unknown> | undefined,
): Record<string, string | number> | null {
  if (!consent) {
    if (diagnostics && Object.keys(diagnostics).length > 0)
      throw new ApiError(400, "Diagnostics require explicit consent");
    return null;
  }
  if (!diagnostics) return null;
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(diagnostics)) {
    if (!(DIAGNOSTIC_KEYS as readonly string[]).includes(key))
      throw new ApiError(400, `Diagnostic key not allowed: ${key}`);
    if (typeof value === "string") {
      if (value.length > 64 || /token|secret|password|bearer/i.test(value))
        throw new ApiError(400, `Diagnostic value not allowed: ${key}`);
      out[key] = value;
    } else if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000) {
      out[key] = value;
    } else throw new ApiError(400, `Diagnostic value not allowed: ${key}`);
  }
  return Object.keys(out).length ? out : null;
}

export interface FeedbackDTO {
  id: string; severity: FeedbackSeverity; category: string; workflowLocation: string;
  message: string; diagnosticsConsent: boolean; diagnostics: unknown;
  diagnosticsDisclosure: string; status: FeedbackStatus; ownerUserId: string | null;
  resolution: string; escalationDueAt: string | null; reporterUserId: string;
  createdAt: string; updatedAt: string;
}
type Row = {
  id: string; severity: string; category: string; workflowLocation: string; message: string;
  diagnosticsConsent: boolean; diagnosticsJson: unknown; status: string;
  ownerUserId: string | null; resolution: string; escalationDueAt: Date | null;
  reporterUserId: string; createdAt: Date; updatedAt: Date;
};
const toDTO = (r: Row): FeedbackDTO => ({
  id: r.id, severity: r.severity as FeedbackSeverity, category: r.category,
  workflowLocation: r.workflowLocation, message: r.message,
  diagnosticsConsent: r.diagnosticsConsent, diagnostics: r.diagnosticsJson ?? null,
  diagnosticsDisclosure: DIAGNOSTICS_DISCLOSURE, status: r.status as FeedbackStatus,
  ownerUserId: r.ownerUserId, resolution: r.resolution,
  escalationDueAt: r.escalationDueAt?.toISOString() ?? null,
  reporterUserId: r.reporterUserId, createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

export class SupportFeedbackService {
  constructor(private readonly db: typeof prisma = prisma) {}

  async create(input: {
    orgId: string; reporterUserId: string; severity: FeedbackSeverity;
    category: string; workflowLocation: string; message: string;
    diagnosticsConsent?: boolean; diagnostics?: Record<string, unknown>;
  }): Promise<FeedbackDTO> {
    if (!(feedbackSeverities as readonly string[]).includes(input.severity)) throw new ApiError(400, "Unknown severity");
    if (!(feedbackCategories as readonly string[]).includes(input.category)) throw new ApiError(400, "Unknown category");
    const location = input.workflowLocation.trim();
    if (!location || location.length > 200 || /[?#]/.test(location))
      throw new ApiError(400, "workflowLocation must be a plain location label without query or fragment");
    const message = input.message.trim();
    if (!message || message.length > 4000) throw new ApiError(400, "message must be 1-4000 characters");
    const consent = input.diagnosticsConsent === true;
    const diagnostics = sanitizeDiagnostics(consent, input.diagnostics);
    return runInDatabaseTransaction(this.db, async (tx) => {
      const row = await tx.supportFeedbackItem.create({
        data: {
          orgId: input.orgId, reporterUserId: input.reporterUserId, severity: input.severity,
          category: input.category, workflowLocation: location, message,
          diagnosticsConsent: consent, diagnosticsJson: (diagnostics ?? Prisma.DbNull) as never,
          escalationDueAt: escalationDueAt(input.severity),
        },
      });
      await tx.supportFeedbackEvent.create({
        data: { orgId: input.orgId, feedbackId: row.id, actorUserId: input.reporterUserId,
          eventType: "created", payloadJson: { severity: input.severity, diagnosticsConsent: consent } },
      });
      return toDTO(row as Row);
    });
  }

  async listQueue(orgId: string, status?: FeedbackStatus): Promise<FeedbackDTO[]> {
    const rows = await this.db.supportFeedbackItem.findMany({
      where: { orgId, ...(status ? { status } : {}) },
      orderBy: [{ severity: "asc" }, { createdAt: "asc" }], take: 200,
    });
    return (rows as Row[]).map(toDTO);
  }

  async triage(input: {
    orgId: string; actorUserId: string; id: string;
    status?: FeedbackStatus; ownerUserId?: string | null; resolution?: string;
  }): Promise<FeedbackDTO> {
    const existing = await this.db.supportFeedbackItem.findFirst({ where: { id: input.id, orgId: input.orgId } });
    if (!existing) throw new ApiError(404, "Feedback item not found");
    if (input.status && !(feedbackStatuses as readonly string[]).includes(input.status))
      throw new ApiError(400, "Unknown status");
    const resolution = input.resolution?.trim();
    if (resolution !== undefined && resolution.length > 2000) throw new ApiError(400, "resolution too long");
    const mergedStatus = input.status ?? existing.status;
    if ((mergedStatus === "resolved" || mergedStatus === "wont_fix") && !(resolution ?? existing.resolution))
      throw new ApiError(400, "Closing feedback requires a resolution note");
    if (input.ownerUserId) {
      const member = await this.db.organizationMembership.findFirst({
        where: { orgId: input.orgId, userId: input.ownerUserId, status: "active" },
      });
      if (!member) throw new ApiError(400, "Owner must be an active member of this organization");
    }
    return runInDatabaseTransaction(this.db, async (tx) => {
      const locked = await tx.$queryRaw<Array<{ status: string; resolution: string }>>(
        Prisma.sql`SELECT status, resolution FROM public.support_feedback_items
          WHERE id = ${input.id}::uuid AND org_id = ${input.orgId}::uuid FOR UPDATE`);
      if (!locked.length) throw new ApiError(404, "Feedback item not found");
      const lockedStatus = input.status ?? locked[0].status;
      if ((lockedStatus === "resolved" || lockedStatus === "wont_fix") &&
          !(resolution ?? locked[0].resolution))
        throw new ApiError(400, "Closing feedback requires a resolution note");
      const row = await tx.supportFeedbackItem.update({
        where: { id: input.id, orgId: input.orgId },
        data: {
          ...(input.status ? { status: input.status } : {}),
          ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId } : {}),
          ...(resolution !== undefined ? { resolution } : {}),
        },
      });
      await tx.supportFeedbackEvent.create({
        data: { orgId: input.orgId, feedbackId: input.id, actorUserId: input.actorUserId,
          eventType: "triaged",
          payloadJson: { from: locked[0].status, to: row.status, ownerUserId: row.ownerUserId } },
      });
      return toDTO(row as Row);
    });
  }
}
