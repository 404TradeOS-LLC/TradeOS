import assert from "node:assert/strict";
import test from "node:test";
import { parseKnowledgeDocumentStats } from "./knowledge-engine-stats.ts";

const VALID = {
  readOnly: true,
  currentPassages: 9222,
  supersededPassages: 0,
  currentDocuments: 1107,
  collections: 4,
  publisherSources: 9,
  lastIngestedAt: "2026-12-24T18:30:00.000Z",
  lastSourceCheckedAt: null,
  byCollection: [{ collectionKey: "doe", currentPassages: 8080, documents: 940 }],
  collectionsTruncated: true,
  visibility: {
    scope: "approved-current-and-superseded",
    withdrawnAndUnapprovedVisible: false,
  },
  generatedAt: "2026-12-25T20:00:00.000Z",
};

test("parses a well-formed live stats payload", () => {
  const stats = parseKnowledgeDocumentStats(VALID);
  assert.equal(stats?.currentPassages, 9222);
  assert.equal(stats?.byCollection[0]?.collectionKey, "doe");
  assert.equal(stats?.lastSourceCheckedAt, null);
});

test("a measured empty corpus parses as real zeros", () => {
  const stats = parseKnowledgeDocumentStats({
    ...VALID,
    currentPassages: 0,
    currentDocuments: 0,
    collections: 0,
    publisherSources: 0,
    lastIngestedAt: null,
    byCollection: [],
    collectionsTruncated: false,
  });
  assert.equal(stats?.currentPassages, 0);
});

test("malformed payloads are unavailable, never rendered as zeros", () => {
  assert.equal(parseKnowledgeDocumentStats(null), null);
  assert.equal(parseKnowledgeDocumentStats({}), null);
  assert.equal(parseKnowledgeDocumentStats({ ...VALID, currentPassages: -1 }), null);
  assert.equal(parseKnowledgeDocumentStats({ ...VALID, currentPassages: 1.5 }), null);
  assert.equal(parseKnowledgeDocumentStats({ ...VALID, currentPassages: "9222" }), null);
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
      byCollection: [{ collectionKey: "doe", currentPassages: "8080", documents: 940 }],
    }),
    null
  );
});
