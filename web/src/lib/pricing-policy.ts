import { clientFetch } from "./clientApi.ts";
import type { PricingPolicySuggestion } from "./estimate-markup-prompt.ts";

/**
 * S081 persisted organization pricing policy — web client for the
 * /settings/pricing-policy API. A policy is a governed, versioned
 * suggestion with provenance; nothing here applies pricing to an
 * estimate. Applying happens only on the estimate author's explicit
 * tap in the builder (POST /estimates/:id/pricing-policy/apply).
 */

export type PricingPolicyMode = "markup" | "targetMargin";
export type PricingPolicyStatus = "draft" | "active" | "superseded";

export interface PricingPolicy {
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

export interface PricingPolicyAuditEntry {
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

export interface PricingPolicyResolution {
  source: "policy" | "legacy" | "none";
  policy: PricingPolicy | null;
  legacyDefaultMarkupPercent: number | null;
  suggestion: PricingPolicySuggestion | null;
}

export interface CreatePricingPolicyInput {
  mode: PricingPolicyMode;
  markupPct?: number;
  targetMarginPct?: number;
  overheadPct?: number;
  effectiveFrom?: string;
  activate?: boolean;
}

/**
 * Active-policy resolution for the builder prompt and the pricing
 * preview seed. Throws on failure (including technician 403);
 * callers that must degrade gracefully catch and keep legacy/default
 * behavior.
 */
export function fetchPricingPolicyResolution(): Promise<PricingPolicyResolution> {
  return clientFetch<PricingPolicyResolution>("/settings/pricing-policy");
}

/**
 * The suggestion to offer, only when it actually comes from an active
 * policy. A legacy/none resolution returns null so callers keep the
 * pre-S081 legacy path byte-identical.
 */
export function policySuggestionFrom(
  resolution: PricingPolicyResolution | null | undefined,
): PricingPolicySuggestion | null {
  if (!resolution || resolution.source !== "policy") return null;
  return resolution.suggestion;
}

export async function fetchPricingPolicyVersions(): Promise<PricingPolicy[]> {
  const response = await clientFetch<{ versions: PricingPolicy[] }>(
    "/settings/pricing-policy/versions",
  );
  return response.versions ?? [];
}

export async function fetchPricingPolicyAudit(): Promise<PricingPolicyAuditEntry[]> {
  const response = await clientFetch<{ audit: PricingPolicyAuditEntry[] }>(
    "/settings/pricing-policy/audit",
  );
  return response.audit ?? [];
}

export function createPricingPolicy(input: CreatePricingPolicyInput): Promise<PricingPolicy> {
  return clientFetch<PricingPolicy>("/settings/pricing-policy", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function activatePricingPolicy(id: string): Promise<PricingPolicy> {
  return clientFetch<PricingPolicy>(`/settings/pricing-policy/${id}/activate`, {
    method: "POST",
  });
}

export function rollbackPricingPolicy(
  id: string,
  effectiveFrom?: string,
): Promise<PricingPolicy> {
  return clientFetch<PricingPolicy>(`/settings/pricing-policy/${id}/rollback`, {
    method: "POST",
    body: JSON.stringify(effectiveFrom ? { effectiveFrom } : {}),
  });
}

/** "22% markup" / "30% target margin" for a policy or suggestion value set. */
export function describePricingValues(values: {
  mode: PricingPolicyMode;
  markupPct: number | null;
  targetMarginPct: number | null;
  overheadPct: number;
}): string {
  const pct = (value: number) => `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}%`;
  const pricing =
    values.mode === "targetMargin"
      ? `${pct(values.targetMarginPct ?? 0)} target margin`
      : `${pct(values.markupPct ?? 0)} markup`;
  return `${pricing} + ${pct(values.overheadPct)} overhead`;
}
