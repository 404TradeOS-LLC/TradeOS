import { createHash } from "node:crypto";
import {
  normalizeCostDataProvenanceStatus,
  type CostDataProvenanceStatus,
} from "./provenance";
import { D2_UNVERIFIED_LABEL } from "./sourceUpdateGate";

/**
 * S084 — Governed Costbook-to-Knowledge export (dark).
 *
 * Stage 7 regeneration of the Knowledge Engine export from reviewed
 * Costbook/candidate records, as a pure deterministic builder:
 *
 * - Deterministic: same records in, byte-identical export out. Records
 *   are sorted by id, serialized with sorted keys, and content-hashed
 *   (sha256). No wall clock, randomness, or input order leaks in.
 * - Versioned: `exportVersion` pins the format; `contentHash` versions
 *   the content. A regeneration that changes nothing reproduces the
 *   exact same hash.
 * - Provenance-preserving: every exported record carries its source,
 *   dates, reviewer, and provenance status. Anything not documented
 *   carries the exact AIE-003 D2 label; placeholder pricing is never
 *   exported, and a zero price is never exported as a price.
 * - Cannot include unapproved or cross-tenant data: only records for the
 *   export's org, with an approved review by a named reviewer, are
 *   eligible. Everything else is excluded with the reason named.
 * - Reversible: given the previous export's record hashes, the builder
 *   emits the added/changed/removed diff and a rollback descriptor
 *   naming the previous content hash to restore. Applying or rolling
 *   back an export is a separate governed step; this module writes and
 *   publishes nothing.
 *
 * Dark behind its own flag, fenced out of production, and unwired.
 * Enablement is per-flag, staging proof first, Billy's word.
 */

type Env = Record<string, string | undefined>;
export const isCostbookKnowledgeExportEnabled = (env: Env = process.env) =>
  env.COSTBOOK_KNOWLEDGE_EXPORT_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" &&
  env.TRADEOS_ENVIRONMENT !== "production";

export const COSTBOOK_KNOWLEDGE_EXPORT_VERSION = 1;

export interface CostbookKnowledgeExportRecordInput {
  id: string;
  orgId: string;
  kind: "item" | "assembly";
  name: string;
  unitOfMeasure: string;
  /** Recorded price in cents. Zero is never an exported price. */
  priceCents: number;
  reviewStatus?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  provenanceStatus?: string;
  sourceName?: string;
  sourceUrl?: string;
  sourceIdentifier?: string;
  sourceDate?: string;
  retrievedAt?: string;
  regionalBasis?: string;
  confidence?: string;
}

export interface CostbookKnowledgeExportRecord {
  id: string;
  kind: "item" | "assembly";
  name: string;
  unitOfMeasure: string;
  priceCents: number;
  provenanceStatus: CostDataProvenanceStatus;
  /** Exact D2 label unless documented; null only for documented records. */
  d2Label: string | null;
  sourceName: string;
  sourceUrl: string | null;
  sourceIdentifier: string | null;
  sourceDate: string;
  retrievedAt: string;
  regionalBasis: string;
  confidence: string;
  reviewedBy: string;
  reviewedAt: string;
  /** sha256 of this record's canonical serialization. */
  recordHash: string;
}

export interface CostbookKnowledgeExport {
  enabled: boolean;
  exportVersion: number;
  orgId: string;
  /** sha256 over the canonical serialization of all exported records. */
  contentHash: string;
  records: CostbookKnowledgeExportRecord[];
  excluded: { id: string; reasons: string[] }[];
  /** Present only when a previous export was supplied for diffing. */
  diff: { added: string[]; changed: string[]; removed: string[] } | null;
  rollback: { restoreContentHash: string | null; instruction: string };
  blockers: string[];
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

function exclusionReasons(
  record: CostbookKnowledgeExportRecordInput,
  orgId: string,
  duplicateIds: ReadonlySet<string>,
): string[] {
  const reasons: string[] = [];
  if (!record.id?.trim()) reasons.push("id is required");
  else if (duplicateIds.has(record.id)) reasons.push(`duplicate record id: ${record.id}`);
  if (record.orgId !== orgId) reasons.push("cross-tenant record cannot be exported");
  if (record.kind !== "item" && record.kind !== "assembly") reasons.push("kind must be item or assembly");
  if (!record.name?.trim()) reasons.push("name is required");
  if (!record.unitOfMeasure?.trim()) reasons.push("unitOfMeasure is required");
  if (!Number.isInteger(record.priceCents) || record.priceCents <= 0) {
    reasons.push("priceCents must be a positive integer (zero is never an exported price)");
  }
  if (record.reviewStatus !== "approved") reasons.push("only approved records may be exported");
  if (!record.reviewedBy?.trim()) reasons.push("reviewedBy (named reviewer) is required");
  if (!record.reviewedAt?.trim()) reasons.push("reviewedAt is required");
  if (!record.sourceName?.trim()) reasons.push("sourceName is required (provenance is preserved, never dropped)");
  if (!record.sourceUrl?.trim() && !record.sourceIdentifier?.trim()) {
    reasons.push("sourceUrl or sourceIdentifier is required so the price is traceable");
  }
  if (!record.sourceDate?.trim()) reasons.push("sourceDate is required");
  if (!record.retrievedAt?.trim()) reasons.push("retrievedAt is required");
  if (!record.regionalBasis?.trim()) reasons.push("regionalBasis is required");
  if (!record.confidence?.trim()) reasons.push("confidence is required");
  if (normalizeCostDataProvenanceStatus(record.provenanceStatus) === "placeholder") {
    reasons.push("placeholder pricing is never exported");
  }
  return reasons;
}

export function buildCostbookKnowledgeExport(
  orgId: string,
  records: readonly CostbookKnowledgeExportRecordInput[],
  options: {
    env?: Env;
    /** Previous export content hash + per-record hashes, for diff/rollback. */
    previous?: { contentHash: string; recordHashes: Readonly<Record<string, string>> };
  } = {},
): CostbookKnowledgeExport {
  const enabled = isCostbookKnowledgeExportEnabled(options.env ?? process.env);
  const blockers: string[] = [];
  if (!enabled) blockers.push("COSTBOOK_KNOWLEDGE_EXPORT_ENABLED is off (dark)");
  if (!orgId?.trim()) blockers.push("orgId is required; an export is always tenant-scoped");

  const idCounts = new Map<string, number>();
  for (const record of records) {
    if (record.id?.trim()) idCounts.set(record.id, (idCounts.get(record.id) ?? 0) + 1);
  }
  const duplicateIds = new Set([...idCounts].filter(([, count]) => count > 1).map(([id]) => id));

  const exported: CostbookKnowledgeExportRecord[] = [];
  const excluded: { id: string; reasons: string[] }[] = [];
  // Sort a copy by id first so input order can never affect the export.
  const sorted = [...records].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const record of sorted) {
    const reasons = exclusionReasons(record, orgId, duplicateIds);
    if (reasons.length > 0) {
      excluded.push({ id: record.id ?? "", reasons });
      continue;
    }
    const provenanceStatus = normalizeCostDataProvenanceStatus(record.provenanceStatus);
    const withoutHash = {
      id: record.id,
      kind: record.kind,
      name: record.name.trim(),
      unitOfMeasure: record.unitOfMeasure.trim(),
      priceCents: record.priceCents,
      provenanceStatus,
      d2Label: provenanceStatus === "documented" ? null : D2_UNVERIFIED_LABEL,
      sourceName: record.sourceName!.trim(),
      sourceUrl: record.sourceUrl?.trim() || null,
      sourceIdentifier: record.sourceIdentifier?.trim() || null,
      sourceDate: record.sourceDate!.trim(),
      retrievedAt: record.retrievedAt!.trim(),
      regionalBasis: record.regionalBasis!.trim(),
      confidence: record.confidence!.trim(),
      reviewedBy: record.reviewedBy!.trim(),
      reviewedAt: record.reviewedAt!.trim(),
    };
    exported.push({ ...withoutHash, recordHash: sha256(canonicalJson(withoutHash)) });
  }
  excluded.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const contentHash = sha256(
    canonicalJson({
      exportVersion: COSTBOOK_KNOWLEDGE_EXPORT_VERSION,
      orgId,
      records: exported.map(({ recordHash: _recordHash, ...rest }) => rest),
    }),
  );

  let diff: CostbookKnowledgeExport["diff"] = null;
  if (options.previous) {
    const previousHashes = options.previous.recordHashes;
    const currentHashes = new Map(exported.map((r) => [r.id, r.recordHash]));
    diff = {
      added: exported.filter((r) => !(r.id in previousHashes)).map((r) => r.id),
      changed: exported
        .filter((r) => r.id in previousHashes && previousHashes[r.id] !== r.recordHash)
        .map((r) => r.id),
      removed: Object.keys(previousHashes).filter((id) => !currentHashes.has(id)).sort(),
    };
  }

  return {
    enabled,
    exportVersion: COSTBOOK_KNOWLEDGE_EXPORT_VERSION,
    orgId,
    contentHash,
    // A dark or unscoped build exports nothing, even though the hash of
    // the would-be content is still computed for review.
    records: blockers.length === 0 ? exported : [],
    excluded,
    diff,
    rollback: {
      restoreContentHash: options.previous?.contentHash ?? null,
      instruction: options.previous
        ? "To reverse this export, restore the previous export with the named content hash; removed record ids are listed in diff.removed."
        : "No previous export supplied; record this content hash before applying so the export can be reversed.",
    },
    blockers,
  };
}
