#!/usr/bin/env node
// Storage backup export for the single private `project-files` bucket.
//
// Why: Supabase database backups never include Storage API objects (only
// `storage.objects` metadata), so a DB-only restore yields rows pointing at
// missing files. This tool exports object bytes + a SHA-256 manifest to a
// fresh local directory that can then be copied to versioned storage outside
// the Supabase project. See docs/operations/STORAGE_BACKUP_AND_RPO_RTO_PACKET.md.
//
// Safety contract (fail-closed, dark by default):
// - Dry-run is the default: inventory + plan only, writes nothing, downloads
//   no object bytes. Writing requires explicit `--execute`.
// - Read-only against the source. This tool never deletes, overwrites, or
//   mutates anything at the source or the destination. The destination must
//   not exist or be empty; files are written with `wx` (create-exclusive).
// - Production sourcing is triple-gated for ANY access (including dry-run
//   listing): `--founder-approved` AND `--confirm-source-ref <exact ref>`
//   AND (for writes) `--execute`. Executing against any Supabase source
//   requires `--confirm-source-ref` to match `--expected-ref` exactly.
// - The Supabase origin must be https and its host must be exactly
//   `<expected-ref>.supabase.co`; credentials come from SUPABASE_URL /
//   SUPABASE_SERVICE_ROLE_KEY in the environment and are never printed.
// - Absent credentials, identity mismatch, unsafe object paths, symlinks,
//   limit breaches, size/content-type mismatches, or an empty inventory
//   (without `--allow-empty`) are BLOCKED/FAIL, never a silent pass.
// - `manifest.json` is written last, only after every object is exported and
//   hashed. A partial export has no manifest and therefore fails `--verify`.
// - Exit codes: 0 = dry-run plan ok / export complete / verify pass,
//   1 = verified failure (mismatch, partial export), 2 = blocked
//   (guard, credentials, limits, usage). A skip is never a pass.
//
// Usage:
//   node scripts/storage-backup-export.mjs --source local --source-dir <dir>
//   node scripts/storage-backup-export.mjs --source local --source-dir <dir> \
//     --dest-dir <fresh-dir> --execute
//   node scripts/storage-backup-export.mjs --source supabase \
//     --expected-ref <ref> [--dest-dir <fresh-dir> --execute \
//     --confirm-source-ref <ref>]
//   node scripts/storage-backup-export.mjs --verify --dest-dir <export-dir>

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BUCKET = "project-files";

// Known live project refs (identifiers only, from repo/memory records).
export const LIVE_REFS = Object.freeze({
  production: "kssaceuetdjwfqnbzhly",
  staging: "qfbgdkbamfaasmtjfyru",
});

export const DEFAULT_LIMITS = Object.freeze({
  maxObjects: 100_000,
  maxBytes: 10 * 1024 * 1024 * 1024,
  maxObjectBytes: 1024 * 1024 * 1024,
});

const MANIFEST_NAME = "manifest.json";
const MANIFEST_HASH_NAME = "MANIFEST.sha256";
const OBJECTS_DIR = "objects";

export function sha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

// Object paths become filesystem paths under <dest>/objects/, so anything
// that could escape that root or alias another object is refused.
export function validateObjectPath(objectPath) {
  if (typeof objectPath !== "string" || objectPath.length === 0) {
    return { ok: false, reason: "object path is empty" };
  }
  if (objectPath.includes("\0")) return { ok: false, reason: "object path contains NUL" };
  if (objectPath.includes("\\")) return { ok: false, reason: "object path contains a backslash" };
  if (objectPath.startsWith("/")) return { ok: false, reason: "object path is absolute" };
  const segments = objectPath.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      return { ok: false, reason: `object path has an unsafe segment in "${objectPath}"` };
    }
  }
  return { ok: true };
}

export function parseSupabaseOrigin(urlString, expectedRef) {
  if (!urlString || typeof urlString !== "string") {
    return { ok: false, reason: "SUPABASE_URL is absent" };
  }
  if (!expectedRef || !/^[a-z0-9]{20}$/.test(expectedRef)) {
    return { ok: false, reason: "--expected-ref must be a 20-character Supabase project ref" };
  }
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return { ok: false, reason: "SUPABASE_URL is not a valid URL" };
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    url.hostname !== `${expectedRef}.supabase.co`
  ) {
    return {
      ok: false,
      reason: `SUPABASE_URL does not identify the declared project ref ${expectedRef} over https; refusing to connect`,
    };
  }
  return { ok: true, origin: url };
}

export function planExport({ inventory, limits = DEFAULT_LIMITS, allowEmpty = false }) {
  const errors = [];
  const seen = new Set();
  const seenFolded = new Set();
  let totalBytes = 0;
  for (const entry of inventory) {
    const check = validateObjectPath(entry.path);
    if (!check.ok) errors.push(check.reason);
    const isDuplicate = seen.has(entry.path);
    if (isDuplicate) errors.push(`duplicate object path "${entry.path}"`);
    seen.add(entry.path);
    const folded = entry.path.toLowerCase();
    if (seenFolded.has(folded) && !isDuplicate) {
      errors.push(`object path "${entry.path}" collides case-insensitively with another object`);
    }
    seenFolded.add(folded);
    if (!Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes < 0) {
      errors.push(`object "${entry.path}" has no trustworthy size; refusing to plan around it`);
    } else {
      totalBytes += entry.sizeBytes;
      if (entry.sizeBytes > limits.maxObjectBytes) {
        errors.push(
          `object "${entry.path}" is ${entry.sizeBytes} bytes, over --max-object-bytes ${limits.maxObjectBytes}`,
        );
      }
    }
  }
  if (inventory.length === 0 && !allowEmpty) {
    errors.push("inventory is empty; refusing to call an empty export a backup (pass --allow-empty only if the bucket is known-empty)");
  }
  if (inventory.length > limits.maxObjects) {
    errors.push(`inventory has ${inventory.length} objects, over --max-objects ${limits.maxObjects}`);
  }
  if (totalBytes > limits.maxBytes) {
    errors.push(`inventory totals ${totalBytes} bytes, over --max-bytes ${limits.maxBytes}`);
  }
  return {
    ok: errors.length === 0,
    errors,
    totals: { objects: inventory.length, bytes: totalBytes },
  };
}

// Compare a previous export manifest against a fresh inventory/manifest.
// Removed objects are reported, never deleted anywhere.
export function diffManifests(previous, next) {
  const prevByPath = new Map((previous?.objects ?? []).map((o) => [o.path, o]));
  const nextByPath = new Map((next?.objects ?? next ?? []).map((o) => [o.path, o]));
  const added = [];
  const changed = [];
  const removed = [];
  const unchanged = [];
  for (const [objectPath, entry] of nextByPath) {
    const before = prevByPath.get(objectPath);
    if (!before) added.push(objectPath);
    else if (
      before.sizeBytes !== entry.sizeBytes ||
      (before.sha256 && entry.sha256 && before.sha256 !== entry.sha256)
    ) {
      changed.push(objectPath);
    } else unchanged.push(objectPath);
  }
  for (const objectPath of prevByPath.keys()) {
    if (!nextByPath.has(objectPath)) removed.push(objectPath);
  }
  const sort = (list) => list.sort();
  return {
    added: sort(added),
    changed: sort(changed),
    removed: sort(removed),
    unchanged: sort(unchanged),
  };
}

function walkLocalDir(rootDir) {
  const entries = [];
  const root = fs.realpathSync(rootDir);
  const visit = (dir, prefix) => {
    const names = fs.readdirSync(dir).sort();
    for (const name of names) {
      const full = path.join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) {
        throw new Error(`refusing to follow symlink in source: ${rel}`);
      }
      if (stat.isDirectory()) visit(full, rel);
      else if (stat.isFile()) {
        const real = fs.realpathSync(full);
        if (real !== root && !real.startsWith(root + path.sep)) {
          throw new Error(`source file escapes the source directory: ${rel}`);
        }
        entries.push({ path: rel, sizeBytes: stat.size, fullPath: full, contentType: null, updatedAt: stat.mtime.toISOString() });
      } else {
        throw new Error(`refusing non-regular file in source: ${rel}`);
      }
    }
  };
  visit(root, "");
  return entries;
}

async function listPrefix({ origin, secret, bucket, prefix, fetchImpl, pageSize }) {
  const items = [];
  let offset = 0;
  for (;;) {
    const resource = new URL(`/storage/v1/object/list/${bucket}`, origin);
    const response = await fetchImpl(resource, {
      method: "POST",
      headers: {
        apikey: secret,
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prefix,
        limit: pageSize,
        offset,
        sortBy: { column: "name", order: "asc" },
      }),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`storage list failed for prefix "${prefix}" (HTTP ${response.status})`);
    }
    const page = await response.json();
    if (!Array.isArray(page)) {
      throw new Error(`storage list returned a non-array for prefix "${prefix}"`);
    }
    items.push(...page);
    if (page.length < pageSize) return items;
    offset += page.length;
  }
}

// Recursive inventory via the Storage list API. Folders come back with
// id === null; files carry metadata.size / metadata.mimetype.
export async function listSupabaseObjects({ origin, secret, bucket = BUCKET, fetchImpl = fetch, pageSize = 1000 }) {
  const inventory = [];
  const queue = [""];
  while (queue.length > 0) {
    const prefix = queue.shift();
    const items = await listPrefix({ origin, secret, bucket, prefix, fetchImpl, pageSize });
    for (const item of items) {
      if (!item || typeof item.name !== "string" || item.name === "") {
        throw new Error(`storage list returned an entry without a name under prefix "${prefix}"`);
      }
      const objectPath = prefix ? `${prefix}${item.name}` : item.name;
      if (item.id === null || item.id === undefined) {
        queue.push(`${objectPath}/`);
        continue;
      }
      const metadata = item.metadata && typeof item.metadata === "object" ? item.metadata : {};
      const size = metadata.size ?? metadata.contentLength;
      inventory.push({
        path: objectPath,
        sizeBytes: typeof size === "number" ? size : null,
        contentType:
          typeof (metadata.mimetype ?? metadata.contentType) === "string"
            ? (metadata.mimetype ?? metadata.contentType).split(";")[0].trim().toLowerCase()
            : null,
        updatedAt: typeof item.updated_at === "string" ? item.updated_at : null,
      });
    }
  }
  inventory.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return inventory;
}

async function downloadObject({ origin, secret, bucket, objectPath, maxBytes, fetchImpl }) {
  const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
  const resource = new URL(`/storage/v1/object/authenticated/${bucket}/${encodedPath}`, origin);
  const response = await fetchImpl(resource, {
    headers: { Authorization: `Bearer ${secret}`, apikey: secret },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok || !response.body) {
    throw new Error(`download failed for "${objectPath}" (HTTP ${response.status})`);
  }
  const parts = [];
  let count = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      count += result.value.byteLength;
      if (count > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`download of "${objectPath}" exceeded its listed size; aborting export`);
      }
      parts.push(Buffer.from(result.value));
    }
  } finally {
    reader.releaseLock();
  }
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? null;
  return { bytes: Buffer.concat(parts), contentType };
}

function assertFreshDest(destDir) {
  if (fs.existsSync(destDir)) {
    const stat = fs.lstatSync(destDir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error("destination exists and is not a plain directory; refusing");
    }
    if (fs.readdirSync(destDir).length > 0) {
      throw new Error("destination directory is not empty; refusing to overwrite or merge into an existing export");
    }
  }
}

function isWithin(child, parent) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export async function runExport(options) {
  const {
    source,
    sourceDir = null,
    destDir = null,
    execute = false,
    bucket = BUCKET,
    expectedRef = null,
    confirmSourceRef = null,
    founderApproved = false,
    allowEmpty = false,
    limits = DEFAULT_LIMITS,
    previousManifest = null,
    env = process.env,
    fetchImpl = fetch,
    now = () => new Date(),
  } = options;

  const blocked = (reason) => ({ status: "blocked", reason });
  if (bucket !== BUCKET) {
    return blocked(`bucket must be the declared "${BUCKET}"; other buckets are out of scope for this tool`);
  }
  if (execute && !destDir) return blocked("--execute requires --dest-dir <fresh-dir>");

  let inventory;
  let sourceInfo;
  let readObjectBytes;

  if (source === "local") {
    if (!sourceDir) return blocked("--source local requires --source-dir <dir>");
    if (!fs.existsSync(sourceDir) || !fs.lstatSync(sourceDir).isDirectory()) {
      return blocked("source directory does not exist or is not a directory");
    }
    if (destDir) {
      const sourceAbs = path.resolve(sourceDir);
      const destAbs = path.resolve(destDir);
      if (isWithin(destAbs, sourceAbs) || isWithin(sourceAbs, destAbs)) {
        return blocked("destination and source directories must not contain one another");
      }
    }
    try {
      inventory = walkLocalDir(sourceDir);
    } catch (error) {
      return { status: "fail", reason: error.message };
    }
    sourceInfo = { type: "local", bucket: null, ref: null };
    readObjectBytes = async (entry) => ({ bytes: fs.readFileSync(entry.fullPath), contentType: null });
  } else if (source === "supabase") {
    if (!expectedRef) return blocked("--source supabase requires --expected-ref <ref>");
    // Production gate applies before any network access, dry-run included.
    if (expectedRef === LIVE_REFS.production && !(founderApproved && confirmSourceRef === expectedRef)) {
      return blocked(
        "production sourcing requires --founder-approved and --confirm-source-ref matching the production ref exactly (Billy per-item approval); no request was made",
      );
    }
    if (execute && confirmSourceRef !== expectedRef) {
      return blocked("--execute against a Supabase source requires --confirm-source-ref to match --expected-ref exactly; no request was made");
    }
    const urlString = env.SUPABASE_URL;
    const secret = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!urlString) return blocked("SUPABASE_URL is not set (secret absent — owner provisioning required; a skip is not a pass)");
    if (!secret) return blocked("SUPABASE_SERVICE_ROLE_KEY is not set (secret absent — owner provisioning required; a skip is not a pass)");
    const identity = parseSupabaseOrigin(urlString, expectedRef);
    if (!identity.ok) return blocked(identity.reason);
    try {
      inventory = await listSupabaseObjects({ origin: identity.origin, secret, bucket, fetchImpl });
    } catch (error) {
      return { status: "fail", reason: scrubSecrets(error.message, [secret]) };
    }
    sourceInfo = { type: "supabase", bucket, ref: expectedRef };
    readObjectBytes = (entry) =>
      downloadObject({
        origin: identity.origin,
        secret,
        bucket,
        objectPath: entry.path,
        maxBytes: entry.sizeBytes,
        fetchImpl,
      });
  } else {
    return blocked('--source must be "local" or "supabase"');
  }

  const plan = planExport({ inventory, limits, allowEmpty });
  const diff = previousManifest ? diffManifests(previousManifest, inventory) : null;
  if (!plan.ok) {
    return { status: "blocked", reason: plan.errors.join("; "), totals: plan.totals, diff };
  }

  if (!execute) {
    return { status: "dry-run", source: sourceInfo, totals: plan.totals, diff, inventory };
  }

  try {
    assertFreshDest(destDir);
  } catch (error) {
    return blocked(error.message);
  }

  const objectsRoot = path.join(destDir, OBJECTS_DIR);
  const manifestObjects = [];
  try {
    fs.mkdirSync(objectsRoot, { recursive: true });
    for (const entry of inventory) {
      const { bytes, contentType } = await readObjectBytes(entry);
      if (bytes.length !== entry.sizeBytes) {
        throw new Error(
          `size mismatch for "${entry.path}": listed ${entry.sizeBytes} bytes, read ${bytes.length}; aborting (partial export left in place, no manifest written)`,
        );
      }
      if (entry.contentType && contentType && entry.contentType !== contentType) {
        throw new Error(
          `content-type mismatch for "${entry.path}": listed ${entry.contentType}, read ${contentType}; aborting (partial export left in place, no manifest written)`,
        );
      }
      const target = path.join(objectsRoot, ...entry.path.split("/"));
      if (!isWithin(path.resolve(target), path.resolve(objectsRoot))) {
        throw new Error(`object path escapes the export directory: "${entry.path}"`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes, { flag: "wx" });
      manifestObjects.push({
        path: entry.path,
        sizeBytes: entry.sizeBytes,
        sha256: sha256Hex(bytes),
        contentType: entry.contentType ?? contentType ?? null,
        updatedAt: entry.updatedAt ?? null,
      });
    }
  } catch (error) {
    return { status: "fail", reason: scrubSecrets(error.message, [env.SUPABASE_SERVICE_ROLE_KEY]), totals: plan.totals, diff };
  }

  const manifest = {
    schemaVersion: 1,
    kind: "tradeos-storage-backup-export",
    complete: true,
    exportedAt: now().toISOString(),
    source: sourceInfo,
    totals: plan.totals,
    objects: manifestObjects,
  };
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(destDir, MANIFEST_NAME), manifestBytes, { flag: "wx" });
  fs.writeFileSync(path.join(destDir, MANIFEST_HASH_NAME), `${sha256Hex(manifestBytes)}  ${MANIFEST_NAME}\n`, { flag: "wx" });
  return { status: "exported", source: sourceInfo, totals: plan.totals, diff, manifest };
}

// Recompute every hash in an export directory against its manifest.
// Extra files, missing files, and mismatches are all failures.
export function verifyExport(destDir) {
  const problems = [];
  const manifestPath = path.join(destDir, MANIFEST_NAME);
  if (!fs.existsSync(manifestPath)) {
    return { status: "fail", problems: ["manifest.json is missing — export is incomplete or not an export directory"] };
  }
  let manifest;
  const manifestBytes = fs.readFileSync(manifestPath);
  try {
    manifest = JSON.parse(manifestBytes.toString("utf8"));
  } catch {
    return { status: "fail", problems: ["manifest.json is not valid JSON"] };
  }
  if (manifest.kind !== "tradeos-storage-backup-export" || manifest.complete !== true) {
    problems.push("manifest does not declare a complete tradeos-storage-backup-export");
  }
  const hashPath = path.join(destDir, MANIFEST_HASH_NAME);
  if (!fs.existsSync(hashPath)) {
    problems.push("MANIFEST.sha256 is missing");
  } else {
    const declared = fs.readFileSync(hashPath, "utf8").trim().split(/\s+/)[0];
    if (declared !== sha256Hex(manifestBytes)) problems.push("manifest.json does not match MANIFEST.sha256");
  }

  const objectsRoot = path.join(destDir, OBJECTS_DIR);
  const expected = new Map();
  for (const entry of manifest.objects ?? []) {
    const check = validateObjectPath(entry.path);
    if (!check.ok) {
      problems.push(check.reason);
      continue;
    }
    expected.set(entry.path, entry);
    const target = path.join(objectsRoot, ...entry.path.split("/"));
    if (!fs.existsSync(target) || fs.lstatSync(target).isSymbolicLink() || !fs.lstatSync(target).isFile()) {
      problems.push(`missing object file: ${entry.path}`);
      continue;
    }
    const bytes = fs.readFileSync(target);
    if (bytes.length !== entry.sizeBytes) {
      problems.push(`size mismatch: ${entry.path} manifest ${entry.sizeBytes}, actual ${bytes.length}`);
    } else if (sha256Hex(bytes) !== entry.sha256) {
      problems.push(`sha256 mismatch: ${entry.path}`);
    }
  }

  if (fs.existsSync(objectsRoot)) {
    const present = [];
    const visit = (dir, prefix) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        const rel = prefix ? `${prefix}/${name}` : name;
        const stat = fs.lstatSync(full);
        if (stat.isDirectory() && !stat.isSymbolicLink()) visit(full, rel);
        else present.push(rel);
      }
    };
    visit(objectsRoot, "");
    for (const rel of present) {
      if (!expected.has(rel)) problems.push(`unexpected extra file not in manifest: ${rel}`);
    }
  } else if (expected.size > 0) {
    problems.push("objects/ directory is missing");
  }

  const totals = {
    objects: expected.size,
    bytes: [...expected.values()].reduce((sum, entry) => sum + (entry.sizeBytes ?? 0), 0),
  };
  if (manifest.totals && (manifest.totals.objects !== totals.objects || manifest.totals.bytes !== totals.bytes)) {
    problems.push("manifest totals do not match its object list");
  }
  return { status: problems.length === 0 ? "pass" : "fail", problems, totals, manifest };
}

export function scrubSecrets(text, secrets) {
  let scrubbed = String(text ?? "");
  for (const secret of secrets) {
    if (secret) scrubbed = scrubbed.split(secret).join("[redacted]");
  }
  return scrubbed.replace(/(\w+:\/\/)[^@\s/]+@/g, "$1[redacted]@");
}

const VALUE_FLAGS = new Set([
  "source", "source-dir", "dest-dir", "bucket", "expected-ref",
  "confirm-source-ref", "previous-manifest",
  "max-objects", "max-bytes", "max-object-bytes",
]);
const BOOLEAN_FLAGS = new Set(["execute", "verify", "founder-approved", "allow-empty", "show-paths", "help"]);

export function parseArgs(argv) {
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

function positiveInt(value, flag) {
  if (value === undefined) return null;
  if (!/^\d+$/.test(value) || Number(value) <= 0) throw new Error(`--${flag} must be a positive integer`);
  return Number(value);
}

function renderDiff(diff, showPaths) {
  if (!diff) return [];
  const lines = [
    `diff vs previous manifest: +${diff.added.length} added, ~${diff.changed.length} changed, -${diff.removed.length} removed (reported only, never deleted), =${diff.unchanged.length} unchanged`,
  ];
  if (showPaths) {
    for (const p of diff.added) lines.push(`  added: ${p}`);
    for (const p of diff.changed) lines.push(`  changed: ${p}`);
    for (const p of diff.removed) lines.push(`  removed: ${p}`);
  }
  return lines;
}

export async function main(argv = process.argv.slice(2), env = process.env, io = console, fetchImpl = fetch) {
  const { args, error } = parseArgs(argv);
  if (error) {
    io.error(`BLOCKED: ${error}`);
    return 2;
  }
  if (args.help) {
    io.log("Usage: storage-backup-export.mjs --source local|supabase [--execute --dest-dir <fresh-dir>] | --verify --dest-dir <dir>  (dry-run by default; see file header)");
    return 0;
  }

  if (args.verify) {
    if (!args["dest-dir"]) {
      io.error("BLOCKED: --verify requires --dest-dir <export-dir>");
      return 2;
    }
    const result = verifyExport(args["dest-dir"]);
    if (result.status === "pass") {
      io.log(`VERIFY PASS: ${result.totals.objects} objects, ${result.totals.bytes} bytes, all SHA-256 match the manifest.`);
      return 0;
    }
    io.error("VERIFY FAIL:");
    for (const problem of result.problems) io.error(`  - ${problem}`);
    return 1;
  }

  let limits;
  try {
    limits = {
      maxObjects: positiveInt(args["max-objects"], "max-objects") ?? DEFAULT_LIMITS.maxObjects,
      maxBytes: positiveInt(args["max-bytes"], "max-bytes") ?? DEFAULT_LIMITS.maxBytes,
      maxObjectBytes: positiveInt(args["max-object-bytes"], "max-object-bytes") ?? DEFAULT_LIMITS.maxObjectBytes,
    };
  } catch (limitError) {
    io.error(`BLOCKED: ${limitError.message}`);
    return 2;
  }

  let previousManifest = null;
  if (args["previous-manifest"]) {
    try {
      previousManifest = JSON.parse(fs.readFileSync(args["previous-manifest"], "utf8"));
    } catch {
      io.error("BLOCKED: --previous-manifest could not be read as JSON");
      return 2;
    }
  }

  const result = await runExport({
    source: args.source,
    sourceDir: args["source-dir"] ?? null,
    destDir: args["dest-dir"] ?? null,
    execute: args.execute === true,
    bucket: args.bucket ?? BUCKET,
    expectedRef: args["expected-ref"] ?? null,
    confirmSourceRef: args["confirm-source-ref"] ?? null,
    founderApproved: args["founder-approved"] === true,
    allowEmpty: args["allow-empty"] === true,
    limits,
    previousManifest,
    env,
    fetchImpl,
  });

  if (result.status === "blocked") {
    io.error(`BLOCKED (fail-closed — nothing exported, not a pass): ${result.reason}`);
    return 2;
  }
  if (result.status === "fail") {
    io.error(`FAIL: ${result.reason}`);
    return 1;
  }
  const sourceLabel =
    result.source.type === "supabase"
      ? `supabase ${result.source.ref} bucket ${result.source.bucket}`
      : "local directory";
  if (result.status === "dry-run") {
    io.log(`DRY-RUN (default; nothing written, no object bytes downloaded): ${result.totals.objects} objects, ${result.totals.bytes} bytes from ${sourceLabel}.`);
    io.log("Re-run with --execute --dest-dir <fresh-dir> to export.");
  } else {
    io.log(`EXPORTED: ${result.totals.objects} objects, ${result.totals.bytes} bytes from ${sourceLabel} to ${args["dest-dir"]} with SHA-256 manifest.`);
    io.log(`Verify with: node scripts/storage-backup-export.mjs --verify --dest-dir ${args["dest-dir"]}`);
  }
  for (const line of renderDiff(result.diff, args["show-paths"] === true)) io.log(line);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(await main());
}
