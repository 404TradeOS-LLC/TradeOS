import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { basePrisma, prisma } from "../../db/client";
import type {
  OperatorAthenaDeadLetterRow,
  OperatorAthenaDeliveryRow,
  OperatorAuditInput,
  OperatorEmailOutboxRow,
  OperatorJobRunRow,
  PageInput,
} from "./types";

/**
 * S077 persistence. Email reads/make-due go through the tradeos_private
 * SECURITY DEFINER functions on basePrisma (outside the request
 * transaction, exactly like the S074 claim store): the functions carry the
 * org filter and redacted column list internally, and make-due must commit
 * before the targeted claim can see the row as due. Everything else runs
 * on the request-scoped session client so forced RLS applies.
 */

interface EmailRow {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  next_attempt_at: Date;
  first_attempt_at: Date | null;
  last_failure_code: string | null;
  provider_message_id: string | null;
  sent_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

function reissuanceFor(kind: string, status: string): OperatorEmailOutboxRow["reissuance"] {
  if (status !== "dead_letter" && status !== "sent") return null;
  if (kind === "invoice_sent" || kind === "proposal_sent") {
    return {
      path: "/projects",
      warning:
        "Terminal email is never resent (the sealed payload was wiped). Send the document again from its page instead; that queues a new email for the new send transition.",
    };
  }
  return {
    path: kind === "team_invite" ? "/settings" : "/customers",
    warning:
      "Terminal email is never resent (the sealed payload was wiped). Re-issue from the original flow instead; re-issuance revokes the prior link. The outbox cannot prove whether the prior link was consumed or revoked.",
  };
}

function toEmailRow(row: EmailRow, reviewed: boolean): OperatorEmailOutboxRow {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: new Date(row.next_attempt_at).toISOString(),
    firstAttemptAt: row.first_attempt_at ? new Date(row.first_attempt_at).toISOString() : null,
    lastFailureCode: row.last_failure_code,
    providerMessageId: row.provider_message_id,
    sentAt: row.sent_at ? new Date(row.sent_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    reviewed,
    reissuance: reissuanceFor(row.kind, row.status),
  };
}

export interface OperationsStore {
  listEmailOutbox(orgId: string, status: string | undefined, page: PageInput): Promise<OperatorEmailOutboxRow[]>;
  getEmailOutbox(orgId: string, id: string): Promise<OperatorEmailOutboxRow | null>;
  makeEmailDue(orgId: string, id: string): Promise<boolean>;
  listAthenaDeliveries(orgId: string, status: string | undefined, page: PageInput): Promise<OperatorAthenaDeliveryRow[]>;
  listAthenaDeadLetters(orgId: string, page: PageInput): Promise<OperatorAthenaDeadLetterRow[]>;
  getAthenaDeadLetter(orgId: string, id: string): Promise<OperatorAthenaDeadLetterRow | null>;
  listJobRuns(orgId: string, jobName: string | undefined, page: PageInput): Promise<OperatorJobRunRow[]>;
  recordAudit(input: OperatorAuditInput): Promise<void>;
  hasMarkReviewed(orgId: string, targetId: string): Promise<boolean>;
  reviewedTargetIds(orgId: string, targetIds: string[]): Promise<Set<string>>;
}

export function createPrismaOperationsStore(): OperationsStore {
  const store: OperationsStore = {
    async listEmailOutbox(orgId, status, page) {
      const rows = await basePrisma.$queryRaw<EmailRow[]>(Prisma.sql`
        select id::text as id, kind, status, attempts, next_attempt_at,
               first_attempt_at, last_failure_code, provider_message_id,
               sent_at, created_at, updated_at
        from tradeos_private.list_email_outbox_for_operator(
          ${orgId}::uuid,
          ${status ?? null},
          ${page.limit}::integer,
          ${page.offset}::integer
        )
      `);
      const reviewed = await store.reviewedTargetIds(orgId, rows.map((row) => row.id));
      return rows.map((row) => toEmailRow(row, reviewed.has(row.id)));
    },

    async getEmailOutbox(orgId, id) {
      const rows = await basePrisma.$queryRaw<EmailRow[]>(Prisma.sql`
        select id::text as id, kind, status, attempts, next_attempt_at,
               first_attempt_at, last_failure_code, provider_message_id,
               sent_at, created_at, updated_at
        from tradeos_private.get_email_outbox_for_operator(${orgId}::uuid, ${id}::uuid)
      `);
      if (!rows[0]) return null;
      return toEmailRow(rows[0], await store.hasMarkReviewed(orgId, id));
    },

    async makeEmailDue(orgId, id) {
      const rows = await basePrisma.$queryRaw<Array<{ made_due: boolean }>>(Prisma.sql`
        select tradeos_private.make_email_outbox_due_for_operator(${orgId}::uuid, ${id}::uuid) as made_due
      `);
      return rows[0]?.made_due === true;
    },

    async listAthenaDeliveries(orgId, status, page) {
      const rows = await prisma.athenaEventDelivery.findMany({
        where: { orgId, ...(status ? { status } : {}) },
        orderBy: { createdAt: "desc" },
        take: page.limit,
        skip: page.offset,
        include: { event: { select: { type: true } } },
      });
      return rows.map((row) => ({
        id: row.id,
        eventId: row.eventId,
        eventType: row.event?.type ?? null,
        subscriberId: row.subscriberId,
        status: row.status,
        attemptCount: row.attemptCount,
        nextAttemptAt: row.nextAttemptAt.toISOString(),
        lastError: row.lastError,
        lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
        succeededAt: row.succeededAt?.toISOString() ?? null,
        isReplay: row.isReplay,
        replayedFromId: row.replayedFromId,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }));
    },

    async listAthenaDeadLetters(orgId, page) {
      const rows = await prisma.athenaEventDeadLetter.findMany({
        where: { orgId },
        orderBy: { createdAt: "desc" },
        take: page.limit,
        skip: page.offset,
        select: {
          id: true, deliveryId: true, eventId: true, subscriberId: true,
          failureReason: true, attemptCount: true, createdAt: true,
          resolvedAt: true, resolution: true, replayDeliveryId: true,
        },
      });
      const types = await eventTypes(orgId, rows.map((row) => row.eventId));
      return rows.map((row) => ({
        id: row.id,
        deliveryId: row.deliveryId,
        eventId: row.eventId,
        eventType: types.get(row.eventId) ?? null,
        subscriberId: row.subscriberId,
        failureReason: row.failureReason,
        attemptCount: row.attemptCount,
        createdAt: row.createdAt.toISOString(),
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
        resolution: row.resolution,
        replayDeliveryId: row.replayDeliveryId,
      }));
    },

    async getAthenaDeadLetter(orgId, id) {
      const row = await prisma.athenaEventDeadLetter.findFirst({ where: { id, orgId } });
      if (!row) return null;
      const types = await eventTypes(orgId, [row.eventId]);
      return {
        id: row.id,
        deliveryId: row.deliveryId,
        eventId: row.eventId,
        eventType: types.get(row.eventId) ?? null,
        subscriberId: row.subscriberId,
        failureReason: row.failureReason,
        attemptCount: row.attemptCount,
        createdAt: row.createdAt.toISOString(),
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
        resolution: row.resolution,
        replayDeliveryId: row.replayDeliveryId,
        payloadSnapshot: row.payloadSnapshotJson,
      };
    },

    async listJobRuns(orgId, jobName, page) {
      const rows = await prisma.backgroundJobRun.findMany({
        where: { orgId, ...(jobName ? { jobName } : {}) },
        orderBy: { startedAt: "desc" },
        take: page.limit,
        skip: page.offset,
      });
      return rows.map((row) => ({
        id: row.id,
        jobName: row.jobName,
        status: row.status,
        attempt: row.attempt,
        correlationId: row.correlationId,
        failureCode: row.failureCode,
        counts: (row.countsJson ?? {}) as Record<string, unknown>,
        triggeredByUserId: row.triggeredByUserId,
        triggerSource: row.triggerSource,
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
      }));
    },

    async recordAudit(input) {
      await prisma.operatorActionAudit.create({
        data: {
          id: randomUUID(),
          orgId: input.actor.orgId,
          actorUserId: input.actor.userId,
          actorRole: input.actor.role,
          seam: input.seam,
          action: input.action,
          targetId: input.targetId,
          beforeStatus: input.beforeStatus ?? null,
          afterStatus: input.afterStatus ?? null,
          outcome: input.outcome,
          metadataJson: (input.metadata ?? {}) as Prisma.InputJsonValue,
        },
      });
    },

    async hasMarkReviewed(orgId, targetId) {
      const row = await prisma.operatorActionAudit.findFirst({
        where: { orgId, seam: "email_outbox", action: "mark_reviewed", targetId, outcome: "succeeded" },
        select: { id: true },
      });
      return row !== null;
    },

    async reviewedTargetIds(orgId, targetIds) {
      if (targetIds.length === 0) return new Set();
      const rows = await prisma.operatorActionAudit.findMany({
        where: { orgId, seam: "email_outbox", action: "mark_reviewed", targetId: { in: targetIds }, outcome: "succeeded" },
        select: { targetId: true },
      });
      return new Set(rows.map((row) => row.targetId));
    },
  };
  return store;
}

async function eventTypes(orgId: string, eventIds: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(eventIds)];
  if (unique.length === 0) return new Map();
  const rows = await prisma.athenaEvent.findMany({
    where: { orgId, id: { in: unique } },
    select: { id: true, type: true },
  });
  return new Map(rows.map((row) => [row.id, row.type]));
}
