import { round2 } from "../estimate-engine/formulas";

/**
 * Talk-through estimate confidence gate (dark, default OFF).
 *
 * A history-backed figure supported by fewer than five comparable
 * past jobs is thin history: it is shown to the contractor only,
 * labelled reference-only under the D2 rule, with the jobs used and
 * excluded named, and NO confident range is presented. The figure
 * never enters customer text or the builder write plan. The
 * contractor's rate and any stated total always govern; this gate
 * only labels evidence strength, it never reprices anything.
 */
export const CONFIDENCE_GATE_FLAG = "ATHENA_ESTIMATE_CONFIDENCE_GATE_ENABLED";
export const CONFIDENCE_GATE_THRESHOLD = 5;
export const D2_REFERENCE_LABEL = "unverified — reference data, confirm before quoting";

export function isConfidenceGateEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[CONFIDENCE_GATE_FLAG] === "true";
}

export interface ComparableJob {
  id: string;
  label: string;
  /** Why this job counts as comparable (used) — shown to contractor. */
  basis?: string;
}
export interface ExcludedJob {
  id: string;
  label: string;
  /** Why left out — shown to contractor, never hidden. */
  reason: string;
}
export interface ConfidenceEvidence {
  comparableJobs: ComparableJob[];
  excludedJobs: ExcludedJob[];
  /** History-backed reference figure, if one was computed upstream. */
  referenceFigure?: number | null;
  /** Upstream range; suppressed entirely below the threshold. */
  referenceRange?: { low: number; high: number } | null;
}

export interface ConfidenceAssessment {
  thinHistory: boolean;
  comparableCount: number;
  threshold: number;
  jobsUsed: ComparableJob[];
  jobsExcluded: ExcludedJob[];
  /** D2 label when thin; null when history is sufficient. */
  label: string | null;
  /** Reference figure for contractor review only; never customer-facing. */
  referenceFigure: number | null;
  /** Confident range only at/above threshold; always null when thin. */
  confidentRange: { low: number; high: number } | null;
  /** Contractor rate/stated total govern over any reference figure. */
  governing: { ratePerHour: number | null; statedTotal: number | null };
  requiresContractorReview: boolean;
  customerDraftEntry: false;
}

export function assessConfidence(
  evidence: ConfidenceEvidence,
  governing: { ratePerHour: number | null; statedTotal: number | null },
): ConfidenceAssessment {
  const jobsUsed = evidence.comparableJobs ?? [];
  const thin = jobsUsed.length < CONFIDENCE_GATE_THRESHOLD;
  const range = evidence.referenceRange;
  const validRange =
    range && Number.isFinite(range.low) && Number.isFinite(range.high) && range.low <= range.high
      ? { low: round2(range.low), high: round2(range.high) }
      : null;
  return {
    thinHistory: thin,
    comparableCount: jobsUsed.length,
    threshold: CONFIDENCE_GATE_THRESHOLD,
    jobsUsed,
    jobsExcluded: evidence.excludedJobs ?? [],
    label: thin ? D2_REFERENCE_LABEL : null,
    referenceFigure:
      evidence.referenceFigure != null && Number.isFinite(evidence.referenceFigure)
        ? round2(evidence.referenceFigure)
        : null,
    confidentRange: thin ? null : validRange,
    governing,
    requiresContractorReview: thin,
    customerDraftEntry: false,
  };
}
