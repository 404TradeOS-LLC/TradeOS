// Athena actuals learning — pure variance + signal aggregation.
//
// Ported from the approved design prototype (11/11 tests,
// 2026-12-21) with types. Capture gaps stay honest: there is no
// labor-hours or quantity-consumed capture yet, so signals are cost
// variance only — never implied $/hr, productivity, or true waste %.
//
// Hard rules encoded here, not in callers:
// - synthetic/demo and unconfirmed-actuals jobs never teach;
// - below ACTUALS_MIN_JOBS a signal is not suggestible (cold-start
//   silence, no weak guesses, no benchmark substitution);
// - every suggestion is ask-first: requiresAccept true,
//   silentApply false, D2 label present. There is no code path that
//   applies a learned value.

import { estimateCostTypes, type EstimateCostType } from "../estimate-engine/types";
import { ACTUALS_MIN_JOBS, ACTUALS_SUGGESTION_LABEL } from "./policy";

export const ACTUALS_COST_TYPES = estimateCostTypes;
export type ActualsCostType = EstimateCostType;

// D1 freshness windows (AIE-003): material prices current 90d, labor
// 12mo; other cost types 180d. Weight decays to 0 at 2x the window.
export const ACTUALS_FRESHNESS_DAYS: Record<string, number> = {
  material: 90,
  labor: 365,
  default: 180,
};

const DAY_MS = 86_400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface ActualsEstimateLine {
  costType: string;
  /** Dollars, as stored on EstimateLineItem.lineCost. */
  lineCost: number;
}

export interface ActualsExpense {
  category: string;
  amountCents: number;
  paymentResponsibility: string;
  voidedAt?: Date | string | null;
  vendor?: string | null;
}

export interface ActualsTypeVariance {
  estimatedCents: number;
  actualCents: number;
  varianceCents: number;
  /** Null (never Infinity/invented) when nothing was estimated. */
  variancePct: number | null;
  unestimatedSpend: boolean;
}

export interface JobVariance {
  byType: Record<ActualsCostType, ActualsTypeVariance>;
  estimatedCents: number;
  actualCents: number;
  changeOrderCents: number;
  varianceCents: number;
  variancePct: number | null;
  adjustedVariancePct: number | null;
  excluded: { voided: number; customerResponsibility: number };
}

function asCostType(value: string): ActualsCostType {
  return (ACTUALS_COST_TYPES as readonly string[]).includes(value)
    ? (value as ActualsCostType)
    : "other";
}

/**
 * Per-job estimate→actual variance by cost type. Baseline = accepted
 * estimate lines; actuals = contractor-responsibility, non-voided job
 * expenses. Customer-responsibility and voided rows never count.
 */
export function computeJobVariance(input: {
  estimateLines?: ActualsEstimateLine[];
  expenses?: ActualsExpense[];
  changeOrderCents?: number;
}): JobVariance {
  const byType = {} as Record<ActualsCostType, ActualsTypeVariance>;
  for (const t of ACTUALS_COST_TYPES) {
    byType[t] = {
      estimatedCents: 0,
      actualCents: 0,
      varianceCents: 0,
      variancePct: null,
      unestimatedSpend: false,
    };
  }
  for (const line of input.estimateLines ?? []) {
    byType[asCostType(line.costType)].estimatedCents += Math.round(line.lineCost * 100);
  }
  const excluded = { voided: 0, customerResponsibility: 0 };
  for (const e of input.expenses ?? []) {
    if (e.voidedAt) {
      excluded.voided++;
      continue;
    }
    if (e.paymentResponsibility === "customer") {
      excluded.customerResponsibility++;
      continue;
    }
    byType[asCostType(e.category)].actualCents += e.amountCents;
  }
  let estTotal = 0;
  let actTotal = 0;
  for (const t of ACTUALS_COST_TYPES) {
    const b = byType[t];
    b.varianceCents = b.actualCents - b.estimatedCents;
    b.variancePct =
      b.estimatedCents > 0 ? round2((b.varianceCents / b.estimatedCents) * 100) : null;
    b.unestimatedSpend = b.estimatedCents === 0 && b.actualCents > 0;
    estTotal += b.estimatedCents;
    actTotal += b.actualCents;
  }
  // Change orders raise the legitimate baseline; report variance both
  // ways so scope growth is never misread as estimating error.
  const changeOrderCents = input.changeOrderCents ?? 0;
  const adjustedBaselineCents = estTotal + changeOrderCents;
  return {
    byType,
    estimatedCents: estTotal,
    actualCents: actTotal,
    changeOrderCents,
    varianceCents: actTotal - estTotal,
    variancePct: estTotal > 0 ? round2(((actTotal - estTotal) / estTotal) * 100) : null,
    adjustedVariancePct:
      adjustedBaselineCents > 0
        ? round2(((actTotal - adjustedBaselineCents) / adjustedBaselineCents) * 100)
        : null,
    excluded,
  };
}

/** Effective markup actually charged on an estimate, ex-tax. Null if no cost base. */
export function effectiveMarkupPct(input: {
  subtotalCost: number;
  totalPrice: number;
  taxAmount?: number;
}): number | null {
  if (!input.subtotalCost || input.subtotalCost <= 0) return null;
  return round2(((input.totalPrice - (input.taxAmount ?? 0)) / input.subtotalCost - 1) * 100);
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : round2((s[mid - 1] + s[mid]) / 2);
}

/** Recency weight: 1.0 inside the D1 window, decaying to 0 at 2x. */
export function freshnessWeight(costType: string, ageDays: number): number {
  const window = ACTUALS_FRESHNESS_DAYS[costType] ?? ACTUALS_FRESHNESS_DAYS.default;
  if (ageDays <= window) return 1;
  if (ageDays >= window * 2) return 0;
  return round2(1 - (ageDays - window) / window);
}

/** One closed-job fact, as stored in athena_job_actuals. */
export interface ActualsJobFact {
  jobId: string;
  closedAt: Date | string;
  actualsComplete: boolean;
  isSynthetic: boolean;
  markupPct: number | null;
  variance: JobVariance;
  vendors?: string[];
}

export interface ActualsVarianceSignal {
  sampleJobs: number;
  /** Jobs with spend in this type but $0 estimated (S3 forgotten category). */
  unestimatedJobs: number;
  medianVariancePct: number | null;
  freshWeight: number;
  suggestible: boolean;
  sourceJobIds: string[];
}

export interface ActualsSignals {
  jobCount: number;
  excludedSyntheticOrIncomplete: number;
  markup: {
    sampleJobs: number;
    medianPct: number | null;
    suggestible: boolean;
    sourceJobIds: string[];
  };
  varianceByType: Record<ActualsCostType, ActualsVarianceSignal>;
  topVendors: Array<{ vendor: string; jobs: number }>;
}

/**
 * Aggregate closed-job facts into org signals. Callers pass only one
 * org's facts (tenant isolation is enforced by query + RLS); synthetic
 * and incomplete jobs are excluded here too, defense in depth.
 */
export function aggregateSignals(
  jobFacts: ActualsJobFact[],
  options: { now?: Date; minJobs?: number } = {},
): ActualsSignals {
  const now = options.now ?? new Date();
  const minJobs = options.minJobs ?? ACTUALS_MIN_JOBS;
  const real = jobFacts.filter((j) => !j.isSynthetic && j.actualsComplete);
  const markupSamples = real.filter((j) => j.markupPct != null);
  const varianceByType = {} as Record<ActualsCostType, ActualsVarianceSignal>;
  for (const t of ACTUALS_COST_TYPES) {
    const samples: number[] = [];
    const sourceJobIds: string[] = [];
    let freshWeight = 0;
    let unestimatedJobs = 0;
    for (const j of real) {
      if (j.variance?.byType?.[t]?.unestimatedSpend) unestimatedJobs += 1;
      const v = j.variance?.byType?.[t]?.variancePct;
      if (v == null) continue;
      const ageDays = (now.getTime() - new Date(j.closedAt).getTime()) / DAY_MS;
      const w = freshnessWeight(t, ageDays);
      if (w === 0) continue; // stale beyond 2x D1 window: dropped
      samples.push(v);
      sourceJobIds.push(j.jobId);
      freshWeight += w;
    }
    varianceByType[t] = {
      sampleJobs: samples.length,
      unestimatedJobs,
      medianVariancePct: median(samples),
      freshWeight: round2(freshWeight),
      suggestible: samples.length >= minJobs && freshWeight >= minJobs * 0.5,
      sourceJobIds,
    };
  }
  const vendorCounts = new Map<string, number>();
  for (const j of real) {
    // One count per job per vendor: frequency across jobs, not receipts.
    const perJob = new Set(
      (j.vendors ?? []).map((v) => v.trim().toLowerCase()).filter(Boolean),
    );
    for (const key of perJob) vendorCounts.set(key, (vendorCounts.get(key) ?? 0) + 1);
  }
  return {
    jobCount: real.length,
    excludedSyntheticOrIncomplete: jobFacts.length - real.length,
    markup: {
      sampleJobs: markupSamples.length,
      medianPct: median(markupSamples.map((j) => j.markupPct as number)),
      suggestible: markupSamples.length >= minJobs,
      sourceJobIds: markupSamples.map((j) => j.jobId),
    },
    varianceByType,
    topVendors: [...vendorCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([vendor, jobs]) => ({ vendor, jobs })),
  };
}

export interface MarkupHabitSuggestion {
  kind: "pricing.markup_habit";
  suggestedPct: number;
  basis: string;
  label: string;
  sampleJobs: number;
  orgDefaultMarkupPct: number | null;
  /** Ask-first contract: unconditional, in code and in evals. */
  requiresAccept: true;
  silentApply: false;
}

/**
 * Markup-habit suggestion gate — the third option beside 0% and the
 * org default in the #1400 prompt. Returns null to stay silent
 * (cold start, or current markup already matches the habit). Never
 * returns an instruction to apply silently.
 */
export function markupSuggestion(
  signals: ActualsSignals,
  options: { orgDefaultMarkupPct?: number | null; currentMarkupPct?: number } = {},
): MarkupHabitSuggestion | null {
  const m = signals.markup;
  if (!m.suggestible || m.medianPct == null) return null;
  const currentMarkupPct = options.currentMarkupPct ?? 0;
  if (Math.abs(m.medianPct - currentMarkupPct) < 1) return null; // don't nag
  return {
    kind: "pricing.markup_habit",
    suggestedPct: m.medianPct,
    basis: `Median markup on your last ${m.sampleJobs} completed jobs`,
    label: ACTUALS_SUGGESTION_LABEL,
    sampleJobs: m.sampleJobs,
    orgDefaultMarkupPct: options.orgDefaultMarkupPct ?? null,
    requiresAccept: true,
    silentApply: false,
  };
}
