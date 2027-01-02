import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  BATCH_REGISTRY_FILE,
  batchManifests,
  batchPlan,
  formatBatchDryRun,
  loadBatchRegistry,
} from "../knowledge-import-batch-list.mjs";

// Batch-all membership is an explicit allowlist
// (knowledge-manifests/batch-registry.json): a future batch joins
// Billy's one batched approval only by deliberate registration, and a
// manifest directory that is neither registered nor excluded with a
// reason fails the listing instead of being silently skipped.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const digest = (seed) => createHash("sha256").update(seed).digest("hex");

function writeManifest(repoRoot, dir, file, { documents = 1, passages = 1, pin = {} } = {}) {
  const batchDir = path.join(repoRoot, "knowledge-manifests", dir);
  fs.mkdirSync(batchDir, { recursive: true });
  const manifest = {
    documents: Array.from({ length: documents }, (_, i) => ({
      documentId: `${dir}-${file}-${i}`,
      passages: Array.from({ length: i === 0 ? passages : 0 }, () => ({})),
    })),
  };
  fs.writeFileSync(
    path.join(batchDir, `${file}.gz`),
    zlib.gzipSync(JSON.stringify(manifest)),
  );
  const digestsPath = path.join(batchDir, "digests.json");
  const rows = fs.existsSync(digestsPath) ? JSON.parse(fs.readFileSync(digestsPath, "utf8")) : [];
  rows.push({ file, digest: digest(`${dir}/${file}`), documents, passages, ...pin });
  fs.writeFileSync(digestsPath, JSON.stringify(rows, null, 2));
  return rows[rows.length - 1];
}

function fixture({ batches, excluded = [] }) {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-batch-"));
  fs.mkdirSync(path.join(repoRoot, "knowledge-manifests"), { recursive: true });
  fs.writeFileSync(
    path.join(repoRoot, BATCH_REGISTRY_FILE),
    JSON.stringify({ version: 1, batches, excluded }, null, 2),
  );
  return repoRoot;
}

const batch = (dir) => ({ dir, description: `${dir} batch (test fixture)` });

test("real registry: 38 manifests, four batches in order, DOE acceptance first", () => {
  const registry = loadBatchRegistry(root);
  assert.deepEqual(
    registry.batches.map((b) => b.dir),
    ["doe", "indiana", "archive", "manufacturer"],
  );
  assert.deepEqual(
    registry.excluded.map((e) => e.dir),
    ["indiana-governing", "osha-ecfr-recheck-2027-01-01", "indiana-recollect", "national-registry", "labor-rates"],
  );

  const plan = batchPlan(root);
  assert.deepEqual(plan.totals, {
    batches: 4,
    manifests: 38,
    documents: 1372,
    passages: 9222,
  });
  assert.equal(plan.entries[0].manifest, "knowledge-manifests/doe/doe-manifest-04.json.gz");
  assert.deepEqual(
    plan.batches.map((b) => [b.dir, b.manifests.length]),
    [
      ["doe", 4],
      ["indiana", 9],
      ["archive", 17],
      ["manufacturer", 8],
    ],
  );
  // batchManifests stays the publish-ordered flat list the workflow consumes.
  assert.deepEqual(batchManifests(root), plan.entries);
});

test("a deliberately registered future batch joins the batch in registry order", () => {
  const repoRoot = fixture({
    batches: [batch("doe"), batch("national-registry"), batch("labor-rates")],
  });
  writeManifest(repoRoot, "doe", "doe-manifest-04.json", { documents: 2, passages: 3 });
  writeManifest(repoRoot, "national-registry", "national-codes-icc.json");
  writeManifest(repoRoot, "national-registry", "national-codes-nfpa.json");
  writeManifest(repoRoot, "labor-rates", "bls-oews.json", { documents: 4, passages: 5 });

  const plan = batchPlan(repoRoot);
  assert.deepEqual(
    plan.entries.map((e) => e.manifest),
    [
      "knowledge-manifests/doe/doe-manifest-04.json.gz",
      "knowledge-manifests/national-registry/national-codes-icc.json.gz",
      "knowledge-manifests/national-registry/national-codes-nfpa.json.gz",
      "knowledge-manifests/labor-rates/bls-oews.json.gz",
    ],
  );
  assert.equal(plan.totals.documents, 2 + 1 + 1 + 4);
  assert.match(formatBatchDryRun(plan), /national-registry\/ — .*\(2 manifests/);
  assert.match(formatBatchDryRun(plan), /dry-run only: nothing collected, nothing published/);
});

test("an unregistered manifest directory fails instead of being silently skipped", () => {
  const repoRoot = fixture({ batches: [batch("doe")] });
  writeManifest(repoRoot, "doe", "doe-manifest-04.json");
  writeManifest(repoRoot, "national-registry", "national-codes-icc.json");
  assert.throws(
    () => batchPlan(repoRoot),
    /knowledge-manifests\/national-registry\/ contains manifests but is not in .*batch-registry\.json/s,
  );
  assert.throws(() => batchPlan(repoRoot), /never silently skips/);
});

test("an excluded directory stays out of the batch and is listed with its reason", () => {
  const repoRoot = fixture({
    batches: [batch("doe")],
    excluded: [{ dir: "held-scenarios", reason: "eval material, never search (held)" }],
  });
  writeManifest(repoRoot, "doe", "doe-manifest-04.json");
  writeManifest(repoRoot, "held-scenarios", "scenarios-01.json");

  const plan = batchPlan(repoRoot);
  assert.deepEqual(
    plan.entries.map((e) => e.batch),
    ["doe"],
  );
  assert.deepEqual(plan.excluded, [
    { dir: "held-scenarios", reason: "eval material, never search (held)", manifestsOnDisk: 1 },
  ]);
  assert.match(formatBatchDryRun(plan), /excluded: held-scenarios\/ .*NOT published.*eval material/);
});

test("registry validation fails closed on malformed allowlists", () => {
  const cases = [
    [{ version: 2, batches: [batch("doe")] }, /version must be 1/],
    [{ version: 1, batches: [] }, /batches must be a non-empty array/],
    [{ version: 1, batches: [batch("../doe")] }, /dir .* is invalid/],
    [{ version: 1, batches: [batch("doe"), batch("doe")] }, /never both, never twice/],
    [
      { version: 1, batches: [batch("doe")], excluded: [{ dir: "doe", reason: "x" }] },
      /never both, never twice/,
    ],
    [{ version: 1, batches: [{ dir: "doe" }] }, /description must be a non-empty string/],
    [
      { version: 1, batches: [batch("doe")], excluded: [{ dir: "held", reason: " " }] },
      /reason must be a non-empty string/,
    ],
    [{ version: 1, batches: [batch("doe")], batch: [] }, /unknown key "batch"/],
    [{ version: 1, batches: [{ ...batch("doe"), enabled: true }] }, /unknown key "enabled"/],
  ];
  for (const [registry, pattern] of cases) {
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-batch-"));
    fs.mkdirSync(path.join(repoRoot, "knowledge-manifests"), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, BATCH_REGISTRY_FILE), JSON.stringify(registry));
    assert.throws(() => loadBatchRegistry(repoRoot), pattern, JSON.stringify(registry));
  }

  const missing = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-batch-"));
  assert.throws(() => loadBatchRegistry(missing), /never falls back to auto-discovery/);
});

test("registered batch contents fail closed before anything publishes", () => {
  // Registered but not yet committed.
  let repoRoot = fixture({ batches: [batch("national-registry")] });
  assert.throws(() => batchPlan(repoRoot), /does not exist: register a batch only/);

  // Pinned manifest missing on disk.
  repoRoot = fixture({ batches: [batch("doe")] });
  writeManifest(repoRoot, "doe", "doe-manifest-04.json");
  fs.rmSync(path.join(repoRoot, "knowledge-manifests/doe/doe-manifest-04.json.gz"));
  assert.throws(() => batchPlan(repoRoot), /pinned manifest .* is missing on disk/);

  // Unpinned manifest in a registered directory.
  repoRoot = fixture({ batches: [batch("doe")] });
  writeManifest(repoRoot, "doe", "doe-manifest-04.json");
  fs.writeFileSync(
    path.join(repoRoot, "knowledge-manifests/doe/extra.json.gz"),
    zlib.gzipSync(JSON.stringify({ documents: [] })),
  );
  assert.throws(() => batchPlan(repoRoot), /extra\.json\.gz has no digests\.json pin/);

  // Pin counts disagree with the committed bytes.
  repoRoot = fixture({ batches: [batch("doe")] });
  writeManifest(repoRoot, "doe", "doe-manifest-04.json", { documents: 1, passages: 1, pin: { passages: 9 } });
  assert.throws(() => batchPlan(repoRoot), /measures 1 documents \/ 1 passages but digests\.json pins 1 \/ 9/);

  // Malformed digest pin.
  repoRoot = fixture({ batches: [batch("doe")] });
  writeManifest(repoRoot, "doe", "doe-manifest-04.json", { pin: { digest: "not-a-digest" } });
  assert.throws(() => batchPlan(repoRoot), /malformed digest entry/);

  // Stale exclusion for a directory with no manifests.
  repoRoot = fixture({
    batches: [batch("doe")],
    excluded: [{ dir: "held", reason: "held" }],
  });
  writeManifest(repoRoot, "doe", "doe-manifest-04.json");
  assert.throws(() => batchPlan(repoRoot), /remove the stale exclusion/);
});

test("CLI: machine listing unchanged, --dry-run lists, unknown flags exit 2", () => {
  const script = path.join(root, "scripts/knowledge-import-batch-list.mjs");

  const machine = spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" });
  assert.equal(machine.status, 0, machine.stderr);
  const lines = machine.stdout.trim().split("\n");
  assert.equal(lines.length, 38);
  for (const line of lines) {
    assert.match(line, /^knowledge-manifests\/[a-z-]+\/[a-z0-9.-]+\.json\.gz [0-9a-f]{64}$/);
  }
  assert.match(lines[0], /doe-manifest-04\.json\.gz/);

  const dryRun = spawnSync(process.execPath, [script, "--dry-run"], { cwd: root, encoding: "utf8" });
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /38 manifests in 4 registered batches: 1372 documents, 9222 passages/);
  assert.match(dryRun.stdout, /excluded: indiana-governing\/ \(1 manifests on disk, NOT published\)/);
  assert.match(dryRun.stdout, /excluded: national-registry\/ \(2 manifests on disk, NOT published\)/);
  assert.match(dryRun.stdout, /excluded: labor-rates\/ \(3 manifests on disk, NOT published\)/);
  assert.match(dryRun.stdout, /nothing collected, nothing published/);

  const unknown = spawnSync(process.execPath, [script, "--publish"], { cwd: root, encoding: "utf8" });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /usage:/);
});

test("workflow batch-all consumes the registry listing and prints the dry-run plan", () => {
  const workflow = fs.readFileSync(
    path.join(root, ".github/workflows/knowledge-import.yml"),
    "utf8",
  );
  assert.match(workflow, /batch-registry\.json/);
  assert.equal(
    workflow.match(/^\s+node scripts\/knowledge-import-batch-list\.mjs --dry-run$/gm)?.length,
    2,
  );
  assert.equal(workflow.match(/knowledge-import-batch-list\.mjs > /g)?.length, 2);
});
