import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  RECHECK_WINDOW_DAYS,
  freshnessState,
  runtimeState,
  summarizeCorpus,
} from "../knowledge-freshness-lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const now = new Date("2026-12-25T00:00:00Z");
const doc = (over) => ({
  documentId: "d1",
  title: "T",
  authorityKind: "agency-guidance",
  sourceCheckedAt: "2026-12-03T00:00:00Z",
  passages: [{}, {}],
  ...over,
});

test("recheck windows mirror documentSearch.ts (30d codes, 180d guidance)", () => {
  const source = fs.readFileSync(
    path.join(root, "app/modules/knowledge-runtime/documentSearch.ts"),
    "utf8",
  );
  for (const [kind, days] of Object.entries(RECHECK_WINDOW_DAYS)) {
    assert.ok(source.includes(`${kind.includes("-") ? `"${kind}"` : kind}: ${days}`), kind);
  }
});

test("freshness states: fresh, due-soon, stale, undated", () => {
  assert.equal(freshnessState(doc({}), now).state, "fresh");
  assert.equal(
    freshnessState(doc({ authorityKind: "regulation", sourceCheckedAt: "2026-12-01T00:00:00Z" }), now).state,
    "due-soon",
  );
  assert.equal(
    freshnessState(doc({ authorityKind: "regulation", sourceCheckedAt: "2026-10-01T00:00:00Z" }), now).state,
    "stale",
  );
  assert.equal(freshnessState(doc({ sourceCheckedAt: null }), now).state, "undated");
});

test("summary measures counts, flags pin drift, states honest scope", () => {
  const report = summarizeCorpus(
    [
      {
        batch: "doe",
        file: "m.json.gz",
        manifest: { collectionKey: "doe", documents: [doc({}), doc({ documentId: "d2" })] },
        pin: { documents: 2, passages: 4 },
      },
      {
        batch: "indiana",
        file: "x.json.gz",
        manifest: { collectionKey: "indiana", documents: [doc({ documentId: "d3", authorityKind: "regulation", sourceCheckedAt: "2026-10-01T00:00:00Z" })] },
        pin: { documents: 9, passages: 9 },
      },
    ],
    now,
  );
  assert.deepEqual(report.totals, {
    manifests: 2,
    documents: 3,
    passages: 6,
    committedDocuments: 3,
    committedPassages: 6,
    duplicateRevisionsCollapsed: 0,
  });
  assert.equal(report.byState.stale, 1);
  assert.equal(report.problems.length, 2);
  assert.match(report.honestState, /cannot advance a recheck clock/);
});

test("runtime state splits from clock state (lane J)", () => {
  const jan1 = new Date("2027-01-01T00:00:00Z");
  // Clock-fresh but runtime-unverified: Indiana electrical transition.
  const transition = doc({
    documentId: "iac-17-1-9",
    title: "675 IAC 17-1.9-1 — incoming edition",
    authorityKind: "regulation",
    effectiveFrom: "2026-11-22",
    sourceCheckedAt: "2026-12-20T00:00:00Z",
  });
  assert.equal(freshnessState(transition, jan1).state, "due-soon");
  assert.equal(runtimeState(transition, jan1), "unverified");
  // Clock-fresh but runtime-stale: superseded plumbing corpus.
  const plumbing = doc({
    documentId: "iac-16-1-4",
    title: "675 IAC 16-1.4-1 — plumbing",
    authorityKind: "regulation",
    effectiveFrom: "2012-12-24",
    sourceCheckedAt: "2026-12-20T00:00:00Z",
  });
  assert.equal(runtimeState(plumbing, jan1), "stale");
  // Regulation with no effective start is runtime-unverified.
  assert.equal(
    runtimeState(doc({ authorityKind: "regulation", effectiveFrom: null }), jan1),
    "unverified",
  );
  const report = summarizeCorpus(
    [{ batch: "indiana", file: "x.json.gz", manifest: { documents: [transition, plumbing] }, pin: { documents: 2, passages: 4 } }],
    jan1,
  );
  assert.deepEqual(report.byRuntimeState, { current: 0, stale: 1, unverified: 1 });
  assert.equal(report.clockRuntimeDivergences.length, 2);
});

test("re-check revisions collapse: headline clock uses latest check, batches stay raw (PR #1842)", () => {
  // Prior corpus copy checked 2026-12-03 (regulation: stale by
  // 2027-01-03) and its identical re-check checked 2027-01-01.
  // Counting both double-counts the document and keeps the old
  // deadline in the headline clock after the re-check publishes.
  const prior = doc({
    documentId: "osha-1",
    authorityKind: "regulation",
    jurisdictionKey: "US",
    applicabilityTags: ["osha"],
    sourceCheckedAt: "2026-12-03T00:00:00Z",
    passages: [{}],
  });
  const recheck = doc({
    ...prior,
    revisionId: "r2",
    sourceCheckedAt: "2027-01-01T00:00:00Z",
  });
  // Same documentId in a different scope is a concurrent revision,
  // never collapsed into the federal one.
  const stateScope = doc({ ...prior, jurisdictionKey: "US-IN", passages: [{}] });
  const report = summarizeCorpus(
    [
      { batch: "indiana", file: "osha.json.gz", manifest: { documents: [prior, stateScope] }, pin: { documents: 2, passages: 2 } },
      { batch: "osha-ecfr-recheck-2027-01-01", file: "recheck.json.gz", manifest: { documents: [recheck] }, pin: { documents: 1, passages: 1 } },
    ],
    new Date("2027-01-03T00:00:00Z"),
  );
  assert.equal(report.totals.committedDocuments, 3);
  assert.equal(report.totals.documents, 2);
  assert.equal(report.totals.duplicateRevisionsCollapsed, 1);
  assert.deepEqual(report.duplicateRevisionsByBatch, { indiana: 1 });
  assert.equal(report.duplicateRevisions[0].supersededByBatch, "osha-ecfr-recheck-2027-01-01");
  // Only the state-scope copy (never re-checked) is stale; the
  // federal document's clock runs from the 2027-01-01 re-check.
  assert.equal(report.byState.stale, 1);
  assert.deepEqual(report.staleDocuments.map((d) => d.batch), ["indiana"]);
  // Per-batch counts stay raw so both manifest sets are visible.
  assert.deepEqual(
    report.batches.map((b) => [b.batch, b.documents]),
    [["indiana", 2], ["osha-ecfr-recheck-2027-01-01", 1]],
  );
  assert.match(report.honestState, /committed re-check does not make an environment fresh/);
});

test("pending re-check never replaces the headline clock before approval (PR #1842)", () => {
  const prior = doc({
    documentId: "osha-1",
    authorityKind: "regulation",
    jurisdictionKey: "US",
    sourceCheckedAt: "2026-12-03T00:00:00Z",
    passages: [{}],
  });
  const recheck = doc({ ...prior, revisionId: "r2", sourceCheckedAt: "2027-01-01T00:00:00Z" });
  const report = summarizeCorpus(
    [
      { batch: "indiana", file: "osha.json.gz", manifest: { documents: [prior] }, pin: { documents: 1, passages: 1 }, eligible: true },
      { batch: "osha-ecfr-recheck-2027-01-01", file: "recheck.json.gz", manifest: { documents: [recheck] }, pin: { documents: 1, passages: 1 }, eligible: false },
    ],
    new Date("2027-01-05T00:00:00Z"),
  );
  // Headline still schedules from the approved prior copy: stale.
  assert.equal(report.totals.documents, 1);
  assert.equal(report.totals.committedDocuments, 2);
  assert.equal(report.totals.duplicateRevisionsCollapsed, 0);
  assert.equal(report.byState.stale, 1);
  // The pending re-check is visible separately, with its own clock.
  assert.equal(report.pendingApproval.documents, 1);
  assert.deepEqual(report.pendingApproval.byBatch, { "osha-ecfr-recheck-2027-01-01": 1 });
  assert.equal(report.pendingApproval.byState["due-soon"], 1);
  assert.match(report.honestState, /never replace the headline clock before approval/);
});
