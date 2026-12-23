import { basePrisma } from "../../db/client";
import { emailOutboxStore } from "../../db/emailOutboxStore";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { getDefaultAthenaEventService } from "../athena-events/service";
import type { AthenaEventDispatchDueSummary } from "../athena-events/dispatch";
import { dispatchEmailOutboxRowImmediately, type EmailOutboxDispatchSummary } from "../email/outboxDispatcher";
import { parseSupplierPriceSyncJobSpecs, runSupplierPriceSyncJobs } from "../supplier-integration/scheduler";
import type { SupplierPriceSyncJobOutcome } from "../supplier-integration/types";
import { createPrismaOperationsStore, type OperationsStore } from "./store";
import {
  clampPage,
  isOperatorMutationsEnabled,
  isOperatorRole,
  OperatorError,
  type OperatorActor,
} from "./types";

/**
 * S077 operator service. Every method re-checks owner/admin at the service
 * layer (route checks are not the only gate), org always comes from the
 * authenticated actor, and every mutation writes an append-only
 * operator_action_audit row. Mutations are flag-gated
 * (OPERATOR_CONTROLS_MUTATIONS_ENABLED, default off until staging
 * evidence); reads are not.
 *
 * Transaction posture: the router mounts before databaseSession (like the
 * Athena chat route) because email dispatch and supplier re-runs open their
 * own sessions/connections and must not wait behind a request transaction
 * holding the sole pool connection. Tenant-scoped reads/writes here open
 * short RLS sessions from the validated session actor via withSession.
 */

export interface OperationsServiceDeps {
  store?: OperationsStore;
  env?: NodeJS.ProcessEnv;
  withSession?: <T>(operation: () => Promise<T>) => Promise<T>;
  dispatchEmailRow?: (id: string) => Promise<EmailOutboxDispatchSummary>;
  replayAthenaDeadLetter?: (actor: OperatorActor, deadLetterId: string) => Promise<{ id: string; status: string }>;
  dispatchAthenaDue?: (orgId: string, limit: number) => Promise<AthenaEventDispatchDueSummary>;
  rerunSupplierSync?: (actor: OperatorActor) => Promise<SupplierPriceSyncJobOutcome[]>;
}

function assertOperator(actor: OperatorActor): void {
  if (!actor.orgId || !actor.userId || !isOperatorRole(actor.role)) {
    throw new OperatorError(403, "Operator access requires an owner or admin role", "operator_forbidden");
  }
}

export function createOperationsService(deps: OperationsServiceDeps = {}) {
  const store = deps.store ?? createPrismaOperationsStore();
  const env = deps.env ?? process.env;
  const withSession =
    deps.withSession ?? (<T>(operation: () => Promise<T>) => runInDatabaseTransaction(basePrisma, () => operation()));
  const dispatchEmailRow =
    deps.dispatchEmailRow ?? ((id: string) => dispatchEmailOutboxRowImmediately(emailOutboxStore, id, { waitMs: 0 }));
  const replayAthenaDeadLetter =
    deps.replayAthenaDeadLetter ??
    (async (actor: OperatorActor, deadLetterId: string) => {
      const delivery = await getDefaultAthenaEventService().replayDeadLetter(
        actor.orgId,
        { type: "user", id: actor.userId, orgId: actor.orgId, role: actor.role },
        deadLetterId,
      );
      return { id: delivery.id, status: delivery.status };
    });
  const dispatchAthenaDue =
    deps.dispatchAthenaDue ?? ((orgId: string, limit: number) => getDefaultAthenaEventService().dispatchDue(orgId, limit));
  const rerunSupplierSync =
    deps.rerunSupplierSync ??
    (async (actor: OperatorActor) => {
      const specs = parseSupplierPriceSyncJobSpecs(env.SUPPLIER_PRICE_SYNC_JOBS).filter(
        (spec) => spec.orgId === actor.orgId,
      );
      return runSupplierPriceSyncJobs(specs, { triggerSource: "operator", triggeredByUserId: actor.userId });
    });

  function assertMutationsEnabled(): void {
    if (!isOperatorMutationsEnabled(env)) {
      throw new OperatorError(404, "Operator mutations are not enabled", "operator_mutations_disabled");
    }
  }

  return {
    mutationsEnabled: () => isOperatorMutationsEnabled(env),

    async listEmailOutbox(actor: OperatorActor, input: { status?: string; limit?: number; offset?: number }) {
      assertOperator(actor);
      const page = clampPage(input);
      const rows = await store.listEmailOutbox(actor.orgId, input.status, page);
      return { rows, ...page };
    },

    async listAthenaDeliveries(actor: OperatorActor, input: { status?: string; limit?: number; offset?: number }) {
      assertOperator(actor);
      const page = clampPage(input);
      const rows = await withSession(() => store.listAthenaDeliveries(actor.orgId, input.status, page));
      return { rows, ...page };
    },

    async listAthenaDeadLetters(actor: OperatorActor, input: { limit?: number; offset?: number }) {
      assertOperator(actor);
      const page = clampPage(input);
      const rows = await withSession(() => store.listAthenaDeadLetters(actor.orgId, page));
      return { rows, ...page };
    },

    /** Detail view exposes the payload snapshot, so the inspect is audited. */
    async getAthenaDeadLetter(actor: OperatorActor, id: string) {
      assertOperator(actor);
      return withSession(async () => {
        const row = await store.getAthenaDeadLetter(actor.orgId, id);
        if (!row) throw new OperatorError(404, "Dead letter not found", "not_found");
        await store.recordAudit({
          actor, seam: "athena_events", action: "inspect", targetId: id,
          beforeStatus: row.resolution ?? "unresolved", afterStatus: row.resolution ?? "unresolved",
          outcome: "succeeded",
        });
        return row;
      });
    },

    async listJobRuns(actor: OperatorActor, input: { jobName?: string; limit?: number; offset?: number }) {
      assertOperator(actor);
      const page = clampPage(input);
      const rows = await withSession(() => store.listJobRuns(actor.orgId, input.jobName, page));
      return { rows, ...page };
    },

    /**
     * Email pending (including retry-scheduled): make due, then dispatch
     * through the existing targeted claim seam. Terminal rows are refused
     * here and structurally cannot be made due.
     */
    async dispatchEmailNow(actor: OperatorActor, id: string) {
      assertOperator(actor);
      assertMutationsEnabled();
      const row = await store.getEmailOutbox(actor.orgId, id);
      if (!row) throw new OperatorError(404, "Email outbox row not found", "not_found");
      if (row.status !== "pending") {
        await withSession(() =>
          store.recordAudit({
            actor, seam: "email_outbox", action: "dispatch_now", targetId: id,
            beforeStatus: row.status, afterStatus: row.status, outcome: "refused",
            metadata: { reason: "not_pending" },
          }),
        );
        throw new OperatorError(
          409,
          row.status === "sending"
            ? "Email is already being dispatched"
            : "Terminal email is never resent; mark it reviewed and re-issue from the original flow",
          "email_not_dispatchable",
        );
      }
      const madeDue = await store.makeEmailDue(actor.orgId, id);
      const summary = madeDue
        ? await dispatchEmailRow(id)
        : { claimed: 0, sent: 0, retryScheduled: 0, deadLettered: 0, released: 0, skippedConfiguration: false };
      const after = await store.getEmailOutbox(actor.orgId, id);
      await withSession(() =>
        store.recordAudit({
          actor, seam: "email_outbox", action: "dispatch_now", targetId: id,
          beforeStatus: row.status, afterStatus: after?.status ?? row.status,
          outcome: summary.claimed > 0 ? "succeeded" : "skipped",
          metadata: {
            claimed: summary.claimed, sent: summary.sent,
            retryScheduled: summary.retryScheduled, deadLettered: summary.deadLettered,
            skippedConfiguration: summary.skippedConfiguration,
          },
        }),
      );
      return { id, beforeStatus: row.status, afterStatus: after?.status ?? row.status, summary };
    },

    /** Terminal email disposition: audited mark-reviewed, never a resend. */
    async markEmailReviewed(actor: OperatorActor, id: string) {
      assertOperator(actor);
      assertMutationsEnabled();
      const row = await store.getEmailOutbox(actor.orgId, id);
      if (!row) throw new OperatorError(404, "Email outbox row not found", "not_found");
      if (row.status !== "dead_letter" && row.status !== "sent") {
        throw new OperatorError(409, "Only terminal email rows can be marked reviewed", "email_not_terminal");
      }
      const alreadyReviewed = await withSession(async () => {
        if (await store.hasMarkReviewed(actor.orgId, id)) return true;
        await store.recordAudit({
          actor, seam: "email_outbox", action: "mark_reviewed", targetId: id,
          beforeStatus: row.status, afterStatus: row.status, outcome: "succeeded",
          metadata: { kind: row.kind },
        });
        return false;
      });
      return { id, status: row.status, reviewed: true, alreadyReviewed, reissuance: row.reissuance };
    },

    /** Guarded single-flight Athena dead-letter replay + audit, one session. */
    async replayAthenaDeadLetter(actor: OperatorActor, id: string) {
      assertOperator(actor);
      assertMutationsEnabled();
      // Refusals audit in the session and throw after it commits, so the
      // refused-attempt audit row is not rolled back with the error.
      const result = await withSession(async () => {
        const existing = await store.getAthenaDeadLetter(actor.orgId, id);
        if (!existing) return { kind: "not_found" as const };
        if (existing.resolvedAt) {
          await store.recordAudit({
            actor, seam: "athena_events", action: "replay", targetId: id,
            beforeStatus: existing.resolution ?? "resolved",
            afterStatus: existing.resolution ?? "resolved",
            outcome: "refused", metadata: { reason: "already_resolved" },
          });
          return { kind: "already_resolved" as const };
        }
        const delivery = await replayAthenaDeadLetter(actor, id);
        await store.recordAudit({
          actor, seam: "athena_events", action: "replay", targetId: id,
          beforeStatus: "unresolved", afterStatus: "replayed", outcome: "succeeded",
          metadata: { replayDeliveryId: delivery.id },
        });
        return { kind: "replayed" as const, deadLetterId: id, replayDeliveryId: delivery.id, status: delivery.status };
      });
      if (result.kind === "not_found") throw new OperatorError(404, "Dead letter not found", "not_found");
      if (result.kind === "already_resolved") {
        throw new OperatorError(409, "Dead letter was already replayed or dismissed", "already_resolved");
      }
      return { deadLetterId: result.deadLetterId, replayDeliveryId: result.replayDeliveryId, status: result.status };
    },

    /** Operator dispatch-now for the caller's own org only. */
    async dispatchAthenaNow(actor: OperatorActor, limit?: number) {
      assertOperator(actor);
      assertMutationsEnabled();
      const bounded = Math.min(Math.max(Math.floor(limit ?? 50) || 50, 1), 500);
      return withSession(async () => {
        const summary = await dispatchAthenaDue(actor.orgId, bounded);
        await store.recordAudit({
          actor, seam: "athena_events", action: "dispatch_now", targetId: actor.orgId,
          outcome: "succeeded", metadata: { ...summary },
        });
        return summary;
      });
    },

    /**
     * Supplier re-run for env-configured targets of the caller's org only,
     * through the existing idempotent job (advisory lock + proposal dedupe;
     * the ABC user-present block is unchanged).
     */
    async rerunSupplierSync(actor: OperatorActor) {
      assertOperator(actor);
      assertMutationsEnabled();
      const outcomes = await rerunSupplierSync(actor);
      const summary = {
        targets: outcomes.length,
        succeeded: outcomes.filter((outcome) => outcome.status === "succeeded").length,
        failed: outcomes.filter((outcome) => outcome.status !== "succeeded").length,
        proposed: outcomes.reduce((total, outcome) => total + (outcome.result?.proposed ?? 0), 0),
        skipped: outcomes.reduce((total, outcome) => total + (outcome.result?.skipped ?? 0), 0),
      };
      await withSession(() =>
        store.recordAudit({
          actor, seam: "supplier_sync", action: "rerun", targetId: actor.orgId,
          outcome: summary.targets === 0 ? "skipped" : summary.failed > 0 ? "failed" : "succeeded",
          metadata: { ...summary },
        }),
      );
      return summary;
    },
  };
}

export type OperationsService = ReturnType<typeof createOperationsService>;

let defaultService: OperationsService | undefined;
export function getOperationsService(): OperationsService {
  defaultService ??= createOperationsService();
  return defaultService;
}
