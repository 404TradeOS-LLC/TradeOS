import {
  normalizeCostDataProvenanceStatus,
  type CostDataProvenanceStatus,
} from "./provenance";
import type { CostbookCandidateConfidence } from "./candidateCostItem";

/**
 * S085 — Documented provenance pilot (dark).
 *
 * The structural audit a bounded pilot set must pass before any item or
 * assembly may be described as genuinely "documented" instead of
 * unverified-legacy. This module invents no data and promotes nothing:
 * it only classifies caller-supplied entries, fail-closed. An entry is
 * documented only when source, license, source date, retrieval, region,
 * confidence, named reviewer, and price basis are all present and
 * internally consistent. Anything missing, unknown, future-dated, or
 * unlicensed stays unverified-legacy with the exact gaps named — never
 * fabricated certainty.
 *
 * The pilot itself (authoritative/licensed sources or qualified-estimator
 * reviewed data) remains an external input: with no qualifying entries
 * the audit reports `pilotReady: false` and names that blocker. Dark
 * behind its own flag, fenced out of production; nothing here writes,
 * prices, or publishes.
 */

type Env = Record<string, string | undefined>;
export const isDocumentedProvenancePilotEnabled = (env: Env = process.env) =>
  env.COSTBOOK_DOCUMENTED_PROVENANCE_PILOT_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" &&
  env.TRADEOS_ENVIRONMENT !== "production";

/** Licenses/bases under which a pilot entry may claim documented status. */
export const documentedPilotLicenses = [
  "public-domain",
  "cc0",
  "cc-by",
  "cc-by-sa",
  "licensed-commercial",
  "qualified-estimator-reviewed",
] as const;
export type DocumentedPilotLicense = (typeof documentedPilotLicenses)[number];

/** What the recorded price actually represents; never left implicit. */
export const documentedPilotPriceBases = [
  "supplier-list",
  "supplier-quoted",
  "published-benchmark",
  "estimator-reviewed",
] as const;
export type DocumentedPilotPriceBasis = (typeof documentedPilotPriceBases)[number];

export interface DocumentedProvenancePilotEntry {
  /** Stable item or assembly identifier within the pilot set. */
  id: string;
  kind: "item" | "assembly";
  name: string;
  unitOfMeasure: string;
  /** Recorded price in cents. Zero is never a documented price. */
  priceCents: number;
  priceBasis?: string;
  provenanceStatus?: string;
  sourceName?: string;
  sourceUrl?: string;
  sourceIdentifier?: string;
  sourceLicense?: string;
  /** ISO calendar date the source published the value. */
  sourceDate?: string;
  /** ISO timestamp the value was retrieved from the source. */
  retrievedAt?: string;
  regionalBasis?: string;
  confidence?: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface DocumentedProvenancePilotVerdict {
  id: string;
  status: CostDataProvenanceStatus;
  /** Every gap that keeps this entry out of documented status. */
  gaps: string[];
}

export interface DocumentedProvenancePilotAudit {
  enabled: boolean;
  pilotReady: boolean;
  minimumPilotSize: number;
  counts: { total: number; documented: number; unverifiedLegacy: number; placeholder: number };
  verdicts: DocumentedProvenancePilotVerdict[];
  /** Why the pilot as a whole is not ready; empty only when ready. */
  blockers: string[];
}

const LICENSE_SET: ReadonlySet<string> = new Set(documentedPilotLicenses);
const PRICE_BASIS_SET: ReadonlySet<string> = new Set(documentedPilotPriceBases);
const CONFIDENCE_SET: ReadonlySet<string> = new Set<CostbookCandidateConfidence>([
  "low",
  "medium",
  "high",
]);

// Strict ISO parsing: Date.parse alone normalizes impossible calendar
// dates (2026-02-30 -> Mar 2) and accepts non-ISO strings, either of
// which would fabricate provenance. Components are validated for real.
function parseIsoCalendarDate(value: string | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? "");
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.getTime()
    : null;
}

function parseIsoTimestamp(value: string | undefined): number | null {
  const trimmed = value?.trim() ?? "";
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(trimmed);
  if (!match || parseIsoCalendarDate(match[1]) === null) return null;
  if (Number(match[2]) > 23 || Number(match[3]) > 59 || Number(match[4]) > 60) return null;
  const time = Date.parse(trimmed);
  return Number.isFinite(time) ? time : null;
}

function auditEntry(
  entry: DocumentedProvenancePilotEntry,
  nowMs: number,
  duplicateIds: ReadonlySet<string>,
): DocumentedProvenancePilotVerdict {
  const gaps: string[] = [];
  const claimed = normalizeCostDataProvenanceStatus(entry.provenanceStatus);

  if (!entry.id?.trim()) gaps.push("id is required");
  else if (duplicateIds.has(entry.id)) gaps.push(`duplicate pilot id: ${entry.id}`);
  if (entry.kind !== "item" && entry.kind !== "assembly") gaps.push("kind must be item or assembly");
  if (!entry.name?.trim()) gaps.push("name is required");
  if (!entry.unitOfMeasure?.trim()) gaps.push("unitOfMeasure is required");
  if (!Number.isInteger(entry.priceCents) || entry.priceCents <= 0) {
    gaps.push("priceCents must be a positive integer (zero is never a documented price)");
  }
  if (!entry.priceBasis || !PRICE_BASIS_SET.has(entry.priceBasis)) {
    gaps.push("priceBasis must name what the price represents");
  }
  if (!entry.sourceName?.trim()) gaps.push("sourceName is required");
  if (!entry.sourceUrl?.trim() && !entry.sourceIdentifier?.trim()) {
    gaps.push("sourceUrl or sourceIdentifier is required so the price is traceable");
  }
  if (!entry.sourceLicense || !LICENSE_SET.has(entry.sourceLicense)) {
    gaps.push("sourceLicense must be an authoritative/licensed basis, not unknown");
  }
  if (!entry.regionalBasis?.trim()) gaps.push("regionalBasis is required");
  if (!entry.confidence || !CONFIDENCE_SET.has(entry.confidence) || entry.confidence === "low") {
    gaps.push("confidence must be medium or high for a documented pilot entry");
  }
  if (!entry.reviewedBy?.trim()) gaps.push("reviewedBy (named reviewer) is required");

  const sourceMs = parseIsoCalendarDate(entry.sourceDate);
  const retrievedMs = parseIsoTimestamp(entry.retrievedAt);
  const reviewedMs = parseIsoTimestamp(entry.reviewedAt);
  if (sourceMs === null) gaps.push("sourceDate must be a valid ISO calendar date");
  if (retrievedMs === null) gaps.push("retrievedAt must be a valid ISO timestamp");
  if (reviewedMs === null) gaps.push("reviewedAt must be a valid ISO timestamp");
  if (sourceMs !== null && retrievedMs !== null && sourceMs > retrievedMs) {
    gaps.push("sourceDate cannot be after retrievedAt");
  }
  if (retrievedMs !== null && reviewedMs !== null && reviewedMs < retrievedMs) {
    gaps.push("reviewedAt cannot be before retrievedAt");
  }
  if ((retrievedMs !== null && retrievedMs > nowMs) || (reviewedMs !== null && reviewedMs > nowMs)) {
    gaps.push("retrieval/review cannot be future-dated");
  }

  // A placeholder stays a placeholder; everything else with any gap is
  // unverified-legacy regardless of what it claimed.
  const status: CostDataProvenanceStatus =
    claimed === "placeholder" ? "placeholder" : gaps.length === 0 ? "documented" : "unverified-legacy";
  if (claimed === "placeholder" && gaps.length === 0) {
    gaps.push("placeholder pricing can never be documented");
  }
  return { id: entry.id, status, gaps };
}

export function auditDocumentedProvenancePilot(
  entries: readonly DocumentedProvenancePilotEntry[],
  options: { env?: Env; now?: Date; minimumPilotSize?: number } = {},
): DocumentedProvenancePilotAudit {
  const enabled = isDocumentedProvenancePilotEnabled(options.env ?? process.env);
  const minimumPilotSize = Math.max(1, options.minimumPilotSize ?? 1);
  const nowMs = (options.now ?? new Date()).getTime();
  // Every occurrence of a duplicated id fails, including the first.
  const idCounts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.id?.trim()) idCounts.set(entry.id, (idCounts.get(entry.id) ?? 0) + 1);
  }
  const duplicateIds = new Set([...idCounts].filter(([, count]) => count > 1).map(([id]) => id));
  const verdicts = entries.map((entry) => auditEntry(entry, nowMs, duplicateIds));
  const counts = {
    total: verdicts.length,
    documented: verdicts.filter((v) => v.status === "documented").length,
    unverifiedLegacy: verdicts.filter((v) => v.status === "unverified-legacy").length,
    placeholder: verdicts.filter((v) => v.status === "placeholder").length,
  };

  const blockers: string[] = [];
  if (!enabled) blockers.push("COSTBOOK_DOCUMENTED_PROVENANCE_PILOT_ENABLED is off (dark)");
  if (counts.documented === 0) {
    blockers.push(
      "no documented entries: authoritative/licensed sources or qualified-estimator reviewed data are still required",
    );
  } else if (counts.documented < minimumPilotSize) {
    blockers.push(`documented entries ${counts.documented} below minimum pilot size ${minimumPilotSize}`);
  }
  if (counts.unverifiedLegacy + counts.placeholder > 0) {
    blockers.push("pilot set still contains non-documented entries; see per-entry gaps");
  }

  return {
    enabled,
    pilotReady: blockers.length === 0,
    minimumPilotSize,
    counts,
    verdicts,
    blockers,
  };
}
