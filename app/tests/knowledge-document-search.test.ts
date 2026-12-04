/**
 * AIE-011 document search unit tests — pure path over the shared
 * fixture corpus. The live Postgres path is covered by the RLS
 * integration tests (CI-only); ranking parity on close calls is a
 * known, measured-later gap (AIE-010).
 */
import {
  DOCUMENT_FACT_MAX_BODY_LENGTH,
  freshnessForPassage,
  scoreDocumentPassageWithQuery,
  searchDocumentPassages,
  snippetForPassage,
} from "../modules/knowledge-runtime/documentSearch";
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

  it("finds a passage by product key and by trade term, not only by body text", () => {
    // "fiberglass" appears only in the table passage's product keys;
    // "scaffolding" only in the OSHA passage's trade tags.
    const byProduct = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "fiberglass batt insulation" }, NOW);
    expect(ids(byProduct)).toContain("10000000-0000-4000-8000-000000000011");
    const byTrade = searchDocumentPassages(DOCUMENT_FIXTURE_CORPUS, { query: "scaffolding fall protection" }, NOW);
    expect(ids(byTrade)).toContain(OSHA_SCAFFOLD_PASSAGE_ID);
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
    expect(long.length).toBeLessThanOrEqual(302);
    expect(long).toContain("needle");
  });

  it("the worked-case passage body is quotable within the fact-claim bound", () => {
    expect(OSHA_SCAFFOLD_PASSAGE.bodyText.length).toBeLessThanOrEqual(DOCUMENT_FACT_MAX_BODY_LENGTH);
  });
});
