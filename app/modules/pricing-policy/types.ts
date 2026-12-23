// S081 persisted organization pricing policy
// (docs/architecture/S081_PERSISTED_ORGANIZATION_PRICING_POLICY_PLAN.md).
//
// A policy is a reviewed, versioned suggestion with provenance — never an
// automatic price. Fresh estimates still start at 0% markup (Billy,
// Dec 11 2026, #1395); a policy reaches a draft estimate only when the
// author explicitly applies it. Tax, tiers, floors/guardrails, Athena
// auto-pricing, and portal exposure are founder-review stops, not v1.

export const pricingPolicyModes = ["markup", "targetMargin"] as const;
export type PricingPolicyMode = (typeof pricingPolicyModes)[number];

export const pricingPolicyStatuses = ["draft", "active", "superseded"] as const;
export type PricingPolicyStatus = (typeof pricingPolicyStatuses)[number];

export interface PricingPolicyActor {
  userId: string;
  orgId: string;
  role: string;
}

/** Only owner/admin may create, activate, or roll back a policy. */
export function isPricingPolicyManagerRole(role: string): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Who may read the active suggestion: owner/admin plus dispatcher (and
 * the legacy estimator role, which normalizes to dispatcher). Technician
 * and portal identities get no policy surface at all.
 */
export function isPricingPolicyReaderRole(role: string): boolean {
  return role === "owner" || role === "admin" || role === "dispatcher" || role === "estimator";
}

export interface PricingPolicyDTO {
  id: string;
  orgId: string;
  version: number;
  status: PricingPolicyStatus;
  mode: PricingPolicyMode;
  markupPct: number | null;
  targetMarginPct: number | null;
  overheadPct: number;
  effectiveFrom: string;
  supersedesId: string | null;
  rollbackOfId: string | null;
  createdByUserId: string;
  activatedAt: string | null;
  supersededAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PricingPolicySuggestion {
  mode: PricingPolicyMode;
  markupPct: number | null;
  targetMarginPct: number | null;
  overheadPct: number;
  policyId: string | null;
  policyVersion: number | null;
}

/**
 * Precedence (highest first): (1) explicit author pricing via
 * setPricingMode, (2) the active policy as the one-tap prompt suggestion,
 * with the legacy Settings > Pricing defaultMarkupPercent as the fallback
 * suggestion when no policy governs, (3) the Dec 11 0% fresh-estimate
 * start. This DTO carries tier 2 only; tiers 1 and 3 are unchanged.
 */
export interface PricingPolicySuggestionDTO {
  source: "policy" | "legacy" | "none";
  policy: PricingPolicyDTO | null;
  legacyDefaultMarkupPercent: number | null;
  suggestion: PricingPolicySuggestion | null;
}

export interface PricingPolicyAuditDTO {
  id: string;
  action: "create" | "activate" | "supersede" | "rollback";
  actorUserId: string;
  actorRole: string;
  fromPolicyId: string | null;
  toPolicyId: string | null;
  fromVersion: number | null;
  toVersion: number | null;
  values: {
    mode: PricingPolicyMode;
    markupPct: number | null;
    targetMarginPct: number | null;
    overheadPct: number;
    effectiveFrom: string;
  };
  createdAt: string;
}

export interface CreatePricingPolicyInput {
  mode: PricingPolicyMode;
  markupPct?: number;
  targetMarginPct?: number;
  overheadPct?: number;
  effectiveFrom?: string;
  activate?: boolean;
}

export interface RollbackPricingPolicyInput {
  effectiveFrom?: string;
}

/** Row shape the pure resolution rule runs over (DB rows or test rows). */
export interface PricingPolicyResolutionRow {
  id: string;
  version: number;
  status: string;
  effectiveFrom: Date;
  activatedAt: Date | null;
  supersededAt: Date | null;
}

/**
 * Deterministic effective-date resolution: among ever-activated versions
 * that were not superseded before their effective date (a version
 * superseded before it ever took effect never governs), the latest
 * effectiveFrom not in the future wins; ties break by version. A
 * future-dated activation therefore does not displace the current
 * suggestion until its date, even though it already holds the single
 * 'active' status slot.
 */
export function resolveGoverningPolicy<T extends PricingPolicyResolutionRow>(
  rows: readonly T[],
  now: Date,
): T | null {
  const candidates = rows.filter(
    (row) =>
      row.activatedAt !== null &&
      row.effectiveFrom.getTime() <= now.getTime() &&
      (row.supersededAt === null || row.supersededAt.getTime() >= row.effectiveFrom.getTime()),
  );
  candidates.sort(
    (a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime() || b.version - a.version,
  );
  return candidates[0] ?? null;
}
