/**
 * Document importer (AIE-011 design §3).
 *
 * A reviewer-approved manifest is the only way vetted shared publisher
 * content enters `knowledge_document_passage`. The importer is the
 * governed gate the design mandates: the DB policies cannot decide
 * whether source text contains private data, so nothing reaches the
 * table without a manifest a named reviewer signed off.
 *
 * Pipeline:
 *   1. `validateDocumentManifest` — fully offline dry run. Schema,
 *      hashes, uniqueness, authority/jurisdiction, dates, locators,
 *      size limits. Returns a bounded quarantine reason on failure;
 *      zero rows are written by a failed manifest, ever.
 *   2. `publishDocumentManifest` — one transaction under the
 *      ingestion flag (the codes/ABC precedent). Per-document
 *      advisory locks serialize concurrent ingests of the same
 *      document; a revision becomes visible as a unit. A duplicate
 *      input (same revision id + same manifest digest) is a no-op.
 *      A revision id re-published with different content, or a
 *      revision older than the current one, fails the publish. The
 *      one exception is re-verification: the same revision id with
 *      byte-identical content and a newer `sourceCheckedAt` advances
 *      the stored check date (and approval provenance) in place —
 *      a re-check of unchanged text is not a new revision, and
 *      minting one would collide on passage ids and revision order.
 *   3. `withdrawDocumentRevision` — marks a revision withdrawn.
 *      Never hard-deletes; never resurrects a superseded revision.
 *
 * Hash contract (the design does not fix a preimage, so this module
 * fixes one and the manifest author computes against it):
 *   passageSha256  = sha256 hex of `${sourceLocator}\n${bodyText}`
 *                    (exact body text as given; the hash identifies
 *                    content, not identity — identity is passageId).
 *   documentSha256 = sha256 hex of the passage hashes joined by
 *                    "\n" in passageOrdinal order.
 *   manifest digest = sha256 hex of the canonical JSON of the
 *                    manifest (keys sorted recursively), as parsed —
 *                    schema defaults and jurisdiction-key
 *                    normalization apply before the digest, so the
 *                    digest identifies the stored manifest, not the
 *                    author's raw spelling of it.
 *
 * Strictness decisions (recorded here, flagged in the PR body):
 *   - `sourceCheckedAt` is REQUIRED on every document. An approved
 *     import asserts a verification date; undated material stays
 *     link-only until it has been checked. The search service and
 *     claim builder still handle null checks on rows that somehow
 *     exist (labelled "Unverified"), but the importer never creates
 *     one.
 *   - A manifest holds at most ONE revision per documentId. A second
 *     revision of the same document belongs in its own manifest, so
 *     supersession is always one revision replacing the current
 *     revision of the same scope. A revision for a different scope
 *     under the same documentId is a concurrent insert: it never
 *     changes the other scope's current revision's publication state.
 *   - Quarantine lives with the caller: the module returns the
 *     bounded reason code and writes nothing; the script leaves the
 *     manifest file unimported in restricted staging. Decision
 *     records and quarantined files stay outside the table.
 *   - Trusted publisher (CodeRabbit round on PR #1280): the manifest
 *     declares one trusted origin (`publisherSourceOrigin`) and the
 *     dry run requires every document's canonical URL to be served
 *     from exactly that host — exact hostname equality,
 *     case-insensitive, port ignored, http/https only, no embedded
 *     credentials. A subdomain is a different host; approved
 *     alternate origins are separate manifests, not exceptions.
 *     Mismatch quarantines as `untrusted-publisher`.
 *
 * What this module does NOT do (follow-ups, design §8):
 *   - Archive-format adapters (DOE zip, Indiana/OSHA zip). The
 *     manifest is the input; producing it from an archive is a
 *     separate, reviewer-owned step. No real archive is imported
 *     by this lane.
 *   - Rights/provenance review. The manifest asserts
 *     `approvedBy` / `approvedAt` / `approvalRef`; this module
 *     verifies the fields are present, not that the reviewer had
 *     the rights to approve.
 */

import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { z } from "zod";
import type { DocumentAuthorityKind } from "./documentSearch";

/** Bounded size limits for one manifest (design §3: "size"). */
export const DOCUMENT_IMPORT_MAX_DOCUMENTS = 100;
export const DOCUMENT_IMPORT_MAX_PASSAGES_PER_DOCUMENT = 500;
export const DOCUMENT_IMPORT_MAX_BODY_CHARS = 20_000;
export const DOCUMENT_IMPORT_MAX_TOTAL_BODY_CHARS = 5_000_000;

const SHA256_HEX = /^[0-9a-f]{64}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const LANGUAGE_TAG = /^[a-z]{2}(-[A-Z]{2})?$/;

/** Bounded quarantine reason codes (design §3: "bounded reason codes"). */
export const DOCUMENT_QUARANTINE_REASONS = [
  "schema",
  "hash-mismatch",
  "duplicate-id",
  "duplicate-ordinal",
  "invalid-dates",
  "invalid-authority",
  "invalid-jurisdiction",
  "untrusted-publisher",
  "size-limit",
  "missing-check-date",
  "empty-manifest",
] as const;
export type DocumentQuarantineReason = (typeof DOCUMENT_QUARANTINE_REASONS)[number];

export const DOCUMENT_AUTHORITY_KINDS: readonly DocumentAuthorityKind[] = [
  "regulation",
  "amendment",
  "ordinance",
  "agency-guidance",
  "manufacturer-guidance",
  "other",
];

/**
 * UUIDs are case-insensitive, but the planner compares manifest ids
 * with the lowercase ids Postgres returns, and the advisory lock
 * hashes the raw id string — an uppercase manifest id would miss
 * the existing revision (a second current revision) and take a
 * different lock from the lowercase publish of the same document.
 * Canonicalize every UUID to lowercase at parse time, so the
 * planner, the uniqueness checks, and the lock see one identity.
 */
const uuidLower = z.string().uuid().transform((value) => value.toLowerCase());

/**
 * Canonical jurisdiction key (CodeRabbit round 5 on PR #1280): Athena
 * scopes by the keys `jurisdictionKeysForLocation` builds — `US`,
 * `US-IN`, `US-IN-VIGO`. A manifest author may write the federal
 * alias `us-federal`; normalize it to `US` at parse time, and
 * uppercase any other key as written, so import and Athena search
 * agree on one key format. Without this, a scoped Indiana question
 * could never retrieve an imported federal passage even when the
 * text matches — the search compares against `US`, the stored key
 * was `us-federal`.
 */
export function normalizeJurisdictionKey(value: string): string {
  const key = value.trim().toUpperCase();
  if (key === "US-FEDERAL") return "US";
  return key;
}

const documentPassageEntrySchema = z
  .object({
    passageId: uuidLower,
    passageOrdinal: z.number().int().min(0),
    sourceLocator: z.string().min(1).max(200),
    bodyText: z.string().min(1).max(DOCUMENT_IMPORT_MAX_BODY_CHARS),
    passageSha256: z.string().regex(SHA256_HEX),
  })
  .strict();

const documentManifestEntrySchema = z
  .object({
    documentId: uuidLower,
    revisionId: uuidLower,
    title: z.string().min(1).max(500),
    canonicalUrl: z.string().url().max(1000),
    authorityKind: z.enum(DOCUMENT_AUTHORITY_KINDS),
    language: z.string().regex(LANGUAGE_TAG).default("en"),
    tradeTags: z.array(z.string().min(1).max(50)).max(20).default([]),
    productKeys: z.array(z.string().min(1).max(100)).max(50).default([]),
    jurisdictionKey: z.string().min(1).max(100).transform(normalizeJurisdictionKey),
    applicabilityTags: z.array(z.string().min(1).max(100)).max(20).default([]),
    edition: z.string().min(1).max(100).nullable().default(null),
    publishedOn: z.string().regex(ISO_DATE).nullable().default(null),
    effectiveFrom: z.string().regex(ISO_DATE).nullable().default(null),
    effectiveTo: z.string().regex(ISO_DATE).nullable().default(null),
    documentSha256: z.string().regex(SHA256_HEX),
    sourceCheckedAt: z.string().datetime(),
    passages: z
      .array(documentPassageEntrySchema)
      .min(1)
      .max(DOCUMENT_IMPORT_MAX_PASSAGES_PER_DOCUMENT),
  })
  .strict();

export const documentManifestSchema = z
  .object({
    manifestVersion: z.literal(1),
    collectionKey: z.string().min(1).max(100),
    publisherSourceKey: z.string().min(1).max(100),
  /**
   * AIE-011 (CodeRabbit round on PR #1280): the trusted origin for
   * this manifest's publisher source. The dry run requires every
   * document's canonical URL to be served from exactly this host —
   * a manifest entry naming an unrelated host is quarantined, never
   * published, and its URL never reaches users as the document's
   * source. One origin per manifest: approved alternate origins are
   * separate manifests under their own publisher source, not
   * exceptions listed here.
   */
  publisherSourceOrigin: z.string().url().max(500),
  publisher: z.string().min(1).max(200),
  approvedBy: z.string().min(1).max(200),
  approvedAt: z.string().datetime(),
  approvalRef: z.string().min(1).max(200),
  exclusions: z
    .array(
      z
        .object({ reason: z.string().min(1).max(200), detail: z.string().min(1).max(1000) })
        .strict(),
    )
    .default([]),
  documents: z.array(documentManifestEntrySchema).min(1).max(DOCUMENT_IMPORT_MAX_DOCUMENTS),
});

export type DocumentManifest = z.infer<typeof documentManifestSchema>;
export type DocumentManifestEntry = z.infer<typeof documentManifestEntrySchema>;
export type DocumentPassageEntry = z.infer<typeof documentPassageEntrySchema>;

export type DocumentManifestValidation =
  | {
      ok: true;
      digest: string;
      documentCount: number;
      passageCount: number;
    }
  | {
      ok: false;
      reason: DocumentQuarantineReason;
      details: string[];
    };

/** Canonical JSON: object keys sorted recursively, so the digest is stable. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function passageHashForEntry(entry: DocumentPassageEntry): string {
  return sha256Hex(`${entry.sourceLocator}\n${entry.bodyText}`);
}

export function documentHashForPassages(passages: readonly DocumentPassageEntry[]): string {
  const ordered = [...passages].sort((a, b) => a.passageOrdinal - b.passageOrdinal);
  return sha256Hex(ordered.map((p) => p.passageSha256).join("\n"));
}

export function manifestDigest(manifest: DocumentManifest): string {
  return sha256Hex(canonicalJson(manifest));
}

function isValidCalendarDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Hostname of a URL the dry run can trust, or null when the value is
 * not a usable http(s) URL. Rule choice, recorded (the design names
 * no exact rule — design §3 requires the check but defines no
 * registry): exact hostname equality against the manifest's
 * `publisherSourceOrigin`, case-insensitive, port ignored; http or
 * https only; no embedded credentials (a `user@host` URL never
 * counts, even when the host matches). A subdomain is a different
 * host: `www.osha.gov` does not cover `osha.gov`, and approved
 * alternate origins are separate manifests, not exceptions.
 */
function trustedPublisherHostname(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "") return null;
  return url.hostname.toLowerCase();
}

/**
 * Fully offline dry run. Validates schema, hashes, uniqueness,
 * authority/jurisdiction, dates, locators, and size limits. Returns a
 * bounded quarantine reason on the first failing check (details list
 * every failure found in that check); writes nothing.
 */
export function validateDocumentManifest(
  input: unknown,
  now: Date = new Date(),
): DocumentManifestValidation {
  const parsed = documentManifestSchema.safeParse(input);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    // Map the most common schema failures onto the bounded reason codes.
    const first = parsed.error.issues[0];
    let reason: DocumentQuarantineReason = "schema";
    const path = first?.path.join(".") ?? "";
    if (path.endsWith("sourceCheckedAt")) reason = "missing-check-date";
    else if (path.endsWith("authorityKind")) reason = "invalid-authority";
    else if (path.endsWith("jurisdictionKey")) reason = "invalid-jurisdiction";
    else if (path === "documents" && first?.code === "too_small") reason = "empty-manifest";
    else if (path === "documents" || path.endsWith("bodyText") || path.endsWith("passages"))
      reason = "size-limit";
    return { ok: false, reason, details };
  }
  const manifest = parsed.data;

  // Trusted publisher (design §3; CodeRabbit round on PR #1280):
  // every document's canonical URL must be served from the
  // manifest's declared publisher origin. A mismatched host is
  // quarantined with its own reason — the manifest is rejected and
  // contributes zero searchable rows, so an unrelated host can never
  // reach users as the document's source. Reviewer approval of the
  // manifest digest does not replace this check.
  const trustedHost = trustedPublisherHostname(manifest.publisherSourceOrigin);
  const publisherDetails: string[] = [];
  if (trustedHost === null) {
    publisherDetails.push(
      `publisherSourceOrigin ${manifest.publisherSourceOrigin} is not a usable http(s) origin`,
    );
  } else {
    for (const doc of manifest.documents) {
      const host = trustedPublisherHostname(doc.canonicalUrl);
      if (host === null) {
        publisherDetails.push(
          `document ${doc.documentId} canonicalUrl ${doc.canonicalUrl} is not a usable http(s) URL`,
        );
      } else if (host !== trustedHost) {
        publisherDetails.push(
          `document ${doc.documentId} canonicalUrl host ${host} does not match trusted publisher host ${trustedHost}`,
        );
      }
    }
  }
  if (publisherDetails.length > 0) {
    return { ok: false, reason: "untrusted-publisher", details: publisherDetails };
  }

  // Uniqueness across the manifest.
  const details: string[] = [];
  const documentIds = new Set<string>();
  const revisionIds = new Set<string>();
  const passageIds = new Set<string>();
  let totalBodyChars = 0;
  for (const doc of manifest.documents) {
    if (documentIds.has(doc.documentId)) {
      details.push(`document ${doc.documentId} appears more than once (one revision per manifest)`);
    }
    documentIds.add(doc.documentId);
    if (revisionIds.has(doc.revisionId)) details.push(`revision ${doc.revisionId} appears more than once`);
    revisionIds.add(doc.revisionId);
    const ordinals = new Set<number>();
    const sorted = [...doc.passages].sort((a, b) => a.passageOrdinal - b.passageOrdinal);
    for (const passage of doc.passages) {
      if (passageIds.has(passage.passageId)) {
        details.push(`passage ${passage.passageId} appears more than once`);
      }
      passageIds.add(passage.passageId);
      if (ordinals.has(passage.passageOrdinal)) {
        details.push(
          `document ${doc.documentId} has two passages at ordinal ${passage.passageOrdinal}`,
        );
      }
      ordinals.add(passage.passageOrdinal);
      totalBodyChars += passage.bodyText.length;
      if (passage.passageSha256 !== passageHashForEntry(passage)) {
        details.push(
          `passage ${passage.passageId} hash mismatch (claimed ${passage.passageSha256}, computed ${passageHashForEntry(passage)})`,
        );
      }
      if (!passage.sourceLocator.trim()) {
        details.push(`passage ${passage.passageId} has an empty source locator`);
      }
    }
    if (sorted.length > 0 && documentHashForPassages(doc.passages) !== doc.documentSha256) {
      details.push(`document ${doc.documentId} hash mismatch (claimed ${doc.documentSha256})`);
    }
    // Dates: at least one of publishedOn / effectiveFrom (a document
    // with no date at all cannot be dated or ordered), real calendar
    // dates, and an effective interval that does not end before it starts.
    if (!doc.publishedOn && !doc.effectiveFrom) {
      details.push(`document ${doc.documentId} has neither publishedOn nor effectiveFrom`);
    }
    for (const field of ["publishedOn", "effectiveFrom", "effectiveTo"] as const) {
      const value = doc[field];
      if (value && !isValidCalendarDate(value)) {
        details.push(`document ${doc.documentId} has a non-calendar date in ${field}: ${value}`);
      }
    }
    if (
      doc.effectiveFrom &&
      doc.effectiveTo &&
      isValidCalendarDate(doc.effectiveFrom) &&
      isValidCalendarDate(doc.effectiveTo) &&
      doc.effectiveTo < doc.effectiveFrom
    ) {
      details.push(
        `document ${doc.documentId} effectiveTo ${doc.effectiveTo} precedes effectiveFrom ${doc.effectiveFrom}`,
      );
    }
    // A check timestamp in the future cannot have happened yet: a
    // manifest asserting one is quarantined, not published — the
    // claim builder and search would otherwise treat the passage
    // as documented/current on a check that never occurred.
    if (Date.parse(doc.sourceCheckedAt) > now.getTime()) {
      details.push(
        `document ${doc.documentId} sourceCheckedAt ${doc.sourceCheckedAt} is in the future`,
      );
    }
  }
  // An approval timestamp in the future cannot have happened yet
  // either (CodeRabbit round 5 on PR #1280): a manifest with a
  // December 5 source check and a December 10 `approvedAt` would
  // otherwise publish rows marked `approved` immediately. Compare
  // `approvedAt` with the validation clock, same as
  // `sourceCheckedAt`. This does not verify the reviewer's identity.
  if (Date.parse(manifest.approvedAt) > now.getTime()) {
    details.push(`approvedAt ${manifest.approvedAt} is in the future`);
  }
  if (totalBodyChars > DOCUMENT_IMPORT_MAX_TOTAL_BODY_CHARS) {
    details.push(
      `manifest body total ${totalBodyChars} chars exceeds ${DOCUMENT_IMPORT_MAX_TOTAL_BODY_CHARS}`,
    );
  }
  if (details.length > 0) {
    const joined = details.join(" | ");
    let reason: DocumentQuarantineReason = "schema";
    if (/hash mismatch/.test(joined)) reason = "hash-mismatch";
    else if (/appears more than once/.test(joined)) reason = "duplicate-id";
    else if (/two passages at ordinal/.test(joined)) reason = "duplicate-ordinal";
    else if (/neither publishedOn|non-calendar date|precedes effectiveFrom|is in the future/.test(joined))
      reason = "invalid-dates";
    else if (/exceeds/.test(joined)) reason = "size-limit";
    return { ok: false, reason, details };
  }

  return {
    ok: true,
    digest: manifestDigest(manifest),
    documentCount: manifest.documents.length,
    passageCount: manifest.documents.reduce((n, d) => n + d.passages.length, 0),
  };
}

/** One row of current DB state for a document, as the publish plan reads it. */
export interface ExistingDocumentRevision {
  documentId: string;
  revisionId: string;
  manifestSha256: string;
  publicationState: string;
  /** Earliest date the revision can be ordered by (publishedOn ?? effectiveFrom). */
  orderDate: string | null;
  /**
   * Effective interval and scope of the retained revision, for the
   * design §2 overlap check. Optional: rows built before the check
   * (or a caller that cannot supply them) skip the check rather
   * than failing the publish — the live path always populates them.
   */
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  jurisdictionKey?: string;
  applicabilityTags?: readonly string[];
  /**
   * Stored content of this passage row, for the re-verification
   * check. Optional: a caller that cannot supply it gets the
   * pre-check behavior (same revision + different digest is a
   * revision conflict) — the live path always populates it. One
   * entry per passage row, so a multi-passage revision arrives as
   * several entries sharing documentId + revisionId.
   */
  sourceCheckedAt?: string | null;
  publisherSourceKey?: string;
  publisher?: string;
  title?: string;
  canonicalUrl?: string;
  authorityKind?: string;
  language?: string;
  tradeTags?: readonly string[];
  productKeys?: readonly string[];
  edition?: string | null;
  publishedOn?: string | null;
  documentSha256?: string;
  passageId?: string;
  passageOrdinal?: number;
  sourceLocator?: string;
  passageSha256?: string;
}

export type DocumentPublishAction =
  | { documentId: string; action: "insert" }
  | { documentId: string; action: "duplicate" }
  | { documentId: string; action: "supersede"; supersedesRevisionId: string }
  | {
      documentId: string;
      action: "reverify";
      revisionId: string;
      previousSourceCheckedAt: string;
      sourceCheckedAt: string;
    };

export interface DocumentPublishPlan {
  actions: DocumentPublishAction[];
  /** Documents whose new revision would replace the current one. */
  supersessions: { documentId: string; supersedesRevisionId: string; newRevisionId: string }[];
  duplicateCount: number;
  insertCount: number;
  /** Documents whose stored check date a re-verification advances. */
  reverifiedCount: number;
}

export class DocumentImportError extends Error {
  readonly reason: DocumentQuarantineReason | "revision-conflict" | "revision-order";
  constructor(reason: DocumentImportError["reason"], message: string) {
    super(message);
    this.name = "DocumentImportError";
    this.reason = reason;
  }
}

/** Inclusive ISO-date interval overlap; a null bound is open-ended. */
function intervalsOverlap(
  aFrom: string | null,
  aTo: string | null,
  bFrom: string | null,
  bTo: string | null,
): boolean {
  if (aFrom !== null && bTo !== null && aFrom > bTo) return false;
  if (bFrom !== null && aTo !== null && bFrom > aTo) return false;
  return true;
}

/** Applicability-scope equality: same tags as a set, case-insensitive.
 *  Both directions are compared as sets: ["construction"] and
 *  ["Construction", "construction"] are the same scope (a duplicate
 *  tag is not a second tag), while ["construction", "maintenance"]
 *  and ["Construction", "construction"] are different scopes even
 *  though the arrays have equal length (a length check plus a
 *  one-way membership check gets both cases wrong). */
function sameTagSet(a: readonly string[], b: readonly string[]): boolean {
  const lowerA = new Set(a.map((tag) => tag.toLowerCase()));
  const lowerB = new Set(b.map((tag) => tag.toLowerCase()));
  if (lowerA.size !== lowerB.size) return false;
  return [...lowerA].every((tag) => lowerB.has(tag));
}

/**
 * Whether a retained revision belongs to the incoming revision's
 * scope (jurisdiction + applicability tags). A different scope is a
 * distinct concurrent scope: the import must never change that
 * revision's publication state. Unknown scope on the retained side
 * (rows built before the check, or a caller that cannot supply it)
 * is treated as the same scope, so the pre-check behavior stands
 * where the scope cannot be compared.
 */
function sameScope(
  old: Pick<ExistingDocumentRevision, "jurisdictionKey" | "applicabilityTags">,
  incoming: { jurisdictionKey: string; applicabilityTags: readonly string[] },
): boolean {
  if (old.jurisdictionKey === undefined || old.applicabilityTags === undefined) return true;
  // Compare canonical keys: rows imported before the round-5
  // normalization may still carry the `us-federal` alias, while the
  // incoming manifest is already normalized to `US` — comparing raw
  // spellings would treat one scope as two and skip supersession.
  return (
    normalizeJurisdictionKey(old.jurisdictionKey) ===
      normalizeJurisdictionKey(incoming.jurisdictionKey) &&
    sameTagSet(old.applicabilityTags, incoming.applicabilityTags)
  );
}

/**
 * Whether the stored rows of one revision are byte-identical in
 * content to the incoming document — every document field, the
 * publisher identity, and every passage (id, ordinal, locator, and
 * hash, which covers the body text). Only `sourceCheckedAt` and
 * manifest-level approval metadata may differ. Any missing stored
 * field fails closed (not identical), so a caller that cannot
 * supply the stored content keeps the revision-conflict behavior.
 */
function sameRevisionContent(
  manifest: DocumentManifest,
  doc: DocumentManifestEntry,
  rows: readonly ExistingDocumentRevision[],
): boolean {
  if (rows.length !== doc.passages.length) return false;
  const passagesById = new Map(doc.passages.map((p) => [p.passageId, p]));
  const seenPassages = new Set<string>();
  for (const row of rows) {
    if (
      row.publisherSourceKey !== manifest.publisherSourceKey ||
      row.publisher !== manifest.publisher ||
      row.title !== doc.title ||
      row.canonicalUrl !== doc.canonicalUrl ||
      row.authorityKind !== doc.authorityKind ||
      row.language !== doc.language ||
      row.tradeTags === undefined ||
      !sameTagSet(row.tradeTags, doc.tradeTags) ||
      row.productKeys === undefined ||
      !sameTagSet(row.productKeys, doc.productKeys) ||
      row.jurisdictionKey === undefined ||
      normalizeJurisdictionKey(row.jurisdictionKey) !== normalizeJurisdictionKey(doc.jurisdictionKey) ||
      row.applicabilityTags === undefined ||
      !sameTagSet(row.applicabilityTags, doc.applicabilityTags) ||
      row.edition === undefined ||
      row.edition !== doc.edition ||
      row.publishedOn === undefined ||
      row.publishedOn !== doc.publishedOn ||
      row.effectiveFrom === undefined ||
      row.effectiveFrom !== doc.effectiveFrom ||
      row.effectiveTo === undefined ||
      row.effectiveTo !== doc.effectiveTo ||
      row.documentSha256 !== doc.documentSha256 ||
      row.passageId === undefined ||
      seenPassages.has(row.passageId)
    ) {
      return false;
    }
    seenPassages.add(row.passageId);
    const passage = passagesById.get(row.passageId);
    if (
      !passage ||
      passage.passageOrdinal !== row.passageOrdinal ||
      passage.sourceLocator !== row.sourceLocator ||
      passage.passageSha256 !== row.passageSha256
    ) {
      return false;
    }
  }
  return seenPassages.size === doc.passages.length;
}

/**
 * Pure publish plan: given a validated manifest and the revisions the DB
 * already holds for its documents, decide per document whether to
 * insert, no-op (duplicate), supersede, re-verify, or fail. Throws
 * DocumentImportError on a revision-id conflict (same revision id,
 * different content — a revision is immutable; identical content
 * with a newer check date re-verifies in place instead) or a revision
 * older than the current one. The order check compares against the
 * newest dated revision still in the database, whatever its state:
 * after the current revision is withdrawn, an older-dated import
 * must not silently become current. A replacement whose effective
 * date is still in the future is rejected until it takes effect —
 * immediate supersession would leave default search with neither
 * edition (the old one superseded, the new one future-effective).
 * A replacement that has already expired is rejected the same way:
 * superseding the applicable revision for a dead interval leaves
 * default search with neither edition. A same-scope replacement
 * whose effective interval overlaps the current revision's known
 * interval is rejected (design §2): historical search would admit
 * both for a date in the overlap. A replacement that starts on or
 * before an open-ended current revision's effective start is
 * rejected too: the supersession cutoff (the day before the
 * replacement takes effect) would precede the predecessor's start,
 * and the UPDATE would write an inverted interval the database
 * CHECK rejects, rolling the whole batch back. An open-ended current revision
 * is the normal supersession path — the replacement takes over
 * from its effective date — and a different jurisdiction or
 * applicability set is a distinct scope whose interval may run
 * concurrently: a revision for another scope never supersedes the
 * current revision of this scope, and never changes its
 * publication state — it inserts as a concurrent current revision
 * under the same documentId. Revision ordering is within a scope
 * too: an older-dated revision of another scope is not ordered
 * against this scope's retained revisions. `now` is the clock the
 * future-effective check reads; it defaults to today so existing
 * callers keep working.
 */
export function planDocumentPublish(
  manifest: DocumentManifest,
  existing: readonly ExistingDocumentRevision[],
  now: Date = new Date(),
): DocumentPublishPlan {
  // One observation per document + revision: the DB query returns one
  // row per passage, so a published multi-passage revision arrives
  // as several rows with the same revision id — counting rows would
  // falsely report two current revisions and block supersession.
  // Rows of one revision agree on digest, state, and order date
  // (they are the same revision); keep the first.
  const seenRevisions = new Set<string>();
  const deduped = existing.filter((row) => {
    const key = `${row.documentId}|${row.revisionId}`;
    if (seenRevisions.has(key)) return false;
    seenRevisions.add(key);
    return true;
  });
  const byDocument = new Map<string, ExistingDocumentRevision[]>();
  for (const row of deduped) {
    const rows = byDocument.get(row.documentId) ?? [];
    rows.push(row);
    byDocument.set(row.documentId, rows);
  }
  const actions: DocumentPublishAction[] = [];
  const supersessions: DocumentPublishPlan["supersessions"] = [];
  let duplicateCount = 0;
  let insertCount = 0;
  let reverifiedCount = 0;
  // Digest the parsed manifest, not the caller's object: schema
  // defaults and jurisdiction-key normalization apply at parse, so
  // a raw manifest spelling `us-federal` and the stored `US` row
  // must digest identically, or a re-publish would falsely report
  // a revision conflict instead of a duplicate. Parsing here is
  // idempotent — publish already hands in a parsed manifest.
  const digest = manifestDigest(documentManifestSchema.parse(manifest));

  for (const doc of manifest.documents) {
    const rows = byDocument.get(doc.documentId) ?? [];
    const sameRevision = rows.filter((r) => r.revisionId === doc.revisionId);
    if (sameRevision.length > 0) {
      if (sameRevision.every((r) => r.manifestSha256 === digest)) {
        actions.push({ documentId: doc.documentId, action: "duplicate" });
        duplicateCount += 1;
        continue;
      }
      // Re-verification: the same revision re-published from a
      // different manifest (a re-check batch) whose content is
      // byte-identical to the stored rows. A newer check date
      // advances the stored clock in place; the same date is a
      // duplicate no-op. Anything else — changed content, an older
      // check date, a non-current revision, or stored content the
      // caller did not supply — stays a revision conflict: a
      // revision's content is immutable, and a re-check must never
      // move the clock backwards or freshen a withdrawn revision.
      // The raw rows (one per passage), not the deduped view, carry
      // the stored passages the identity check compares.
      const storedRows = existing.filter(
        (r) => r.documentId === doc.documentId && r.revisionId === doc.revisionId,
      );
      const storedCheckedAt = storedRows[0]?.sourceCheckedAt ?? null;
      const identical =
        storedRows.every((r) => r.publicationState === "current") &&
        storedCheckedAt !== null &&
        storedRows.every((r) => r.sourceCheckedAt === storedCheckedAt) &&
        sameRevisionContent(manifest, doc, storedRows);
      if (identical && storedCheckedAt !== null) {
        if (Date.parse(doc.sourceCheckedAt) > Date.parse(storedCheckedAt)) {
          actions.push({
            documentId: doc.documentId,
            action: "reverify",
            revisionId: doc.revisionId,
            previousSourceCheckedAt: storedCheckedAt,
            sourceCheckedAt: doc.sourceCheckedAt,
          });
          reverifiedCount += 1;
          continue;
        }
        if (Date.parse(doc.sourceCheckedAt) === Date.parse(storedCheckedAt)) {
          actions.push({ documentId: doc.documentId, action: "duplicate" });
          duplicateCount += 1;
          continue;
        }
      }
      throw new DocumentImportError(
        "revision-conflict",
        `revision ${doc.revisionId} of document ${doc.documentId} was already published with a different manifest digest; a revision is immutable`,
      );
    }
    const current = rows.filter(
      (r) => r.publicationState === "current" && sameScope(r, doc),
    );
    if (current.length > 1) {
      throw new DocumentImportError(
        "revision-conflict",
        `document ${doc.documentId} has ${current.length} current revisions for the same scope in the database; refusing to publish until that is repaired`,
      );
    }
    const newOrderDate = doc.publishedOn ?? doc.effectiveFrom ?? null;
    // Order against the newest dated revision retained for this
    // document in the same scope, in any state — not only the
    // current one. After the current revision is withdrawn there is
    // no current row, but a newer-dated revision is still in the
    // database; an older-dated import must not silently become
    // current over it. A deliberate rollback needs its own explicit
    // mechanism, not a silent side effect of withdrawal. Another
    // scope's revisions are a concurrent timeline, not this scope's
    // history, so they never order against the incoming revision.
    const newestOrderDate = rows
      .filter((row) => sameScope(row, doc))
      .reduce<string | null>(
        (newest, row) => (row.orderDate && (!newest || row.orderDate > newest) ? row.orderDate : newest),
        null,
      );
    if (newOrderDate && newestOrderDate && newOrderDate < newestOrderDate) {
      throw new DocumentImportError(
        "revision-order",
        `revision ${doc.revisionId} of document ${doc.documentId} is dated ${newOrderDate}, older than the newest retained revision dated ${newestOrderDate}`,
      );
    }
    if (current.length === 1) {
      const old = current[0];
      if (old.orderDate && newOrderDate && newOrderDate < old.orderDate) {
        throw new DocumentImportError(
          "revision-order",
          `revision ${doc.revisionId} of document ${doc.documentId} is dated ${newOrderDate}, older than the current revision dated ${old.orderDate}`,
        );
      }
      // Supersession follows the authority's effective date, not the
      // publication date: a replacement effective in the future does
      // not supersede until it takes effect. Publish it on or after
      // its effective date instead. A fresh insert (no current
      // revision) is unaffected — it is current but invisible to
      // search until its interval opens.
      const today = now.toISOString().slice(0, 10);
      if (doc.effectiveFrom && doc.effectiveFrom > today) {
        throw new DocumentImportError(
          "revision-order",
          `revision ${doc.revisionId} of document ${doc.documentId} is effective ${doc.effectiveFrom}, in the future; publish it on or after its effective date so the applicable revision stays available until then`,
        );
      }
      // A replacement that has already expired must not supersede
      // the applicable revision: default search would then exclude
      // both (the old one superseded, the new one outside its
      // interval). The end date is inclusive — a replacement
      // effective through today still publishes.
      if (doc.effectiveTo && doc.effectiveTo < today) {
        throw new DocumentImportError(
          "revision-order",
          `revision ${doc.revisionId} of document ${doc.documentId} expired ${doc.effectiveTo}, before today; it cannot supersede the applicable revision`,
        );
      }
      // Effective-interval overlap (design §2): a same-scope
      // replacement must not overlap the current revision's
      // effective interval, or historical search admits both for
      // a date in the overlap. The check applies when the
      // retained interval has a known end and both scopes are
      // known; an open-ended current revision has no known end
      // to overlap against — the replacement takes over from its
      // effective date. Scope is jurisdiction + applicability
      // tags: a different scope is a distinct concurrent scope.
      if (
        old.effectiveTo &&
        old.jurisdictionKey !== undefined &&
        old.applicabilityTags !== undefined &&
        normalizeJurisdictionKey(old.jurisdictionKey) ===
          normalizeJurisdictionKey(doc.jurisdictionKey) &&
        sameTagSet(old.applicabilityTags, doc.applicabilityTags) &&
        intervalsOverlap(
          doc.effectiveFrom,
          doc.effectiveTo,
          old.effectiveFrom ?? null,
          old.effectiveTo,
        )
      ) {
        throw new DocumentImportError(
          "revision-order",
          `revision ${doc.revisionId} of document ${doc.documentId} effective ${doc.effectiveFrom ?? "unknown"}–${doc.effectiveTo ?? "open"} overlaps the current revision ${old.revisionId} effective ${old.effectiveFrom ?? "unknown"}–${old.effectiveTo} for the same scope; publish a replacement that starts after the current interval ends, or narrow its scope`,
        );
      }
      // Same-start replacement of an open-ended revision
      // (CodeRabbit round on PR #1280): the supersession UPDATE
      // bounds the predecessor at the day before the replacement
      // takes effect, so when the replacement starts on or before
      // the predecessor's effective start, that cutoff precedes
      // the predecessor's start and the UPDATE would write an
      // inverted interval (effective_to < effective_from), which
      // the database CHECK rejects and rolls the whole batch back.
      // A predecessor with no effective days remaining has no
      // representable interval under that CHECK — an end equal to
      // its start would overlap the replacement for that day in
      // historical search (design §2) — so the transition is
      // rejected here, at plan time, instead of at commit time. A
      // bounded predecessor cannot invert: its own end is kept
      // (and the overlap check above already rejects a same-scope
      // replacement overlapping it). Publish the correction with
      // a start after the predecessor's start, or withdraw the
      // predecessor first and publish the correction as a fresh
      // insert. The replacement start uses the same definition as
      // `supersessionCutoffDate` (effectiveFrom, falling back to
      // publishedOn).
      if (
        old.effectiveTo === null &&
        old.effectiveFrom !== null &&
        old.effectiveFrom !== undefined
      ) {
        const replacementStart = doc.effectiveFrom ?? doc.publishedOn ?? null;
        if (replacementStart !== null && replacementStart <= old.effectiveFrom) {
          throw new DocumentImportError(
            "revision-order",
            `revision ${doc.revisionId} of document ${doc.documentId} effective ${doc.effectiveFrom ?? "unknown"} starts on or before the current revision ${old.revisionId} effective ${old.effectiveFrom}; the predecessor would have no effective days remaining and the supersession cannot bound it without an inverted interval; publish a replacement that starts after ${old.effectiveFrom}, or withdraw revision ${old.revisionId} first and publish the correction as a fresh insert`,
          );
        }
      }
      if (!old.orderDate && !newOrderDate) {
        throw new DocumentImportError(
          "revision-order",
          `revision ${doc.revisionId} of document ${doc.documentId} cannot be ordered against the current revision (neither is dated)`,
        );
      }
      supersessions.push({
        documentId: doc.documentId,
        supersedesRevisionId: old.revisionId,
        newRevisionId: doc.revisionId,
      });
      actions.push({ documentId: doc.documentId, action: "supersede", supersedesRevisionId: old.revisionId });
    } else {
      // Effective-interval overlap (design §2, CodeRabbit round 5):
      // with no current revision the insert branch used to skip the
      // overlap check entirely. After the current revision is
      // withdrawn, a retained superseded revision is still
      // searchable for its bounded effective interval — an incoming
      // revision overlapping that interval would make historical
      // search admit both for a date in the overlap. Check the
      // incoming interval against retained, searchable revisions of
      // the same scope even when no current revision exists.
      // Withdrawn revisions are never searchable, a different scope
      // is a distinct concurrent scope, and a retained interval
      // with no known end cannot be overlapped against — same
      // gating as the supersede-branch check above.
      for (const retained of rows) {
        if (
          retained.publicationState !== "withdrawn" &&
          sameScope(retained, doc) &&
          retained.effectiveTo &&
          retained.jurisdictionKey !== undefined &&
          retained.applicabilityTags !== undefined &&
          intervalsOverlap(
            doc.effectiveFrom ?? null,
            doc.effectiveTo ?? null,
            retained.effectiveFrom ?? null,
            retained.effectiveTo,
          )
        ) {
          throw new DocumentImportError(
            "revision-order",
            `revision ${doc.revisionId} of document ${doc.documentId} effective ${doc.effectiveFrom ?? "unknown"}–${doc.effectiveTo ?? "open"} overlaps the retained revision ${retained.revisionId} effective ${retained.effectiveFrom ?? "unknown"}–${retained.effectiveTo} for the same scope; publish a replacement that starts after the retained interval ends, or narrow its scope`,
          );
        }
      }
      actions.push({ documentId: doc.documentId, action: "insert" });
    }
    insertCount += 1;
  }
  return { actions, supersessions, duplicateCount, insertCount, reverifiedCount };
}

/** Minimal client surface the publish/withdraw paths need (real Prisma or a test fake). */
export interface DocumentImportClient {
  $transaction<T>(
    fn: (tx: DocumentImportTransaction) => Promise<T>,
    options?: { timeout?: number },
  ): Promise<T>;
}
export interface DocumentImportTransaction {
  $queryRaw(query: Prisma.Sql): Promise<unknown>;
  $executeRaw(query: Prisma.Sql): Promise<unknown>;
}

export interface PublishDocumentManifestResult {
  digest: string;
  batchId: string;
  insertedDocuments: number;
  insertedPassages: number;
  supersededDocuments: number;
  duplicateDocuments: number;
  /** Documents re-verified in place (check date advanced, no insert). */
  reverifiedDocuments: number;
}

const textArrayParam = (values: readonly string[]): Prisma.Sql =>
  values.length === 0
    ? Prisma.sql`ARRAY[]::text[]`
    : Prisma.sql`ARRAY[${Prisma.join(values.map((v) => Prisma.sql`${v}`))}]::text[]`;
const dateParam = (value: string | null): Prisma.Sql =>
  value === null ? Prisma.sql`NULL` : Prisma.sql`${value}::date`;
const textParam = (value: string | null): Prisma.Sql =>
  value === null ? Prisma.sql`NULL` : Prisma.sql`${value}`;
const timestamptzParam = (value: string | null): Prisma.Sql =>
  value === null ? Prisma.sql`NULL` : Prisma.sql`${value}::timestamptz`;

async function setIngestionFlag(tx: DocumentImportTransaction): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`select set_config('app.knowledge_document_ingestion', 'true', true)`,
  );
}

async function takeDocumentLock(tx: DocumentImportTransaction, documentId: string): Promise<void> {
  // pg_advisory_xact_lock returns void: $queryRaw rejects a void
  // column ("Failed to deserialize column of type 'void'"), so the
  // lock goes through $executeRaw like the other advisory locks in
  // this repository.
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${"document-ingest:" + documentId}, 0))`,
  );
}

interface ExistingRevisionRow {
  document_id: string;
  revision_id: string;
  manifest_sha256: string;
  publication_state: string;
  published_on: Date | string | null;
  effective_from: Date | string | null;
  effective_to: Date | string | null;
  jurisdiction_key: string | null;
  applicability_tags: string[] | null;
  // Stored content for the re-verification identity check.
  source_checked_at?: Date | string | null;
  publisher_source_key?: string;
  publisher?: string;
  title?: string;
  canonical_url?: string;
  authority_kind?: string;
  language?: string;
  trade_tags?: string[] | null;
  product_keys?: string[] | null;
  edition?: string | null;
  document_sha256?: string;
  passage_id?: string;
  passage_ordinal?: number;
  source_locator?: string;
  passage_sha256?: string;
}

function toIsoDate(value: Date | string | null): string | null {
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function toIsoTimestamp(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : String(value);
}

/**
 * Historical cutoff for a superseded open-ended revision (CodeRabbit
 * round 3): the day before the replacement takes effect. The
 * replacement's effective date is inclusive, so the predecessor
 * covers through the day before it — a historical search after that
 * date must not admit the predecessor, while a search before it
 * still does. The replacement's effective start is its
 * `effectiveFrom`, falling back to `publishedOn` when the manifest
 * leaves the effective date open; supersession follows the
 * authority's effective date, not the publication date, and the
 * fallback only dates the takeover when no effective date exists.
 * Null when the replacement has no known start — then no cutoff can
 * be computed and the row keeps its open end.
 */
export function supersessionCutoffDate(
  effectiveFrom: string | null,
  publishedOn: string | null,
): string | null {
  const start = effectiveFrom ?? publishedOn;
  if (start === null) return null;
  const date = new Date(`${start}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/**
 * Expiry re-check at commit time (CodeRabbit round 3): the plan
 * checked each superseding replacement's `effectiveTo` against the
 * clock read when the publish was planned, but a large manifest can
 * take minutes to insert — a replacement planned on its last
 * effective day can cross UTC midnight before the transaction
 * commits, and the commit would then persist both the supersession
 * and the inserts for a dead interval. This runs as the last
 * statement in the transaction, against the database server's wall
 * clock (`clock_timestamp()`, not `now()` — `now()` is frozen at
 * transaction start and would re-read the planning clock), so a
 * commit after expiry throws and the whole publish rolls back. A
 * replacement effective through today still commits: the end date
 * is inclusive. Residual gap, stated honestly: the check runs as the
 * final statement, not inside COMMIT itself — a midnight crossing
 * in the sub-millisecond window between this statement and COMMIT
 * cannot be excluded, because Postgres has no commit-time check for
 * it; closing that window would need a deferred constraint trigger
 * (a migration, out of scope for this repair). No awaits and no
 * further statements sit between this check and the return, so the
 * window is the statement-to-commit interval only.
 */
async function assertSupersedingReplacementsUnexpired(
  tx: DocumentImportTransaction,
  manifest: DocumentManifest,
  plan: DocumentPublishPlan,
): Promise<void> {
  const superseding = manifest.documents.flatMap((doc) =>
    doc.effectiveTo !== null &&
    plan.supersessions.some((supersession) => supersession.documentId === doc.documentId)
      ? [{ documentId: doc.documentId, effectiveTo: doc.effectiveTo }]
      : [],
  );
  if (superseding.length === 0) return;
  const expired = (await tx.$queryRaw(
    Prisma.sql`
      select v.document_id as document_id
      from (values ${Prisma.join(
        superseding.map(
          (doc) => Prisma.sql`(${doc.documentId}::uuid, ${doc.effectiveTo}::date)`,
        ),
        ", ",
      )}) as v(document_id, effective_to)
      where clock_timestamp()::date > v.effective_to
    `,
  )) as Array<{ document_id: string }>;
  if (expired.length > 0) {
    throw new DocumentImportError(
      "revision-order",
      `revision of document ${expired[0]?.document_id} expired before the publish committed; the publish was rolled back so the applicable revision stays available`,
    );
  }
}

/**
 * Interactive-transaction deadline for a manifest publish. Prisma's
 * default is 5 s. The first live staging publish (DOE acceptance
 * batch, 459 passages, 2026-12-23) proved the original budget —
 * 15 s + 5 ms/passage with one awaited INSERT per passage — far too
 * small over the Supabase session pooler: each sequential round trip
 * costs tens of milliseconds, the transaction expired at ~30 s, and
 * the whole batch rolled back. Inserts are now batched multi-row
 * (100 passages per statement) and the lock/existing reads are single
 * statements, so statement count scales with documents, not
 * passages; the deadline budgets 60 s base plus 100 ms per passage
 * as headroom for pooler latency and large bodies, capped at 900 s.
 */
export function documentPublishTimeoutMs(totalPassages: number): number {
  return Math.min(900_000, 60_000 + Math.max(0, totalPassages) * 100);
}

/**
 * Publishes a validated manifest. Runs the offline dry run first
 * (invalid manifests never reach the transaction), then inserts the
 * new revisions and supersedes the previous current ones as one unit.
 * A fully-duplicate manifest writes nothing and reports duplicates.
 * Throws DocumentImportError on a revision conflict or bad order.
 */
export async function publishDocumentManifest(
  client: DocumentImportClient,
  input: unknown,
  options?: { batchId?: string; now?: Date },
): Promise<PublishDocumentManifestResult> {
  const validation = validateDocumentManifest(input, options?.now);
  if (!validation.ok) {
    throw new DocumentImportError(
      validation.reason,
      `manifest quarantined (${validation.reason}): ${validation.details.join(" | ")}`,
    );
  }
  const manifest = documentManifestSchema.parse(input);
  const digest = validation.digest;
  const batchId = options?.batchId ?? randomUUID();
  const totalPassages = manifest.documents.reduce((n, doc) => n + doc.passages.length, 0);

  return client.$transaction(async (tx) => {
    await setIngestionFlag(tx);
    const documentIds = [...manifest.documents.map((d) => d.documentId)].sort();
    // One lock statement for every document (sorted, so concurrent
    // publishes take locks in the same order and cannot deadlock);
    // per-document round trips over the pooler blew the transaction
    // deadline on the first live publish.
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended('document-ingest:' || v.document_id::text, 0))
                 FROM (VALUES ${Prisma.join(
                   documentIds.map((id) => Prisma.sql`(${id}::uuid)`),
                   ", ",
                 )}) AS v(document_id)
                 ORDER BY v.document_id`,
    );
    const existing: ExistingDocumentRevision[] = [];
    {
      const rows = (await tx.$queryRaw(
        Prisma.sql`
          select document_id, revision_id, manifest_sha256, publication_state, published_on, effective_from, effective_to, jurisdiction_key, applicability_tags,
                 source_checked_at, publisher_source_key, publisher, title, canonical_url, authority_kind, language,
                 trade_tags, product_keys, edition, document_sha256, passage_id, passage_ordinal, source_locator, passage_sha256
          from knowledge_document_passage
          where document_id in (${Prisma.join(
            documentIds.map((id) => Prisma.sql`${id}::uuid`),
            ", ",
          )})
        `,
      )) as ExistingRevisionRow[];
      for (const row of rows) {
        const publishedOn = toIsoDate(row.published_on);
        const effectiveFrom = toIsoDate(row.effective_from);
        existing.push({
          documentId: row.document_id,
          revisionId: row.revision_id,
          manifestSha256: row.manifest_sha256,
          publicationState: row.publication_state,
          orderDate: publishedOn ?? effectiveFrom,
          effectiveFrom,
          effectiveTo: row.effective_to == null ? null : toIsoDate(row.effective_to),
          jurisdictionKey: row.jurisdiction_key ?? undefined,
          applicabilityTags: row.applicability_tags ?? undefined,
          sourceCheckedAt: toIsoTimestamp(row.source_checked_at),
          publisherSourceKey: row.publisher_source_key,
          publisher: row.publisher,
          title: row.title,
          canonicalUrl: row.canonical_url,
          authorityKind: row.authority_kind,
          language: row.language,
          tradeTags: row.trade_tags ?? undefined,
          productKeys: row.product_keys ?? undefined,
          edition: row.edition,
          publishedOn,
          documentSha256: row.document_sha256,
          passageId: row.passage_id,
          passageOrdinal: row.passage_ordinal,
          sourceLocator: row.source_locator,
          passageSha256: row.passage_sha256,
        });
      }
    }
    const plan = planDocumentPublish(manifest, existing, options?.now);

    for (const supersession of plan.supersessions) {
      const replacement = manifest.documents.find(
        (doc) => doc.documentId === supersession.documentId,
      );
      // Historical cutoff (CodeRabbit round 3): when the replacement
      // supersedes an open-ended revision, bound the old row at the
      // day before the replacement takes effect, so a historical
      // search after that date admits only the replacement while a
      // search before it still admits the predecessor. A bounded old
      // row keeps its own end date (the overlap check already
      // rejected a same-scope replacement overlapping it).
      const cutoff = supersessionCutoffDate(
        replacement?.effectiveFrom ?? null,
        replacement?.publishedOn ?? null,
      );
      const setCutoff =
        cutoff === null
          ? Prisma.empty
          : Prisma.sql`, effective_to = case when effective_to is null then ${cutoff}::date else effective_to end`;
      await tx.$queryRaw(
        Prisma.sql`
          update knowledge_document_passage
          set publication_state = 'superseded', superseded_by_revision_id = ${supersession.newRevisionId}::uuid${setCutoff}
          where document_id = ${supersession.documentId}::uuid
            and revision_id = ${supersession.supersedesRevisionId}::uuid
            and publication_state = 'current'
        `,
      );
    }
    // Re-verifications advance the stored check date in place. The
    // approval provenance moves to the re-check manifest (digest,
    // approved-at, approval ref, batch) so the rows name the latest
    // approved manifest for the revision — the acceptance checks
    // count rows by manifest digest — while collection identity and
    // every content column stay exactly as first published.
    for (const action of plan.actions) {
      if (action.action !== "reverify") continue;
      await tx.$queryRaw(
        Prisma.sql`
          update knowledge_document_passage
          set source_checked_at = ${timestamptzParam(action.sourceCheckedAt)},
              manifest_sha256 = ${digest},
              approved_at = ${timestamptzParam(manifest.approvedAt)},
              approval_ref = ${manifest.approvalRef},
              import_batch_id = ${batchId}
          where document_id = ${action.documentId}::uuid
            and revision_id = ${action.revisionId}::uuid
            and publication_state = 'current'
        `,
      );
    }
    let insertedPassages = 0;
    for (const doc of manifest.documents) {
      const action = plan.actions.find((a) => a.documentId === doc.documentId);
      if (!action || (action.action !== "insert" && action.action !== "supersede")) continue;
      const ordered = [...doc.passages].sort((a, b) => a.passageOrdinal - b.passageOrdinal);
      // Multi-row INSERT, 100 passages per statement: one awaited
      // round trip per passage over the session pooler expired the
      // transaction on the first live publish (459 passages).
      for (let start = 0; start < ordered.length; start += 100) {
        const chunk = ordered.slice(start, start + 100);
        await tx.$queryRaw(
          Prisma.sql`
            insert into knowledge_document_passage (
              passage_id, document_id, revision_id, passage_ordinal,
              collection_key, publisher_source_key, publisher, canonical_url, title,
              authority_kind, language, trade_tags, product_keys,
              jurisdiction_key, applicability_tags, edition,
              published_on, effective_from, effective_to,
              document_sha256, passage_sha256, source_locator, body_text,
              manifest_sha256, import_batch_id,
              review_state, publication_state, source_checked_at, approved_at, approval_ref
            ) values ${Prisma.join(
              chunk.map(
                (passage) => Prisma.sql`(
              ${passage.passageId}::uuid, ${doc.documentId}::uuid, ${doc.revisionId}::uuid, ${passage.passageOrdinal},
              ${manifest.collectionKey}, ${manifest.publisherSourceKey}, ${manifest.publisher}, ${doc.canonicalUrl}, ${doc.title},
              ${doc.authorityKind}, ${doc.language}, ${textArrayParam(doc.tradeTags)}, ${textArrayParam(doc.productKeys)},
              ${doc.jurisdictionKey}, ${textArrayParam(doc.applicabilityTags)}, ${textParam(doc.edition)},
              ${dateParam(doc.publishedOn)}, ${dateParam(doc.effectiveFrom)}, ${dateParam(doc.effectiveTo)},
              ${doc.documentSha256}, ${passage.passageSha256}, ${passage.sourceLocator}, ${passage.bodyText},
              ${digest}, ${batchId},
              'approved', 'current', ${timestamptzParam(doc.sourceCheckedAt)}, ${timestamptzParam(manifest.approvedAt)}, ${manifest.approvalRef}
            )`,
              ),
              ", ",
            )}
          `,
        );
        insertedPassages += chunk.length;
      }
    }

    // Last statement before commit: re-check that no superseding
    // replacement expired while the inserts ran (see
    // `assertSupersedingReplacementsUnexpired` — a throw here rolls
    // the whole publish back).
    await assertSupersedingReplacementsUnexpired(tx, manifest, plan);

    return {
      digest,
      batchId,
      insertedDocuments: plan.insertCount,
      insertedPassages,
      supersededDocuments: plan.supersessions.length,
      duplicateDocuments: plan.duplicateCount,
      reverifiedDocuments: plan.reverifiedCount,
    };
  }, { timeout: documentPublishTimeoutMs(totalPassages) });
}

export interface WithdrawDocumentRevisionResult {
  documentId: string;
  revisionId: string;
  withdrawnPassages: number;
}

/**
 * Withdraws one revision: its passages leave current and historical
 * search (the runtime policy only admits current/approved rows, and
 * the citation endpoint 404s withdrawn rows) without being deleted
 * and without resurrecting any superseded revision.
 */
export async function withdrawDocumentRevision(
  client: DocumentImportClient,
  input: { documentId: string; revisionId: string },
): Promise<WithdrawDocumentRevisionResult> {
  if (!z.string().uuid().safeParse(input.documentId).success) {
    throw new DocumentImportError("schema", `documentId ${input.documentId} is not a UUID`);
  }
  if (!z.string().uuid().safeParse(input.revisionId).success) {
    throw new DocumentImportError("schema", `revisionId ${input.revisionId} is not a UUID`);
  }
  // Same canonicalization as the manifest schemas: the lock hashes
  // the raw string and the predicates compare against lowercase
  // stored ids, so an uppercase withdraw must not split the lock or
  // miss the rows.
  const documentId = input.documentId.toLowerCase();
  const revisionId = input.revisionId.toLowerCase();
  return client.$transaction(async (tx) => {
    await setIngestionFlag(tx);
    await takeDocumentLock(tx, documentId);
    const rows = (await tx.$queryRaw(
      Prisma.sql`
        update knowledge_document_passage
        set publication_state = 'withdrawn'
        where document_id = ${documentId}::uuid
          and revision_id = ${revisionId}::uuid
          and publication_state in ('current', 'superseded')
        returning passage_id
      `,
    )) as { passage_id: string }[];
    return {
      documentId,
      revisionId,
      withdrawnPassages: rows.length,
    };
  });
}
