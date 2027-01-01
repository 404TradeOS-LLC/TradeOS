import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { ApiError } from "../../backend/middleware/errorHandler";
import { EstimateEngineService } from "../estimate-engine/service";
import type { EstimateDTO } from "../estimate-engine/types";
import {
  CreatePricingPolicyInput,
  PricingPolicyActor,
  PricingPolicyAuditDTO,
  PricingPolicyDTO,
  PricingPolicyMode,
  PricingPolicySuggestionDTO,
  RollbackPricingPolicyInput,
  isPricingPolicyManagerRole,
  isPricingPolicyReaderRole,
  resolveGoverningPolicy,
} from "./types";

/**
 * S081 organization pricing policy service. Owner/admin write, member
 * (dispatcher+) read of the governing suggestion, technician/portal no
 * surface. Activation and rollback mutate no estimate, proposal, or
 * invoice — a policy reaches a draft estimate only through
 * applyToEstimate, the author's explicit action. Every create /
 * activate / supersede / rollback writes its audit row in the same
 * transaction: no audit row, no activation.
 */
export class PricingPolicyService {
  private readonly estimateEngine = new EstimateEngineService();
  private readonly now: () => Date;

  constructor(options: { now?: () => Date } = {}) {
    this.now = options.now ?? (() => new Date());
  }

  async getSuggestion(actor: PricingPolicyActor): Promise<PricingPolicySuggestionDTO> {
    assertReader(actor);
    const [rows, organization] = await Promise.all([
      prisma.organizationPricingPolicy.findMany({
        where: { orgId: actor.orgId, activatedAt: { not: null } },
        orderBy: [{ effectiveFrom: "desc" }, { version: "desc" }],
      }),
      prisma.organization.findUnique({
        where: { id: actor.orgId },
        select: { defaultMarkupPercent: true },
      }),
    ]);
    const legacyDefaultMarkupPercent = toValidLegacyDefault(organization?.defaultMarkupPercent);
    const governing = resolveGoverningPolicy(rows, this.now());
    if (governing && hasValidPolicyValues(governing)) {
      const policy = toPolicyDTO(governing);
      return {
        source: "policy",
        policy,
        legacyDefaultMarkupPercent,
        suggestion: {
          mode: policy.mode,
          markupPct: policy.markupPct,
          targetMarginPct: policy.targetMarginPct,
          overheadPct: policy.overheadPct,
          policyId: policy.id,
          policyVersion: policy.version,
        },
      };
    }
    // No governing policy (or an invalid stored one, treated as unset —
    // never silently clamped into a price): the legacy Settings > Pricing
    // default remains the fallback suggestion, so existing orgs see no
    // behavior change.
    if (legacyDefaultMarkupPercent !== null && legacyDefaultMarkupPercent > 0) {
      return {
        source: "legacy",
        policy: null,
        legacyDefaultMarkupPercent,
        suggestion: {
          mode: "markup",
          markupPct: legacyDefaultMarkupPercent,
          targetMarginPct: null,
          overheadPct: 0,
          policyId: null,
          policyVersion: null,
        },
      };
    }
    return { source: "none", policy: null, legacyDefaultMarkupPercent, suggestion: null };
  }

  async listVersions(actor: PricingPolicyActor): Promise<PricingPolicyDTO[]> {
    assertManager(actor);
    const rows = await prisma.organizationPricingPolicy.findMany({
      where: { orgId: actor.orgId },
      orderBy: { version: "desc" },
      take: 100,
    });
    return rows.map(toPolicyDTO);
  }

  async listAudit(actor: PricingPolicyActor): Promise<PricingPolicyAuditDTO[]> {
    assertManager(actor);
    const rows = await prisma.organizationPricingPolicyAudit.findMany({
      where: { orgId: actor.orgId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    });
    return rows.map(toAuditDTO);
  }

  async createPolicy(
    actor: PricingPolicyActor,
    input: CreatePricingPolicyInput,
  ): Promise<PricingPolicyDTO> {
    assertManager(actor);
    const values = validatePolicyValues(input);
    const effectiveFrom = parseEffectiveFrom(input.effectiveFrom, this.now());
    return this.inTransaction(async () => {
      await this.lockOrganization(actor.orgId);
      const version = await this.nextVersion(actor.orgId);
      const row = await prisma.organizationPricingPolicy.create({
        data: {
          orgId: actor.orgId,
          version,
          status: "draft",
          mode: values.mode,
          markupPct: values.markupPct,
          targetMarginPct: values.targetMarginPct,
          overheadPct: values.overheadPct,
          effectiveFrom,
          createdByUserId: actor.userId,
        },
      });
      await this.writeAudit(actor, "create", null, row);
      if (!input.activate) return toPolicyDTO(row);
      return toPolicyDTO(await this.activateInTransaction(actor, row));
    });
  }

  async activatePolicy(actor: PricingPolicyActor, policyId: string): Promise<PricingPolicyDTO> {
    assertManager(actor);
    return this.inTransaction(async () => {
      await this.lockOrganization(actor.orgId);
      const row = await prisma.organizationPricingPolicy.findFirst({
        where: { id: policyId, orgId: actor.orgId },
      });
      if (!row) throw new ApiError(404, `Pricing policy ${policyId} not found`);
      if (row.status !== "draft") {
        throw new ApiError(
          409,
          `Pricing policy version ${row.version} is ${row.status} and cannot be activated; create a new version or roll back instead`,
        );
      }
      return toPolicyDTO(await this.activateInTransaction(actor, row));
    });
  }

  /**
   * Rollback re-activates a prior (superseded) version's values as a new
   * version. History is append-only: the source row is never rewritten
   * and never returns to 'active' itself.
   */
  async rollbackPolicy(
    actor: PricingPolicyActor,
    sourcePolicyId: string,
    input: RollbackPricingPolicyInput = {},
  ): Promise<PricingPolicyDTO> {
    assertManager(actor);
    const effectiveFrom = parseEffectiveFrom(input.effectiveFrom, this.now());
    return this.inTransaction(async () => {
      await this.lockOrganization(actor.orgId);
      const source = await prisma.organizationPricingPolicy.findFirst({
        where: { id: sourcePolicyId, orgId: actor.orgId },
      });
      if (!source) throw new ApiError(404, `Pricing policy ${sourcePolicyId} not found`);
      if (source.status !== "superseded") {
        throw new ApiError(
          409,
          `Only a superseded pricing policy version can be rolled back; version ${source.version} is ${source.status}`,
        );
      }
      const version = await this.nextVersion(actor.orgId);
      const row = await prisma.organizationPricingPolicy.create({
        data: {
          orgId: actor.orgId,
          version,
          status: "draft",
          mode: source.mode,
          markupPct: source.markupPct,
          targetMarginPct: source.targetMarginPct,
          overheadPct: source.overheadPct,
          effectiveFrom,
          rollbackOfId: source.id,
          createdByUserId: actor.userId,
        },
      });
      const activated = await this.activateInTransaction(actor, row, {
        auditAction: "rollback",
        rollbackOf: source,
      });
      return toPolicyDTO(activated);
    });
  }

  /**
   * The only path by which a policy reaches an estimate: the author
   * explicitly applies the currently governing suggestion to a draft.
   * The applied version id and values are snapshotted on the estimate in
   * the same transaction as the repricing (through the estimate
   * engine's recalculate), so provenance survives finalization and
   * later policy changes. A stale prompt (policyId no longer governing)
   * is refused 409 rather than silently applying different values.
   */
  async applyToEstimate(
    actor: PricingPolicyActor,
    estimateId: string,
    policyId: string,
  ): Promise<EstimateDTO> {
    assertReader(actor);
    return this.inTransaction(async () => {
      if (typeof prisma.$queryRaw === "function") {
        await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id FROM estimates
          WHERE id = CAST(${estimateId} AS uuid) AND org_id = CAST(${actor.orgId} AS uuid)
          FOR UPDATE
        `);
      }
      const estimate = await prisma.estimate.findFirst({
        where: { id: estimateId, orgId: actor.orgId },
      });
      if (!estimate) throw new ApiError(404, `Estimate ${estimateId} not found`);
      if (estimate.status !== "draft") {
        throw new ApiError(409, `Estimate ${estimateId} is not in draft status and can no longer be modified`);
      }
      // Stated-total drafts price at the contractor-stated total; a
      // policy apply would layer markup/overhead on top while the
      // finalize variance gate still passes (audit Dec 27 §5.1).
      if ((estimate as { pricingBasis?: string | null }).pricingBasis === "stated-total") {
        throw new ApiError(
          409,
          `Estimate ${estimateId} is a contractor-stated-total estimate: a pricing policy cannot be layered on top of the stated total. Duplicate it as a catalog estimate to price with a policy.`
        );
      }
      const rows = await prisma.organizationPricingPolicy.findMany({
        where: { orgId: actor.orgId, activatedAt: { not: null } },
        orderBy: [{ effectiveFrom: "desc" }, { version: "desc" }],
      });
      const governing = resolveGoverningPolicy(rows, this.now());
      if (!governing || governing.id !== policyId) {
        throw new ApiError(
          409,
          "The pricing policy suggestion has changed since it was shown; refresh the estimate and apply the current suggestion",
        );
      }
      if (!hasValidPolicyValues(governing)) {
        throw new ApiError(409, "The active pricing policy holds invalid values and cannot be applied");
      }
      const policy = toPolicyDTO(governing);
      await prisma.estimate.update({
        where: { id: estimateId },
        data: {
          overheadPct: policy.overheadPct,
          profitPct: policy.mode === "markup" ? policy.markupPct ?? 0 : 0,
          targetMarginPct: policy.mode === "targetMargin" ? policy.targetMarginPct : null,
          appliedPricingPolicyId: policy.id,
          appliedPricingPolicyVersion: policy.version,
          appliedPricingMode: policy.mode,
          appliedMarkupPct: policy.markupPct,
          appliedTargetMarginPct: policy.targetMarginPct,
          appliedOverheadPct: policy.overheadPct,
          appliedPricingPolicyAt: this.now(),
        },
      });
      return this.estimateEngine.recalculate(estimateId, actor.orgId);
    });
  }

  private async activateInTransaction(
    actor: PricingPolicyActor,
    draft: PolicyRow,
    options: { auditAction?: "activate" | "rollback"; rollbackOf?: PolicyRow } = {},
  ): Promise<PolicyRow> {
    const activatedRows = await prisma.organizationPricingPolicy.findMany({
      where: { orgId: actor.orgId, activatedAt: { not: null } },
      orderBy: [{ effectiveFrom: "desc" }, { version: "desc" }],
    });
    const governing = resolveGoverningPolicy(activatedRows, this.now());
    // Resolution ties break by version, so an older draft effective at
    // exactly the governing instant would activate yet never govern
    // (the superseded higher version keeps winning the tie). Reject
    // that equal-date/lower-version case too; a higher version at the
    // same instant governs and stays valid.
    if (
      governing &&
      (draft.effectiveFrom.getTime() < governing.effectiveFrom.getTime() ||
        (draft.effectiveFrom.getTime() === governing.effectiveFrom.getTime() &&
          draft.version < governing.version))
    ) {
      throw new ApiError(
        409,
        `Pricing policy version ${draft.version} is effective ${draft.effectiveFrom.toISOString()}, before the governing version ${governing.version} (${governing.effectiveFrom.toISOString()}); it would never become the suggestion. Create a version effective on or after the governing version.`,
      );
    }
    const currentActive = activatedRows.find((row) => row.status === "active") ?? null;
    const now = this.now();
    if (currentActive) {
      await prisma.organizationPricingPolicy.update({
        where: { id: currentActive.id },
        data: { status: "superseded", supersededAt: now },
      });
      await this.writeAudit(actor, "supersede", currentActive, draft);
    }
    const activated = await prisma.organizationPricingPolicy.update({
      where: { id: draft.id },
      data: {
        status: "active",
        activatedAt: now,
        ...(currentActive && !draft.supersedesId ? { supersedesId: currentActive.id } : {}),
      },
    });
    await this.writeAudit(actor, options.auditAction ?? "activate", currentActive, activated, {
      rollbackOfId: options.rollbackOf?.id ?? null,
      rollbackOfVersion: options.rollbackOf?.version ?? null,
    });
    return activated;
  }

  private async writeAudit(
    actor: PricingPolicyActor,
    action: PricingPolicyAuditDTO["action"],
    from: PolicyRow | null,
    to: PolicyRow,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await prisma.organizationPricingPolicyAudit.create({
      data: {
        orgId: actor.orgId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action,
        fromPolicyId: from?.id ?? null,
        toPolicyId: to.id,
        fromVersion: from?.version ?? null,
        toVersion: to.version,
        valuesJson: {
          mode: to.mode,
          markupPct: to.markupPct === null ? null : Number(to.markupPct),
          targetMarginPct: to.targetMarginPct === null ? null : Number(to.targetMarginPct),
          overheadPct: Number(to.overheadPct),
          effectiveFrom: to.effectiveFrom.toISOString(),
          ...extra,
        } as Prisma.InputJsonValue,
      },
    });
  }

  private async nextVersion(orgId: string): Promise<number> {
    const latest = await prisma.organizationPricingPolicy.findFirst({
      where: { orgId },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    return (latest?.version ?? 0) + 1;
  }

  /** Serialize version allocation + activation per org on the org row. */
  private async lockOrganization(orgId: string): Promise<void> {
    if (typeof prisma.$queryRaw !== "function") return;
    await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM organizations WHERE id = CAST(${orgId} AS uuid) FOR UPDATE
    `);
  }

  private inTransaction<T>(operation: () => Promise<T>): Promise<T> {
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }
}

type PolicyRow = {
  id: string;
  orgId: string;
  version: number;
  status: string;
  mode: string;
  markupPct: unknown;
  targetMarginPct: unknown;
  overheadPct: unknown;
  effectiveFrom: Date;
  supersedesId: string | null;
  rollbackOfId: string | null;
  createdByUserId: string;
  activatedAt: Date | null;
  supersededAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function assertManager(actor: PricingPolicyActor): void {
  if (!isPricingPolicyManagerRole(actor.role)) {
    throw new ApiError(403, "Only an organization owner or admin may manage the pricing policy");
  }
}

function assertReader(actor: PricingPolicyActor): void {
  if (!isPricingPolicyReaderRole(actor.role)) {
    throw new ApiError(403, "You do not have permission to view the organization pricing policy");
  }
}

const MAX_PERCENT = 999.99; // Decimal(5,2)

function validatePolicyValues(input: CreatePricingPolicyInput): {
  mode: PricingPolicyMode;
  markupPct: number | null;
  targetMarginPct: number | null;
  overheadPct: number;
} {
  if (input.mode !== "markup" && input.mode !== "targetMargin") {
    throw new ApiError(400, "mode must be markup or targetMargin");
  }
  const overheadPct = normalizePercent("overheadPct", input.overheadPct ?? 0, MAX_PERCENT);
  if (input.mode === "markup") {
    if (input.markupPct === undefined) throw new ApiError(400, "markupPct is required for markup mode");
    if (input.targetMarginPct !== undefined) {
      throw new ApiError(400, "targetMarginPct must be omitted for markup mode");
    }
    const markupPct = normalizePercent("markupPct", input.markupPct, MAX_PERCENT);
    return { mode: input.mode, markupPct, targetMarginPct: null, overheadPct };
  }
  if (input.targetMarginPct === undefined) {
    throw new ApiError(400, "targetMarginPct is required for target-margin mode");
  }
  if (input.markupPct !== undefined) throw new ApiError(400, "markupPct must be omitted for target-margin mode");
  // numeric(5,2) rounds on store: 99.995 would persist as 100.00 and
  // trip the CHECK as an unmapped 500, so validate (and store) the
  // value at column precision — it must still be below 100 rounded.
  const targetMarginPct = normalizePercent("targetMarginPct", input.targetMarginPct, 99.99);
  return { mode: input.mode, markupPct: null, targetMarginPct, overheadPct };
}

/**
 * Round to the numeric(5,2) column precision, then range-check the
 * rounded value, and return it so the stored value is exactly the
 * validated one (99.995 -> 100.00 is rejected here as a 400, never
 * reaching the column CHECK as an unmapped 500).
 */
function normalizePercent(field: string, value: number, max: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new ApiError(400, `${field} must be a finite number between 0 and ${max}`);
  }
  const rounded = Math.round(value * 100) / 100;
  if (rounded > max) {
    throw new ApiError(400, `${field} must be a finite number between 0 and ${max}`);
  }
  return rounded;
}

function parseEffectiveFrom(value: string | undefined, fallback: Date): Date {
  if (value === undefined) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new ApiError(400, "effectiveFrom must be a valid date-time");
  return parsed;
}

function toValidLegacyDefault(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Invalid stored values are treated as unset, never clamped into a price. */
function hasValidPolicyValues(row: PolicyRow): boolean {
  const overhead = Number(row.overheadPct);
  if (!Number.isFinite(overhead) || overhead < 0 || overhead > MAX_PERCENT) return false;
  if (row.mode === "markup") {
    const markup = row.markupPct === null ? NaN : Number(row.markupPct);
    return Number.isFinite(markup) && markup >= 0 && markup <= MAX_PERCENT && row.targetMarginPct === null;
  }
  if (row.mode === "targetMargin") {
    const margin = row.targetMarginPct === null ? NaN : Number(row.targetMarginPct);
    return Number.isFinite(margin) && margin >= 0 && margin < 100 && row.markupPct === null;
  }
  return false;
}

export function toPolicyDTO(row: PolicyRow): PricingPolicyDTO {
  return {
    id: row.id,
    orgId: row.orgId,
    version: row.version,
    status: row.status as PricingPolicyDTO["status"],
    mode: row.mode as PricingPolicyMode,
    markupPct: row.markupPct === null ? null : Number(row.markupPct),
    targetMarginPct: row.targetMarginPct === null ? null : Number(row.targetMarginPct),
    overheadPct: Number(row.overheadPct),
    effectiveFrom: row.effectiveFrom.toISOString(),
    supersedesId: row.supersedesId,
    rollbackOfId: row.rollbackOfId,
    createdByUserId: row.createdByUserId,
    activatedAt: row.activatedAt?.toISOString() ?? null,
    supersededAt: row.supersededAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAuditDTO(row: {
  id: string;
  action: string;
  actorUserId: string;
  actorRole: string;
  fromPolicyId: string | null;
  toPolicyId: string | null;
  fromVersion: number | null;
  toVersion: number | null;
  valuesJson: unknown;
  createdAt: Date;
}): PricingPolicyAuditDTO {
  const values = (typeof row.valuesJson === "object" && row.valuesJson !== null
    ? row.valuesJson
    : {}) as Record<string, unknown>;
  return {
    id: row.id,
    action: row.action as PricingPolicyAuditDTO["action"],
    actorUserId: row.actorUserId,
    actorRole: row.actorRole,
    fromPolicyId: row.fromPolicyId,
    toPolicyId: row.toPolicyId,
    fromVersion: row.fromVersion,
    toVersion: row.toVersion,
    values: {
      mode: values.mode as PricingPolicyMode,
      markupPct: typeof values.markupPct === "number" ? values.markupPct : null,
      targetMarginPct: typeof values.targetMarginPct === "number" ? values.targetMarginPct : null,
      overheadPct: typeof values.overheadPct === "number" ? values.overheadPct : 0,
      effectiveFrom: typeof values.effectiveFrom === "string" ? values.effectiveFrom : row.createdAt.toISOString(),
    },
    createdAt: row.createdAt.toISOString(),
  };
}
