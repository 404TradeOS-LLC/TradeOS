import { ApiError } from "../../backend/middleware/errorHandler";
import { prisma } from "../../db/client";

/**
 * S092 beta tenant lifecycle tooling (dark). Repeatable, auditable,
 * reversible-where-possible lifecycle record for the caller's OWN org:
 * provision / invite / training / health_check / suspension /
 * reactivation / export / offboarding. Suspension and offboarding are
 * recorded states only — this surface never suspends auth, deletes
 * data, sends invites, or mutates production. Export records a
 * counts-only manifest (no customer data leaves through here); the
 * governed data export itself stays the manual/approved path.
 * Dark behind BETA_TENANT_LIFECYCLE_ENABLED (exact "true"),
 * production-fenced on any host; 404 while OFF (controller).
 */
type Env = Record<string, string | undefined>;
export const isBetaTenantLifecycleEnabled = (env: Env = process.env) =>
  env.BETA_TENANT_LIFECYCLE_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" && env.TRADEOS_ENVIRONMENT !== "production";

export const lifecycleSteps = ["provision","invite","training","health_check","suspension","reactivation","export","offboarding"] as const;
export type LifecycleStep = (typeof lifecycleSteps)[number];
export const lifecycleStatuses = ["completed","blocked","skipped"] as const;
export type LifecycleStatus = (typeof lifecycleStatuses)[number];

export interface LifecycleEventDTO {
  id: string; step: LifecycleStep; status: LifecycleStatus; note: string;
  detail: unknown; actorUserId: string; createdAt: string;
}
export interface LifecycleStateDTO {
  tenantStatus: "active" | "suspended" | "offboarded";
  completedSteps: LifecycleStep[];
  health: { activeMembers: number; pendingInvites: number; onboardingStatus: string | null };
  events: LifecycleEventDTO[];
}

/** Pure derived state from the append-only event log (latest wins). */
export function deriveLifecycleState(events: Array<{ step: string; status: string }>) {
  const completed = new Set<LifecycleStep>();
  let tenantStatus: LifecycleStateDTO["tenantStatus"] = "active";
  for (const e of [...events].reverse()) { // oldest first
    if (e.status !== "completed") continue;
    if ((lifecycleSteps as readonly string[]).includes(e.step)) completed.add(e.step as LifecycleStep);
    if (e.step === "suspension") tenantStatus = "suspended";
    if (e.step === "reactivation") tenantStatus = "active";
    if (e.step === "offboarding") tenantStatus = "offboarded";
  }
  return { tenantStatus, completedSteps: [...completed] };
}

type Db = Pick<typeof prisma, "betaTenantLifecycleEvent" | "organizationMembership" | "organizationInvite" | "organizationOnboardingState" | "project" | "customer" | "job">;

export class BetaTenantLifecycleService {
  constructor(private readonly db: Db = prisma) {}

  async getState(orgId: string): Promise<LifecycleStateDTO> {
    const [events, completedHistory, activeMembers, pendingInvites, onboarding] = await Promise.all([
      this.db.betaTenantLifecycleEvent.findMany({ where: { orgId }, orderBy: { createdAt: "desc" }, take: 100 }),
      // Authoritative derivation uses the complete completed history, so
      // >100 blocked/skipped events can never bury an offboarding/export.
      this.db.betaTenantLifecycleEvent.findMany({
        where: { orgId, status: "completed" }, orderBy: { createdAt: "desc" },
        select: { step: true, status: true },
      }),
      this.db.organizationMembership.count({ where: { orgId, status: "active" } }),
      this.db.organizationInvite.count({ where: { orgId, status: "pending" } }),
      this.db.organizationOnboardingState.findFirst({ where: { orgId }, select: { status: true } }),
    ]);
    const derived = deriveLifecycleState(completedHistory);
    return {
      ...derived,
      health: { activeMembers, pendingInvites, onboardingStatus: onboarding?.status ?? null },
      events: events.map((e) => ({
        id: e.id, step: e.step as LifecycleStep, status: e.status as LifecycleStatus,
        note: e.note, detail: e.detailJson, actorUserId: e.actorUserId,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }

  async recordStep(input: {
    orgId: string; actorUserId: string; step: LifecycleStep;
    status: LifecycleStatus; note?: string;
  }): Promise<LifecycleEventDTO> {
    if (!(lifecycleSteps as readonly string[]).includes(input.step)) throw new ApiError(400, "Unknown lifecycle step");
    if (!(lifecycleStatuses as readonly string[]).includes(input.status)) throw new ApiError(400, "Unknown lifecycle status");
    const note = (input.note ?? "").trim();
    if (note.length > 1000) throw new ApiError(400, "note must be 1000 characters or fewer");
    const state = await this.getState(input.orgId);
    if (state.tenantStatus === "offboarded" && input.status === "completed")
      throw new ApiError(409, "Tenant is offboarded; no further lifecycle steps can complete");
    if (input.step === "provision" && input.status === "completed" && state.completedSteps.includes("provision"))
      throw new ApiError(409, "Provision step already completed");
    if (input.step === "suspension" && input.status === "completed") {
      if (!note) throw new ApiError(400, "Suspension requires a reason note");
      if (state.tenantStatus === "suspended") throw new ApiError(409, "Tenant is already suspended");
    }
    if (input.step === "reactivation" && input.status === "completed" && state.tenantStatus !== "suspended")
      throw new ApiError(409, "Only a suspended tenant can be reactivated");
    if (input.step === "offboarding" && input.status === "completed") {
      if (!note) throw new ApiError(400, "Offboarding requires a reason note");
      if (!state.completedSteps.includes("export"))
        throw new ApiError(409, "Complete the export step before offboarding");
    }
    // Health check and export attach a counts-only manifest: proof the
    // step ran, with no customer data in the record.
    let detail: Record<string, unknown> = {};
    if (input.step === "health_check") detail = { health: state.health };
    if (input.step === "export" && input.status === "completed") {
      const [customers, projects, jobs] = await Promise.all([
        this.db.customer.count({ where: { orgId: input.orgId } }),
        this.db.project.count({ where: { orgId: input.orgId } }),
        this.db.job.count({ where: { orgId: input.orgId } }),
      ]);
      detail = { manifest: { customers, projects, jobs, countsOnly: true } };
    }
    const row = await this.db.betaTenantLifecycleEvent.create({
      data: { orgId: input.orgId, actorUserId: input.actorUserId, step: input.step, status: input.status, note, detailJson: detail as never },
    });
    return { id: row.id, step: row.step as LifecycleStep, status: row.status as LifecycleStatus, note: row.note, detail: row.detailJson, actorUserId: row.actorUserId, createdAt: row.createdAt.toISOString() };
  }
}
