/**
 * AIE-031 evaluation scorer — pure functions, no I/O, no model calls.
 *
 * Retrieval is judged-sets-only:
 * - true positive  = retrieved ∩ mustFind
 * - false positive = retrieved ∩ mustNotFind
 * - false negative = mustFind − retrieved
 * - retrieved ids in neither set are unjudged: reported, never scored.
 * Precision and recall are micro-averaged across cases (sums of TP/FP/FN,
 * not means of per-case rates). A 0/0 rate is 1 (vacuous: nothing judged
 * wrong, nothing missed).
 *
 * Estimate accuracy is passed cases / total cases. Every numeric
 * comparison is exact-match-first after round2 (Truth Protocol policy).
 *
 * Aggregate = (retrieval micro-F1 + estimate accuracy) / 2 — equal weight
 * to finding the right records and pricing the right lines. A later slice
 * may re-weight only by recording the new definition here and in
 * docs/athena/README.md ("Evaluation baseline") with the reason.
 *
 * AIE-032 uncertainty reporting — every aggregate rate carries its sample
 * size and a 95% Wilson score interval (z = 1.96), computed
 * deterministically from the counts, never from a model judge:
 * - Precision, recall, and estimate accuracy are binomial rates, so each
 *   gets a Wilson interval over its own denominator (precision n = TP+FP,
 *   recall n = TP+FN, accuracy n = total estimate cases). n = 0 carries no
 *   information: the interval spans [0, 1] while the point rate keeps the
 *   vacuous-1 convention (see `rate`), so a vacuous 1 never reads as
 *   certain.
 * - F1 and the aggregate are derived statistics, not binomial rates, so
 *   they have no direct Wilson interval. F1 is monotone non-decreasing in
 *   both precision and recall and the aggregate is monotone in both F1 and
 *   accuracy, so each derived interval maps its components' interval
 *   endpoints through the same formula (f1 / mean). A derived interval is
 *   labelled as such wherever it is printed.
 */
import { round2 } from "../estimate-engine/formulas";

export interface ConfidenceInterval {
  lower: number;
  upper: number;
}

export interface RateReport {
  rate: number;
  /** Denominator the rate was computed over. */
  n: number;
  interval: ConfidenceInterval;
}

/** 95% two-sided normal quantile used by every Wilson interval here. */
export const EVAL_CONFIDENCE_Z = 1.96;

export interface RetrievalScore {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  unjudgedRetrieved: number;
  precision: number;
  recall: number;
  f1: number;
  /** True only when precision and recall are both exactly 1. */
  passed: boolean;
}

export interface MicroRetrievalScore {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  f1: number;
  /** Precision as a binomial rate: TP / (TP + FP), n = TP + FP. */
  precisionReport: RateReport;
  /** Recall as a binomial rate: TP / (TP + FN), n = TP + FN. */
  recallReport: RateReport;
  /**
   * Derived interval for F1: the precision/recall interval endpoints mapped
   * through f1 (valid because f1 is monotone in both arguments). Not a
   * direct binomial interval.
   */
  f1Interval: ConfidenceInterval;
}

/** 0/0 is 1: an empty judged set is vacuous, not a failure. */
function rate(numerator: number, denominator: number): number {
  return denominator === 0 ? 1 : numerator / denominator;
}

/**
 * Wilson score interval for a binomial proportion at 95% confidence
 * (z = 1.96). Deterministic, closed-form, no model involved. n = 0 spans
 * [0, 1]: with no trials there is no information at all. Endpoints are
 * clamped to [0, 1].
 */
export function wilsonInterval(
  successes: number,
  trials: number,
  z: number = EVAL_CONFIDENCE_Z,
): ConfidenceInterval {
  if (trials === 0) return { lower: 0, upper: 1 };
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denominator;
  const halfWidth =
    (z * Math.sqrt(p * (1 - p) / trials + z2 / (4 * trials * trials))) / denominator;
  let lower = Math.max(0, center - halfWidth);
  let upper = Math.min(1, center + halfWidth);
  // Floating-point arithmetic lands a hair inside the boundary for the
  // exact cases (p = 0 gives lower 0, p = 1 gives upper 1); snap values
  // within 1e-12 of a boundary back onto it so the reported interval is
  // the exact Wilson interval, not a rounding artifact.
  if (lower < 1e-12) lower = 0;
  if (upper > 1 - 1e-12) upper = 1;
  return { lower, upper };
}

/** A binomial rate together with its sample size and Wilson interval. */
export function rateReport(successes: number, trials: number): RateReport {
  return {
    rate: rate(successes, trials),
    n: trials,
    interval: wilsonInterval(successes, trials),
  };
}

function f1Score(precision: number, recall: number): number {
  if (precision + recall === 0) return 0;
  return (2 * precision * recall) / (precision + recall);
}

export function scoreRetrieval(
  retrieved: string[],
  mustFind: string[],
  mustNotFind: string[],
): RetrievalScore {
  const retrievedSet = new Set(retrieved);
  const mustFindSet = new Set(mustFind);
  const mustNotFindSet = new Set(mustNotFind);

  let truePositives = 0;
  let falsePositives = 0;
  let unjudgedRetrieved = 0;
  for (const id of retrievedSet) {
    if (mustFindSet.has(id)) truePositives += 1;
    else if (mustNotFindSet.has(id)) falsePositives += 1;
    else unjudgedRetrieved += 1;
  }
  let falseNegatives = 0;
  for (const id of mustFindSet) {
    if (!retrievedSet.has(id)) falseNegatives += 1;
  }

  const precision = rate(truePositives, truePositives + falsePositives);
  const recall = rate(truePositives, truePositives + falseNegatives);
  const f1 = f1Score(precision, recall);
  return {
    truePositives,
    falsePositives,
    falseNegatives,
    unjudgedRetrieved,
    precision,
    recall,
    f1,
    passed: f1 === 1,
  };
}

export function microAverageRetrieval(
  scores: Array<Pick<RetrievalScore, "truePositives" | "falsePositives" | "falseNegatives">>,
): MicroRetrievalScore {
  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  for (const score of scores) {
    truePositives += score.truePositives;
    falsePositives += score.falsePositives;
    falseNegatives += score.falseNegatives;
  }
  const precision = rate(truePositives, truePositives + falsePositives);
  const recall = rate(truePositives, truePositives + falseNegatives);
  const precisionReport = rateReport(truePositives, truePositives + falsePositives);
  const recallReport = rateReport(truePositives, truePositives + falseNegatives);
  const f1 = f1Score(precision, recall);
  return {
    truePositives,
    falsePositives,
    falseNegatives,
    precision,
    recall,
    f1,
    precisionReport,
    recallReport,
    f1Interval: {
      lower: f1Score(precisionReport.interval.lower, recallReport.interval.lower),
      upper: f1Score(precisionReport.interval.upper, recallReport.interval.upper),
    },
  };
}

export function aggregateScore(retrievalF1: number, estimateAccuracy: number): number {
  return (retrievalF1 + estimateAccuracy) / 2;
}

/** Exact-match-first numeric equality after round2, per element. */
export function lineTotalsMatch(actual: number[], expected: number[]): boolean {
  if (actual.length !== expected.length) return false;
  return actual.every((value, index) => round2(value) === round2(expected[index]));
}
