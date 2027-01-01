/**
 * Athena honesty lane (audit Dec 27): Costbook freshness signal,
 * plumbing corpus stale labelling, spend reservation calls.
 */
import { assessPriceFreshness } from "../modules/athena-tools/costbook/priceFreshness";
import {
  freshnessForPassage,
  documentRecheckExpiresAt,
  isSupersededPlumbingPassage,
  isElectricalTransitionPassage,
  ELECTRICAL_TRANSITION_LABEL,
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

describe("electrical transition-verify labelling (Billy 2026-12-30)", () => {
  const electricalRow = (overrides: Partial<DocumentPassageRow> = {}) =>
    plumbingRow({
      title: "675 IAC 17-1.9-1 - Indiana Electrical Code",
      edition: "2026 Indiana Electrical Code",
      effectiveFrom: "2026-11-22",
      tradeTags: ["electrical"],
      applicabilityTags: ["electrical"],
      ...overrides,
    });

  it("labels new-edition corpus transition-verify, never Current, before 2027-05-17", () => {
    const freshness = freshnessForPassage(electricalRow(), NOW);
    expect(freshness.status).toBe("unverified");
    expect(freshness.label).toBe(ELECTRICAL_TRANSITION_LABEL);
    expect(freshness.label).toContain("2009 Indiana Electrical Code governs until 2027-05-17");
    expect(freshness.lastVerified).toBe("2026-12-03");
  });

  it("applies normal freshness on/after 2027-05-17 (stale by recheck clock)", () => {
    const after = new Date("2027-05-17T12:00:00Z");
    expect(isElectricalTransitionPassage(electricalRow(), after)).toBe(false);
    expect(freshnessForPassage(electricalRow(), after).status).toBe("stale");
  });

  it("does not touch pre-Register electrical or non-electrical rules", () => {
    expect(isElectricalTransitionPassage(electricalRow({ effectiveFrom: "2009-01-01" }), NOW)).toBe(false);
    expect(isElectricalTransitionPassage(plumbingRow(), NOW)).toBe(false);
  });

  it("keeps the normal recheck clock (claim gate is provenance, not expiry)", () => {
    const fresh = electricalRow({ sourceCheckedAt: "2027-05-01T00:00:00.000Z" });
    expect(documentRecheckExpiresAt(fresh)).toBe("2027-05-31T00:00:00.000Z");
  });
});

describe("governing Indiana editions (data audit Jan 1, 2027)", () => {
  const governingRow = (overrides: Partial<DocumentPassageRow> = {}) =>
    plumbingRow({
      title: "675 IAC 17-1.8-1 - Indiana Electrical Code, 2009 Edition (governing edition, link-only)",
      edition: "2009 Indiana Electrical Code",
      effectiveFrom: "2009-08-26",
      effectiveTo: "2027-05-16",
      tradeTags: ["electrical"],
      applicabilityTags: ["electrical", "governing-edition", "link-only"],
      sourceCheckedAt: "2027-01-01T00:00:00.000Z",
      ...overrides,
    });

  it("cites the governing 2009 edition as Current before the 2027-05-17 cutover", () => {
    const freshness = freshnessForPassage(governingRow(), new Date("2027-01-15T12:00:00Z"));
    expect(freshness.status).toBe("current");
    expect(freshness.label).toContain("governing edition");
    expect(freshness.label).toContain("675 IAC 17-1.8");
  });

  it("stale-labels the governing edition on/after the cutover even with a fresh check", () => {
    const fresh = governingRow({ sourceCheckedAt: "2027-05-10T00:00:00.000Z" });
    const freshness = freshnessForPassage(fresh, new Date("2027-05-17T12:00:00Z"));
    expect(freshness.status).toBe("stale");
    expect(freshness.label).toContain("superseded 2027-05-17");
  });

  it("keeps the incoming edition transition-labelled the day before cutover", () => {
    const incoming = plumbingRow({
      title: "675 IAC 17-1.9-1 - Indiana Electrical Code, 2026 Edition",
      edition: "2026 Indiana Electrical Code",
      effectiveFrom: "2026-11-22",
      sourceCheckedAt: "2027-05-01T00:00:00.000Z",
    });
    expect(freshnessForPassage(incoming, new Date("2027-05-16T12:00:00Z")).status).toBe("unverified");
    expect(freshnessForPassage(incoming, new Date("2027-05-17T12:00:00Z")).status).toBe("current");
  });

  it("cites LSA #26-128 plumbing amendment metadata as Current, pre-amendment stays stale", () => {
    const amendment = plumbingRow({
      title: "675 IAC 16-1.4-7 - Chapter 6; water supply and distribution (LSA #26-128 amendment, link-only)",
      effectiveFrom: "2026-11-27",
      sourceCheckedAt: "2027-01-01T00:00:00.000Z",
    });
    const freshness = freshnessForPassage(amendment, new Date("2027-01-15T12:00:00Z"));
    expect(freshness.status).toBe("current");
    expect(freshness.label).toContain("LSA #26-128");
    expect(freshnessForPassage(plumbingRow(), new Date("2027-01-15T12:00:00Z")).status).toBe("stale");
  });
});
