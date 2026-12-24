// Ordered approved-manifest batch list for knowledge-import.yml
// batch mode (Billy 2026-12-24: remaining manifests under ONE
// production approval instead of one approval per manifest).
// Order: DOE acceptance manifest-04 first (duplicate no-op if
// already published), then DOE 01-03, Indiana, archive, manufacturer
// link registry — each with its digest pinned from the committed
// digests.json beside the manifests. Fail-closed on any malformed
// entry; the workflow loop stops at the first failed publish.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BATCH_DIRS = ["doe", "indiana", "archive", "manufacturer"];

export function batchManifests(repoRoot) {
  const entries = [];
  for (const dir of BATCH_DIRS) {
    const digestsPath = path.join(repoRoot, "knowledge-manifests", dir, "digests.json");
    const rows = JSON.parse(fs.readFileSync(digestsPath, "utf8"));
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error(`knowledge-manifests/${dir}/digests.json is empty or malformed`);
    }
    for (const row of rows) {
      if (!/^[a-z0-9][a-z0-9.-]*\.json$/.test(row.file ?? "") || !/^[0-9a-f]{64}$/.test(row.digest ?? "")) {
        throw new Error(`malformed digest entry in ${dir}: ${JSON.stringify(row)}`);
      }
      entries.push({
        manifest: `knowledge-manifests/${dir}/${row.file}.gz`,
        digest: row.digest,
      });
    }
  }
  // DOE acceptance batch first; stable for the rest.
  const acceptance = entries.findIndex((e) => e.manifest.endsWith("doe-manifest-04.json.gz"));
  if (acceptance > 0) entries.unshift(entries.splice(acceptance, 1)[0]);
  return entries;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const entry of batchManifests(repoRoot)) {
    console.log(`${entry.manifest} ${entry.digest}`);
  }
}
