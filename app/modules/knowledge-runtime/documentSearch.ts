/**
 * AIE-011 document intelligence — shared document search (design §2, §4, §6).
 *
 * One read-only search service over the `knowledge_document_passage`
 * table. The table is org-less shared publisher content; the runtime
 * RLS policy already restricts reads to approved, published current or
 * superseded passages, and the API layer additionally enforces
 * `costbook.read`. This service further filters historical rows:
 * superseded passages appear only on explicit research intent, and a
 * pending/future edition can never substantiate a current requirement.
 *
 * Two entry points share one contract:
 * - `searchDocumentPassages` — pure, over in-memory rows. Used by the
 *   Athena eval (deterministic fixture corpus, no database) and by the
 *   unit tests. Ranking is term-overlap with the design's boosts
 *   (exact code section, table ID, product key) and a stable
 *   tie-breaker; it is NOT Postgres `ts_rank`, so ranked order can
 *   differ from the live path on close calls. That difference is a
 *   known, measured-later gap (AIE-010 decides whether measured
 *   paraphrase failures warrant hybrid retrieval).
 * - `searchDocuments` — live Postgres path. Parameterized full-text
 *   search (`websearch_to_tsquery`) fetches a bounded candidate set;
 *   the same pure filtering, freshness, snippet, and pagination
 *   functions shape the output, so the two paths agree on what is
 *   admitted and how it is labelled, even when their rank order
 *   differs on a close call.
 *
 * Freshness (§4) keeps three clocks distinct: a publisher date
 * identifies the datum, the effective interval determines which
 * authority applies, and `source_checked_at` records when TradeOS
 * last confirmed the revision. Import/cache timestamps never
 * substitute for any of them. Recheck windows: codes, ordinances,
 * regulations, and amendments every 30 days; general trade guides
 * and manufacturer references every 180 days. At the deadline the
 * citation becomes "Stale — last verified YYYY-MM-DD". A failed check
 * does not advance the clock.
 */
import { createHash } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../db/client";

export type DocumentAuthorityKind =
  | "regulation"
  | "amendment"
  | "ordinance"
  | "agency-guidance"
  | "manufacturer-guidance"
  | "other";

export type DocumentPublicationState = "current" | "superseded" | "withdrawn";
export type DocumentReviewState = "approved" | "pending" | "rejected";

export interface DocumentPassageRow {
  passageId: string;
  documentId: string;
  revisionId: string;
  passageOrdinal: number;
  collectionKey: string;
  publisherSourceKey: string;
  publisher: string;
  canonicalUrl: string;
  title: string;
  authorityKind: DocumentAuthorityKind;
  language: string;
  tradeTags: string[];
  productKeys: string[];
  jurisdictionKey: string;
  applicabilityTags: string[];
  edition: string | null;
  publishedOn: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  supersededByRevisionId: string | null;
  documentSha256: string;
  passageSha256: string;
  sourceLocator: string;
  bodyText: string;
  manifestSha256: string;
  importBatchId: string;
  reviewState: DocumentReviewState;
  publicationState: DocumentPublicationState;
  sourceCheckedAt: string | null;
  approvedAt: string | null;
  approvalRef: string | null;
  ingestedAt: string;
}

export type DocumentFreshnessStatus = "current" | "stale" | "superseded" | "unverified";

export interface DocumentFreshness {
  status: DocumentFreshnessStatus;
  /** The exact label a citation carries (§4). */
  label: string;
  /** ISO date of the last verification, when known. */
  lastVerified: string | null;
  /** Revision id of the replacement edition, when known. */
  supersededByRevisionId: string | null;
}

/** Recheck window in days, by authority kind (design §4). */
export const DOCUMENT_RECHECK_DAYS: Record<DocumentAuthorityKind, number> = {
  regulation: 30,
  amendment: 30,
  ordinance: 30,
  "agency-guidance": 180,
  "manufacturer-guidance": 180,
  other: 180,
};

/**
 * Effective-start rule (§4): for code-like authorities — regulation,
 * amendment, ordinance — the effective start is a material date. A
 * missing start means the passage's applicability is unknown, so it
 * is research-only and can never verify as a current requirement,
 * even with a recorded publisher date and source check. A known start
 * with an open end is a verifiable open-ended interval and stays
 * eligible. Guides and `other` take their material date from the
 * publisher revision instead, so a missing effective start does not
 * disqualify them.
 */
export const DOCUMENT_MATERIAL_EFFECTIVE_START_KINDS: ReadonlySet<DocumentAuthorityKind> = new Set([
  "regulation",
  "amendment",
  "ordinance",
]);

export function documentHasKnownEffectiveStart(row: {
  authorityKind: DocumentAuthorityKind;
  effectiveFrom: string | null;
}): boolean {
  if (!DOCUMENT_MATERIAL_EFFECTIVE_START_KINDS.has(row.authorityKind)) return true;
  return row.effectiveFrom !== null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_LIMIT = 25;
const DEFAULT_LIMIT = 10;
const MAX_SNIPPET_LENGTH = 300;
/** Work bound on the live path: candidates fetched before pure ranking. */
const LIVE_CANDIDATE_LIMIT = 200;
/** A passage longer than this is searchable and citable but yields no
 *  fact claim: the claim builder can only quote a passage whose body is
 *  a quotable rule, and a longer body never matches a draft assertion
 *  exactly. Fail-closed, documented in the claim builder. */
export const DOCUMENT_FACT_MAX_BODY_LENGTH = 500;

export interface DocumentSearchInput {
  query: string;
  trade?: string;
  authorityKind?: DocumentAuthorityKind;
  jurisdiction?: string;
  /**
   * AIE-011 (CodeRabbit round on PR #1280): the jurisdictions that
   * apply to the question — a passage is admitted only when its
   * jurisdictionKey is in this set. The provider builds it from the
   * question's parsed location (`jurisdictionKeysForLocation`):
   * federal ("US") always applies, the state key applies statewide,
   * a county answer adds its county key. A set is required, not a
   * single key, because a question in Terre Haute is governed by
   * federal + state + municipal authority at once. When this is
   * absent, the singular `jurisdiction` exact filter applies
   * (explicit research, e.g. the API's `jurisdiction` param); an
   * empty array means no filter, same as absent.
   */
  jurisdictions?: string[];
  edition?: string;
  product?: string;
  /** ISO date the authority must cover. Defaults to today. */
  asOf?: string;
  /** Explicit research intent: include superseded editions. */
  includeHistorical?: boolean;
  limit?: number;
  /** Opaque cursor from a previous page. */
  cursor?: string;
  /**
   * AIE-011 (CodeRabbit round on PR #1280): per-query statement
   * timeout in milliseconds, applied to the live candidate query
   * only. The Athena provider passes its own deadline minus
   * headroom, so a slow lookup is cancelled by the database instead
   * of holding the interactive transaction that wraps context
   * assembly past the turn's deadline. Absent on the API path,
   * which has no provider deadline and keeps its current behavior.
   */
  statementTimeoutMs?: number;
}

/**
 * Applicable jurisdiction keys for a question asked from a parsed
 * location (design §2: jurisdiction is normalized; §4: material
 * jurisdiction ambiguity is a coverage gap, not a guess). Federal
 * ("US") always applies; the state key applies statewide; a county
 * answer adds its county key. City keys (e.g. "US-IN-TERRE-HAUTE")
 * cannot be derived from a state/county answer, so city-level
 * passages stay out of a county-scoped question until the question
 * names the city — fail-closed, documented as a coverage gap, not
 * silently admitted on a prefix match (a Terre Haute ordinance
 * does not apply in Indianapolis). County names normalize the same
 * way the corpus keys are spelled: uppercase, non-alphanumerics to
 * hyphens ("Vigo" -> "US-IN-VIGO").
 */
export function jurisdictionKeysForLocation(stateCode: string, county?: string, city?: string): string[] {
  const state = stateCode.trim().toUpperCase();
  const keys = ["US", `US-${state}`];
  // County and city keys share the US-<STATE>-<LOCAL> shape the corpus
  // uses ("US-IN-VIGO", "US-IN-TERRE-HAUTE"); a city-form question
  // ("permit in Terre Haute, IN") must admit its municipal passages
  // without admitting every other Indiana city's (data audit Jan 1).
  for (const localName of [county, city]) {
    if (!localName) continue;
    const local = localName
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (local) keys.push(`US-${state}-${local}`);
  }
  return [...new Set(keys)];
}

export interface DocumentSearchResult {
  passageId: string;
  documentId: string;
  revisionId: string;
  passageOrdinal: number;
  title: string;
  publisher: string;
  canonicalUrl: string;
  sourceLocator: string;
  snippet: string;
  edition: string | null;
  authorityKind: DocumentAuthorityKind;
  jurisdictionKey: string;
  applicabilityTags: string[];
  tradeTags: string[];
  productKeys: string[];
  publishedOn: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  freshness: DocumentFreshness;
  rank: number;
}

export interface DocumentSearchPage {
  results: DocumentSearchResult[];
  nextCursor: string | null;
  /** Total rows admitted before pagination (bounded by the candidate limit on the live path). */
  totalAdmitted: number;
}

function isoDatePart(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return match ? match[1] : null;
}

function parseDate(value: string | null | undefined): number | null {
  const part = isoDatePart(value);
  if (!part) return null;
  const ms = Date.parse(`${part}T00:00:00Z`);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Full-timestamp parse, for the verification clock only: a
 * `sourceCheckedAt` of Nov 4 18:00 UTC expires Dec 4 at 18:00, not
 * at midnight. Date-only `parseDate` stays for effective intervals
 * and date labels, which are day-granular by design.
 */
function parseTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Freshness for one passage at `now` (design §4). A superseded
 * passage is superseded regardless of its check clock; a current
 * passage with no recorded check is unverified, never current; a
 * current passage past its recheck window is stale. A check dated
 * after `now` is unverified too — it cannot have happened yet. A
 * failed check does not advance the clock — only `source_checked_at`
 * moves it.
 */
/**
 * Substantive supersession the date clock cannot see (audit Dec 27 A1):
 * Indiana plumbing LSA #26-128 took effect 2026-11-27, but the published
 * 675 IAC 16-1.4 corpus (2012 Indiana Plumbing Code, effectiveFrom
 * 2012-12-24) predates it — no 605.2.1/NSF 372 lead-free text — while its
 * 2026-12-03 source check made it read "Current". Rows from that corpus
 * are stale-labelled with the D2 label until recollection lands a
 * revision whose effective interval starts on/after the amendment.
 * Dates are never refreshed to clear this; only recollected content does.
 */
export const PLUMBING_LSA_26_128_EFFECTIVE_FROM = "2026-11-27";
export const SUPERSEDED_PLUMBING_LABEL = "unverified — reference data, confirm before quoting";

export function isSupersededPlumbingPassage(
  row: { title?: string | null; effectiveFrom?: string | null; jurisdictionKey?: string | null },
): boolean {
  if (!row.title || !/^675 IAC 16-1\.4-/.test(row.title)) return false;
  const effective = isoDatePart(row.effectiveFrom);
  return effective !== null && effective < PLUMBING_LSA_26_128_EFFECTIVE_FROM;
}

/**
 * Indiana electrical transition (Billy decision 2026-12-30):
 * 675 IAC 17-1.9 carries effectiveFrom 2026-11-22 in the Indiana
 * Register, but IDHS lists 2027-05-17 and the transition is
 * unconfirmed. Billy chose transition-verify: the 2009 Indiana
 * Electrical Code governs until 2027-05-17, so the new-edition
 * corpus must not read "Current" as governing law before that
 * date. Rows are labelled unverified/transition until then;
 * source dates are never re-dated to clear this, and nothing is
 * marked fresh. On/after 2027-05-17 normal freshness applies
 * (the recheck clock will stale-label them unless recollected).
 */
export const ELECTRICAL_TRANSITION_GOVERNS_UNTIL = "2027-05-17";
export const ELECTRICAL_REGISTER_EFFECTIVE_FROM = "2026-11-22";
export const ELECTRICAL_TRANSITION_LABEL =
  "Transition — verify applicable edition: 2009 Indiana Electrical Code governs until 2027-05-17 (IDHS); Register lists 2026-11-22";

export function isElectricalTransitionPassage(
  row: { title?: string | null; effectiveFrom?: string | null },
  now: Date,
): boolean {
  if (!row.title || !/^675 IAC 17-1\.9-/.test(row.title)) return false;
  const effective = isoDatePart(row.effectiveFrom);
  if (effective === null || effective < ELECTRICAL_REGISTER_EFFECTIVE_FROM) return false;
  return isoDatePart(now.toISOString())! < ELECTRICAL_TRANSITION_GOVERNS_UNTIL;
}

/**
 * Governing Indiana electrical edition (data audit Jan 1, 2027):
 * IDHS lists 675 IAC 17-1.8 (2009 Indiana Electrical Code, 2008 NEC)
 * "Currently in Effect" effective 2009-08-26 and 675 IAC 17-1.9
 * (2026 edition, 2023 NEC) effective 2027-05-17. The published corpus
 * carried only the incoming 17-1.9 passages, so Athena could warn
 * about the transition without citing today's governing edition.
 * Link-only metadata records for 17-1.8 are citable as Current
 * (governing) before the cutover when their check clock is fresh,
 * and stale on/after it — the mirror image of the transition rule.
 */
export const ELECTRICAL_GOVERNING_EFFECTIVE_FROM = "2009-08-26";
export const ELECTRICAL_GOVERNING_LABEL =
  "Current — governing edition: 2009 Indiana Electrical Code (675 IAC 17-1.8, IDHS) until 2027-05-17";
export const ELECTRICAL_GOVERNING_EXPIRED_LABEL =
  "Stale — 2009 Indiana Electrical Code (675 IAC 17-1.8) superseded 2027-05-17; see 675 IAC 17-1.9";

export function isGoverningElectricalPassage(
  row: { title?: string | null; effectiveFrom?: string | null },
): boolean {
  if (!row.title || !/^675 IAC 17-1\.8-/.test(row.title)) return false;
  const effective = isoDatePart(row.effectiveFrom);
  return effective !== null && effective <= ELECTRICAL_GOVERNING_EFFECTIVE_FROM;
}

/** LSA #26-128 amendment metadata: effective on/after 2026-11-27. */
export const PLUMBING_AMENDMENT_LABEL =
  "Current — Indiana Plumbing Code as amended by LSA #26-128 (effective 2026-11-27)";

export function isPlumbingAmendmentPassage(
  row: { title?: string | null; effectiveFrom?: string | null },
): boolean {
  if (!row.title || !/^675 IAC 16-1\.4-/.test(row.title) || !row.title.includes("LSA #26-128")) {
    return false;
  }
  const effective = isoDatePart(row.effectiveFrom);
  return effective !== null && effective >= PLUMBING_LSA_26_128_EFFECTIVE_FROM;
}

/** Plumbing row whose effective interval is unknown: unverified, not stale. */
export function isUndatedPlumbingPassage(
  row: { title?: string | null; effectiveFrom?: string | null },
): boolean {
  return Boolean(row.title && /^675 IAC 16-1\.4-/.test(row.title) && isoDatePart(row.effectiveFrom) === null);
}

export function freshnessForPassage(row: DocumentPassageRow, now: Date): DocumentFreshness {
  if (row.publicationState !== "superseded" && isUndatedPlumbingPassage(row)) {
    return {
      status: "unverified",
      label: SUPERSEDED_PLUMBING_LABEL,
      lastVerified: isoDatePart(row.sourceCheckedAt),
      supersededByRevisionId: row.supersededByRevisionId,
    };
  }
  if (row.publicationState !== "superseded" && isElectricalTransitionPassage(row, now)) {
    return {
      status: "unverified",
      label: ELECTRICAL_TRANSITION_LABEL,
      lastVerified: isoDatePart(row.sourceCheckedAt),
      supersededByRevisionId: row.supersededByRevisionId,
    };
  }
  if (row.publicationState !== "superseded" && isSupersededPlumbingPassage(row)) {
    return {
      status: "stale",
      label: SUPERSEDED_PLUMBING_LABEL,
      lastVerified: isoDatePart(row.sourceCheckedAt),
      supersededByRevisionId: row.supersededByRevisionId,
    };
  }
  if (
    row.publicationState !== "superseded" &&
    isGoverningElectricalPassage(row) &&
    isoDatePart(now.toISOString())! >= ELECTRICAL_TRANSITION_GOVERNS_UNTIL
  ) {
    return {
      status: "stale",
      label: ELECTRICAL_GOVERNING_EXPIRED_LABEL,
      lastVerified: isoDatePart(row.sourceCheckedAt),
      supersededByRevisionId: row.supersededByRevisionId,
    };
  }
  if (row.publicationState === "superseded") {
    return {
      status: "superseded",
      label: "Superseded — see applicable edition",
      lastVerified: isoDatePart(row.sourceCheckedAt),
      supersededByRevisionId: row.supersededByRevisionId,
    };
  }
  const checkedAt = parseTimestamp(row.sourceCheckedAt);
  if (checkedAt === null) {
    return {
      status: "unverified",
      label: "Unverified — source date or applicability unavailable",
      lastVerified: null,
      supersededByRevisionId: null,
    };
  }
  // §4: a code-like authority with no recorded effective start has
  // unknown applicability — research-only, never "Current", even
  // with a recorded check. A known start with an open end is a
  // verifiable open-ended interval and stays eligible.
  if (!documentHasKnownEffectiveStart(row)) {
    return {
      status: "unverified",
      label: "Unverified — source date or applicability unavailable",
      lastVerified: isoDatePart(row.sourceCheckedAt),
      supersededByRevisionId: null,
    };
  }
  // A check dated after now cannot have happened yet: the passage
  // is unverified, never "Current" on a future check — same rule
  // the importer enforces and the claim builder applies.
  if (checkedAt > now.getTime()) {
    return {
      status: "unverified",
      label: "Unverified — source check date is in the future",
      lastVerified: isoDatePart(row.sourceCheckedAt),
      supersededByRevisionId: null,
    };
  }
  const windowMs = DOCUMENT_RECHECK_DAYS[row.authorityKind] * MS_PER_DAY;
  if (now.getTime() - checkedAt > windowMs) {
    return {
      status: "stale",
      label: `Stale — last verified ${isoDatePart(row.sourceCheckedAt)}`,
      lastVerified: isoDatePart(row.sourceCheckedAt),
      supersededByRevisionId: null,
    };
  }
  return {
    status: "current",
    label: isGoverningElectricalPassage(row)
      ? ELECTRICAL_GOVERNING_LABEL
      : isPlumbingAmendmentPassage(row)
        ? PLUMBING_AMENDMENT_LABEL
        : "Current",
    lastVerified: isoDatePart(row.sourceCheckedAt),
    supersededByRevisionId: null,
  };
}

/**
 * The recheck deadline for one passage (§4): `source_checked_at` plus
 * its authority kind's window. This is the claim builder's `expiresAt`
 * for document evidence — the same clock the search service labels
 * "Stale — last verified …" from, so a claim and its citation can
 * never disagree about freshness. Null when no check was ever
 * recorded: the claim is then unverified, never current.
 */
export function documentRecheckExpiresAt(
  row: Pick<DocumentPassageRow, "sourceCheckedAt" | "authorityKind"> & {
    title?: string | null;
    effectiveFrom?: string | null;
    jurisdictionKey?: string | null;
  }
): string | null {
  // Superseded plumbing expired when LSA #26-128 took effect, whatever
  // the recheck clock says — claim and citation stay in agreement.
  if (isSupersededPlumbingPassage(row)) {
    return `${PLUMBING_LSA_26_128_EFFECTIVE_FROM}T00:00:00.000Z`;
  }
  const checkedAt = parseTimestamp(row.sourceCheckedAt);
  if (checkedAt === null) return null;
  return new Date(checkedAt + DOCUMENT_RECHECK_DAYS[row.authorityKind] * MS_PER_DAY).toISOString();
}

/** Query terms for matching: lowercased words, punctuation stripped. */
export function documentQueryTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length > 0);
}

/**
 * First-order plural folding, the Postgres `english` stemming the
 * live path already applies: `websearch_to_tsquery` stems
 * "receptacles" to the document word "receptacle", so the pure
 * scorer must not reject that admission with a literal substring
 * test. Plural suffixes only — not a full Porter stemmer — so
 * "receptacle"/"receptacles", "box"/"boxes", and "study"/"studies"
 * fold together while unrelated words never do.
 */
function stemTerm(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(?:s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** Exact code-section pattern, e.g. "210.52" or "1926.451(g)(1)". */
const CODE_SECTION_PATTERN = /\b\d{2,4}\.\d{1,4}(?:\([a-z0-9]+\))*/gi;

function codeSectionsIn(text: string): string[] {
  return [...text.matchAll(CODE_SECTION_PATTERN)].map((match) => match[0].toLowerCase());
}

/**
 * Snippet: a bounded window around the first matched term, with
 * ellipses when trimmed. Never returns the full body — the API
 * surface is snippets, and the claim builder reads full text
 * in-process only.
 */
export function snippetForPassage(bodyText: string, terms: string[], maxLength: number = MAX_SNIPPET_LENGTH): string {
  const normalized = bodyText.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  const lower = normalized.toLowerCase();
  let anchor = -1;
  for (const term of terms) {
    const index = lower.indexOf(term);
    if (index >= 0 && (anchor < 0 || index < anchor)) anchor = index;
  }
  if (anchor < 0) return `${normalized.slice(0, maxLength - 1)}…`;
  const start = Math.max(0, anchor - Math.floor(maxLength / 3));
  const prefix = start > 0 ? "…" : "";
  // The ellipses live inside the limit: the window shrinks by one
  // per ellipsis, so a snippet trimmed on both sides is at most
  // maxLength characters including the ellipses — never 302.
  const provisionalEnd = Math.min(normalized.length, start + maxLength - prefix.length);
  const suffix = provisionalEnd < normalized.length ? "…" : "";
  const end = Math.min(normalized.length, start + maxLength - prefix.length - suffix.length);
  return `${prefix}${normalized.slice(start, end)}${suffix}`;
}

/**
 * Quotable excerpt for a long public-regulation passage (data audit
 * Jan 1, 2027: 4,045 of 9,227 committed passages exceed the 500-char
 * fact bound, so the provider dropped them and natural probes
 * surfaced a quotable candidate only 1 time in 8). Instead of
 * dropping the passage, split the normalized body at subsection /
 * sentence boundaries and keep the contiguous window (<= the fact
 * bound) covering the most query terms. The excerpt is an exact
 * substring of the normalized body — never paraphrased, never
 * reordered — and carries locator integrity: the source locator is
 * suffixed "(excerpt)" and `passageSha256` is recomputed with the
 * importer's formula over the excerpt locator + text, so a claim
 * built on it hashes the exact words quoted, not the parent body.
 * The parent passage id/revision stay on the row: the excerpt is a
 * view of that passage, not a new corpus row, and nothing is
 * republished. Manufacturer/other guidance is excluded — excerpting
 * rights-sensitive text is a separate decision. Returns the row
 * unchanged when already quotable, null when no window matches.
 */
const EXCERPTABLE_AUTHORITY_KINDS: ReadonlySet<DocumentAuthorityKind> = new Set([
  "regulation",
  "amendment",
  "ordinance",
  "agency-guidance",
]);

function excerptSegments(normalized: string): { start: number; end: number }[] {
  // Boundaries: sentence ends and subsection markers ("(a)", "(1)",
  // "(i)") that begin a new regulatory subsection. Segments tile the
  // body exactly, so any contiguous join is an exact substring.
  const cuts = new Set<number>([0, normalized.length]);
  for (const match of normalized.matchAll(/[.;:]\s+(?=[A-Z(])/g)) {
    cuts.add((match.index ?? 0) + match[0].length);
  }
  for (const match of normalized.matchAll(/\s+(?=\([a-z0-9]{1,3}\)\s)/g)) {
    cuts.add((match.index ?? 0) + match[0].length);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const segments: { start: number; end: number }[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    if (sorted[i + 1] > sorted[i]) segments.push({ start: sorted[i], end: sorted[i + 1] });
  }
  return segments;
}

export function excerptPassageForFact(
  row: DocumentPassageRow,
  query: string,
): DocumentPassageRow | null {
  const normalized = row.bodyText.replace(/\s+/g, " ").trim();
  if (normalized.length === 0) return null;
  if (normalized.length <= DOCUMENT_FACT_MAX_BODY_LENGTH) return row;
  if (!EXCERPTABLE_AUTHORITY_KINDS.has(row.authorityKind)) return null;
  const terms = documentQueryTerms(query).filter((term) => term.length >= 3);
  if (terms.length === 0) return null;
  const lower = normalized.toLowerCase();
  const termHit = (start: number, end: number) =>
    terms.filter((term) => lower.slice(start, end).includes(term)).length;

  // Best contiguous segment window within the bound, by distinct
  // query terms covered, then by density (shorter wins ties).
  const segments = excerptSegments(normalized);
  let best: { start: number; end: number; hits: number } | null = null;
  for (let i = 0; i < segments.length; i++) {
    for (let j = i; j < segments.length; j++) {
      const start = segments[i].start;
      const end = segments[j].end;
      if (end - start > DOCUMENT_FACT_MAX_BODY_LENGTH) break;
      const hits = termHit(start, end);
      if (hits === 0) continue;
      if (
        !best ||
        hits > best.hits ||
        (hits === best.hits && end - start < best.end - best.start)
      ) {
        best = { start, end, hits };
      }
    }
  }
  let excerpt: string;
  if (best) {
    excerpt = normalized.slice(best.start, best.end).trim();
  } else {
    // No segment window fits (one subsection longer than the bound):
    // exact word-boundary window around the first query term.
    let anchor = -1;
    for (const term of terms) {
      const index = lower.indexOf(term);
      if (index >= 0 && (anchor < 0 || index < anchor)) anchor = index;
    }
    if (anchor < 0) return null;
    let start = Math.max(0, anchor - Math.floor(DOCUMENT_FACT_MAX_BODY_LENGTH / 3));
    if (start > 0) {
      const space = normalized.indexOf(" ", start);
      if (space >= 0 && space < anchor) start = space + 1;
    }
    let end = Math.min(normalized.length, start + DOCUMENT_FACT_MAX_BODY_LENGTH);
    if (end < normalized.length) {
      const space = normalized.lastIndexOf(" ", end);
      if (space > start) end = space;
    }
    excerpt = normalized.slice(start, end).trim();
  }
  if (excerpt.length === 0 || excerpt.length > DOCUMENT_FACT_MAX_BODY_LENGTH) return null;
  const sourceLocator = `${row.sourceLocator} (excerpt)`;
  return {
    ...row,
    bodyText: excerpt,
    sourceLocator,
    passageSha256: createHash("sha256").update(`${sourceLocator}\n${excerpt}`).digest("hex"),
  };
}

/**
 * Rank for one row against the query terms (§6: exact code sections,
 * table IDs and product keys boost; stable tie-breaker is the passage
 * id). AND semantics: every term must match, or the row is not a
 * candidate — the same as `websearch_to_tsquery` on the live path, so
 * the two paths agree on admission. Short terms (under 3 characters,
 * e.g. "5" or "r") match whole tokens only, so a bare digit or letter
 * never matches every row that merely contains it as a substring.
 * Returns 0 when any term is absent.
 */
export function scoreDocumentPassage(row: DocumentPassageRow, terms: string[]): number {
  if (terms.length === 0) return 0;
  // The haystack is the passage text plus its product keys and trade
  // tags (§6: product keys and cross-trade language are retrieval
  // signals, not just boosts — a query naming a product key or a
  // trade term must find that product's / trade's passages).
  const haystack = `${row.title} ${row.bodyText} ${row.sourceLocator} ${row.canonicalUrl} ${row.productKeys.join(" ")} ${row.tradeTags.join(" ")}`.toLowerCase();
  const tokens = new Set(haystack.split(/[^a-z0-9]+/).filter((token) => token.length > 0));
  let score = 0;
  for (const term of terms) {
    // Short terms match whole tokens only (see above); longer terms
    // match as substrings or on their plural stem, so a database
    // candidate admitted through full-text normalization
    // ("receptacles" ~ "receptacle") is not rejected here.
    const matched =
      term.length < 3
        ? tokens.has(term)
        : haystack.includes(term) ||
          [...tokens].some((token) => stemTerm(token) === stemTerm(term));
    if (!matched) return 0;
    score += 1;
  }
  // Product-key exact match boosts: a query naming a product key
  // ranks that product's passages first. Code-section boosts live in
  // scoreDocumentPassageWithQuery, which sees the raw query whole —
  // a term list ("1926", "451") can never reconstruct "1926.451".
  const productKeys = row.productKeys.map((key) => key.toLowerCase());
  for (const term of terms) {
    if (productKeys.includes(term)) score += 3;
  }
  return score;
}

/** Section-aware scoring: the raw query carries section numbers whole. */
export function scoreDocumentPassageWithQuery(row: DocumentPassageRow, query: string): number {
  const terms = documentQueryTerms(query);
  let score = scoreDocumentPassage(row, terms);
  if (score === 0) return 0;
  const querySections = codeSectionsIn(query);
  if (querySections.length > 0) {
    const rowSections = new Set([...codeSectionsIn(row.title), ...codeSectionsIn(row.sourceLocator)]);
    for (const section of querySections) {
      if (rowSections.has(section)) score += 5;
    }
  }
  return score;
}

function rowMatchesFilters(row: DocumentPassageRow, input: DocumentSearchInput): boolean {
  if (input.trade !== undefined && !row.tradeTags.map((tag) => tag.toLowerCase()).includes(input.trade.toLowerCase())) {
    return false;
  }
  if (input.authorityKind !== undefined && row.authorityKind !== input.authorityKind) return false;
  if (input.jurisdictions !== undefined && input.jurisdictions.length > 0) {
    // Applicable-jurisdiction set (provider path): the row's
    // jurisdiction must be one of the keys that govern the
    // question's location. A federal row ("US") applies everywhere;
    // a municipal row applies only to its own municipality.
    const keys = new Set(input.jurisdictions.map((key) => key.toLowerCase()));
    if (!keys.has(row.jurisdictionKey.toLowerCase())) return false;
  } else if (input.jurisdiction !== undefined && row.jurisdictionKey.toLowerCase() !== input.jurisdiction.toLowerCase()) return false;
  if (input.edition !== undefined && (row.edition ?? "").toLowerCase() !== input.edition.toLowerCase()) return false;
  if (input.product !== undefined && !row.productKeys.map((key) => key.toLowerCase()).includes(input.product.toLowerCase())) {
    return false;
  }
  return true;
}

/** Effective-interval rule (§4): the passage must cover the as-of date. */
function rowCoversAsOf(row: DocumentPassageRow, asOfMs: number): boolean {
  const from = parseDate(row.effectiveFrom);
  const to = parseDate(row.effectiveTo);
  if (from !== null && asOfMs < from) return false;
  if (to !== null && asOfMs > to + MS_PER_DAY - 1) return false;
  return true;
}

interface CursorPayload {
  rank: number;
  passageId: string;
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): CursorPayload | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const rank = (parsed as Record<string, unknown>).rank;
    const passageId = (parsed as Record<string, unknown>).passageId;
    if (typeof rank !== "number" || typeof passageId !== "string") return null;
    return { rank, passageId };
  } catch {
    return null;
  }
}

function toResult(row: DocumentPassageRow, rank: number, terms: string[], now: Date): DocumentSearchResult {
  return {
    passageId: row.passageId,
    documentId: row.documentId,
    revisionId: row.revisionId,
    passageOrdinal: row.passageOrdinal,
    title: row.title,
    publisher: row.publisher,
    canonicalUrl: row.canonicalUrl,
    sourceLocator: row.sourceLocator,
    snippet: snippetForPassage(row.bodyText, terms),
    edition: row.edition,
    authorityKind: row.authorityKind,
    jurisdictionKey: row.jurisdictionKey,
    applicabilityTags: row.applicabilityTags,
    tradeTags: row.tradeTags,
    productKeys: row.productKeys,
    publishedOn: row.publishedOn,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
    freshness: freshnessForPassage(row, now),
    rank,
  };
}

export interface RankedDocumentPassage {
  row: DocumentPassageRow;
  rank: number;
}

/**
 * Collapse identical-text revisions of one passage in one scope
 * (CodeRabbit on PR #1842). A re-check revision carries the same
 * document/passage hashes as its predecessor, but its open
 * `effectiveFrom` (null) covers every as-of date while the
 * predecessor's importer cutoff (`effectiveTo`, the day before the
 * re-check published) still covers earlier dates — so historical
 * search at an earlier `asOf` admitted both copies and the
 * duplicate took a result slot. One copy survives: the bounded
 * predecessor when it was superseded by another copy in the group
 * (it is the revision that covered that date, and it carries the
 * superseded label + pointer), otherwise the current revision,
 * otherwise the most recently checked. Scope (jurisdiction +
 * applicability tags) is part of the key, so concurrent scopes of
 * the same document never collapse into each other, and distinct
 * passages (ordinal/locator) of one document stay distinct.
 */
function collapseIdenticalRevisions(
  admitted: RankedDocumentPassage[]
): RankedDocumentPassage[] {
  const groups = new Map<string, RankedDocumentPassage[]>();
  for (const entry of admitted) {
    const row = entry.row;
    const key =
      row.documentSha256 && row.passageSha256
        ? [
            row.documentId,
            row.documentSha256,
            row.passageSha256,
            String(row.passageOrdinal),
            row.sourceLocator,
            row.jurisdictionKey.toLowerCase(),
            [...row.applicabilityTags].map((tag) => tag.toLowerCase()).sort().join(","),
          ].join("\0")
        : `passage\0${row.passageId}`;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  const keepers = new Set<RankedDocumentPassage>();
  for (const group of groups.values()) {
    if (group.length === 1) {
      keepers.add(group[0]);
      continue;
    }
    const revisionIds = new Set(group.map((entry) => entry.row.revisionId));
    const ranked = [...group].sort((a, b) => {
      const aBoundedPredecessor =
        a.row.publicationState === "superseded" &&
        a.row.effectiveTo !== null &&
        a.row.supersededByRevisionId !== null &&
        revisionIds.has(a.row.supersededByRevisionId);
      const bBoundedPredecessor =
        b.row.publicationState === "superseded" &&
        b.row.effectiveTo !== null &&
        b.row.supersededByRevisionId !== null &&
        revisionIds.has(b.row.supersededByRevisionId);
      if (aBoundedPredecessor !== bBoundedPredecessor) return aBoundedPredecessor ? -1 : 1;
      if (aBoundedPredecessor && bBoundedPredecessor) {
        // Chain of re-checks: the earliest cutoff still covering the
        // as-of date is the revision that applied then.
        const byCutoff = (a.row.effectiveTo ?? "").localeCompare(b.row.effectiveTo ?? "");
        if (byCutoff !== 0) return byCutoff;
      }
      const aCurrent = a.row.publicationState === "current";
      const bCurrent = b.row.publicationState === "current";
      if (aCurrent !== bCurrent) return aCurrent ? -1 : 1;
      const byChecked = (b.row.sourceCheckedAt ?? "").localeCompare(a.row.sourceCheckedAt ?? "");
      if (byChecked !== 0) return byChecked;
      if (a.rank !== b.rank) return b.rank - a.rank;
      return a.row.passageId < b.row.passageId ? -1 : 1;
    });
    keepers.add(ranked[0]);
  }
  return admitted.filter((entry) => keepers.has(entry));
}

/**
 * Admission + ranking, shared by both paths. Admission order:
 * approved only, then lifecycle (superseded only on explicit
 * research intent; withdrawn never), then the effective interval,
 * then the explicit filters, then the query match (AND semantics,
 * matching `websearch_to_tsquery` on the live path). Identical-text
 * revisions of one passage in one scope collapse to one copy (see
 * `collapseIdenticalRevisions`). Results sort by rank desc, passage
 * id asc (stable tie-breaker).
 */
export function admitAndRankDocumentPassages(
  rows: readonly DocumentPassageRow[],
  input: DocumentSearchInput,
  now: Date = new Date()
): RankedDocumentPassage[] {
  const asOfMs = parseDate(input.asOf) ?? Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  const admitted: RankedDocumentPassage[] = [];
  for (const row of rows) {
    if (row.reviewState !== "approved") continue;
    if (row.publicationState === "withdrawn") continue;
    if (row.publicationState === "superseded" && !input.includeHistorical) continue;
    if (!rowCoversAsOf(row, asOfMs)) continue;
    if (!rowMatchesFilters(row, input)) continue;
    const rank = scoreDocumentPassageWithQuery(row, input.query);
    if (rank === 0) continue;
    admitted.push({ row, rank });
  }
  admitted.sort((a, b) => b.rank - a.rank || (a.row.passageId < b.row.passageId ? -1 : 1));
  return collapseIdenticalRevisions(admitted);
}

/**
 * Pure document search over in-memory rows. Historical results
 * require `includeHistorical`. A row missing any query term is not
 * a candidate (AND semantics, matching `websearch_to_tsquery` on
 * the live path).
 */
export function searchDocumentPassages(
  rows: readonly DocumentPassageRow[],
  input: DocumentSearchInput,
  now: Date = new Date()
): DocumentSearchPage {
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const terms = documentQueryTerms(input.query);
  const admitted = admitAndRankDocumentPassages(rows, input, now);
  const cursor = input.cursor ? decodeCursor(input.cursor) : null;
  let start = 0;
  if (cursor) {
    const index = admitted.findIndex(
      (entry) =>
        entry.rank < cursor.rank ||
        (entry.rank === cursor.rank && entry.row.passageId > cursor.passageId)
    );
    start = index < 0 ? admitted.length : index;
  }
  const page = admitted.slice(start, start + limit);
  const last = page[page.length - 1];
  const hasMore = start + page.length < admitted.length;
  return {
    results: page.map((entry) => toResult(entry.row, entry.rank, terms, now)),
    nextCursor: hasMore && last ? encodeCursor({ rank: last.rank, passageId: last.row.passageId }) : null,
    totalAdmitted: admitted.length,
  };
}

interface DocumentPassageDbRow {
  passage_id: string;
  document_id: string;
  revision_id: string;
  passage_ordinal: number;
  collection_key: string;
  publisher_source_key: string;
  publisher: string;
  canonical_url: string;
  title: string;
  authority_kind: string;
  language: string;
  trade_tags: string[];
  product_keys: string[];
  jurisdiction_key: string;
  applicability_tags: string[];
  edition: string | null;
  published_on: Date | null;
  effective_from: Date | null;
  effective_to: Date | null;
  superseded_by_revision_id: string | null;
  document_sha256: string;
  passage_sha256: string;
  source_locator: string;
  body_text: string;
  manifest_sha256: string;
  import_batch_id: string;
  review_state: string;
  publication_state: string;
  source_checked_at: Date | null;
  approved_at: Date | null;
  approval_ref: string | null;
  ingested_at: Date;
}

function toIsoDate(value: Date | null): string | null {
  return value === null ? null : value.toISOString().slice(0, 10);
}

function toIsoTimestamp(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function fromDbRow(row: DocumentPassageDbRow): DocumentPassageRow {
  return {
    passageId: row.passage_id,
    documentId: row.document_id,
    revisionId: row.revision_id,
    passageOrdinal: row.passage_ordinal,
    collectionKey: row.collection_key,
    publisherSourceKey: row.publisher_source_key,
    publisher: row.publisher,
    canonicalUrl: row.canonical_url,
    title: row.title,
    authorityKind: row.authority_kind as DocumentAuthorityKind,
    language: row.language,
    tradeTags: row.trade_tags ?? [],
    productKeys: row.product_keys ?? [],
    jurisdictionKey: row.jurisdiction_key,
    applicabilityTags: row.applicability_tags ?? [],
    edition: row.edition,
    publishedOn: toIsoDate(row.published_on),
    effectiveFrom: toIsoDate(row.effective_from),
    effectiveTo: toIsoDate(row.effective_to),
    supersededByRevisionId: row.superseded_by_revision_id,
    documentSha256: row.document_sha256,
    passageSha256: row.passage_sha256,
    sourceLocator: row.source_locator,
    bodyText: row.body_text,
    manifestSha256: row.manifest_sha256,
    importBatchId: row.import_batch_id,
    reviewState: row.review_state as DocumentReviewState,
    publicationState: row.publication_state as DocumentPublicationState,
    sourceCheckedAt: toIsoTimestamp(row.source_checked_at),
    approvedAt: toIsoTimestamp(row.approved_at),
    approvalRef: row.approval_ref,
    ingestedAt: row.ingested_at.toISOString(),
  };
}

/**
 * Live Postgres path, full rows (in-process only — provider, claim
 * builder). Same candidate fetch and admission as `searchDocuments`,
 * but the rows keep their full `bodyText`: the model needs the rule
 * text to quote it, and the claim builder needs the quotable phrase.
 * Never exposed through the API, which returns snippets.
 */
export async function searchDocumentRows(
  input: DocumentSearchInput,
  now: Date = new Date(),
  client: typeof prisma = prisma
): Promise<DocumentPassageRow[]> {
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const candidates = await fetchDocumentCandidates(input, now, client);
  return admitAndRankDocumentPassages(candidates, input, now)
    .slice(0, limit)
    .map((entry) => entry.row);
}

async function fetchDocumentCandidates(
  input: DocumentSearchInput,
  now: Date,
  client: typeof prisma
): Promise<DocumentPassageRow[]> {
  const asOf = input.asOf ?? now.toISOString().slice(0, 10);
  const tsquery = Prisma.sql`websearch_to_tsquery('english', ${input.query})`;
  // Candidate selection must match the pure scorer's term rules, or
  // the two paths return different results for the same query. One
  // searchable vector is built from both field groups before the
  // tsquery is applied: `search_vector` indexes title and body text
  // only, so an OR of a text arm and a metadata arm rejected any
  // query whose terms split across the groups ("fiberglass batt
  // climate zone" — product key + title), while the pure scorer's
  // combined haystack admits it. The combined vector reproduces
  // `search_vector` (title + body) plus the product-key / trade-tag
  // metadata and the source locator, under the same english
  // stemming. It is computed per row, like the old metadata arm —
  // the GIN index on `search_vector` does not cover it. A section
  // number that appears only in the locator ("210.52(A)(1)") must
  // still reach the candidate set, as the pure scorer admits it.
  //
  // Admission filters go in the WHERE before LIMIT, or excluded rows
  // crowd out eligible ones: 200 superseded matches above a current
  // match would fetch only superseded rows and return an empty page.
  // The pure `admitAndRankDocumentPassages` re-checks every filter
  // in-process as defense in depth; this WHERE only decides which
  // rows reach it.
  const searchableVector = Prisma.sql`to_tsvector('english', coalesce(title, '') || ' ' || coalesce(body_text, '') || ' ' || coalesce(source_locator, '') || ' ' || coalesce(array_to_string(product_keys, ' '), '') || ' ' || coalesce(array_to_string(trade_tags, ' '), ''))`;
  const conditions: Prisma.Sql[] = [
    Prisma.sql`(${searchableVector} @@ ${tsquery})`,
    Prisma.sql`review_state = 'approved'`,
    Prisma.sql`publication_state IN ('current', 'superseded')`,
    Prisma.sql`(effective_from IS NULL OR effective_from <= ${asOf}::date)`,
    Prisma.sql`(effective_to IS NULL OR effective_to >= ${asOf}::date)`,
  ];
  if (!input.includeHistorical) {
    conditions.push(Prisma.sql`publication_state = 'current'`);
  }
  if (input.trade !== undefined) {
    conditions.push(
      Prisma.sql`EXISTS (SELECT 1 FROM unnest(trade_tags) AS t WHERE lower(t) = lower(${input.trade}))`
    );
  }
  if (input.authorityKind !== undefined) {
    conditions.push(Prisma.sql`authority_kind = ${input.authorityKind}`);
  }
  if (input.jurisdictions !== undefined && input.jurisdictions.length > 0) {
    const keys = input.jurisdictions.map((key) => key.toLowerCase());
    conditions.push(
      Prisma.sql`lower(jurisdiction_key) = ANY(ARRAY[${Prisma.join(keys.map((key) => Prisma.sql`${key}`))}]::text[])`
    );
  } else if (input.jurisdiction !== undefined) {
    conditions.push(Prisma.sql`lower(jurisdiction_key) = lower(${input.jurisdiction})`);
  }
  if (input.edition !== undefined) {
    conditions.push(Prisma.sql`lower(coalesce(edition, '')) = lower(${input.edition})`);
  }
  if (input.product !== undefined) {
    conditions.push(
      Prisma.sql`EXISTS (SELECT 1 FROM unnest(product_keys) AS k WHERE lower(k) = lower(${input.product}))`
    );
  }
  const statementTimeoutMs =
    input.statementTimeoutMs !== undefined &&
    Number.isFinite(input.statementTimeoutMs) &&
    input.statementTimeoutMs > 0
      ? Math.floor(input.statementTimeoutMs)
      : undefined;
  const query = Prisma.sql`
    SELECT passage_id, document_id, revision_id, passage_ordinal,
      collection_key, publisher_source_key, publisher, canonical_url,
      title, authority_kind, language, trade_tags, product_keys,
      jurisdiction_key, applicability_tags, edition, published_on,
      effective_from, effective_to, superseded_by_revision_id,
      document_sha256, passage_sha256, source_locator, body_text,
      manifest_sha256, import_batch_id, review_state,
      publication_state, source_checked_at, approved_at, approval_ref,
      ingested_at
    FROM public.knowledge_document_passage
    WHERE ${Prisma.join(conditions, " AND ")}
    ORDER BY ts_rank(${searchableVector}, ${tsquery}) DESC,
      passage_id ASC
    LIMIT ${LIVE_CANDIDATE_LIMIT}
  `;
  const rows = await runCandidateQuery(client, query, statementTimeoutMs);
  return rows.map(fromDbRow);
}

/**
 * Runs the candidate query, bounding it with a statement timeout
 * when the caller supplies one (AIE-011, CodeRabbit round on PR
 * #1280). The provider's wait is abandoned at its own deadline, but
 * without a database-side bound the query keeps running on the
 * interactive transaction that wraps context assembly — Prisma sends
 * all queries in that transaction over one connection, one at a
 * time, so the commit that follows the callback waits for the
 * lookup and the turn stays blocked past its deadline.
 *
 * A bare `SET LOCAL statement_timeout` is not enough: when the
 * query is cancelled, Postgres aborts the enclosing transaction,
 * and the kernel's commit would then fail too. The savepoint
 * confines the abort: on error the lookup rolls back to the
 * savepoint (which also undoes the `SET LOCAL`), the caller sees
 * the rejection and degrades to "documents omitted", and the
 * enclosing transaction continues. On success the timeout is reset
 * to 0 (disabled) before the savepoint is released, so no later
 * query in the transaction inherits the bound. Without a timeout
 * the query runs exactly as before — no savepoint, no behavior
 * change for the API path.
 */
async function runCandidateQuery(
  client: typeof prisma,
  query: Prisma.Sql,
  statementTimeoutMs: number | undefined,
): Promise<DocumentPassageDbRow[]> {
  if (statementTimeoutMs === undefined) {
    return client.$queryRaw<DocumentPassageDbRow[]>(query);
  }
  await client.$executeRaw(Prisma.sql`SAVEPOINT aie011_doc_search`);
  try {
    await client.$queryRaw(
      Prisma.sql`SELECT set_config('statement_timeout', ${`${statementTimeoutMs}ms`}, true)`,
    );
    const rows = await client.$queryRaw<DocumentPassageDbRow[]>(query);
    await client.$queryRaw(Prisma.sql`SELECT set_config('statement_timeout', '0', true)`);
    await client.$executeRaw(Prisma.sql`RELEASE SAVEPOINT aie011_doc_search`);
    return rows;
  } catch (error) {
    await client.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT aie011_doc_search`).catch(() => undefined);
    await client.$executeRaw(Prisma.sql`RELEASE SAVEPOINT aie011_doc_search`).catch(() => undefined);
    throw error;
  }
}

/**
 * Live Postgres path. Parameterized full-text search fetches a bounded
 * candidate set; the pure function then applies admission, freshness,
 * snippet, and pagination, so the two paths agree on what is admitted
 * and how it is labelled. The request-scoped database session applies
 * the runtime RLS policy (approved + published current/superseded
 * only); the service re-checks admission in-process as defense in
 * depth, so a policy gap can never leak a withdrawn or unapproved row
 * through this service.
 */
export async function searchDocuments(
  input: DocumentSearchInput,
  now: Date = new Date(),
  client: typeof prisma = prisma
): Promise<DocumentSearchPage> {
  const candidates = await fetchDocumentCandidates(input, now, client);
  return searchDocumentPassages(candidates, input, now);
}

/** Citation detail: one passage by id, or null when invisible. */
export async function getDocumentPassageById(
  passageId: string,
  client: typeof prisma = prisma
): Promise<DocumentPassageRow | null> {
  const rows = await client.$queryRaw<DocumentPassageDbRow[]>(Prisma.sql`
    SELECT passage_id, document_id, revision_id, passage_ordinal,
      collection_key, publisher_source_key, publisher, canonical_url,
      title, authority_kind, language, trade_tags, product_keys,
      jurisdiction_key, applicability_tags, edition, published_on,
      effective_from, effective_to, superseded_by_revision_id,
      document_sha256, passage_sha256, source_locator, body_text,
      manifest_sha256, import_batch_id, review_state,
      publication_state, source_checked_at, approved_at, approval_ref,
      ingested_at
    FROM public.knowledge_document_passage
    WHERE passage_id = ${passageId}::uuid
  `);
  const row = rows[0];
  return row ? fromDbRow(row) : null;
}

/**
 * Full rows for admitted passage ids, in-process only (claim builder,
 * provider). Never exposed through the API, which returns snippets.
 * Rows invisible under RLS (withdrawn, unapproved) come back absent.
 */
export async function getDocumentPassagesByIds(
  passageIds: string[],
  client: typeof prisma = prisma
): Promise<DocumentPassageRow[]> {
  if (passageIds.length === 0) return [];
  const rows = await client.$queryRaw<DocumentPassageDbRow[]>(Prisma.sql`
    SELECT passage_id, document_id, revision_id, passage_ordinal,
      collection_key, publisher_source_key, publisher, canonical_url,
      title, authority_kind, language, trade_tags, product_keys,
      jurisdiction_key, applicability_tags, edition, published_on,
      effective_from, effective_to, superseded_by_revision_id,
      document_sha256, passage_sha256, source_locator, body_text,
      manifest_sha256, import_batch_id, review_state,
      publication_state, source_checked_at, approved_at, approval_ref,
      ingested_at
    FROM public.knowledge_document_passage
    WHERE passage_id = ANY(${passageIds}::uuid[])
  `);
  return rows.map(fromDbRow);
}
