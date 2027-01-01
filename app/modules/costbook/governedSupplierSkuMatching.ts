/**
 * S083 — Governed supplier identity and SKU matching (dark).
 *
 * The contract a supplier connector must satisfy before its rows may be
 * matched to governed Costbook identity:
 *
 * - Identity is tenant- and supplier-scoped. A SKU string only means
 *   something inside one organization and one supplier; the same SKU from
 *   another supplier, or any row from another tenant, is never a match
 *   candidate and is named as excluded rather than silently ignored.
 * - Every verdict carries confidence and a human-readable explanation.
 * - Ambiguity (one SKU mapping to two canonical materials, SKU and
 *   manufacturer part number pointing at different materials, duplicate
 *   identity rows) always requires human resolution. Nothing here links,
 *   writes, or merges on its own.
 * - No connector auto-applies a current price. A match verdict is about
 *   identity only; price application stays a separate governed decision
 *   (S082 evidence never auto-promotes into Material.unitCost).
 *
 * Dark behind its own flag, fenced out of production, and unwired: no
 * route, service, or connector calls this yet. ARCH-1 (2027-01-01):
 * SCAFFOLDING-UNWIRED — flipping the flag enables no user journey;
 * excluded from enablement until a caller is wired + staging-proven.
 */

type Env = Record<string, string | undefined>;
export const isGovernedSupplierSkuMatchingEnabled = (env: Env = process.env) =>
  env.COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" &&
  env.TRADEOS_ENVIRONMENT !== "production";

/** What a connector may hand the matcher: identity evidence, never a price write. */
export interface SupplierConnectorIdentityRow {
  orgId: string;
  supplierId: string;
  supplierName?: string;
  sku?: string | null;
  manufacturerPartNumber?: string | null;
  /** Connector's own product key within that supplier. */
  supplierProductKey: string;
  name: string;
  purchaseUnit?: string | null;
}

/**
 * Connector contract: a connector returns identity/evidence rows for
 * review. It has no method that applies a price, links a canonical
 * material, or writes Costbook state — by construction.
 */
export interface GovernedSupplierConnector {
  readonly supplierId: string;
  fetchIdentityRows(orgId: string): Promise<readonly SupplierConnectorIdentityRow[]>;
}

/** An already-governed identity a connector row may match against. */
export interface GovernedSupplierIdentity {
  orgId: string;
  supplierId: string;
  sku?: string | null;
  manufacturerPartNumber?: string | null;
  canonicalMaterialKey: string;
  displayName?: string;
  normalizedUnit?: string | null;
}

export type GovernedSkuMatchVerdict =
  | "matched"
  | "ambiguous-human-resolution"
  | "no-match-new-candidate"
  | "rejected-identity";

export interface GovernedSkuMatchResult {
  enabled: boolean;
  verdict: GovernedSkuMatchVerdict;
  /** 0..1; only an exact in-scope SKU identity reaches 1. */
  confidence: number;
  /** Reviewer-visible explanation of the verdict. */
  explanation: string;
  canonicalMaterialKey: string | null;
  /** Distinct canonical keys in contention when ambiguous. */
  contendingCanonicalMaterialKeys: string[];
  /** Candidates excluded for tenant/supplier scope, with the reason named. */
  excludedCandidates: { canonicalMaterialKey: string; reason: string }[];
  requiresHumanResolution: boolean;
  /** Identity only: a connector match never applies a current price. */
  priceApplication: "never-auto-apply";
}

/**
 * Conservative normalization: case and surrounding/repeated whitespace
 * only. Separators are identity-bearing (ABC-1 and ABC1 may be distinct
 * SKUs), so they are never stripped to force a match.
 */
export function normalizeSupplierSku(value: string | null | undefined): string | null {
  const normalized = value?.trim().replace(/\s+/g, " ").toUpperCase() ?? "";
  return normalized ? normalized : null;
}

export function matchGovernedSupplierSku(
  row: SupplierConnectorIdentityRow,
  governedIdentities: readonly GovernedSupplierIdentity[],
  options: { env?: Env } = {},
): GovernedSkuMatchResult {
  const enabled = isGovernedSupplierSkuMatchingEnabled(options.env ?? process.env);
  const base = {
    enabled,
    contendingCanonicalMaterialKeys: [] as string[],
    excludedCandidates: [] as { canonicalMaterialKey: string; reason: string }[],
    priceApplication: "never-auto-apply" as const,
  };

  if (!enabled) {
    return {
      ...base,
      verdict: "rejected-identity",
      confidence: 0,
      explanation: "COSTBOOK_GOVERNED_SKU_MATCHING_ENABLED is off (dark); no matching performed.",
      canonicalMaterialKey: null,
      requiresHumanResolution: true,
    };
  }
  if (!row.orgId?.trim() || !row.supplierId?.trim() || !row.supplierProductKey?.trim()) {
    return {
      ...base,
      verdict: "rejected-identity",
      confidence: 0,
      explanation: "Connector row must carry orgId, supplierId, and supplierProductKey; unscoped identity is never matched.",
      canonicalMaterialKey: null,
      requiresHumanResolution: true,
    };
  }
  const sku = normalizeSupplierSku(row.sku);
  const mpn = normalizeSupplierSku(row.manufacturerPartNumber);
  if (!sku && !mpn) {
    return {
      ...base,
      verdict: "no-match-new-candidate",
      confidence: 0,
      explanation: "Connector row carries neither SKU nor manufacturer part number; it can only become a reviewed new candidate, never a silent match.",
      canonicalMaterialKey: null,
      requiresHumanResolution: true,
    };
  }

  const excluded: { canonicalMaterialKey: string; reason: string }[] = [];
  const inScope: GovernedSupplierIdentity[] = [];
  for (const identity of governedIdentities) {
    if (identity.orgId !== row.orgId) {
      excluded.push({ canonicalMaterialKey: identity.canonicalMaterialKey, reason: "cross-tenant identity excluded" });
    } else if (identity.supplierId !== row.supplierId) {
      excluded.push({ canonicalMaterialKey: identity.canonicalMaterialKey, reason: "different supplier: SKU identity is supplier-scoped" });
    } else {
      inScope.push(identity);
    }
  }

  const skuMatches = sku ? inScope.filter((i) => normalizeSupplierSku(i.sku) === sku) : [];
  const mpnMatches = mpn ? inScope.filter((i) => normalizeSupplierSku(i.manufacturerPartNumber) === mpn) : [];
  const skuKeys = [...new Set(skuMatches.map((i) => i.canonicalMaterialKey))].sort();
  const mpnKeys = [...new Set(mpnMatches.map((i) => i.canonicalMaterialKey))].sort();
  const contending = [...new Set([...skuKeys, ...mpnKeys])].sort();

  if (contending.length > 1) {
    return {
      ...base,
      excludedCandidates: excluded,
      verdict: "ambiguous-human-resolution",
      confidence: 0,
      explanation:
        `Identity evidence points at ${contending.length} canonical materials (${contending.join(", ")}); ` +
        "a human must resolve which identity this supplier row is. Nothing is linked automatically.",
      canonicalMaterialKey: null,
      contendingCanonicalMaterialKeys: contending,
      requiresHumanResolution: true,
    };
  }
  if (contending.length === 0) {
    return {
      ...base,
      excludedCandidates: excluded,
      verdict: "no-match-new-candidate",
      confidence: 0,
      explanation: "No governed identity for this supplier carries this SKU/MPN in this tenant; route to reviewed new-candidate handling.",
      canonicalMaterialKey: null,
      requiresHumanResolution: true,
    };
  }

  const viaSku = skuKeys.length === 1;
  const duplicateRows = (viaSku ? skuMatches : mpnMatches).length > 1;
  return {
    ...base,
    excludedCandidates: excluded,
    verdict: "matched",
    // Exact supplier-scoped SKU is the strongest identity signal; an
    // MPN-only match is strong but manufacturer-scoped, so it stays
    // below 1 and duplicate identity rows lower it further.
    confidence: viaSku ? (duplicateRows ? 0.9 : 1) : duplicateRows ? 0.8 : 0.9,
    explanation: viaSku
      ? `Exact SKU match within this tenant and supplier${duplicateRows ? " (duplicate governed rows agree on identity)" : ""}; identity only, no price is applied.`
      : `Manufacturer part number match within this tenant and supplier${duplicateRows ? " (duplicate governed rows agree on identity)" : ""}; identity only, no price is applied.`,
    canonicalMaterialKey: contending[0],
    requiresHumanResolution: false,
  };
}
