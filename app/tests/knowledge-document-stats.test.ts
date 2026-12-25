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
  DOCUMENT_STATS_COLLECTION_LIMIT,
  shapeKnowledgeDocumentStats,
} from "../modules/knowledge-runtime/documentStats";

const GENERATED_AT = new Date("2026-12-25T20:00:00.000Z");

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
      },
      [
        { collection_key: "indiana-codes", current_passages: 885n, documents: 120n },
        { collection_key: "doe", current_passages: 8080n, documents: 940n },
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
      },
      [],
      GENERATED_AT
    );

    expect(stats.currentPassages).toBe(0);
    expect(stats.byCollection).toEqual([]);
    expect(stats.collectionsTruncated).toBe(false);
    expect(stats.lastIngestedAt).toBeNull();
    expect(stats.lastSourceCheckedAt).toBeNull();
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
      },
      rows,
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
        },
        [],
        GENERATED_AT
      )
    ).toThrow(/invalid current_passages count/);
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
