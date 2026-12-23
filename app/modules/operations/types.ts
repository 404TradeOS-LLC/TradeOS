// S077 retry and dead-letter operator controls
// (docs/architecture/S077_RETRY_DEAD_LETTER_OPERATOR_CONTROLS_PLAN.md).
// Org-scoped owner/admin only; no cross-tenant/platform surface, no
// password-reset row visibility, terminal email is never resent.

export interface OperatorActor {
  userId: string;
  orgId: string;
  role: string;
}

export const OPERATOR_ROLES = ["owner", "admin"] as const;

export function isOperatorRole(role: string): boolean {
  return (OPERATOR_ROLES as readonly string[]).includes(role);
}

/** Dedicated default-off-until-evidence gate for operator mutations. */
export function isOperatorMutationsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.OPERATOR_CONTROLS_MUTATIONS_ENABLED?.trim().toLowerCase() === "true";
}

export class OperatorError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "OperatorError";
  }
}

export interface OperatorEmailOutboxRow {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  nextAttemptAt: string;
  firstAttemptAt: string | null;
  lastFailureCode: string | null;
  providerMessageId: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** True once an operator has marked a terminal row reviewed (audit-backed). */
  reviewed: boolean;
  /** Re-issuance guidance for terminal rows; never a resend. */
  reissuance: { path: string; warning: string } | null;
}

export interface OperatorAthenaDeliveryRow {
  id: string;
  eventId: string;
  eventType: string | null;
  subscriberId: string;
  status: string;
  attemptCount: number;
  nextAttemptAt: string;
  lastError: string | null;
  lastAttemptAt: string | null;
  succeededAt: string | null;
  isReplay: boolean;
  replayedFromId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OperatorAthenaDeadLetterRow {
  id: string;
  deliveryId: string;
  eventId: string;
  eventType: string | null;
  subscriberId: string;
  failureReason: string;
  attemptCount: number;
  createdAt: string;
  resolvedAt: string | null;
  resolution: string | null;
  replayDeliveryId: string | null;
  /** Only on detail reads (audited); list reads omit the snapshot. */
  payloadSnapshot?: unknown;
}

export interface OperatorJobRunRow {
  id: string;
  jobName: string;
  status: string;
  attempt: number;
  correlationId: string;
  failureCode: string | null;
  counts: Record<string, unknown>;
  triggeredByUserId: string | null;
  triggerSource: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface OperatorAuditInput {
  actor: OperatorActor;
  seam: "email_outbox" | "athena_events" | "supplier_sync";
  action: "inspect" | "dispatch_now" | "replay" | "mark_reviewed" | "rerun";
  targetId: string;
  beforeStatus?: string | null;
  afterStatus?: string | null;
  outcome: "succeeded" | "refused" | "failed" | "skipped";
  metadata?: Record<string, unknown>;
}

export interface PageInput {
  limit: number;
  offset: number;
}

export function clampPage(input: { limit?: number; offset?: number }): PageInput {
  const limit = Number.isFinite(input.limit) ? Math.floor(input.limit as number) : 50;
  const offset = Number.isFinite(input.offset) ? Math.floor(input.offset as number) : 0;
  return { limit: Math.min(Math.max(limit, 1), 200), offset: Math.min(Math.max(offset, 0), 100_000) };
}
