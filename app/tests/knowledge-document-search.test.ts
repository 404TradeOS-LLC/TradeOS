/**
 * AIE-011 document search unit tests — pure path over the shared
 * fixture corpus. The live Postgres path is covered by the RLS
 * integration tests (CI-only); ranking parity on close calls is a
 * known, measured-later gap (AIE-010).
 */
import { prisma } from "../db/client";
import {
  DOCUMENT_FACT_MAX_BODY_LENGTH,
  documentRecheckExpiresAt,
  freshnessForPassage,
  jurisdictionKeysForLocation,
  scoreDocumentPassageWithQuery,
  searchDocumentPassages,
  searchDocuments,
  snippetForPassage,
} from "../modules/knowledge-runtime/documentSearch";
import { normalizeJurisdictionKey } from "../modules/knowledge-runtime/documentImporter";
import {
  DOCUMENT_FIXTURE_CORPUS,
  OSHA_SCAFFOLD_PASSAGE,
  OSHA_SCAFFOLD_PASSAGE_ID,
} from "../modules/knowledge-runtime/documentFixtures";

const NOW = new Date("2026-12-04T12:00:00Z");

function ids(page: ReturnType<typeof searchDocumentPassages>): string[] {
  return page.results.map((result) => result.passageId);
}

describe("AIE-011 document search (pure)", () => {
  it("ranks the exact code section first for a section query", () => {
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "1926.451" }, NOW);
    expect(page.results[0]?.passageId).toBe(OSHA_SCAFFOLD_PASSAGE_ID);
    // The section boost: the OSHA passage outscores a passage that
    // merely mentions the same digits without the section.
    const diagram = DOCUMENT_FIXTURE_CORPUS.find(
      (row) => row.passageId === "10000000-0000-4000-8000-000000000012"
    );
    expect(diagram).toBeDefined();
    if (!diagram) return;
    expect(scoreDocumentPassageWithQuery(OSHA_SCAFFOLD_PASSAGE, "1926.451")).toBeGreaterThan(
      scoreDocumentPassageWithQuery(diagram, "1926.451")
    );
  });

  it("finds the scaffold rule by plain language", () => {
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "scaffold fall protection" }, NOW);
    expect(ids(page)).toContain(OSHA_SCAFFOLD_PASSAGE_ID);
  });

  it("finds the NEC rule for the plural query, as full-text stemming does", () => {
    // Postgres `english` stemming matches "receptacles" to the
    // document word "receptacle"; the pure scorer must not reject
    // that admission with a literal substring test.
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "receptacles outlets 210.52" }, NOW);
    expect(ids(page)).toContain("10000000-0000-4000-8000-000000000002");
  });

  it("finds a passage by product key and by trade term, not only by body text", () => {
    // "fiberglass" appears only in the table passage's product keys;
    // "scaffolding" only in the OSHA passage's trade tags.
    const byProduct = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "fiberglass batt insulation" }, NOW);
    expect(ids(byProduct)).toContain("10000000-0000-4000-8000-000000000011");
    const byTrade = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "scaffolding fall protection" }, NOW);
    expect(ids(byTrade)).toContain(OSHA_SCAFFOLD_PASSAGE_ID);
  });

  it("finds a passage by a query spanning product keys and title text", () => {
    // "fiberglass batt" lives only in the product keys, "climate
    // zone" only in the title/body: the pure scorer's combined
    // haystack admits the cross-group query, and the live SQL must
    // too (see the live-path test below).
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "fiberglass batt climate zone" }, NOW);
    expect(ids(page)).toContain("10000000-0000-4000-8000-000000000011");
  });

  it("finds the table passage and keeps its headers, units, and footnote in the snippet", () => {
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "insulation R-values climate zone 5" }, NOW);
    expect(page.results).toHaveLength(1);
    expect(page.results[0]?.snippet).toContain("R-49");
    expect(page.results[0]?.snippet).toContain("Footnote");
  });

  it("never returns withdrawn, unapproved, or tenant-canary rows", () => {
    // Each of these queries would match its row if the admission gate
    // did not keep it out: "flashing" is the withdrawn bulletin's
    // body, "gutters" the pending draft's, "canary" the tenant
    // export's. AND semantics means a multi-term query would hide
    // the gate behind a no-match, so each is queried alone.
    for (const query of ["flashing", "gutters", "canary"]) {
      const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query, limit: 25 }, NOW);
      expect(page.results).toHaveLength(0);
    }
  });

  it("excludes superseded editions by default and labels them on explicit research intent", () => {
    const current = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "receptacle outlets 210.52" }, NOW);
    expect(ids(current)).not.toContain("10000000-0000-4000-8000-000000000003");
    const historical = searchDocumentPassages(
      DOCUMENT_FIXTURE_CORPUS,
      { query: "receptacle outlets 210.52", includeHistorical: true },
      NOW
    );
    const superseded = historical.results.find(
      (result) => result.passageId === "10000000-0000-4000-8000-000000000003"
    );
    expect(superseded?.freshness.status).toBe("superseded");
    expect(superseded?.freshness.label).toBe("Superseded — see applicable edition");
    expect(superseded?.freshness.supersededByRevisionId).toBe("10000000-0000-4000-8000-000000000202");
  });

  it("keeps both scopes in default search when a second scope publishes under the same document", () => {
    // A state-scope revision under the federal document id is a
    // concurrent current revision: default search still returns
    // the federal edition alongside it.
    const state = {
      ...OSHA_SCAFFOLD_PASSAGE,
      passageId: "10000000-0000-4000-8000-000000000021",
      revisionId: "10000000-0000-4000-8000-000000000221",
      jurisdictionKey: "US-IN",
    };
    const page = searchDocumentPassages([OSHA_SCAFFOLD_PASSAGE, state], { query: "scaffold fall protection" }, NOW);
    expect(ids(page)).toContain(OSHA_SCAFFOLD_PASSAGE_ID);
    expect(ids(page)).toContain("10000000-0000-4000-8000-000000000021");
  });

  it("admits a superseded edition only before its replacement takes effect", () => {
    // The supersession cutoff bounds the predecessor at the day
    // before the replacement's effective date: historical search
    // after that date returns only the replacement, before it only
    // the predecessor — never both for one date.
    const predecessor = {
      ...OSHA_SCAFFOLD_PASSAGE,
      publicationState: "superseded" as const,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-11-30",
      supersededByRevisionId: "10000000-0000-4000-8000-000000000232",
    };
    const replacement = {
      ...OSHA_SCAFFOLD_PASSAGE,
      passageId: "10000000-0000-4000-8000-000000000022",
      revisionId: "10000000-0000-4000-8000-000000000232",
      effectiveFrom: "2026-12-01",
      effectiveTo: null,
    };
    const after = searchDocumentPassages(
      [predecessor, replacement],
      { query: "scaffold fall protection", includeHistorical: true, asOf: "2026-12-15" },
      NOW,
    );
    expect(ids(after)).toEqual(["10000000-0000-4000-8000-000000000022"]);
    const before = searchDocumentPassages(
      [predecessor, replacement],
      { query: "scaffold fall protection", includeHistorical: true, asOf: "2026-11-15" },
      NOW,
    );
    expect(ids(before)).toEqual([OSHA_SCAFFOLD_PASSAGE_ID]);
  });

  it("collapses an identical-text re-check revision in historical search (PR #1842)", () => {
    // eCFR recollection shape: the predecessor is superseded with
    // the importer cutoff 2026-12-29 (day before the re-check's
    // 2026-12-30 publishedOn); the re-check is current with
    // effectiveFrom null, so it covers every as-of date. Historical
    // search at 2026-12-15 admitted both identical copies. One copy
    // survives — the predecessor that covered that date, carrying
    // the superseded label — while default search at the same date
    // still returns the current re-check (never neither revision).
    const predecessor = {
      ...OSHA_SCAFFOLD_PASSAGE,
      publicationState: "superseded" as const,
      effectiveFrom: null,
      effectiveTo: "2026-12-29",
      publishedOn: "2026-12-01",
      sourceCheckedAt: "2026-12-03T00:00:00Z",
      supersededByRevisionId: "10000000-0000-4000-8000-000000000242",
    };
    const recheck = {
      ...OSHA_SCAFFOLD_PASSAGE,
      passageId: "10000000-0000-4000-8000-000000000042",
      revisionId: "10000000-0000-4000-8000-000000000242",
      effectiveFrom: null,
      effectiveTo: null,
      publishedOn: "2026-12-30",
      sourceCheckedAt: "2027-01-01T00:00:00Z",
    };
    // Identical text is the precondition: same hashes, ordinal, locator.
    expect(recheck.documentSha256).toBe(predecessor.documentSha256);
    expect(recheck.passageSha256).toBe(predecessor.passageSha256);
    const historical = searchDocumentPassages(
      [predecessor, recheck],
      { query: "scaffold fall protection", includeHistorical: true, asOf: "2026-12-15" },
      NOW,
    );
    expect(ids(historical)).toEqual([OSHA_SCAFFOLD_PASSAGE_ID]);
    expect(historical.totalAdmitted).toBe(1);
    expect(historical.results[0]?.freshness.status).toBe("superseded");
    const current = searchDocumentPassages(
      [predecessor, recheck],
      { query: "scaffold fall protection", asOf: "2026-12-15" },
      NOW,
    );
    expect(ids(current)).toEqual(["10000000-0000-4000-8000-000000000042"]);
    // After the cutoff only the re-check is admitted, as before.
    const after = searchDocumentPassages(
      [predecessor, recheck],
      { query: "scaffold fall protection", includeHistorical: true, asOf: "2027-01-02" },
      NOW,
    );
    expect(ids(after)).toEqual(["10000000-0000-4000-8000-000000000042"]);
  });

  it("keeps the historical predecessor when identical text returns after a different revision", () => {
    // A (Dec 1) -> B (Dec 10, different text) -> C (Dec 20, text
    // identical to A again). Historical search on Dec 5: A and C
    // form the identical-text group, but A's direct successor B is
    // not in it — A is still the revision that covered Dec 5 and
    // must survive the collapse; default search keeps current C.
    const a = {
      ...OSHA_SCAFFOLD_PASSAGE,
      publicationState: "superseded" as const,
      effectiveFrom: null,
      effectiveTo: "2026-12-09",
      publishedOn: "2026-12-01",
      supersededByRevisionId: "10000000-0000-4000-8000-000000000252",
    };
    const b = {
      ...OSHA_SCAFFOLD_PASSAGE,
      passageId: "10000000-0000-4000-8000-000000000052",
      revisionId: "10000000-0000-4000-8000-000000000252",
      documentSha256: "b".repeat(64),
      passageSha256: "b".repeat(64),
      publicationState: "superseded" as const,
      effectiveFrom: null,
      effectiveTo: "2026-12-19",
      publishedOn: "2026-12-10",
      supersededByRevisionId: "10000000-0000-4000-8000-000000000262",
    };
    const c = {
      ...OSHA_SCAFFOLD_PASSAGE,
      passageId: "10000000-0000-4000-8000-000000000062",
      revisionId: "10000000-0000-4000-8000-000000000262",
      effectiveFrom: null,
      effectiveTo: null,
      publishedOn: "2026-12-20",
    };
    const historical = searchDocumentPassages(
      [a, b, c],
      { query: "scaffold fall protection", includeHistorical: true, asOf: "2026-12-05" },
      NOW,
    );
    expect(ids(historical)).toContain(OSHA_SCAFFOLD_PASSAGE_ID);
    expect(ids(historical)).not.toContain("10000000-0000-4000-8000-000000000062");
    const current = searchDocumentPassages(
      [a, b, c],
      { query: "scaffold fall protection", asOf: "2026-12-05" },
      NOW,
    );
    expect(ids(current)).toEqual(["10000000-0000-4000-8000-000000000062"]);
  });

  it("labels a regulation past its 30-day recheck window stale, with the last verified date", () => {
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "stairways 36 inches" }, NOW);
    const result = page.results.find((entry) => entry.passageId === "10000000-0000-4000-8000-000000000004");
    expect(result?.freshness.status).toBe("stale");
    expect(result?.freshness.label).toBe("Stale — last verified 2026-10-01");
  });

  it("labels a passage with no recorded check unverified", () => {
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "asphalt shingles six nails" }, NOW);
    const result = page.results.find((entry) => entry.passageId === "10000000-0000-4000-8000-000000000005");
    expect(result?.freshness.status).toBe("unverified");
    expect(result?.freshness.label).toBe("Unverified — source date or applicability unavailable");
  });

  it("labels a regulation with a recorded check but no effective start unverified, never Current", () => {
    // Design §4: a missing material effective start means unknown
    // applicability — research-only, even with a publisher date and
    // a fresh source check. A known start with an open end stays
    // verifiable (next test).
    const row = { ...OSHA_SCAFFOLD_PASSAGE, publishedOn: "2026-01-01", effectiveFrom: null };
    const freshness = freshnessForPassage(row, NOW);
    expect(freshness.status).toBe("unverified");
    expect(freshness.label).toBe("Unverified — source date or applicability unavailable");
  });

  it("keeps a regulation with a known start and an open end current", () => {
    const row = { ...OSHA_SCAFFOLD_PASSAGE, effectiveFrom: "2026-01-01", effectiveTo: null };
    expect(freshnessForPassage(row, NOW).status).toBe("current");
  });

  it("keeps a regulation with no effective start searchable for research, labelled unverified", () => {
    const row = { ...OSHA_SCAFFOLD_PASSAGE, publishedOn: "2026-01-01", effectiveFrom: null };
    const page = searchDocumentPassages([row], { query: "scaffold fall protection" }, NOW);
    expect(ids(page)).toContain(OSHA_SCAFFOLD_PASSAGE_ID);
    expect(page.results[0]?.freshness.status).toBe("unverified");
  });

  it("labels a passage with a future check unverified, never Current", () => {
    const row = { ...OSHA_SCAFFOLD_PASSAGE, sourceCheckedAt: "2026-12-10T00:00:00Z" };
    const freshness = freshnessForPassage(row, NOW);
    expect(freshness.status).toBe("unverified");
    expect(freshness.label).toBe("Unverified — source check date is in the future");
  });

  it("keeps the verification time when computing freshness, not just the date", () => {
    // A regulation checked Nov 4 at 18:00 UTC has a 30-day window
    // ending Dec 4 at 18:00 — not at midnight, six hours early.
    const row = { ...OSHA_SCAFFOLD_PASSAGE, sourceCheckedAt: "2026-11-04T18:00:00Z" };
    expect(freshnessForPassage(row, new Date("2026-12-04T12:00:00Z")).status).toBe("current");
    expect(freshnessForPassage(row, new Date("2026-12-04T18:00:01Z")).status).toBe("stale");
    expect(documentRecheckExpiresAt(row)).toBe("2026-12-04T18:00:00.000Z");
  });

  it("keeps the 180-day window for guides: a guide checked 60 days ago is current", () => {
    const guide = DOCUMENT_FIXTURE_CORPUS.find(
      (row) => row.passageId === "10000000-0000-4000-8000-000000000011"
    );
    expect(guide).toBeDefined();
    if (!guide) return;
    expect(freshnessForPassage({ ...guide, sourceCheckedAt: "2026-10-05T00:00:00Z" }, NOW).status).toBe("current");
    expect(freshnessForPassage({ ...guide, sourceCheckedAt: "2026-05-01T00:00:00Z" }, NOW).status).toBe("stale");
  });

  it("excludes a future-effective edition from current search", () => {
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "receptacle outlets 210.52" }, NOW);
    expect(ids(page)).not.toContain("10000000-0000-4000-8000-000000000009");
  });

  it("excludes a passage whose effective interval ended before the as-of date", () => {
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "scaffold load limits" }, NOW);
    expect(page.results).toHaveLength(0);
  });

  it("filters by jurisdiction", () => {
    const page = searchDocumentPassages(
      DOCUMENT_FIXTURE_CORPUS,
      { query: "fence height", jurisdiction: "US-IN-TERRE-HAUTE" },
      NOW
    );
    expect(ids(page)).toEqual(["10000000-0000-4000-8000-000000000010"]);
    const other = searchDocumentPassages(
      DOCUMENT_FIXTURE_CORPUS,
      { query: "fence height", jurisdiction: "US" },
      NOW
    );
    expect(other.results).toHaveLength(0);
  });

  // Applicable-jurisdiction set (AIE-011, CodeRabbit round on PR
  // #1280): a question in Vigo County, IN is governed by federal +
  // state + county authority, so the set admits US and US-IN rows,
  // but not another municipality's row — and not a city-level row
  // the county answer cannot derive (fail-closed coverage gap).
  it("admits only the jurisdictions that govern the question's location", () => {
    const terreHaute = DOCUMENT_FIXTURE_CORPUS.find(
      (row) => row.passageId === "10000000-0000-4000-8000-000000000010"
    );
    expect(terreHaute).toBeDefined();
    if (!terreHaute) return;
    const rows = [
      terreHaute,
      { ...terreHaute, passageId: "10000000-0000-4000-8000-000000000031", jurisdictionKey: "US" },
      { ...terreHaute, passageId: "10000000-0000-4000-8000-000000000032", jurisdictionKey: "US-IN" },
      { ...terreHaute, passageId: "10000000-0000-4000-8000-000000000033", jurisdictionKey: "US-TX" },
    ];
    const page = searchDocumentPassages(
      rows,
      { query: "fence height", jurisdictions: ["US", "US-IN", "US-IN-VIGO"] },
      NOW
    );
    expect(ids(page).sort()).toEqual([
      "10000000-0000-4000-8000-000000000031",
      "10000000-0000-4000-8000-000000000032",
    ]);
  });

  it("derives federal, state, and county jurisdiction keys from a parsed location", () => {
    expect(jurisdictionKeysForLocation("IN")).toEqual(["US", "US-IN"]);
    expect(jurisdictionKeysForLocation("in", "Vigo")).toEqual(["US", "US-IN", "US-IN-VIGO"]);
    expect(jurisdictionKeysForLocation("IN", "St. Joseph")).toEqual([
      "US",
      "US-IN",
      "US-IN-ST-JOSEPH",
    ]);
  });

  it("admits an imported federal passage through scoped retrieval", () => {
    // CodeRabbit round 5 on PR #1280: the importer normalizes the
    // manifest alias `us-federal` to the canonical `US` key, so a
    // scoped Vigo County question retrieves the imported federal
    // passage. A row stored under the raw alias would never match
    // the `US` key Athena searches for.
    const row = { ...OSHA_SCAFFOLD_PASSAGE, jurisdictionKey: normalizeJurisdictionKey("us-federal") };
    expect(row.jurisdictionKey).toBe("US");
    const page = searchDocumentPassages(
      [row],
      { query: "scaffold fall protection", jurisdictions: jurisdictionKeysForLocation("IN", "Vigo") },
      NOW
    );
    expect(ids(page)).toEqual([OSHA_SCAFFOLD_PASSAGE_ID]);
  });

  it("filters by trade and authority kind", () => {
    const electrical = searchDocumentPassages(
      DOCUMENT_FIXTURE_CORPUS,
      { query: "receptacle", trade: "electrical" },
      NOW
    );
    expect(ids(electrical)).toContain("10000000-0000-4000-8000-000000000002");
    const roofing = searchDocumentPassages(
      DOCUMENT_FIXTURE_CORPUS,
      { query: "receptacle", trade: "roofing" },
      NOW
    );
    expect(roofing.results).toHaveLength(0);
    const ordinance = searchDocumentPassages(
      DOCUMENT_FIXTURE_CORPUS,
      { query: "fence", authorityKind: "ordinance" },
      NOW
    );
    expect(ids(ordinance)).toEqual(["10000000-0000-4000-8000-000000000010"]);
  });

  it("paginates with an opaque cursor and returns each admitted row exactly once", () => {
    // "shall" matches exactly four admitted rows: the OSHA scaffold
    // rule, the NEC receptacle rule, the stairway rule, and the
    // Terre Haute fence ordinance.
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    let total = 0;
    do {
      const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "shall", limit: 2, cursor }, NOW);
      total = page.totalAdmitted;
      for (const result of page.results) {
        expect(seen.has(result.passageId)).toBe(false);
        seen.add(result.passageId);
      }
      cursor = page.nextCursor ?? undefined;
      pages += 1;
      expect(pages).toBeLessThan(20);
    } while (cursor);
    expect(seen.size).toBe(total);
    expect(total).toBe(4);
  });

  it("returns an empty page with no invented rows for absent evidence", () => {
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "permit required roofing Terre Haute" }, NOW);
    expect(page.results).toHaveLength(0);
    expect(page.totalAdmitted).toBe(0);
    expect(page.nextCursor).toBeNull();
  });

  it("bounds the limit to 25", () => {
    const page = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "shall", limit: 100 }, NOW);
    expect(page.results.length).toBeLessThanOrEqual(25);
  });

  it("bounds snippets and anchors them on the first matched term", () => {
    const snippet = snippetForPassage(OSHA_SCAFFOLD_PASSAGE.bodyText, ["scaffold"]);
    expect(snippet.length).toBeLessThanOrEqual(300);
    expect(snippet).toContain("scaffold");
    const long = snippetForPassage("word ".repeat(200) + "needle " + "word ".repeat(200), ["needle"]);
    // Ellipses included: a snippet trimmed on both sides is at most
    // the 300-char public limit, not 300 plus two ellipses.
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long).toContain("needle");
    expect(long.startsWith("…")).toBe(true);
    expect(long.endsWith("…")).toBe(true);
  });

  it("the worked-case passage body is quotable within the fact-claim bound", () => {
    expect(OSHA_SCAFFOLD_PASSAGE.bodyText.length).toBeLessThanOrEqual(DOCUMENT_FACT_MAX_BODY_LENGTH);
  });
});

/**
 * Live-path candidate selection, against a recording fake client
 * (no database): the SQL must match product keys and trade tags
 * like the pure scorer does, and admission filters must run before
 * LIMIT, or excluded rows crowd out eligible matches. The pure path
 * re-checks every filter in-process; these tests pin the SQL the
 * live path sends.
 */
describe("AIE-011 document search (live candidate SQL)", () => {
  function fakePrisma(rows: Record<string, unknown>[] = []) {
    const queries: string[] = [];
    const client = {
      async $queryRaw(query: { sql: string }): Promise<unknown> {
        queries.push(query.sql);
        return rows;
      },
    };
    return { client: client as unknown as typeof prisma, queries };
  }

  /** The OSHA fixture row in database shape (snake_case columns). */
  const oshaDbRow: Record<string, unknown> = {
    passage_id: OSHA_SCAFFOLD_PASSAGE_ID,
    document_id: OSHA_SCAFFOLD_PASSAGE.documentId,
    revision_id: OSHA_SCAFFOLD_PASSAGE.revisionId,
    passage_ordinal: 0,
    collection_key: "fixture",
    publisher_source_key: "fixture",
    publisher: "Occupational Safety and Health Administration",
    canonical_url: "https://www.osha.gov/laws-regs/regulations/standardnumber/1926/1926.451",
    title: "OSHA 1926.451(g)(1) — Fall protection for scaffolds",
    authority_kind: "regulation",
    language: "en",
    trade_tags: ["scaffolding", "fall-protection"],
    product_keys: [],
    jurisdiction_key: "US",
    applicability_tags: [],
    edition: null,
    published_on: new Date("2026-01-01"),
    effective_from: new Date("2026-01-01"),
    effective_to: null,
    superseded_by_revision_id: null,
    document_sha256: "a".repeat(64),
    passage_sha256: "b".repeat(64),
    source_locator: "1926.451(g)(1)",
    body_text: OSHA_SCAFFOLD_PASSAGE.bodyText,
    manifest_sha256: "c".repeat(64),
    import_batch_id: "fixture-batch-1",
    review_state: "approved",
    publication_state: "current",
    source_checked_at: new Date("2026-12-01"),
    approved_at: new Date("2026-12-01"),
    approval_ref: "fixture-approval",
    ingested_at: new Date("2026-12-01"),
  };

  it("matches product keys and trade tags in candidate selection, not only the title/body vector", async () => {
    const fake = fakePrisma();
    await searchDocuments({ query: "scaffolding" }, NOW, fake.client);
    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0]).toContain("array_to_string(product_keys");
    expect(fake.queries[0]).toContain("array_to_string(trade_tags");
  });

  it("matches a section number that appears only in the source locator", async () => {
    // "210.52(A)(1)" appears in no title, body, product key, or
    // trade tag of this row — only in its source locator. The live
    // candidate SQL must still return the row, as the pure scorer
    // admits it through its combined haystack.
    const fake = fakePrisma([{ ...oshaDbRow, source_locator: "210.52(A)(1)" }]);
    const page = await searchDocuments({ query: "210.52(A)(1)" }, NOW, fake.client);
    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0]).toContain("coalesce(source_locator");
    expect(ids(page)).toContain(OSHA_SCAFFOLD_PASSAGE_ID);
  });

  it("matches a query whose terms span text and metadata in one vector", async () => {
    // "fiberglass batt climate zone" splits across the field groups
    // (product keys vs title/body): the old OR of a text-only arm
    // and a metadata-only arm rejected it, because neither arm held
    // the complete query. One combined vector admits it.
    const fake = fakePrisma();
    await searchDocuments({ query: "fiberglass batt climate zone" }, NOW, fake.client);
    expect(fake.queries).toHaveLength(1);
    const sql = fake.queries[0] ?? "";
    expect(sql.match(/@@/g)).toHaveLength(1);
    expect(sql).toContain("array_to_string(product_keys");
    expect(sql).toContain("array_to_string(trade_tags");
    expect(sql).toContain("coalesce(body_text, '')");
  });

  it("applies the current-only filter before LIMIT by default, and lifts it on explicit research intent", async () => {
    const current = fakePrisma();
    await searchDocuments({ query: "scaffold" }, NOW, current.client);
    expect(current.queries[0]).toContain("publication_state = 'current'");
    const historical = fakePrisma();
    await searchDocuments({ query: "scaffold", includeHistorical: true }, NOW, historical.client);
    expect(historical.queries[0]).not.toContain("publication_state = 'current'");
    expect(historical.queries[0]).toContain("publication_state IN ('current', 'superseded')");
  });

  it("applies explicit metadata filters before LIMIT", async () => {
    const fake = fakePrisma();
    await searchDocuments(
      {
        query: "receptacle",
        trade: "electrical",
        authorityKind: "regulation",
        jurisdiction: "US-IN",
        edition: "2020",
        product: "receptacle",
      },
      NOW,
      fake.client
    );
    const sql = fake.queries[0] ?? "";
    expect(sql).toContain("unnest(trade_tags)");
    expect(sql).toContain("lower(jurisdiction_key)");
    expect(sql).toContain("authority_kind =");
    expect(sql).toContain("lower(coalesce(edition, '')");
    expect(sql).toContain("unnest(product_keys)");
    expect(sql).toContain("LIMIT");
  });

  it("returns admitted rows through the pure ranking", async () => {
    const fake = fakePrisma([oshaDbRow]);
    const page = await searchDocuments({ query: "scaffold fall protection" }, NOW, fake.client);
    expect(ids(page)).toContain(OSHA_SCAFFOLD_PASSAGE_ID);
  });

  it("applies a jurisdiction set as an ANY match, and keeps the singular exact filter", async () => {
    const set = fakePrisma();
    await searchDocuments(
      { query: "fence height", jurisdictions: ["US", "US-IN", "US-IN-VIGO"] },
      NOW,
      set.client
    );
    expect(set.queries[0]).toContain("= ANY(");
    expect(set.queries[0]).toContain("lower(jurisdiction_key)");
    const singular = fakePrisma();
    await searchDocuments({ query: "fence height", jurisdiction: "US-IN" }, NOW, singular.client);
    expect(singular.queries[0]).not.toContain("= ANY(");
    expect(singular.queries[0]).toContain("lower(jurisdiction_key) = lower(");
  });

  // Statement timeout (AIE-011, CodeRabbit round on PR #1280): with
  // a timeout the candidate query runs inside a savepoint with a
  // SET LOCAL statement_timeout, the timeout is reset on success,
  // and a failing query rolls back to the savepoint so the enclosing
  // transaction survives.
  it("bounds the candidate query with a savepoint statement timeout, then resets it", async () => {
    // Prisma binds values as parameters, so the fake records them
    // alongside the SQL text to pin the timeout value itself.
    const statements: string[] = [];
    const record = (query: { sql: string; values?: unknown[] }): void => {
      statements.push(`${query.sql} :: ${JSON.stringify(query.values ?? [])}`);
    };
    const client = {
      async $queryRaw(query: { sql: string; values?: unknown[] }): Promise<unknown> {
        record(query);
        return [];
      },
      async $executeRaw(query: { sql: string; values?: unknown[] }): Promise<unknown> {
        record(query);
        return 0;
      },
    } as unknown as typeof prisma;
    await searchDocuments({ query: "scaffold", statementTimeoutMs: 1400 }, NOW, client);
    const joined = statements.join("\n");
    expect(joined).toContain("SAVEPOINT aie011_doc_search");
    expect(joined).toContain("statement_timeout");
    expect(joined).toContain("1400ms");
    expect(joined).toContain("FROM public.knowledge_document_passage");
    expect(joined).toContain("statement_timeout', '0'");
    expect(joined).toContain("RELEASE SAVEPOINT aie011_doc_search");
  });

  it("rolls back to the savepoint when the bounded query fails, and propagates the error", async () => {
    const statements: string[] = [];
    const client = {
      async $queryRaw(query: { sql: string }): Promise<unknown> {
        statements.push(query.sql);
        if (query.sql.includes("FROM public.knowledge_document_passage")) {
          throw new Error("canceling statement due to statement timeout");
        }
        return [];
      },
      async $executeRaw(query: { sql: string }): Promise<unknown> {
        statements.push(query.sql);
        return 0;
      },
    } as unknown as typeof prisma;
    await expect(
      searchDocuments({ query: "scaffold", statementTimeoutMs: 1400 }, NOW, client)
    ).rejects.toThrow(/statement timeout/);
    const joined = statements.join("\n");
    expect(joined).toContain("ROLLBACK TO SAVEPOINT aie011_doc_search");
    expect(joined).toContain("RELEASE SAVEPOINT aie011_doc_search");
  });

  it("runs the candidate query unguarded without a statement timeout", async () => {
    const fake = fakePrisma();
    await searchDocuments({ query: "scaffold" }, NOW, fake.client);
    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0]).not.toContain("SAVEPOINT");
    expect(fake.queries[0]).not.toContain("statement_timeout");
  });
});
