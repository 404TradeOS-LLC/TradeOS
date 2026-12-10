import { normalizeCostDataProvenanceStatus, type CostDataProvenanceStatus } from "../costbook/provenance";

/**
 * Source-key prefix for priced-custom lines applied from reference data
 * (AI estimator P0, AIE D2). The key embeds the reference identity the
 * saved line would otherwise lose: the corpus record id and its trust
 * state, ahead of the idempotency hash — so the Price summary can tell a
 * known reference price from "no supplier evidence" after reload, and so
 * the saved line stays auditable to its source without repricing it.
 *
 * Format: `ai-estimator:reference:v1:<corpusId>:<provenanceStatus>:<sha256>`.
 * The hash covers the same inputs as before (draft line id, quantity,
 * unit, description); the readable segments only name the source.
 */
export const REFERENCE_PRICED_SOURCE_KEY_PREFIX = "ai-estimator:reference:v1:";

/** True when a line's sourceKey marks it as a priced-custom line applied from reference data. */
export function isReferencePricedSourceKey(sourceKey: string | null | undefined): boolean {
  return typeof sourceKey === "string" && sourceKey.startsWith(REFERENCE_PRICED_SOURCE_KEY_PREFIX);
}

/** The reference identity embedded in a priced-custom sourceKey, or null when it carries none. */
export function parseReferenceSourceKey(
  sourceKey: string | null | undefined
): { corpusId: string; provenanceStatus: CostDataProvenanceStatus } | null {
  if (!isReferencePricedSourceKey(sourceKey)) return null;
  const tail = (sourceKey as string).slice(REFERENCE_PRICED_SOURCE_KEY_PREFIX.length);
  const [corpusId, provenanceStatus] = tail.split(":");
  if (!corpusId) return null;
  return { corpusId, provenanceStatus: normalizeCostDataProvenanceStatus(provenanceStatus) };
}
