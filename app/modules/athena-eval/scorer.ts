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
 */
import { round2 } from "../estimate-engine/formulas";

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
}

/** 0/0 is 1: an empty judged set is vacuous, not a failure. */
function rate(numerator: number, denominator: number): number {
  return denominator === 0 ? 1 : numerator / denominator;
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
  return {
    truePositives,
    falsePositives,
    falseNegatives,
    precision,
    recall,
    f1: f1Score(precision, recall),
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
