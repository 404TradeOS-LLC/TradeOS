import { createHash } from "node:crypto";

/**
 * Priced-line revision binding for the DES-10-F2 price-sources review
 * (data audit Jan 1, 2027). The attestation covers exactly the priced
 * lines hashed at review time; any later cost, unit, quantity, or
 * source change produces a different revision and the review no longer
 * counts — at finalize, at proposal send, and in recalculate (which
 * clears a stale attestation so the builder checklist stays honest).
 */
export interface PriceReviewLine {
  id?: string | null;
  description?: string | null;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  lineCost?: number | null;
  costItemId?: string | null;
  assemblyId?: string | null;
  sourceKey?: string | null;
  costType?: string | null;
  sortOrder?: number | null;
}

export function priceReviewRevision(lines: readonly PriceReviewLine[]): string {
  const canonical = [...lines]
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || String(a.id ?? "").localeCompare(String(b.id ?? "")))
    .map((line) => [
      line.id ?? "",
      line.description ?? "",
      (Number(line.quantity) || 0).toFixed(4),
      (line.unitOfMeasure ?? "").trim().toUpperCase(),
      (Number(line.unitCost) || 0).toFixed(4),
      line.lineCost == null ? "" : Number(line.lineCost).toFixed(2),
      line.costItemId ?? "",
      line.assemblyId ?? "",
      line.sourceKey ?? "",
      line.costType ?? "",
    ].join("|"))
    .join("\n");
  return createHash("sha256").update(canonical).digest("hex");
}

export function priceReviewIsCurrent(
  reviewedAt: Date | string | null | undefined,
  reviewedRevision: string | null | undefined,
  lines: readonly PriceReviewLine[],
): boolean {
  if (!reviewedAt || !reviewedRevision) return false;
  return reviewedRevision === priceReviewRevision(lines);
}
