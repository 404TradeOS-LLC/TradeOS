/**
 * Settings Knowledge Engine live panel — stats shaping tests.
 * The panel must show measured counts, never scaffold zeros: an
 * empty corpus reports real zeros, a malformed count throws, and
 * withdrawn/unapproved rows are stated as not visible (RLS) rather
 * than counted as zero.
 */
import { readFileSync } from "fs";
import { join } from "path";
import {
  classifiedCurrentPassagesSql,
  DOCUMENT_STATS_COLLECTION_LIMIT,
  shapeKnowledgeDocumentStats,
} from "../modules/knowledge-runtime/documentStats";
import {
  freshnessForPassage,
  type DocumentPassageRow,
} from "../modules/knowledge-runtime/documentSearch";

const GENERATED_AT = new Date("2026-12-27T20:00:00.000Z");

// Synthetic freshness defaults: nothing stale/unverified, no deadline.
const EMPTY_FRESHNESS = {
  stale_passages: 0n,
  stale_documents: 0n,
  oldest_stale_source_checked_at: null,
  newest_stale_source_checked_at: null,
  unverified_passages: 0n,
  unverified_documents: 0n,
  next_recheck_deadline_at: null,
  passages_due_at_next_deadline: 0n,
  documents_due_at_next_deadline: 0n,
  next_deadline_source_checked_earliest_at: null,
  next_deadline_source_checked_latest_at: null,
};

describe("shapeKnowledgeDocumentStats", () => {
  it("shapes live aggregate rows (bigint counts from Postgres) into the panel payload", () => {
    const stats = shapeKnowledgeDocumentStats(
      {
        current_passages: 9222n,
        superseded_passages: 0n,
        current_documents: 1107n,
        collections: 4n,
        publisher_sources: 9n,
        last_ingested_at: new Date("2026-12-24T18:30:00.000Z"),
        last_source_checked_at: "2026-12-20T00:00:00.000Z",
        ...EMPTY_FRESHNESS,
        // Synthetic stale cohort + a regulation cohort checked
        // 2026-12-03 whose 30-day deadline is 2027-01-02T00:00Z.
        stale_passages: 12n,
        stale_documents: 4n,
        oldest_stale_source_checked_at: "2026-11-01T00:00:00.000Z",
        newest_stale_source_checked_at: new Date("2026-11-20T00:00:00.000Z"),
        unverified_passages: 2n,
        unverified_documents: 2n,
        next_recheck_deadline_at: "2027-01-02T00:00:00.000Z",
        passages_due_at_next_deadline: 34n,
        documents_due_at_next_deadline: 34n,
        next_deadline_source_checked_earliest_at: "2026-12-03T00:00:00.000Z",
        next_deadline_source_checked_latest_at: "2026-12-03T00:00:00.000Z",
      },
      [
        { collection_key: "indiana-codes", current_passages: 885n, documents: 120n },
        { collection_key: "doe", current_passages: 8080n, documents: 940n },
      ],
      [
        {
          authority_kind: "agency-guidance",
          current_passages: 1000n,
          documents: 100n,
          stale_passages: 0n,
          stale_documents: 0n,
          unverified_passages: 2n,
          next_recheck_deadline_at: "2027-06-01T00:00:00.000Z",
        },
        {
          authority_kind: "regulation",
          current_passages: 8222n,
          documents: 1007n,
          stale_passages: 12n,
          stale_documents: 4n,
          unverified_passages: 0n,
          next_recheck_deadline_at: "2027-01-02T00:00:00.000Z",
        },
      ],
      GENERATED_AT
    );

    expect(stats.readOnly).toBe(true);
    expect(stats.currentPassages).toBe(9222);
    expect(stats.supersededPassages).toBe(0);
    expect(stats.currentDocuments).toBe(1107);
    expect(stats.collections).toBe(4);
    expect(stats.publisherSources).toBe(9);
    expect(stats.lastIngestedAt).toBe("2026-12-24T18:30:00.000Z");
    expect(stats.lastSourceCheckedAt).toBe("2026-12-20T00:00:00.000Z");
    // Largest collection first, regardless of row order.
    expect(stats.byCollection.map((row) => row.collectionKey)).toEqual(["doe", "indiana-codes"]);
    // Only 2 of 4 collections listed in this fixture: truncation is stated.
    expect(stats.collectionsTruncated).toBe(true);
    expect(stats.visibility).toEqual({
      scope: "approved-current-and-superseded",
      withdrawnAndUnapprovedVisible: false,
    });
    expect(stats.generatedAt).toBe(GENERATED_AT.toISOString());
    // Freshness: stale and unverified stay separate counts, the
    // next deadline carries its flipping cohort, and the authority
    // breakdown is largest-first with the shared recheck windows.
    expect(stats.freshness.stalePassages).toBe(12);
    expect(stats.freshness.staleDocuments).toBe(4);
    expect(stats.freshness.oldestStaleSourceCheckedAt).toBe("2026-11-01T00:00:00.000Z");
    expect(stats.freshness.newestStaleSourceCheckedAt).toBe("2026-11-20T00:00:00.000Z");
    expect(stats.freshness.unverifiedPassages).toBe(2);
    expect(stats.freshness.nextRecheckDeadlineAt).toBe("2027-01-02T00:00:00.000Z");
    expect(stats.freshness.passagesDueAtNextDeadline).toBe(34);
    expect(stats.freshness.nextDeadlineSourceCheckedEarliestAt).toBe(
      "2026-12-03T00:00:00.000Z"
    );
    expect(stats.freshness.byAuthority.map((row) => row.authorityKind)).toEqual([
      "regulation",
      "agency-guidance",
    ]);
    expect(stats.freshness.byAuthority[0]).toMatchObject({
      recheckWindowDays: 30,
      stalePassages: 12,
      nextRecheckDeadlineAt: "2027-01-02T00:00:00.000Z",
    });
    expect(stats.freshness.byAuthority[1]).toMatchObject({
      recheckWindowDays: 180,
      unverifiedPassages: 2,
    });
  });

  it("reports measured zeros for an empty corpus, with null timestamps", () => {
    const stats = shapeKnowledgeDocumentStats(
      {
        current_passages: 0n,
        superseded_passages: 0n,
        current_documents: 0n,
        collections: 0n,
        publisher_sources: 0n,
        last_ingested_at: null,
        last_source_checked_at: null,
        ...EMPTY_FRESHNESS,
      },
      [],
      [],
      GENERATED_AT
    );

    expect(stats.currentPassages).toBe(0);
    expect(stats.byCollection).toEqual([]);
    expect(stats.collectionsTruncated).toBe(false);
    expect(stats.lastIngestedAt).toBeNull();
    expect(stats.lastSourceCheckedAt).toBeNull();
    expect(stats.freshness.stalePassages).toBe(0);
    expect(stats.freshness.nextRecheckDeadlineAt).toBeNull();
    expect(stats.freshness.byAuthority).toEqual([]);
  });

  it("caps the collection list and flags truncation against the exact total", () => {
    const rows = Array.from({ length: DOCUMENT_STATS_COLLECTION_LIMIT + 5 }, (_, index) => ({
      collection_key: `collection-${String(index).padStart(3, "0")}`,
      current_passages: BigInt(DOCUMENT_STATS_COLLECTION_LIMIT + 5 - index),
      documents: 1n,
    }));
    const stats = shapeKnowledgeDocumentStats(
      {
        current_passages: 1000n,
        superseded_passages: 0n,
        current_documents: 100n,
        collections: BigInt(rows.length),
        publisher_sources: 3n,
        last_ingested_at: null,
        last_source_checked_at: null,
        ...EMPTY_FRESHNESS,
      },
      rows,
      [],
      GENERATED_AT
    );

    expect(stats.byCollection).toHaveLength(DOCUMENT_STATS_COLLECTION_LIMIT);
    expect(stats.collections).toBe(rows.length);
    expect(stats.collectionsTruncated).toBe(true);
  });

  it("throws on a malformed count instead of rendering a plausible number", () => {
    expect(() =>
      shapeKnowledgeDocumentStats(
        {
          current_passages: -1n,
          superseded_passages: 0n,
          current_documents: 0n,
          collections: 0n,
          publisher_sources: 0n,
          last_ingested_at: null,
          last_source_checked_at: null,
          ...EMPTY_FRESHNESS,
        },
        [],
        [],
        GENERATED_AT
      )
    ).toThrow(/invalid current_passages count/);
  });

  it("throws on an unknown authority kind instead of inventing a recheck window", () => {
    expect(() =>
      shapeKnowledgeDocumentStats(
        {
          current_passages: 1n,
          superseded_passages: 0n,
          current_documents: 1n,
          collections: 1n,
          publisher_sources: 1n,
          last_ingested_at: null,
          last_source_checked_at: null,
          ...EMPTY_FRESHNESS,
          unverified_passages: 1n,
          unverified_documents: 1n,
        },
        [],
        [
          {
            authority_kind: "synthetic-unknown-kind",
            current_passages: 1n,
            documents: 1n,
            stale_passages: 0n,
            stale_documents: 0n,
            unverified_passages: 1n,
            next_recheck_deadline_at: null,
          },
        ],
        GENERATED_AT
      )
    ).toThrow(/unknown authority_kind/);
  });

  it("classifies freshness in SQL with the citation-label semantics", () => {
    // The aggregate must not drift from freshnessForPassage: windows
    // come from DOCUMENT_RECHECK_DAYS, unverified preconditions
    // (missing/future check, code-like kind without effective start)
    // exclude a passage from stale, and stale is strictly past the
    // window. Pinned at the source level; the live query itself is
    // exercised by CI integration coverage, not this unit test.
    const source = readFileSync(
      join(__dirname, "../modules/knowledge-runtime/documentStats.ts"),
      "utf8"
    );
    expect(source).toContain("DOCUMENT_RECHECK_DAYS");
    expect(source).toContain("DOCUMENT_MATERIAL_EFFECTIVE_START_KINDS");
    expect(source).toMatch(/source_checked_at > \$\{now\}::timestamptz/);
    expect(source).toMatch(
      /\$\{now\}::timestamptz - source_checked_at > recheck_window_days \* interval '1 day'/
    );
    expect(source).toContain("Stale — last verified YYYY-MM-DD");
  });

  it("aggregate SQL carries the passage-level overrides the citation label applies (UX-2)", () => {
    // Jan 1 audit: stats omitted 22 plumbing stale + 55 electrical
    // unverified passages because the SQL only used date windows.
    // The SQL must carry the same three overrides, with constants
    // imported from documentSearch, and freshnessForPassage must
    // label those fixture rows the way the buckets count them.
    const sql = classifiedCurrentPassagesSql(new Date("2027-01-01T00:00:00.000Z"));
    expect(sql.strings.join(" ")).toContain("is_undated_plumbing");
    expect(sql.strings.join(" ")).toContain("is_electrical_transition");
    expect(sql.strings.join(" ")).toContain("is_superseded_plumbing");
    expect(sql.values).toContain("2026-11-27");
    expect(sql.values).toContain("2026-11-22");
    expect(sql.values).toContain("2027-05-17");
    // Precedence: superseded plumbing is stale even if base-unverified;
    // undated/electrical are unverified and excluded from stale.
    const text = sql.strings.join(" ");
    expect(text).toContain("NOT is_superseded_plumbing");
    expect(text).toContain("NOT is_undated_plumbing");
    expect(text).toContain("NOT is_electrical_transition");

    const base = {
      publicationState: "current",
      authorityKind: "regulation",
      sourceCheckedAt: "2026-12-03T00:00:00.000Z",
      supersededByRevisionId: null,
    } as unknown as DocumentPassageRow;
    const now = new Date("2027-01-01T00:00:00.000Z");
    expect(
      freshnessForPassage(
        { ...base, title: "675 IAC 16-1.4-1 - Plumbing", effectiveFrom: "2012-12-24" },
        now
      ).status
    ).toBe("stale");
    expect(
      freshnessForPassage(
        { ...base, title: "675 IAC 16-1.4-1 - Plumbing", effectiveFrom: null },
        now
      ).status
    ).toBe("unverified");
    expect(
      freshnessForPassage(
        { ...base, title: "675 IAC 17-1.9-1 - Electrical", effectiveFrom: "2026-11-22" },
        now
      ).status
    ).toBe("unverified");
  });

  it("registers /documents/stats before /documents/:passageId", () => {
    const routes = readFileSync(
      join(__dirname, "../backend/routes/knowledgeRuntime.routes.ts"),
      "utf8"
    );
    const statsIndex = routes.indexOf('"/documents/stats"');
    const passageIndex = routes.indexOf('"/documents/:passageId"');
    expect(statsIndex).toBeGreaterThan(-1);
    expect(passageIndex).toBeGreaterThan(statsIndex);
  });
});
