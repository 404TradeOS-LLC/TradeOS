/**
 * Athena honesty lane (audit Dec 27): Costbook freshness signal,
 * plumbing corpus stale labelling, spend reservation calls.
 */
import { assessPriceFreshness } from "../modules/athena-tools/costbook/priceFreshness";
import {
  freshnessForPassage,
  documentRecheckExpiresAt,
  isSupersededPlumbingPassage,
  type DocumentPassageRow,
} from "../modules/knowledge-runtime/documentSearch";

const NOW = new Date("2026-12-28T12:00:00Z");

describe("assessPriceFreshness (D1/D2)", () => {
  it("labels a fresh dated material price current with no labels", () => {
    const result = assessPriceFreshness({ priceAsOf: "2026-12-01", unitOfMeasure: "ea" }, NOW);
    expect(result).toMatchObject({ status: "current", ageDays: 27, labels: [] });
  });

  it("labels material older than 90 days stale with both labels", () => {
    const result = assessPriceFreshness({ priceAsOf: "2026-09-01", unitOfMeasure: "ea" }, NOW);
    expect(result.status).toBe("stale");
    expect(result.labels).toEqual([
      "stale price — confirm before quoting",
      "unverified — reference data, confirm before quoting",
    ]);
  });

  it("uses the 12-month labor threshold for hourly rows", () => {
    expect(assessPriceFreshness({ priceAsOf: "2026-06-01", unitOfMeasure: "hr" }, NOW).status).toBe("current");
    expect(assessPriceFreshness({ priceAsOf: "2025-01-01", unitOfMeasure: "hr" }, NOW).status).toBe("stale");
  });

  it("labels undated and future-dated prices unverified, never current", () => {
    expect(assessPriceFreshness({ priceAsOf: null }, NOW)).toMatchObject({
      status: "unverified",
      labels: ["unverified — reference data, confirm before quoting"],
    });
    expect(assessPriceFreshness({ priceAsOf: "2027-06-01" }, NOW).status).toBe("unverified");
  });

  it("caps non-documented reference pricing at unverified even when dated fresh", () => {
    const result = assessPriceFreshness(
      { priceAsOf: "2026-12-20", source: "knowledge-reference", provenanceStatus: "unverified-legacy" },
      NOW,
    );
    expect(result.status).toBe("unverified");
  });
});

function plumbingRow(overrides: Partial<DocumentPassageRow> = {}): DocumentPassageRow {
  return {
    passageId: "p1",
    documentId: "d1",
    revisionId: "r1",
    passageOrdinal: 0,
    collectionKey: "indiana-iac-04",
    publisherSourceKey: "indiana-iac-iar",
    publisher: "Indiana Administrative Code",
    canonicalUrl: "https://iar.iga.in.gov/code/current/675/16#675-16-1.4-7",
    title: "675 IAC 16-1.4-7 - Chapter 6; water supply and distribution",
    authorityKind: "regulation",
    language: "en",
    tradeTags: ["plumbing"],
    productKeys: [],
    jurisdictionKey: "US-IN",
    applicabilityTags: ["plumbing"],
    edition: "2012 Indiana Plumbing Code",
    publishedOn: null,
    effectiveFrom: "2012-12-24",
    effectiveTo: null,
    supersededByRevisionId: null,
    documentSha256: "x",
    passageSha256: "y",
    sourceLocator: "675 IAC 16-1.4-7",
    bodyText: "water supply",
    manifestSha256: "z",
    importBatchId: "b1",
    reviewState: "approved",
    publicationState: "current",
    sourceCheckedAt: "2026-12-03T00:00:00.000Z",
    approvedAt: null,
    approvalRef: null,
    ingestedAt: "2026-12-24T00:00:00.000Z",
    ...overrides,
  };
}

describe("plumbing corpus stale labelling (LSA #26-128)", () => {
  it("stale-labels the pre-amendment corpus with the D2 label, dates untouched", () => {
    const freshness = freshnessForPassage(plumbingRow(), NOW);
    expect(freshness.status).toBe("stale");
    expect(freshness.label).toBe("unverified — reference data, confirm before quoting");
    expect(freshness.lastVerified).toBe("2026-12-03");
  });

  it("expires the claim at the amendment effective date", () => {
    expect(documentRecheckExpiresAt(plumbingRow())).toBe("2026-11-27T00:00:00.000Z");
  });

  it("clears only for a recollected revision effective on/after the amendment", () => {
    const recollected = plumbingRow({ effectiveFrom: "2026-11-27", edition: "2026 Indiana Plumbing Code" });
    expect(isSupersededPlumbingPassage(recollected)).toBe(false);
    expect(freshnessForPassage(recollected, NOW).status).toBe("current");
  });

  it("does not touch non-plumbing Indiana rules", () => {
    const building = plumbingRow({ title: "675 IAC 13-2.6-29 - Chapter 29; plumbing systems" });
    expect(isSupersededPlumbingPassage(building)).toBe(false);
    expect(freshnessForPassage(building, NOW).status).toBe("current");
  });
});
