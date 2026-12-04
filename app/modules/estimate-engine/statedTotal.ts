import { round2 } from "./formulas";

/**
 * Stated-total estimate path (fix-list item 17, part 2) — pure
 * allocation + variance core. Design:
 * docs/athena/roadmap/stated-total-estimate-design.md §3, §4, §8.
 *
 * Pure and deterministic: no Prisma, no network, no model call, so the
 * eval (`npm run athena:eval`) and unit tests exercise the exact
 * arithmetic the service enforces. The service calls this builder
 * BEFORE any write: a refused build writes nothing.
 *
 * Rules:
 * - The contractor supplies per-line hours/amounts; Athena sums and
 *   verifies. No catalog pricing is consulted; no rate is invented.
 * - Variance blocks, never silently adjusts: `variance = statedTotal −
 *   Σ lineAmounts` (round2 cents). `variance ≠ $0` refuses the build.
 *   A sub-cent remainder is a variance, not a rounding error.
 * - A plug is contractor-named provenance only: it records (which line,
 *   how much, why) that the named line absorbed the remainder. It never
 *   changes the arithmetic — the contractor's per-line numbers already
 *   carry the plugged amount — and Athena never invents one.
 * - Contractor-supplied materials inside a stated total are out of scope
 *   for v1: the build refuses with `materials` so the path asks for
 *   clarification instead of silently treating material dollars as labor.
 * - No total stated anywhere → the path does not run (`no-total`); no
 *   total is ever invented or substituted from a catalog sum.
 */

/** Source-key prefix for owner-stated lines (design §4, §8). */
export const STATED_TOTAL_SOURCE_KEY_PREFIX = "athena:stated-total:v1:";

export function buildStatedTotalSourceKey(estimateId: string, clauseIndex: number): string {
  return `${STATED_TOTAL_SOURCE_KEY_PREFIX}${estimateId}:${clauseIndex}`;
}

/** True when a line's sourceKey marks it as an owner-stated line. */
export function isOwnerStatedSourceKey(sourceKey: string | null | undefined): boolean {
  return typeof sourceKey === "string" && sourceKey.startsWith(STATED_TOTAL_SOURCE_KEY_PREFIX);
}

/** The clause index embedded in an owner-stated sourceKey, or null. */
export function parseOwnerStatedClauseIndex(sourceKey: string | null | undefined): number | null {
  if (!isOwnerStatedSourceKey(sourceKey)) return null;
  const tail = (sourceKey as string).slice(STATED_TOTAL_SOURCE_KEY_PREFIX.length);
  const lastColon = tail.lastIndexOf(":");
  if (lastColon < 0) return null;
  const parsed = Number(tail.slice(lastColon + 1));
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

export interface StatedTotalBuildLineInput {
  clauseIndex: number;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  costType?: string;
  plug?: { amount: number; reason: string };
}

export interface StatedTotalBuildInput {
  statedTotal?: number | null;
  lines: StatedTotalBuildLineInput[];
  plugLine?: { clauseIndex: number; amount: number; reason: string };
  includesMaterials?: boolean;
}

export interface StatedTotalBuiltLine {
  clauseIndex: number;
  description: string;
  quantity: number;
  unitOfMeasure: string;
  unitCost: number;
  /** round2(quantity × unitCost). */
  lineCost: number;
  costType: string;
  plug?: { amount: number; reason: string };
}

export type StatedTotalBuildResult =
  | {
      ok: true;
      lines: StatedTotalBuiltLine[];
      /** Σ lineCost, round2. */
      sum: number;
      variance: { stated: number; sum: number; difference: 0 };
    }
  | {
      ok: false;
      code: "no-total" | "no-lines" | "invalid" | "materials" | "plug" | "variance";
      message: string;
      stated?: number;
      sum?: number;
      /** round2(stated − sum); present on variance refusals. */
      difference?: number;
    };

/** round2(stated − sum): the §3 variance. $0.00 after rounding is $0. */
export function computeStatedTotalVariance(statedTotal: number, sum: number): number {
  return round2(statedTotal - sum);
}

export function buildStatedTotal(input: StatedTotalBuildInput): StatedTotalBuildResult {
  if (input.includesMaterials) {
    return {
      ok: false,
      code: "materials",
      message:
        "This stated total includes contractor-supplied materials, which the stated-total path does not cover yet. Please state the labor total separately, or list the material amounts so they can be priced on their own.",
    };
  }
  const stated = input.statedTotal;
  if (stated === undefined || stated === null || !Number.isFinite(stated) || stated <= 0) {
    return {
      ok: false,
      code: "no-total",
      message: "No contractor-stated total was supplied, so the stated-total path does not run. State the total, or use the catalog-priced draft flow.",
    };
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    return {
      ok: false,
      code: "no-lines",
      message: "No per-line hours or amounts were supplied. The contractor supplies per-line hours or amounts and Athena sums and verifies — the path never invents a line amount.",
    };
  }

  const seenClauses = new Set<number>();
  const lines: StatedTotalBuiltLine[] = [];
  for (const line of input.lines) {
    if (
      !Number.isInteger(line.clauseIndex) ||
      line.clauseIndex < 1 ||
      seenClauses.has(line.clauseIndex) ||
      typeof line.description !== "string" ||
      line.description.trim().length === 0 ||
      !Number.isFinite(line.quantity) ||
      line.quantity <= 0 ||
      typeof line.unitOfMeasure !== "string" ||
      line.unitOfMeasure.trim().length === 0 ||
      !Number.isFinite(line.unitCost) ||
      line.unitCost < 0
    ) {
      return {
        ok: false,
        code: "invalid",
        message: `Line ${line.clauseIndex ?? "?"} is not a usable contractor-stated line: each line needs a clause index, a description, a positive quantity, a unit of measure, and a non-negative rate.`,
      };
    }
    seenClauses.add(line.clauseIndex);
    if (line.costType !== undefined && line.costType !== "labor") {
      return {
        ok: false,
        code: "materials",
        message:
          "A stated-total line was supplied with a non-labor cost type. The stated-total path covers labor lines only in v1; contractor-supplied material amounts inside a stated total need clarification, not silent treatment as labor.",
      };
    }
    if (line.plug !== undefined && (!Number.isFinite(line.plug.amount) || line.plug.amount <= 0)) {
      return { ok: false, code: "plug", message: `The plug on line ${line.clauseIndex} must name a positive amount.` };
    }
    lines.push({
      clauseIndex: line.clauseIndex,
      description: line.description.trim(),
      quantity: line.quantity,
      unitOfMeasure: line.unitOfMeasure.trim().toUpperCase(),
      unitCost: line.unitCost,
      lineCost: round2(line.quantity * line.unitCost),
      costType: "labor",
      ...(line.plug !== undefined ? { plug: { amount: line.plug.amount, reason: line.plug.reason } } : {}),
    });
  }

  if (input.plugLine !== undefined) {
    const target = lines.find((line) => line.clauseIndex === input.plugLine?.clauseIndex);
    if (!target) {
      return {
        ok: false,
        code: "plug",
        message: `The plug names clause ${input.plugLine.clauseIndex}, which has no supplied line. A plug must be named by the contractor against one of the supplied lines.`,
      };
    }
    if (!Number.isFinite(input.plugLine.amount) || input.plugLine.amount <= 0) {
      return { ok: false, code: "plug", message: "The plug must name a positive amount." };
    }
    target.plug = { amount: input.plugLine.amount, reason: input.plugLine.reason };
  }

  const sum = round2(lines.reduce((total, line) => total + line.lineCost, 0));
  const difference = computeStatedTotalVariance(stated, sum);
  if (difference !== 0) {
    return {
      ok: false,
      code: "variance",
      message: `The lines sum to $${sum.toFixed(2)} against a stated total of $${stated.toFixed(2)} (variance $${difference.toFixed(2)}). The draft was not created: adjust a line amount, name a plug line, or correct the stated total.`,
      stated,
      sum,
      difference,
    };
  }
  return { ok: true, lines, sum, variance: { stated, sum, difference: 0 } };
}
