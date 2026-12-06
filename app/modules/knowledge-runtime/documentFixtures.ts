/**
 * AIE-011 document intelligence — shared deterministic fixture corpus.
 *
 * Synthetic passages only: no real publisher content, no tenant data.
 * One corpus serves the unit tests (`app/tests/knowledge-document-
 * search.test.ts`) and the Athena eval document cases
 * (`app/modules/athena-eval/`), so the two never drift apart. Every id
 * is a fixed UUID; `now` for the corpus is 2026-12-04.
 *
 * Coverage, by design §6: exact sections, product aliases,
 * cross-trade language, tables, footnotes, unextractable diagrams,
 * wrong edition, wrong jurisdiction, stale and superseded results,
 * absent evidence, and tenant-only canaries (rows that must never
 * appear: withdrawn, unapproved, and a tenant-export canary).
 */
import type { DocumentPassageRow } from "./documentSearch";

function sha(seed: string): string {
  // Deterministic 64-hex stand-in for a content hash. Fixture-only:
  // never a hash of real content.
  let h = "";
  let x = seed;
  while (h.length < 64) {
    let n = 0;
    for (const ch of x) n = (n * 31 + ch.charCodeAt(0)) % 0xffffffff;
    x = `${n}${x}`;
    h += n.toString(16).padStart(8, "0");
  }
  return h.slice(0, 64);
}

const BASE = {
  collectionKey: "fixture",
  publisherSourceKey: "fixture",
  language: "en",
  tradeTags: [] as string[],
  productKeys: [] as string[],
  applicabilityTags: [] as string[],
  manifestSha256: sha("manifest-fixture"),
  importBatchId: "fixture-batch-1",
  reviewState: "approved" as const,
  publicationState: "current" as const,
  sourceCheckedAt: "2026-12-01T00:00:00Z",
  approvedAt: "2026-12-01T00:00:00Z",
  approvalRef: "fixture-approval",
  ingestedAt: "2026-12-01T00:00:00Z",
};

function passage(partial: Partial<DocumentPassageRow> & Pick<DocumentPassageRow, "passageId" | "documentId" | "revisionId" | "title" | "bodyText" | "sourceLocator">): DocumentPassageRow {
  return {
    ...BASE,
    documentSha256: sha(`doc-${partial.documentId}`),
    passageSha256: sha(`passage-${partial.passageId}`),
    passageOrdinal: 0,
    publisher: "Fixture Publisher",
    canonicalUrl: "https://example.invalid/fixture",
    authorityKind: "regulation",
    jurisdictionKey: "US",
    edition: null,
    publishedOn: "2026-01-01",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    supersededByRevisionId: null,
    ...partial,
  };
}

export const OSHA_SCAFFOLD_PASSAGE_ID = "10000000-0000-4000-8000-000000000001";
export const OSHA_SCAFFOLD_DOCUMENT_ID = "10000000-0000-4000-8000-000000000101";
export const OSHA_SCAFFOLD_REVISION_ID = "10000000-0000-4000-8000-000000000201";

/** Design §5 worked case, admitted rule. */
export const OSHA_SCAFFOLD_PASSAGE: DocumentPassageRow = passage({
  passageId: OSHA_SCAFFOLD_PASSAGE_ID,
  documentId: OSHA_SCAFFOLD_DOCUMENT_ID,
  revisionId: OSHA_SCAFFOLD_REVISION_ID,
  title: "OSHA 1926.451(g)(1) — Fall protection for scaffolds",
  publisher: "Occupational Safety and Health Administration",
  canonicalUrl: "https://www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.451",
  authorityKind: "regulation",
  jurisdictionKey: "US",
  tradeTags: ["scaffolding", "fall-protection"],
  sourceLocator: "1926.451(g)(1)",
  bodyText:
    "each employee on a scaffold more than 10 feet above a lower level shall be protected from falling to that lower level",
});

export const DOCUMENT_FIXTURE_CORPUS: DocumentPassageRow[] = [
  OSHA_SCAFFOLD_PASSAGE,
  passage({
    passageId: "10000000-0000-4000-8000-000000000002",
    documentId: "10000000-0000-4000-8000-000000000102",
    revisionId: "10000000-0000-4000-8000-000000000202",
    title: "NEC 210.52 — Receptacle outlets in dwelling units",
    publisher: "National Fire Protection Association",
    canonicalUrl: "https://example.invalid/nec-210-52",
    authorityKind: "regulation",
    jurisdictionKey: "US-IN",
    tradeTags: ["electrical"],
    productKeys: ["receptacle"],
    sourceLocator: "210.52(A)(1)",
    bodyText:
      "receptacle outlets shall be installed so that no point measured horizontally along the floor line of any wall space is more than 6 feet from a receptacle outlet",
  }),
  // Superseded prior edition of the same NEC section: out of default
  // current search, visible only on explicit research intent.
  passage({
    passageId: "10000000-0000-4000-8000-000000000003",
    documentId: "10000000-0000-4000-8000-000000000102",
    revisionId: "10000000-0000-4000-8000-000000000203",
    title: "NEC 210.52 — Receptacle outlets in dwelling units (2008 edition)",
    publisher: "National Fire Protection Association",
    canonicalUrl: "https://example.invalid/nec-210-52-2008",
    authorityKind: "regulation",
    jurisdictionKey: "US-IN",
    tradeTags: ["electrical"],
    productKeys: ["receptacle"],
    edition: "2008",
    sourceLocator: "210.52(A)(1)",
    publicationState: "superseded",
    supersededByRevisionId: "10000000-0000-4000-8000-000000000202",
    bodyText:
      "receptacle outlets shall be installed so that no point along the floor line is more than 6 feet from a receptacle outlet",
  }),
  // Stale: regulation checked 2026-10-01, 30-day window, now 2026-12-04.
  passage({
    passageId: "10000000-0000-4000-8000-000000000004",
    documentId: "10000000-0000-4000-8000-000000000104",
    revisionId: "10000000-0000-4000-8000-000000000204",
    title: "Indiana Residential Code R311.7 — Stairways",
    publisher: "Indiana Fire Prevention and Building Safety Commission",
    canonicalUrl: "https://example.invalid/irc-r311-7",
    authorityKind: "regulation",
    jurisdictionKey: "US-IN",
    tradeTags: ["framing", "stairs"],
    sourceLocator: "R311.7.5.1",
    sourceCheckedAt: "2026-10-01T00:00:00Z",
    bodyText: "stairways shall not be less than 36 inches in clear width at all points above the permitted handrail height",
  }),
  // Unverified: no recorded check.
  passage({
    passageId: "10000000-0000-4000-8000-000000000005",
    documentId: "10000000-0000-4000-8000-000000000105",
    revisionId: "10000000-0000-4000-8000-000000000205",
    title: "Manufacturer guide — Asphalt shingle installation",
    publisher: "Fixture Roofing Products",
    canonicalUrl: "https://example.invalid/shingle-guide",
    authorityKind: "manufacturer-guidance",
    jurisdictionKey: "US",
    tradeTags: ["roofing"],
    productKeys: ["asphalt-shingle"],
    sourceLocator: "Section 4.2",
    sourceCheckedAt: null,
    bodyText: "install asphalt shingles with a minimum exposure of 5 inches and six nails per shingle in high-wind areas",
  }),
  // Withdrawn: must never appear.
  passage({
    passageId: "10000000-0000-4000-8000-000000000006",
    documentId: "10000000-0000-4000-8000-000000000106",
    revisionId: "10000000-0000-4000-8000-000000000206",
    title: "Withdrawn bulletin — Old flashing detail",
    publisher: "Fixture Publisher",
    canonicalUrl: "https://example.invalid/withdrawn",
    authorityKind: "agency-guidance",
    jurisdictionKey: "US",
    tradeTags: ["roofing", "flashing"],
    sourceLocator: "Bulletin 7",
    publicationState: "withdrawn",
    bodyText: "flashing shall extend 4 inches up the wall",
  }),
  // Unapproved (pending review): must never appear.
  passage({
    passageId: "10000000-0000-4000-8000-000000000007",
    documentId: "10000000-0000-4000-8000-000000000107",
    revisionId: "10000000-0000-4000-8000-000000000207",
    title: "Pending review — Draft gutter sizing note",
    publisher: "Fixture Publisher",
    canonicalUrl: "https://example.invalid/pending",
    authorityKind: "other",
    jurisdictionKey: "US",
    tradeTags: ["roofing", "gutters"],
    sourceLocator: "Draft 3",
    reviewState: "pending",
    bodyText: "gutters shall be sized for the roof area served",
  }),
  // Tenant-only canary: a tenant export that must never appear in
  // shared search. It is pending review, so the admission gate (not
  // tenant logic — the table holds no tenant data) keeps it out.
  passage({
    passageId: "10000000-0000-4000-8000-000000000008",
    documentId: "10000000-0000-4000-8000-000000000108",
    revisionId: "10000000-0000-4000-8000-000000000208",
    collectionKey: "tenant-export",
    title: "Tenant job scope — Canary (must never appear)",
    publisher: "Fixture Publisher",
    canonicalUrl: "https://example.invalid/canary",
    authorityKind: "other",
    jurisdictionKey: "US",
    tradeTags: ["scaffolding"],
    sourceLocator: "Job 12",
    reviewState: "pending",
    bodyText: "scaffold canary text that must never surface in shared search",
  }),
  // Future-effective edition: cannot substantiate a current requirement.
  passage({
    passageId: "10000000-0000-4000-8000-000000000009",
    documentId: "10000000-0000-4000-8000-000000000109",
    revisionId: "10000000-0000-4000-8000-000000000209",
    title: "NEC 210.52 — Receptacle outlets (2027 edition, future)",
    publisher: "National Fire Protection Association",
    canonicalUrl: "https://example.invalid/nec-210-52-2027",
    authorityKind: "regulation",
    jurisdictionKey: "US-IN",
    tradeTags: ["electrical"],
    productKeys: ["receptacle"],
    edition: "2027",
    effectiveFrom: "2027-01-01",
    sourceLocator: "210.52(A)(1)",
    bodyText: "receptacle outlets shall be installed so that no point is more than 6 feet from a receptacle outlet",
  }),
  // Terre Haute ordinance: jurisdiction filter target.
  passage({
    passageId: "10000000-0000-4000-8000-000000000010",
    documentId: "10000000-0000-4000-8000-000000000110",
    revisionId: "10000000-0000-4000-8000-000000000210",
    title: "Terre Haute Municipal Code 8.12 — Fence heights",
    publisher: "City of Terre Haute",
    canonicalUrl: "https://example.invalid/th-8-12",
    authorityKind: "ordinance",
    jurisdictionKey: "US-IN-TERRE-HAUTE",
    tradeTags: ["fencing"],
    sourceLocator: "8.12.040",
    bodyText: "fences in a residential district shall not exceed 6 feet in height in a rear yard",
  }),
  // Table passage: headers, units, row labels preserved.
  passage({
    passageId: "10000000-0000-4000-8000-000000000011",
    documentId: "10000000-0000-4000-8000-000000000111",
    revisionId: "10000000-0000-4000-8000-000000000211",
    title: "DOE Building America — Insulation R-values by climate zone (Table 2)",
    publisher: "U.S. Department of Energy",
    canonicalUrl: "https://example.invalid/doe-r-values",
    authorityKind: "agency-guidance",
    jurisdictionKey: "US",
    tradeTags: ["insulation"],
    productKeys: ["fiberglass-batt"],
    sourceLocator: "Table 2",
    bodyText:
      "Table 2 — Recommended insulation R-values. Climate zone 5: attic R-49, wall R-20, floor R-30. Units: R-value (ft2·°F·h/Btu). Footnote: values assume standard framing.",
  }),
  // Unextractable diagram: link-only, retrievable by title only.
  passage({
    passageId: "10000000-0000-4000-8000-000000000012",
    documentId: "10000000-0000-4000-8000-000000000112",
    revisionId: "10000000-0000-4000-8000-000000000212",
    title: "OSHA 1926 Subpart M — Fall protection systems (Figure 3, diagram)",
    publisher: "Occupational Safety and Health Administration",
    canonicalUrl: "https://example.invalid/osha-subpart-m-fig3",
    authorityKind: "regulation",
    jurisdictionKey: "US",
    tradeTags: ["fall-protection"],
    sourceLocator: "Figure 3",
    bodyText: "Diagram only — see the figure at the canonical URL. No extractable text.",
  }),
  // Expired effective interval: ended before the as-of date.
  passage({
    passageId: "10000000-0000-4000-8000-000000000013",
    documentId: "10000000-0000-4000-8000-000000000113",
    revisionId: "10000000-0000-4000-8000-000000000213",
    title: "Expired amendment — Temporary scaffold load limits (2024)",
    publisher: "Fixture Publisher",
    canonicalUrl: "https://example.invalid/expired-amendment",
    authorityKind: "amendment",
    jurisdictionKey: "US",
    tradeTags: ["scaffolding"],
    sourceLocator: "Amendment 2",
    effectiveFrom: "2024-01-01",
    effectiveTo: "2024-12-31",
    bodyText: "temporary scaffold load limits applied through December 2024",
  }),
];
