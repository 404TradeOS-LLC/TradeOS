#!/usr/bin/env node
// Restore-verify for a storage backup export (see
// docs/operations/STORAGE_BACKUP_AND_RPO_RTO_PACKET.md).
//
// This tool proves an export can be restored; it does NOT upload anything
// to Supabase. It materializes the export's objects into a fresh local
// directory (the staging area a later, separately gated upload would read
// from), then re-hashes the restored tree against the manifest. The
// upload into a disposable/target project's `project-files` bucket, the
// bucket-posture check, and anonymous-denial proof stay manual/gated steps
// in the drill runbook — this tool never holds credentials.
//
// Safety contract (fail-closed, dry-run by default):
// - The export must pass verifyExport before anything is planned or copied.
// - Dry-run is the default: verify + orphan analysis + plan, writes nothing.
//   Copying requires explicit `--execute`.
// - The target must not exist or be empty, must not contain or be contained
//   by the export directory, and files are create-exclusive (`wx`),
//   owner-only (0600/0700). Nothing is ever overwritten or deleted; a
//   failed restore leaves a partial tree with no receipt, which fails
//   re-verification rather than looking complete.
// - `--row-paths <file.json>` takes the storage paths a restored database
//   references (JSON array of strings, or of objects with `storage_path` /
//   `storagePath` / `path`). Rows whose object is missing from the export
//   are a FAIL — that is the orphan direction that breaks the app.
//   Objects no row references are reported; they fail only under
//   `--strict-orphans` (an export newer than the DB restore point
//   legitimately contains some).
// - `--receipt-out <path>` (outside the target) writes a JSON receipt
//   create-exclusive, only after the restored tree re-verifies.
// - Exit codes match the exporter: 0 = plan ok / restored+verified,
//   1 = verified failure, 2 = blocked (usage/guards). A skip is never a pass.
//
// Usage:
//   node scripts/storage-backup-restore.mjs --export-dir <dir> \
//     [--row-paths rows.json] [--strict-orphans]
//   node scripts/storage-backup-restore.mjs --export-dir <dir> \
//     --target-dir <fresh-dir> --execute [--receipt-out receipt.json]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertFreshDest,
  fsyncDirSync,
  isWithin,
  sha256FileSync,
  validateObjectPath,
  verifyExport,
  writeFileExclusiveSync,
} from "./storage-backup-export.mjs";

// Normalize a row-paths JSON payload to a sorted unique list of paths.
// Anything unrecognized is an error, never silently dropped: a dropped row
// would hide exactly the missing-object failure this check exists to catch.
export function parseRowPaths(payload) {
  if (!Array.isArray(payload)) {
    return { ok: false, reason: "row-paths file must be a JSON array" };
  }
  const paths = [];
  for (const [index, item] of payload.entries()) {
    let value = null;
    if (typeof item === "string") value = item;
    else if (item && typeof item === "object") {
      value = item.storage_path ?? item.storagePath ?? item.path ?? null;
    }
    if (typeof value !== "string" || value === "") {
      return { ok: false, reason: `row-paths entry ${index} has no usable storage path` };
    }
    const check = validateObjectPath(value);
    if (!check.ok) return { ok: false, reason: `row-paths entry ${index}: ${check.reason}` };
    paths.push(value);
  }
  return { ok: true, paths: [...new Set(paths)].sort() };
}

// Both orphan directions between DB-referenced paths and export objects.
export function analyzeOrphans(manifest, rowPaths) {
  const objectPaths = new Set((manifest.objects ?? []).map((o) => o.path));
  const referenced = new Set(rowPaths);
  return {
    missingObjects: rowPaths.filter((p) => !objectPaths.has(p)).sort(),
    unreferencedObjects: [...objectPaths].filter((p) => !referenced.has(p)).sort(),
    referencedCount: referenced.size,
  };
}

// Re-hash a restored tree (objects at the target root, no manifest) against
// the export manifest. Extra/missing/tampered/symlinked entries fail.
export function verifyRestoredTree(targetDir, manifest) {
  const problems = [];
  if (!fs.existsSync(targetDir) || fs.lstatSync(targetDir).isSymbolicLink() || !fs.lstatSync(targetDir).isDirectory()) {
    return { status: "fail", problems: ["restored target does not exist or is not a plain directory"] };
  }
  const expected = new Map((manifest.objects ?? []).map((o) => [o.path, o]));
  const present = new Map();
  const visit = (dir, prefix) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) problems.push(`symlink in restored tree is refused: ${rel}`);
      else if (stat.isDirectory()) visit(full, rel);
      else if (stat.isFile()) present.set(rel, { full, size: stat.size });
      else problems.push(`non-regular file in restored tree: ${rel}`);
    }
  };
  visit(targetDir, "");
  for (const [objectPath, entry] of expected) {
    const found = present.get(objectPath);
    if (!found) {
      problems.push(`missing restored object: ${objectPath}`);
    } else if (found.size !== entry.sizeBytes) {
      problems.push(`size mismatch: ${objectPath} manifest ${entry.sizeBytes}, restored ${found.size}`);
    } else if (sha256FileSync(found.full) !== entry.sha256) {
      problems.push(`sha256 mismatch: ${objectPath}`);
    }
  }
  for (const rel of present.keys()) {
    if (!expected.has(rel)) problems.push(`unexpected extra file in restored tree: ${rel}`);
  }
  return { status: problems.length === 0 ? "pass" : "fail", problems };
}

export function runRestore(options) {
  const {
    exportDir = null,
    targetDir = null,
    execute = false,
    rowPaths = null,
    strictOrphans = false,
    receiptOut = null,
    now = () => new Date(),
  } = options;

  const blocked = (reason) => ({ status: "blocked", reason });
  if (!exportDir) return blocked("--export-dir <dir> is required");
  if (execute && !targetDir) return blocked("--execute requires --target-dir <fresh-dir>");
  if (receiptOut && !execute) return blocked("--receipt-out requires --execute (a dry-run writes nothing)");
  if (targetDir) {
    const exportAbs = path.resolve(exportDir);
    const targetAbs = path.resolve(targetDir);
    if (isWithin(targetAbs, exportAbs) || isWithin(exportAbs, targetAbs)) {
      return blocked("target and export directories must not contain one another");
    }
  }
  if (receiptOut && targetDir && isWithin(path.resolve(receiptOut), path.resolve(targetDir))) {
    return blocked("--receipt-out must be outside the target directory (the target is the bucket staging tree)");
  }
  if (receiptOut && fs.existsSync(receiptOut)) {
    return blocked("--receipt-out already exists; refusing to overwrite a receipt");
  }

  const verified = verifyExport(exportDir);
  if (verified.status !== "pass") {
    return { status: "fail", reason: `export does not verify: ${verified.problems.join("; ")}`, problems: verified.problems };
  }
  const { manifest } = verified;

  let orphans = null;
  if (rowPaths !== null) {
    orphans = analyzeOrphans(manifest, rowPaths);
    if (orphans.missingObjects.length > 0) {
      return {
        status: "fail",
        reason: `${orphans.missingObjects.length} database row(s) reference objects missing from the export`,
        orphans,
        totals: verified.totals,
      };
    }
    if (strictOrphans && orphans.unreferencedObjects.length > 0) {
      return {
        status: "fail",
        reason: `${orphans.unreferencedObjects.length} export object(s) are referenced by no row (--strict-orphans)`,
        orphans,
        totals: verified.totals,
      };
    }
  }

  if (!execute) {
    return { status: "dry-run", totals: verified.totals, orphans, manifestSha256: verified.manifestSha256 };
  }

  try {
    assertFreshDest(targetDir);
  } catch (error) {
    return blocked(error.message);
  }

  try {
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
    for (const entry of manifest.objects) {
      const source = path.join(exportDir, "objects", ...entry.path.split("/"));
      const target = path.join(targetDir, ...entry.path.split("/"));
      if (!isWithin(path.resolve(target), path.resolve(targetDir))) {
        throw new Error(`object path escapes the target directory: "${entry.path}"`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      // Copy create-exclusive, then hash the copy: a short/corrupt copy is
      // caught per-object, and the full-tree re-verify below is the bar.
      const fd = fs.openSync(target, "wx", 0o600);
      try {
        fs.writeFileSync(fd, fs.readFileSync(source));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (sha256FileSync(target) !== entry.sha256) {
        throw new Error(`restored object failed hash check: "${entry.path}" (partial tree left in place, no receipt)`);
      }
    }
  } catch (error) {
    return { status: "fail", reason: error.message, totals: verified.totals, orphans };
  }

  const reverify = verifyRestoredTree(targetDir, manifest);
  if (reverify.status !== "pass") {
    return { status: "fail", reason: `restored tree does not re-verify: ${reverify.problems.join("; ")}`, problems: reverify.problems };
  }
  fsyncDirSync(targetDir);

  const receipt = {
    kind: "tradeos-storage-restore-receipt",
    restoredAt: now().toISOString(),
    manifestSha256: verified.manifestSha256,
    source: manifest.source,
    exportedAt: manifest.exportedAt,
    totals: verified.totals,
    orphans: orphans
      ? {
          referencedRows: orphans.referencedCount,
          missingObjects: orphans.missingObjects.length,
          unreferencedObjects: orphans.unreferencedObjects.length,
        }
      : null,
    // Paths embed tenant/org ids; the receipt records counts + manifest
    // hash only, never the path list.
    note: "Local restore-verify only. Bucket upload, posture check, and anonymous-denial proof are separate gated drill steps.",
  };
  if (receiptOut) {
    try {
      writeFileExclusiveSync(receiptOut, Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, "utf8"));
    } catch (error) {
      return { status: "fail", reason: `restore verified but receipt write failed: ${error.message}`, totals: verified.totals, orphans };
    }
  }
  return { status: "restored", totals: verified.totals, orphans, receipt, manifestSha256: verified.manifestSha256 };
}

const VALUE_FLAGS = new Set(["export-dir", "target-dir", "row-paths", "receipt-out"]);
const BOOLEAN_FLAGS = new Set(["execute", "strict-orphans", "show-paths", "help"]);

export function parseRestoreArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) return { error: `unexpected argument "${token}"` };
    const name = token.slice(2);
    if (BOOLEAN_FLAGS.has(name)) args[name] = true;
    else if (VALUE_FLAGS.has(name)) {
      if (i + 1 >= argv.length) return { error: `--${name} requires a value` };
      args[name] = argv[i + 1];
      i += 1;
    } else return { error: `unknown flag --${name} (fail-closed: refusing to guess)` };
  }
  return { args };
}

export function main(argv = process.argv.slice(2), io = console) {
  const { args, error } = parseRestoreArgs(argv);
  if (error) {
    io.error(`BLOCKED: ${error}`);
    return 2;
  }
  if (args.help) {
    io.log("Usage: storage-backup-restore.mjs --export-dir <dir> [--row-paths rows.json] [--target-dir <fresh-dir> --execute]  (dry-run by default; see file header)");
    return 0;
  }
  let rowPaths = null;
  if (args["row-paths"]) {
    let payload;
    try {
      payload = JSON.parse(fs.readFileSync(args["row-paths"], "utf8"));
    } catch {
      io.error("BLOCKED: --row-paths could not be read as JSON");
      return 2;
    }
    const parsed = parseRowPaths(payload);
    if (!parsed.ok) {
      io.error(`BLOCKED: ${parsed.reason}`);
      return 2;
    }
    rowPaths = parsed.paths;
  }
  const result = runRestore({
    exportDir: args["export-dir"] ?? null,
    targetDir: args["target-dir"] ?? null,
    execute: args.execute === true,
    rowPaths,
    strictOrphans: args["strict-orphans"] === true,
    receiptOut: args["receipt-out"] ?? null,
  });
  if (result.status === "blocked") {
    io.error(`BLOCKED (fail-closed — nothing restored, not a pass): ${result.reason}`);
    return 2;
  }
  if (result.status === "fail") {
    io.error(`FAIL: ${result.reason}`);
    if (args["show-paths"] && result.orphans) {
      for (const p of result.orphans.missingObjects) io.error(`  missing object for row: ${p}`);
      for (const p of result.orphans.unreferencedObjects) io.error(`  unreferenced object: ${p}`);
    }
    return 1;
  }
  if (result.orphans) {
    io.log(
      `orphans: ${result.orphans.referencedCount} referenced row path(s), 0 missing objects, ${result.orphans.unreferencedObjects.length} unreferenced object(s) (reported, not deleted).`,
    );
    if (args["show-paths"]) {
      for (const p of result.orphans.unreferencedObjects) io.log(`  unreferenced: ${p}`);
    }
  }
  if (result.status === "dry-run") {
    io.log(`DRY-RUN (default; export verified, nothing written): ${result.totals.objects} objects, ${result.totals.bytes} bytes, manifest sha256 ${result.manifestSha256.slice(0, 12)}…`);
    io.log("Re-run with --execute --target-dir <fresh-dir> to materialize + re-verify the restored tree.");
  } else {
    io.log(`RESTORED + RE-VERIFIED: ${result.totals.objects} objects, ${result.totals.bytes} bytes in ${args["target-dir"]}; every SHA-256 matches the manifest.`);
    io.log("Next gated drill steps: upload to the disposable target bucket, bucket-posture check, anonymous-denial proof, app checks.");
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
