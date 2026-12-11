import type { Prisma } from "@prisma/client";
import { prisma } from "../../db/client";
import { applyOverhead, marginFromMarkup, markupFromMargin, round2, sellPrice } from "../estimate-engine/formulas";
import { pageCatalogRows, type CatalogPage, type CatalogQuery } from "../shared/catalog-query";
import { resolvePrice, type PriceConfidence, type ResolvedPrice } from "./priceResolver";
import { COSTBOOK_PILOT_CANONICAL_ITEMS, normalizeCostbookUnit } from "./canonicalProductMatcher";
import {
  canonicalIdentityConflictsWithProductText,
  resolveTradeOsCanonicalMaterialKey,
  supplierCanonicalAliasesForTradeOsIdentity,
} from "./supplierCanonicalIdentity";

export interface CostbookPricingPreviewInput {
  jobCost: number;
  directOverhead?: number;
  overheadPct?: number;
  mode: "markup" | "targetMargin";
  markupPct?: number;
  targetMarginPct?: number;
}

export interface CostbookPricingPreview {
  jobCost: number;
  directOverhead: number;
  overheadPct: number;
  totalCost: number;
  sellPrice: number;
  grossProfit: number;
  markupPct: number;
  marginPct: number;
}

export interface CostbookPriceHistoryFilter {
  limit?: number;
  materialId?: string;
  estimateId?: string;
  sourceType?: "cost_item" | "assembly";
  from?: Date;
  to?: Date;
}

export interface CostbookPriceHistoryPageFilter extends CostbookPriceHistoryFilter {
  materialCursor?: string;
  estimateCursor?: string;
}

export interface CostbookPriceHistory {
  materialChanges: Array<{
    id: string;
    materialId: string;
    materialName: string;
    oldUnitCost: number;
    newUnitCost: number;
    source: string;
    actorUserId: string | null;
    actorRole: string | null;
    createdAt: string;
  }>;
  estimateSnapshots: Array<{
    id: string;
    estimateId: string;
    sourceType: "cost_item" | "assembly";
    sourceId: string;
    description: string;
    quantity: number;
    unitOfMeasure: string;
    unitCost: number;
    lineCost: number;
    createdAt: string;
  }>;
}

export interface ResolveCanonicalPriceInput {
  canonicalMaterialKey: string;
  postalCode?: string;
  unit?: string;
  now?: Date;
}

export interface CostbookPriceHistoryPage {
  materialChanges: CatalogPage<CostbookPriceHistory["materialChanges"][number]>;
  estimateSnapshots: CatalogPage<CostbookPriceHistory["estimateSnapshots"][number]>;
}

export class CostbookPricingService {
  preview(input: CostbookPricingPreviewInput): CostbookPricingPreview {
    const directOverhead = input.directOverhead ?? 0;
    const overheadPct = input.overheadPct ?? 0;
    const totalCost = applyOverhead(input.jobCost, directOverhead, overheadPct);
    const price = sellPrice({
      totalCost,
      mode: input.mode,
      markupPct: input.mode === "markup" ? input.markupPct : undefined,
      targetMarginPct: input.mode === "targetMargin" ? input.targetMarginPct : undefined,
    });
    const markupPct = input.mode === "markup" ? input.markupPct ?? 0 : markupFromMargin(input.targetMarginPct ?? 0);
    const marginPct = input.mode === "targetMargin" ? input.targetMarginPct ?? 0 : marginFromMarkup(input.markupPct ?? 0);

    return {
      jobCost: round2(input.jobCost),
      directOverhead: round2(directOverhead),
      overheadPct: round2(overheadPct),
      totalCost,
      sellPrice: price,
      grossProfit: round2(price - totalCost),
      markupPct,
      marginPct,
    };
  }

  /**
   * Resolve supplier observation evidence for one canonical material.
   * Existing regional supplier evidence is conservatively treated as retail
   * validation rather than being upgraded to account/negotiated pricing.
   *
   * Freshness (AIE-003 D1/D2; §12 Q2): evidence inside the 90-day window
   * resolves normally. When NO in-window evidence resolves, aged-out
   * retail-baseline evidence resolves as a stale-labelled fallback
   * (freshness "reject", confidence "STALE", D2 warning) instead of
   * silently disappearing into a price gap — the 47802 baseline lapse
   * accepted 2026-12-11 depends on this. The stale query runs only on
   * that gap path and is bounded to the most recent observations; if
   * that cap saturates, supplier/unit ambiguity is re-checked over the
   * full stale set so truncation cannot hide a conflicting row. A
   * fresh refusal (multi-supplier legacy key, incompatible comparison
   * units) is not a gap: it returns null without consulting stale rows.
   */
  async resolveCanonicalPrice(orgId: string, input: ResolveCanonicalPriceInput): Promise<ResolvedPrice | null> {
    const identity = resolveCanonicalPriceIdentity(input.canonicalMaterialKey);
    if (!identity) return null;

    const { canonicalMaterialKey, lookupKeys, allowCrossSupplier } = identity;

    const now = input.now ?? new Date();
    const freshnessFloor = new Date(now.getTime() - 90 * 86_400_000);
    const unitValues = input.unit ? costbookUnitDatabaseValues(input.unit) : [];

    const buildWhere = (
      observedAt: { gte?: Date; lt?: Date; lte: Date }
    ): Prisma.SupplierPriceObservationWhereInput => ({
      orgId,
      priceStatus: "priced",
      observedAt,
      supplierProduct: { canonicalMaterialKey: { in: lookupKeys } },
      ...(unitValues.length > 0
        ? {
            OR: [
              { normalizedUnitPrice: { not: null }, normalizedUnit: { in: unitValues } },
              { normalizedUnitPrice: null, purchaseUnit: { in: unitValues } },
              {
                normalizedUnitPrice: null,
                purchaseUnit: null,
                supplierProduct: { purchaseUnit: { in: unitValues } },
              },
            ],
          }
        : {}),
    });

    const loadRows = (observedAt: { gte?: Date; lt?: Date; lte: Date }, take?: number) =>
      prisma.supplierPriceObservation.findMany({
      where: buildWhere(observedAt),
      include: {
        supplierProduct: {
          include: { supplier: { select: { id: true, name: true } } },
        },
      },
      orderBy: [{ observedAt: "desc" }, { id: "desc" }],
      ...(take !== undefined ? { take } : {}),
      });

    // "refused" (identity ambiguity / incompatible comparison units) is
    // NOT the same as "empty" (no eligible evidence): a fresh refusal
    // must never fall through to the stale subset, or aged-out evidence
    // would silently override a current safeguard. Only an empty fresh
    // result opens the stale gap path below.
    type ResolveRowsOutcome =
      | { status: "resolved"; price: ResolvedPrice }
      | { status: "refused" }
      | { status: "empty" };

    // Identity/unit ambiguity guard, shared by candidate resolution and
    // the stale-cap probe below so both judge the same evidence the
    // same way. Legacy (ungoverned) keys refuse multi-supplier
    // evidence; governed keys without a requested unit refuse mixed
    // comparison units.
    interface AmbiguityRow {
      normalizedUnitPrice: unknown;
      effectivePrice: unknown;
      salePrice: unknown;
      regularPrice: unknown;
      normalizedUnit: string | null;
      purchaseUnit: string | null;
      supplierProduct: {
        purchaseUnit: string | null;
        supplier: { id: string };
      };
    }
    const ambiguityGuardApplies = !allowCrossSupplier || !input.unit;
    const ambiguityRefused = (rows: AmbiguityRow[]): boolean => {
      if (!allowCrossSupplier) {
        const supplierIds = new Set(rows.map((row) => row.supplierProduct.supplier.id));
        return supplierIds.size > 1;
      }
      if (input.unit) return false;
      const comparisonUnits = new Set(rows.flatMap((row) => {
        const normalizedPairAvailable =
          row.normalizedUnitPrice !== null && Boolean(row.normalizedUnit?.trim());
        const price = normalizedPairAvailable
          ? row.normalizedUnitPrice
          : row.effectivePrice ?? row.salePrice ?? row.regularPrice;
        if (price === null) return [];

        return [normalizeCostbookUnit(
          normalizedPairAvailable
            ? row.normalizedUnit
            : row.purchaseUnit ?? row.supplierProduct.purchaseUnit
        )];
      }));
      return comparisonUnits.size > 1;
    };

    const resolveRows = (
      rows: Awaited<ReturnType<typeof loadRows>>
    ): ResolveRowsOutcome => {
    if (ambiguityRefused(rows)) return { status: "refused" };

    const resolved = resolvePrice({
      tenantId: orgId,
      canonicalMaterialKey,
      unit: input.unit,
      postalCode: input.postalCode,
      now,
      candidates: rows.flatMap((row) => {
        const supplierProductText = [
          row.supplierProduct.name,
          row.supplierProduct.description ?? "",
          row.supplierProduct.packageDescription ?? "",
        ].join(" ");
        if (
          allowCrossSupplier &&
          canonicalIdentityConflictsWithProductText(canonicalMaterialKey, supplierProductText)
        ) {
          return [];
        }

        const normalizedPairAvailable = row.normalizedUnitPrice !== null && Boolean(row.normalizedUnit?.trim());
        const price = normalizedPairAvailable
          ? row.normalizedUnitPrice
          : row.effectivePrice ?? row.salePrice ?? row.regularPrice;
        if (price === null) return [];
        const unit = normalizeCostbookUnit(
          normalizedPairAvailable
            ? row.normalizedUnit
            : row.purchaseUnit ?? row.supplierProduct.purchaseUnit
        );
        return [{
          id: row.id,
          canonicalMaterialKey,
          price: Number(price),
          currency: row.currency,
          unit,
          evidenceTier: "RECENT_RETAIL_VALIDATION" as const,
          confidence: observationConfidence(row.sourceConfidence),
          observedAt: row.observedAt,
          tenantId: orgId,
          supplierId: row.supplierProduct.supplier.id,
          supplierName: row.supplierProduct.supplier.name,
          storeName: row.storeName,
          marketCode: row.marketCode,
          city: row.city,
          state: row.state,
          postalCode: row.postalCode,
          source: "regional_supplier_evidence",
          sourceUrl: row.sourceUrl,
          verifiedVsInferred: "observed" as const,
        }];
      }),
    });
    return resolved ? { status: "resolved", price: resolved } : { status: "empty" };
    };

    const fresh = resolveRows(await loadRows({ gte: freshnessFloor, lte: now }));
    if (fresh.status === "resolved") return fresh.price;
    // A fresh identity/unit refusal stands: stale evidence must not
    // bypass the safeguard that current evidence just triggered.
    if (fresh.status === "refused") return null;

    // Gap path only: aged-out retail-baseline evidence, most recent first,
    // bounded. resolvePrice labels it stale (D2); it never reads current.
    const staleObservedAt = { lt: freshnessFloor, lte: now };
    const staleRows = await loadRows(staleObservedAt, 50);
    // A saturated cap can hide ambiguity: the newest 50 stale rows may
    // look uniform while an older row carries a conflicting comparison
    // unit (governed key, no requested unit) or a second supplier
    // (legacy key). Judging only the truncated candidate set would let
    // that hidden row's safeguard be bypassed, so when the cap is hit
    // and a guard applies, re-check ambiguity over the full stale set
    // with a select-only probe (candidate loading stays bounded; the
    // probe loads no candidate payloads). Below the cap the candidate
    // set is already complete and no probe is needed.
    if (
      staleRows.length === 50 &&
      ambiguityGuardApplies &&
      !ambiguityRefused(staleRows)
    ) {
      const probeRows = await prisma.supplierPriceObservation.findMany({
        where: buildWhere(staleObservedAt),
        select: {
          normalizedUnitPrice: true,
          effectivePrice: true,
          salePrice: true,
          regularPrice: true,
          normalizedUnit: true,
          purchaseUnit: true,
          supplierProduct: {
            select: {
              purchaseUnit: true,
              supplier: { select: { id: true } },
            },
          },
        },
      });
      if (ambiguityRefused(probeRows)) return null;
    }
    const stale = resolveRows(staleRows);
    return stale.status === "resolved" ? stale.price : null;
  }
  async listHistoryPage(orgId: string, filter: CostbookPriceHistoryPageFilter = {}): Promise<CostbookPriceHistoryPage> {
    const createdAt = filter.from || filter.to
      ? { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) }
      : undefined;
    const materialQuery: CatalogQuery = {
      limit: Math.min(Math.max(filter.limit ?? 50, 1), 100),
      cursor: filter.materialCursor,
      sort: "createdAt",
      order: "desc",
      filters: { materialId: filter.materialId, from: filter.from?.toISOString(), to: filter.to?.toISOString() },
      scope: orgId,
    };
    const estimateQuery: CatalogQuery = {
      limit: Math.min(Math.max(filter.limit ?? 50, 1), 100),
      cursor: filter.estimateCursor,
      sort: "createdAt",
      order: "desc",
      filters: { estimateId: filter.estimateId, sourceType: filter.sourceType, from: filter.from?.toISOString(), to: filter.to?.toISOString() },
      scope: orgId,
    };
    const snapshotSourceFilter = filter.sourceType === "cost_item"
      ? [{ costItemId: { not: null } }]
      : filter.sourceType === "assembly"
        ? [{ assemblyId: { not: null } }]
        : [{ costItemId: { not: null } }, { assemblyId: { not: null } }];

    const [materialChanges, estimateSnapshots] = await Promise.all([
      pageCatalogRows<any>({
        query: materialQuery,
        where: { orgId, ...(filter.materialId ? { materialId: filter.materialId } : {}), ...(createdAt ? { createdAt } : {}) },
        cursorField: "createdAt",
        cursorValueType: "date",
        findMany: (args) => prisma.materialPriceAudit.findMany(args as any) as any,
        count: (args) => prisma.materialPriceAudit.count(args as any),
        getCursorValue: (row) => row.createdAt,
        getId: (row) => row.id,
        map: (row) => ({
          id: row.id,
          materialId: row.materialId,
          materialName: row.materialName,
          oldUnitCost: Number(row.oldUnitCost),
          newUnitCost: Number(row.newUnitCost),
          source: row.source,
          actorUserId: row.actorUserId,
          actorRole: row.actorRole,
          createdAt: row.createdAt.toISOString(),
        }),
      }),
      pageCatalogRows<any>({
        query: estimateQuery,
        where: {
          estimate: { orgId },
          ...(filter.estimateId ? { estimateId: filter.estimateId } : {}),
          ...(createdAt ? { createdAt } : {}),
          OR: snapshotSourceFilter,
        },
        cursorField: "createdAt",
        cursorValueType: "date",
        findMany: (args) => prisma.estimateLineItem.findMany(args as any) as any,
        count: (args) => prisma.estimateLineItem.count(args as any),
        getCursorValue: (row) => row.createdAt,
        getId: (row) => row.id,
        map: (row) => {
          const sourceId = row.costItemId ?? row.assemblyId;
          if (!sourceId) throw new Error("Estimate snapshot is missing a Costbook source");
          return {
            id: row.id,
            estimateId: row.estimateId,
            sourceType: row.costItemId ? "cost_item" as const : "assembly" as const,
            sourceId,
            description: row.description,
            quantity: Number(row.quantity),
            unitOfMeasure: row.unitOfMeasure,
            unitCost: Number(row.unitCost),
            lineCost: Number(row.lineCost),
            createdAt: row.createdAt.toISOString(),
          };
        },
      }),
    ]);

    return { materialChanges, estimateSnapshots };
  }

  async listHistory(orgId: string, filter: CostbookPriceHistoryFilter = {}): Promise<CostbookPriceHistory> {
    const take = Math.min(Math.max(filter.limit ?? 50, 1), 100);
    const createdAt = filter.from || filter.to
      ? { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) }
      : undefined;
    const snapshotSourceFilter = filter.sourceType === "cost_item"
      ? [{ costItemId: { not: null } }]
      : filter.sourceType === "assembly"
        ? [{ assemblyId: { not: null } }]
        : [{ costItemId: { not: null } }, { assemblyId: { not: null } }];

    const [materialChanges, snapshots] = await Promise.all([
      prisma.materialPriceAudit.findMany({
        where: {
          orgId,
          ...(filter.materialId ? { materialId: filter.materialId } : {}),
          ...(createdAt ? { createdAt } : {}),
        },
        orderBy: { createdAt: "desc" },
        take,
      }),
      prisma.estimateLineItem.findMany({
        where: {
          estimate: { orgId },
          ...(filter.estimateId ? { estimateId: filter.estimateId } : {}),
          ...(createdAt ? { createdAt } : {}),
          OR: snapshotSourceFilter,
        },
        orderBy: { createdAt: "desc" },
        take,
      }),
    ]);

    return {
      materialChanges: materialChanges.map((row) => ({
        id: row.id,
        materialId: row.materialId,
        materialName: row.materialName,
        oldUnitCost: Number(row.oldUnitCost),
        newUnitCost: Number(row.newUnitCost),
        source: row.source,
        actorUserId: row.actorUserId,
        actorRole: row.actorRole,
        createdAt: row.createdAt.toISOString(),
      })),
      estimateSnapshots: snapshots.flatMap((row) => {
        const sourceId = row.costItemId ?? row.assemblyId;
        if (!sourceId) return [];
        return [{
          id: row.id,
          estimateId: row.estimateId,
          sourceType: row.costItemId ? "cost_item" as const : "assembly" as const,
          sourceId,
          description: row.description,
          quantity: Number(row.quantity),
          unitOfMeasure: row.unitOfMeasure,
          unitCost: Number(row.unitCost),
          lineCost: Number(row.lineCost),
          createdAt: row.createdAt.toISOString(),
        }];
      }),
    };
  }
}

interface CanonicalPriceIdentity {
  canonicalMaterialKey: string;
  lookupKeys: string[];
  allowCrossSupplier: boolean;
}

/**
 * Resolves price lookup identity without breaking legacy single-supplier
 * callers. Cross-supplier comparison is allowed only for a governed TradeOS
 * identity. Unknown exact keys remain readable only when their evidence comes
 * from one supplier; SPF-stud-shaped keys outside the governed registry fail
 * closed rather than becoming accidental identities.
 */
function resolveCanonicalPriceIdentity(value: string): CanonicalPriceIdentity | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const supplierMapped = resolveTradeOsCanonicalMaterialKey(trimmed);
  if (supplierMapped) {
    const governed = COSTBOOK_PILOT_CANONICAL_ITEMS.some(
      (item) => item.canonicalMaterialKey === supplierMapped
    );
    if (!governed) return null;
    return {
      canonicalMaterialKey: supplierMapped,
      lookupKeys: [...new Set([
        supplierMapped,
        ...supplierCanonicalAliasesForTradeOsIdentity(supplierMapped),
      ])],
      allowCrossSupplier: true,
    };
  }

  const exactPilot = COSTBOOK_PILOT_CANONICAL_ITEMS.find(
    (item) => item.canonicalMaterialKey === trimmed
  );
  if (exactPilot) {
    return {
      canonicalMaterialKey: exactPilot.canonicalMaterialKey,
      lookupKeys: [...new Set([
        exactPilot.canonicalMaterialKey,
        ...supplierCanonicalAliasesForTradeOsIdentity(exactPilot.canonicalMaterialKey),
      ])],
      allowCrossSupplier: true,
    };
  }

  if (looksLikeSpfStudCanonicalVocabulary(trimmed)) return null;

  return {
    canonicalMaterialKey: trimmed,
    lookupKeys: [trimmed],
    allowCrossSupplier: false,
  };
}

function looksLikeSpfStudCanonicalVocabulary(value: string): boolean {
  const key = value.trim().toUpperCase().replace(/\s+/g, "");
  return (
    /^LUMBER\.SPF\.STUD\./.test(key) ||
    /^LUMBER-SPF-\d+X\d+-.+-STUD$/.test(key) ||
    /^LUMBER-SPF-STUD-\d+X\d+-.+$/.test(key) ||
    /^STUD-SPF-\d+X\d+-.+$/.test(key)
  );
}

function observationConfidence(value: string | null): PriceConfidence {
  if (value === "high") return "HIGH";
  if (value === "medium") return "MEDIUM";
  if (value === "low") return "LOW";
  return "LOW";
}


function costbookUnitDatabaseValues(value: string): string[] {
  const normalized = normalizeCostbookUnit(value);
  const aliases: Record<string, string[]> = {
    EACH: ["EACH", "EA"],
    GALLON: ["GALLON", "GAL"],
    LINEAR_FT: ["LINEAR_FT", "LF"],
    SQ_FT: ["SQ_FT", "SF"],
    BOARD_FT: ["BOARD_FT", "BF"],
  };
  return [...new Set([normalized, value.trim(), value.trim().toUpperCase(), ...(aliases[normalized] ?? [])])];
}
