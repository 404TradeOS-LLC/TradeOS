import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  RECHECK_WINDOW_DAYS,
  freshnessState,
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
        manifest: { collectionKey: "indiana", documents: [doc({ authorityKind: "regulation", sourceCheckedAt: "2026-10-01T00:00:00Z" })] },
        pin: { documents: 9, passages: 9 },
      },
    ],
    now,
  );
  assert.deepEqual(report.totals, { manifests: 2, documents: 3, passages: 6 });
  assert.equal(report.byState.stale, 1);
  assert.equal(report.problems.length, 2);
  assert.match(report.honestState, /cannot advance a recheck clock/);
});
