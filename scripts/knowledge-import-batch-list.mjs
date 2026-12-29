// Ordered approved-manifest batch list for knowledge-import.yml
// batch-all mode (Billy 2026-12-24: remaining manifests under ONE
// production approval instead of one approval per manifest).
//
// Batch membership is an explicit allowlist, never auto-discovery:
// knowledge-manifests/batch-registry.json names every batch directory
// that batch-all may publish, in publish order. A future batch (for
// example a national-code link registry or BLS labor-rate manifests)
// joins Billy's one batched approval only when a reviewer deliberately
// registers its directory there in the same PR that commits its
// reviewer-approved manifests and digests.json pins. A manifest
// directory on disk that is neither registered nor explicitly
// excluded (with a reason) in the registry FAILS this listing, so a
// new batch can never be silently left out of the batched approval —
// and an unregistered directory can never be silently published.
//
// Fail-closed throughout, before anything publishes: malformed
// registry, duplicate/overlapping/traversing directory names, missing
// or empty digests.json, malformed or duplicate pins, a pinned
// manifest missing on disk, an unpinned .json.gz (or stray .json) in a
// registered directory, a symlinked batch dir/manifest, or measured
// document/passage counts that disagree with the pin all throw. The
// pin digest itself is the importer's canonical manifest digest and
// is verified by knowledge-import-run.mjs at publish time; this
// listing verifies the committed bytes gunzip to a manifest whose
// counts match the pin.
//
// CLI:
//   node scripts/knowledge-import-batch-list.mjs
//     Machine listing, one "<manifest> <digest>" line per manifest in
//     publish order (DOE acceptance manifest first). This is the
//     exact format knowledge-import.yml consumes.
//   node scripts/knowledge-import-batch-list.mjs --dry-run
//     Human listing of the same plan: registered batches, excluded
//     directories with reasons, totals. Publishes/collects nothing.
//   node scripts/knowledge-import-batch-list.mjs --json
//     The plan as JSON. Publishes/collects nothing.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

export const BATCH_REGISTRY_FILE = "knowledge-manifests/batch-registry.json";

const DIR_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const FILE_PATTERN = /^[a-z0-9][a-z0-9.-]*\.json$/;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const ACCEPTANCE_MANIFEST = "knowledge-manifests/doe/doe-manifest-04.json.gz";

function fail(message) {
  throw new Error(`[knowledge-batch] ${message}`);
}

function assertPlainObject(value, where) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    fail(`${where} must be a JSON object`);
  }
}

function assertOnlyKeys(value, allowed, where) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      fail(`${where} has unknown key "${key}" (allowed: ${allowed.join(", ")})`);
    }
  }
}

function assertDirName(dir, where) {
  if (typeof dir !== "string" || !DIR_PATTERN.test(dir)) {
    fail(
      `${where} dir ${JSON.stringify(dir)} is invalid: a batch directory ` +
        `name is lowercase letters, digits, and hyphens only (no path separators)`,
    );
  }
}

function assertNonEmptyString(value, where) {
  if (typeof value !== "string" || value.trim() === "") {
    fail(`${where} must be a non-empty string`);
  }
}

/**
 * Load and validate knowledge-manifests/batch-registry.json.
 * Returns { batches: [{dir, description}], excluded: [{dir, reason}] }.
 */
export function loadBatchRegistry(repoRoot) {
  const registryPath = path.join(repoRoot, BATCH_REGISTRY_FILE);
  let raw;
  try {
    raw = fs.readFileSync(registryPath, "utf8");
  } catch {
    fail(
      `${BATCH_REGISTRY_FILE} is missing: batch-all membership is an explicit ` +
        `allowlist and never falls back to auto-discovery`,
    );
  }
  let registry;
  try {
    registry = JSON.parse(raw);
  } catch (error) {
    fail(`${BATCH_REGISTRY_FILE} is not valid JSON: ${error.message}`);
  }
  assertPlainObject(registry, BATCH_REGISTRY_FILE);
  assertOnlyKeys(registry, ["version", "batches", "excluded"], BATCH_REGISTRY_FILE);
  if (registry.version !== 1) {
    fail(`${BATCH_REGISTRY_FILE} version must be 1, got ${JSON.stringify(registry.version)}`);
  }
  if (!Array.isArray(registry.batches) || registry.batches.length === 0) {
    fail(`${BATCH_REGISTRY_FILE} batches must be a non-empty array`);
  }
  const excludedRaw = registry.excluded ?? [];
  if (!Array.isArray(excludedRaw)) {
    fail(`${BATCH_REGISTRY_FILE} excluded must be an array`);
  }

  const batches = registry.batches.map((entry, index) => {
    const where = `${BATCH_REGISTRY_FILE} batches[${index}]`;
    assertPlainObject(entry, where);
    assertOnlyKeys(entry, ["dir", "description"], where);
    assertDirName(entry.dir, where);
    assertNonEmptyString(entry.description, `${where}.description`);
    return { dir: entry.dir, description: entry.description };
  });
  const excluded = excludedRaw.map((entry, index) => {
    const where = `${BATCH_REGISTRY_FILE} excluded[${index}]`;
    assertPlainObject(entry, where);
    assertOnlyKeys(entry, ["dir", "reason"], where);
    assertDirName(entry.dir, where);
    assertNonEmptyString(entry.reason, `${where}.reason`);
    return { dir: entry.dir, reason: entry.reason };
  });

  const seen = new Map();
  for (const [kind, list] of [
    ["batches", batches],
    ["excluded", excluded],
  ]) {
    for (const { dir } of list) {
      if (seen.has(dir)) {
        fail(
          `${BATCH_REGISTRY_FILE} lists directory "${dir}" in both ${seen.get(dir)} ` +
            `and ${kind}: a directory is registered for batch-all or excluded, never both, never twice`,
        );
      }
      seen.set(dir, kind);
    }
  }
  return { batches, excluded };
}

function manifestDirsOnDisk(manifestsRoot) {
  let names;
  try {
    names = fs.readdirSync(manifestsRoot);
  } catch {
    fail("knowledge-manifests/ directory is missing");
  }
  const dirs = [];
  for (const name of names.sort()) {
    const full = path.join(manifestsRoot, name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      fail(`knowledge-manifests/${name} is a symlink: batch directories must be real committed directories`);
    }
    if (!stat.isDirectory()) continue;
    const files = fs.readdirSync(full);
    // A directory counts as a manifest directory when it carries a
    // digests.json or any gzipped manifest. Anything else (docs-only)
    // is not batch material and needs no registry decision.
    if (files.includes("digests.json") || files.some((f) => f.endsWith(".json.gz"))) {
      dirs.push(name);
    }
  }
  return dirs;
}

function readRegisteredBatch(repoRoot, { dir, description }) {
  const batchDir = path.join(repoRoot, "knowledge-manifests", dir);
  let files;
  try {
    files = fs.readdirSync(batchDir);
  } catch {
    fail(
      `registered batch directory knowledge-manifests/${dir}/ does not exist: ` +
        `register a batch only in the PR that commits its manifests, or remove the registry entry`,
    );
  }
  const digestsPath = path.join(batchDir, "digests.json");
  let rows;
  try {
    rows = JSON.parse(fs.readFileSync(digestsPath, "utf8"));
  } catch (error) {
    fail(`knowledge-manifests/${dir}/digests.json is missing or invalid JSON: ${error.message}`);
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    fail(`knowledge-manifests/${dir}/digests.json is empty or malformed`);
  }

  const entries = [];
  const pinnedFiles = new Set();
  for (const row of rows) {
    assertPlainObject(row, `knowledge-manifests/${dir}/digests.json entry`);
    if (!FILE_PATTERN.test(row.file ?? "") || !DIGEST_PATTERN.test(row.digest ?? "")) {
      fail(`malformed digest entry in ${dir}: ${JSON.stringify(row)}`);
    }
    if (!Number.isInteger(row.documents) || row.documents <= 0) {
      fail(`digest entry ${dir}/${row.file} must pin a positive integer documents count`);
    }
    if (!Number.isInteger(row.passages) || row.passages <= 0) {
      fail(`digest entry ${dir}/${row.file} must pin a positive integer passages count`);
    }
    if (pinnedFiles.has(row.file)) {
      fail(`knowledge-manifests/${dir}/digests.json pins ${row.file} twice`);
    }
    pinnedFiles.add(row.file);

    const manifestRel = `knowledge-manifests/${dir}/${row.file}.gz`;
    const manifestPath = path.join(repoRoot, manifestRel);
    let stat;
    try {
      stat = fs.lstatSync(manifestPath);
    } catch {
      fail(`pinned manifest ${manifestRel} is missing on disk`);
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      fail(`pinned manifest ${manifestRel} is not a regular committed file`);
    }
    let manifest;
    try {
      manifest = JSON.parse(zlib.gunzipSync(fs.readFileSync(manifestPath)).toString("utf8"));
    } catch (error) {
      fail(`pinned manifest ${manifestRel} does not gunzip to JSON: ${error.message}`);
    }
    const documents = Array.isArray(manifest?.documents) ? manifest.documents : null;
    if (!documents) {
      fail(`pinned manifest ${manifestRel} has no documents array`);
    }
    const passages = documents.reduce(
      (sum, doc) => sum + (Array.isArray(doc?.passages) ? doc.passages.length : 0),
      0,
    );
    if (documents.length !== row.documents || passages !== row.passages) {
      fail(
        `pinned manifest ${manifestRel} measures ${documents.length} documents / ` +
          `${passages} passages but digests.json pins ${row.documents} / ${row.passages}`,
      );
    }
    entries.push({
      batch: dir,
      manifest: manifestRel,
      digest: row.digest,
      documents: row.documents,
      passages: row.passages,
    });
  }

  for (const file of files.sort()) {
    if (file.endsWith(".json.gz") && !pinnedFiles.has(file.replace(/\.gz$/, ""))) {
      fail(
        `knowledge-manifests/${dir}/${file} has no digests.json pin: pin it in the ` +
          `same PR or remove it, so batch-all never silently skips a committed manifest`,
      );
    }
    if (file.endsWith(".json") && file !== "digests.json") {
      fail(
        `knowledge-manifests/${dir}/${file} is an uncompressed JSON file in a registered ` +
          `batch directory: committed manifests are .json.gz with a digests.json pin`,
      );
    }
  }

  return { dir, description, manifests: entries };
}

/**
 * The full batch-all plan: registered batches in registry order,
 * excluded directories with reasons, and the flat publish-ordered
 * entry list (DOE acceptance manifest first, stable for the rest).
 * Throws on any registry/disk disagreement — see header.
 */
export function batchPlan(repoRoot) {
  const registry = loadBatchRegistry(repoRoot);
  const manifestsRoot = path.join(repoRoot, "knowledge-manifests");
  const onDisk = manifestDirsOnDisk(manifestsRoot);
  const decided = new Set([
    ...registry.batches.map((b) => b.dir),
    ...registry.excluded.map((e) => e.dir),
  ]);
  for (const dir of onDisk) {
    if (!decided.has(dir)) {
      fail(
        `knowledge-manifests/${dir}/ contains manifests but is not in ` +
          `${BATCH_REGISTRY_FILE}: register it in "batches" (with a description) in the ` +
          `same PR that commits its reviewer-approved manifests so it joins the one ` +
          `batched approval, or list it in "excluded" with a reason if it must stay ` +
          `held. Batch-all never auto-discovers and never silently skips a directory.`,
      );
    }
  }
  for (const { dir } of registry.excluded) {
    if (!onDisk.includes(dir)) {
      fail(
        `${BATCH_REGISTRY_FILE} excludes "${dir}" but knowledge-manifests/${dir}/ ` +
          `has no manifests on disk: remove the stale exclusion`,
      );
    }
  }

  const batches = registry.batches.map((batch) => readRegisteredBatch(repoRoot, batch));
  const entries = batches.flatMap((batch) => batch.manifests);
  const seenManifests = new Set();
  const seenDigests = new Set();
  for (const entry of entries) {
    if (seenManifests.has(entry.manifest)) fail(`batch lists ${entry.manifest} twice`);
    if (seenDigests.has(entry.digest)) {
      fail(`batch pins digest ${entry.digest} for more than one manifest (${entry.manifest})`);
    }
    seenManifests.add(entry.manifest);
    seenDigests.add(entry.digest);
  }
  // DOE acceptance batch first; stable for the rest.
  const acceptance = entries.findIndex((e) => e.manifest === ACCEPTANCE_MANIFEST);
  if (acceptance > 0) entries.unshift(entries.splice(acceptance, 1)[0]);

  const excluded = registry.excluded.map(({ dir, reason }) => ({
    dir,
    reason,
    manifestsOnDisk: fs
      .readdirSync(path.join(manifestsRoot, dir))
      .filter((f) => f.endsWith(".json.gz")).length,
  }));

  return {
    registryFile: BATCH_REGISTRY_FILE,
    batches,
    excluded,
    entries,
    totals: {
      batches: batches.length,
      manifests: entries.length,
      documents: entries.reduce((sum, e) => sum + e.documents, 0),
      passages: entries.reduce((sum, e) => sum + e.passages, 0),
    },
  };
}

/** Publish-ordered entries: [{batch, manifest, digest, documents, passages}]. */
export function batchManifests(repoRoot) {
  return batchPlan(repoRoot).entries;
}

/** Human dry-run listing of a plan. Publishes and collects nothing. */
export function formatBatchDryRun(plan) {
  const lines = [
    `[knowledge-batch] dry-run listing from ${plan.registryFile} (explicit allowlist, no auto-discovery)`,
    `[knowledge-batch] ${plan.totals.manifests} manifests in ${plan.totals.batches} registered batches: ` +
      `${plan.totals.documents} documents, ${plan.totals.passages} passages`,
  ];
  for (const batch of plan.batches) {
    const documents = batch.manifests.reduce((sum, e) => sum + e.documents, 0);
    const passages = batch.manifests.reduce((sum, e) => sum + e.passages, 0);
    lines.push(
      `  ${batch.dir}/ — ${batch.description} ` +
        `(${batch.manifests.length} manifests, ${documents} docs, ${passages} passages)`,
    );
  }
  if (plan.excluded.length === 0) {
    lines.push("  excluded: none");
  } else {
    for (const entry of plan.excluded) {
      lines.push(
        `  excluded: ${entry.dir}/ (${entry.manifestsOnDisk} manifests on disk, NOT published) — ${entry.reason}`,
      );
    }
  }
  lines.push("[knowledge-batch] publish order (batch-all, one environment approval):");
  plan.entries.forEach((entry, index) => {
    lines.push(`  ${index + 1}. ${entry.manifest} ${entry.digest}`);
  });
  lines.push(
    "[knowledge-batch] dry-run only: nothing collected, nothing published. " +
      "A new batch joins this list only by deliberate registration in " +
      `${plan.registryFile} in the same PR as its reviewer-approved manifests.`,
  );
  return lines.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2);
  const known = ["--dry-run", "--list", "--json", "--help"];
  const unknown = args.filter((arg) => !known.includes(arg));
  if (unknown.length > 0 || args.length > 1) {
    console.error(
      `usage: node scripts/knowledge-import-batch-list.mjs [--dry-run|--json]\n` +
        `unknown argument(s): ${args.join(" ")}`,
    );
    process.exit(2);
  }
  try {
    const plan = batchPlan(repoRoot);
    if (args[0] === "--help") {
      console.log(
        "usage: node scripts/knowledge-import-batch-list.mjs [--dry-run|--json]\n" +
          "  (no flag)  machine listing: \"<manifest> <digest>\" per line, publish order\n" +
          "  --dry-run  human listing of the registered batches, exclusions, and publish order\n" +
          "  --json     the same plan as JSON\n" +
          `Batch membership is the explicit allowlist in ${BATCH_REGISTRY_FILE}; ` +
          "nothing here collects or publishes.",
      );
    } else if (args[0] === "--dry-run" || args[0] === "--list") {
      console.log(formatBatchDryRun(plan));
    } else if (args[0] === "--json") {
      console.log(JSON.stringify(plan, null, 2));
    } else {
      for (const entry of plan.entries) {
        console.log(`${entry.manifest} ${entry.digest}`);
      }
    }
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
