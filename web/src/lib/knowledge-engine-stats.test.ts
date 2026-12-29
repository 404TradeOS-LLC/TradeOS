import assert from "node:assert/strict";
import test from "node:test";
import {
  knowledgeFreshnessNotices,
  parseKnowledgeDocumentStats,
} from "./knowledge-engine-stats.ts";

// Synthetic fixture counts. The 2026-12-03 check date and
// 2027-01-02T00:00Z deadline pin the label semantics: a regulation
// cohort checked 2026-12-03 flips to
// "Stale — last verified 2026-12-03" just after that instant.
const VALID = {
  readOnly: true,
  currentPassages: 140,
  supersededPassages: 3,
  currentDocuments: 41,
  collections: 4,
  publisherSources: 5,
  lastIngestedAt: "2026-12-24T18:30:00.000Z",
  lastSourceCheckedAt: "2026-12-20T00:00:00.000Z",
  freshness: {
    stalePassages: 12,
    staleDocuments: 4,
    oldestStaleSourceCheckedAt: "2026-11-01T00:00:00.000Z",
    newestStaleSourceCheckedAt: "2026-11-01T00:00:00.000Z",
    unverifiedPassages: 2,
    unverifiedDocuments: 2,
    nextRecheckDeadlineAt: "2027-01-02T00:00:00.000Z",
    passagesDueAtNextDeadline: 34,
    documentsDueAtNextDeadline: 34,
    nextDeadlineSourceCheckedEarliestAt: "2026-12-03T00:00:00.000Z",
    nextDeadlineSourceCheckedLatestAt: "2026-12-03T00:00:00.000Z",
    byAuthority: [
      {
        authorityKind: "regulation",
        recheckWindowDays: 30,
        currentPassages: 110,
        documents: 32,
        stalePassages: 12,
        staleDocuments: 4,
        unverifiedPassages: 0,
        nextRecheckDeadlineAt: "2027-01-02T00:00:00.000Z",
      },
      {
        authorityKind: "agency-guidance",
        recheckWindowDays: 180,
        currentPassages: 30,
        documents: 9,
        stalePassages: 0,
        staleDocuments: 0,
        unverifiedPassages: 2,
        nextRecheckDeadlineAt: "2027-06-01T00:00:00.000Z",
      },
    ],
  },
  byCollection: [{ collectionKey: "synthetic-a", currentPassages: 90, documents: 20 }],
  collectionsTruncated: true,
  visibility: {
    scope: "approved-current-and-superseded",
    withdrawnAndUnapprovedVisible: false,
  },
  generatedAt: "2026-12-27T20:00:00.000Z",
};

const EMPTY_FRESHNESS = {
  stalePassages: 0,
  staleDocuments: 0,
  oldestStaleSourceCheckedAt: null,
  newestStaleSourceCheckedAt: null,
  unverifiedPassages: 0,
  unverifiedDocuments: 0,
  nextRecheckDeadlineAt: null,
  passagesDueAtNextDeadline: 0,
  documentsDueAtNextDeadline: 0,
  nextDeadlineSourceCheckedEarliestAt: null,
  nextDeadlineSourceCheckedLatestAt: null,
  byAuthority: [],
};

test("parses a well-formed live stats payload", () => {
  const stats = parseKnowledgeDocumentStats(VALID);
  assert.equal(stats?.currentPassages, 140);
  assert.equal(stats?.byCollection[0]?.collectionKey, "synthetic-a");
  assert.equal(stats?.freshness.stalePassages, 12);
  assert.equal(stats?.freshness.byAuthority[0]?.authorityKind, "regulation");
  assert.equal(stats?.freshness.nextRecheckDeadlineAt, "2027-01-02T00:00:00.000Z");
});

test("a measured empty corpus parses as real zeros", () => {
  const stats = parseKnowledgeDocumentStats({
    ...VALID,
    currentPassages: 0,
    supersededPassages: 0,
    currentDocuments: 0,
    collections: 0,
    publisherSources: 0,
    lastIngestedAt: null,
    lastSourceCheckedAt: null,
    freshness: EMPTY_FRESHNESS,
    byCollection: [],
    collectionsTruncated: false,
  });
  assert.equal(stats?.currentPassages, 0);
  assert.equal(stats?.freshness.stalePassages, 0);
  assert.deepEqual(stats && knowledgeFreshnessNotices(stats), []);
});

test("malformed payloads are unavailable, never rendered as zeros", () => {
  assert.equal(parseKnowledgeDocumentStats(null), null);
  assert.equal(parseKnowledgeDocumentStats({}), null);
  assert.equal(parseKnowledgeDocumentStats({ ...VALID, currentPassages: -1 }), null);
  assert.equal(parseKnowledgeDocumentStats({ ...VALID, currentPassages: 1.5 }), null);
  assert.equal(parseKnowledgeDocumentStats({ ...VALID, currentPassages: "140" }), null);
  assert.equal(parseKnowledgeDocumentStats({ ...VALID, readOnly: false }), null);
  assert.equal(
    parseKnowledgeDocumentStats({
      ...VALID,
      visibility: { scope: "approved-current-and-superseded", withdrawnAndUnapprovedVisible: true },
    }),
    null
  );
  assert.equal(
    parseKnowledgeDocumentStats({
      ...VALID,
      byCollection: [{ collectionKey: "synthetic-a", currentPassages: "90", documents: 20 }],
    }),
    null
  );
  // An older-API payload without freshness is unavailable, not zeros.
  const withoutFreshness = Object.fromEntries(
    Object.entries(VALID).filter(([key]) => key !== "freshness")
  );
  assert.equal(parseKnowledgeDocumentStats(withoutFreshness), null);
});

test("inconsistent freshness payloads are unavailable", () => {
  // Stale + unverified cannot exceed the current total.
  assert.equal(
    parseKnowledgeDocumentStats({
      ...VALID,
      freshness: { ...VALID.freshness, stalePassages: 139 },
    }),
    null
  );
  // A deadline without a due cohort (or vice versa) is malformed.
  assert.equal(
    parseKnowledgeDocumentStats({
      ...VALID,
      freshness: { ...VALID.freshness, passagesDueAtNextDeadline: 0 },
    }),
    null
  );
  // Stale passages require their last-verified dates.
  assert.equal(
    parseKnowledgeDocumentStats({
      ...VALID,
      freshness: { ...VALID.freshness, oldestStaleSourceCheckedAt: null },
    }),
    null
  );
  // The authority breakdown must cover every current passage once,
  // with the shared recheck windows.
  assert.equal(
    parseKnowledgeDocumentStats({
      ...VALID,
      freshness: {
        ...VALID.freshness,
        byAuthority: VALID.freshness.byAuthority.slice(0, 1),
      },
    }),
    null
  );
  assert.equal(
    parseKnowledgeDocumentStats({
      ...VALID,
      freshness: {
        ...VALID.freshness,
        byAuthority: [
          { ...VALID.freshness.byAuthority[0], recheckWindowDays: 180 },
          VALID.freshness.byAuthority[1],
        ],
      },
    }),
    null
  );
  assert.equal(
    parseKnowledgeDocumentStats({
      ...VALID,
      freshness: {
        ...VALID.freshness,
        byAuthority: [
          { ...VALID.freshness.byAuthority[0], authorityKind: "synthetic-unknown" },
          VALID.freshness.byAuthority[1],
        ],
      },
    }),
    null
  );
});

test("notices warn on stale, the approaching deadline, and unverified separately", () => {
  const stats = parseKnowledgeDocumentStats(VALID);
  assert.ok(stats);
  const notices = knowledgeFreshnessNotices(stats, new Date("2026-12-27T20:00:00.000Z"));
  assert.deepEqual(
    notices.map((notice) => notice.kind),
    ["stale", "deadline", "unverified"]
  );
  // Stale label carries the cohort's own last-verified date.
  assert.match(notices[0].headline, /12 passages \(4 documents\) are stale/);
  assert.match(notices[0].detail, /Stale — last verified 2026-11-01/);
  // Deadline warning names the exact instant and the flipping
  // cohort's literal stale label.
  assert.match(notices[1].headline, /2027-01-02T00:00:00\.000Z/);
  assert.match(notices[1].detail, /34 passages \(34 documents\)/);
  assert.match(notices[1].detail, /Stale — last verified 2026-12-03/);
  // Unverified is its own notice, never folded into stale, and the
  // D2 reference-data label is not used for either state.
  assert.match(notices[2].headline, /2 passages \(2 documents\) are unverified/);
  for (const notice of notices) {
    assert.doesNotMatch(`${notice.headline} ${notice.detail}`, /confirm before quoting/);
  }
});

test("a deadline outside the warning window does not warn", () => {
  const stats = parseKnowledgeDocumentStats(VALID);
  assert.ok(stats);
  const notices = knowledgeFreshnessNotices(stats, new Date("2026-12-01T00:00:00.000Z"));
  assert.deepEqual(
    notices.map((notice) => notice.kind),
    ["stale", "unverified"]
  );
});

test("a mixed-date stale cohort states the range, not one invented date", () => {
  const stats = parseKnowledgeDocumentStats({
    ...VALID,
    freshness: {
      ...VALID.freshness,
      newestStaleSourceCheckedAt: "2026-11-20T00:00:00.000Z",
    },
  });
  assert.ok(stats);
  const [stale] = knowledgeFreshnessNotices(stats, new Date("2026-12-27T20:00:00.000Z"));
  assert.match(stale.detail, /2026-11-01 to 2026-11-20/);
  assert.doesNotMatch(stale.detail, /Stale — last verified 2026-11-01”/);
});
