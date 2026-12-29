import type {
  CostbookResearchCandidate,
  RegionalSupplierEvidenceItem,
} from "@/lib/costbook-api";
import {
  formatCurrency,
  formatDate,
  freshnessInDays,
  freshnessLabel,
  provenanceLabel,
  reviewStatusLabel,
} from "./research-review-model.ts";

/**
 * Pure presentation logic for the merged Pricing evidence queue
 * (/costbook/evidence, audit §8): research candidates and supplier
 * observations as ONE review list with a source filter, instead of two
 * peer queues with different vocabularies.
 *
 * Rules preserved from the surfaces this merges:
 * - Evidence is not pricing. A missing price stays a labelled gap — never
 *   $0, never a substituted number.
 * - Stale / unverified evidence keeps its label (AIE-003 D1/D2): material
 *   evidence older than the 90-day D1 window, and placeholder /
 *   unverified-legacy research, is "unverified — reference data, confirm
 *   before quoting".
 * - Decisions still happen on the governed detail surfaces (approve /
 *   reject / promote for research, canonical-match confirm for supplier
 *   observations); this model only builds the row + its deep link.
 */

export type EvidenceView = "queue" | "sources" | "history";
export type EvidenceSourceFilter = "all" | "research" | "supplier";
export type SourceTypeFilter = "all" | "references" | "codes";

/** AIE-003 D1: material prices are current for 90 days. */
export const MATERIAL_FRESHNESS_WINDOW_DAYS = 90;

export const D2_UNVERIFIED_LABEL =
  "unverified — reference data, confirm before quoting";

export function normalizeEvidenceView(value: string | undefined): EvidenceView {
  return value === "sources" || value === "history" ? value : "queue";
}

export function normalizeEvidenceSourceFilter(
  value: string | undefined
): EvidenceSourceFilter {
  return value === "research" || value === "supplier" ? value : "all";
}

export function normalizeSourceTypeFilter(
  value: string | undefined
): SourceTypeFilter {
  return value === "references" || value === "codes" ? value : "all";
}

export interface EvidenceQueueRow {
  id: string;
  source: "research" | "supplier";
  sourceLabel: string;
  title: string;
  subtitle: string;
  /** Formatted price, or an explicit gap label. Never an invented number. */
  priceLabel: string;
  statusLabel: string;
  /** Provenance / freshness label, stale and D2 states preserved verbatim. */
  trustLabel: string;
  dateLabel: string;
  needsAction: boolean;
  /** Governed detail surface where the decision is actually made. */
  href: string;
  actionLabel: string;
  /** Sort key only: observation/source date, epoch ms (0 when unparseable). */
  sortDate: number;
}

function formatMoney(value: number, currency: string): string {
  const code = currency.toUpperCase();
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(value);
  } catch {
    return `${code} ${new Intl.NumberFormat("en-US").format(value)}`;
  }
}

function supplierStatusLabel(status: RegionalSupplierEvidenceItem["priceStatus"]): string {
  switch (status) {
    case "priced":
      return "Priced";
    case "needs-review":
      return "Needs review";
    case "unavailable":
      return "Unavailable";
    case "not-listed":
      return "Not listed";
    default:
      return status;
  }
}

function staleTrustLabel(observedIsoDate: string, now: Date): string {
  const days = freshnessInDays(observedIsoDate.slice(0, 10), now);
  if (days !== null && days > MATERIAL_FRESHNESS_WINDOW_DAYS) {
    return `Stale (${freshnessLabel(observedIsoDate.slice(0, 10), now)}) — ${D2_UNVERIFIED_LABEL}`;
  }
  return `Observed ${formatDate(observedIsoDate)} · ${freshnessLabel(observedIsoDate.slice(0, 10), now)}`;
}

export function researchEvidenceRow(
  candidate: CostbookResearchCandidate,
  now: Date = new Date()
): EvidenceQueueRow {
  const unverified =
    candidate.provenanceStatus === "placeholder" ||
    candidate.provenanceStatus === "unverified-legacy";
  const stale = staleTrustLabel(candidate.sourceDate, now).startsWith("Stale");
  return {
    id: `research:${candidate.id}`,
    source: "research",
    sourceLabel: "Research candidate",
    title: candidate.itemName,
    subtitle: `${candidate.trade} · ${candidate.category} · ${candidate.sourceName}`,
    priceLabel: `${formatCurrency(candidate.materialCostTypical)} / ${candidate.unitOfMeasure}`,
    statusLabel: reviewStatusLabel(candidate.reviewStatus),
    trustLabel: unverified
      ? `${provenanceLabel(candidate.provenanceStatus)} — ${D2_UNVERIFIED_LABEL}`
      : stale
        ? staleTrustLabel(candidate.sourceDate, now)
        : `${provenanceLabel(candidate.provenanceStatus)} · source ${formatDate(candidate.sourceDate)} (${freshnessLabel(candidate.sourceDate, now)})`,
    dateLabel: formatDate(candidate.sourceDate),
    needsAction:
      candidate.reviewStatus === "candidate" ||
      candidate.reviewStatus === "needs-review",
    href: `/costbook/research-review?candidateId=${encodeURIComponent(candidate.id)}`,
    actionLabel:
      candidate.reviewStatus === "approved" && candidate.promotedCostItemId === null
        ? "Review / promote"
        : "Review / decide",
    sortDate: Date.parse(candidate.sourceDate) || 0,
  };
}

export function supplierEvidenceRow(
  item: RegionalSupplierEvidenceItem,
  now: Date = new Date()
): EvidenceQueueRow {
  return {
    id: `supplier:${item.id}`,
    source: "supplier",
    sourceLabel: "Supplier observation",
    title: item.supplierProductName,
    subtitle: `${item.supplierName}${item.storeName ? ` · ${item.storeName}` : ""} · ${
      item.canonicalMaterialKey ?? "Canonical identity unlinked"
    }`,
    priceLabel:
      item.normalizedUnitPrice === null
        ? "No normalized price — evidence gap"
        : `${formatMoney(item.normalizedUnitPrice, item.currency)}${item.normalizedUnit ? ` / ${item.normalizedUnit}` : ""}`,
    statusLabel: supplierStatusLabel(item.priceStatus),
    trustLabel: staleTrustLabel(item.observedAt, now),
    dateLabel: formatDate(item.observedAt),
    needsAction: item.priceStatus === "needs-review",
    href: `/costbook/supplier-evidence?observationId=${encodeURIComponent(item.id)}&productId=${encodeURIComponent(item.supplierProductId)}`,
    actionLabel: "Review match",
    sortDate: Date.parse(item.observedAt) || 0,
  };
}

/**
 * One list from both queues: items still waiting on a human decision first,
 * then newest evidence first. Source filter narrows, never reorders.
 */
export function mergeEvidenceRows(
  candidates: CostbookResearchCandidate[],
  observations: RegionalSupplierEvidenceItem[],
  filter: EvidenceSourceFilter = "all",
  now: Date = new Date()
): EvidenceQueueRow[] {
  const rows = [
    ...(filter === "supplier" ? [] : candidates.map((c) => researchEvidenceRow(c, now))),
    ...(filter === "research" ? [] : observations.map((o) => supplierEvidenceRow(o, now))),
  ];
  return rows.sort((a, b) => {
    if (a.needsAction !== b.needsAction) return a.needsAction ? -1 : 1;
    return b.sortDate - a.sortDate;
  });
}
