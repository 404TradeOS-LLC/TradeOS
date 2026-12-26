import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LIVE_REFS,
  listSupabaseObjects,
  runExport,
  sha256Hex,
  validateManifest,
  validateObjectPath,
  verifyExport,
} from "../storage-backup-export.mjs";
import {
  analyzeOrphans,
  main as restoreMain,
  parseRowPaths,
  runRestore,
  verifyRestoredTree,
} from "../storage-backup-restore.mjs";
import { evaluateFreshness, main as freshnessMain } from "../storage-backup-freshness.mjs";

const NO_SLEEP = async () => {};

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "storage-backup-restore-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function seedExport(t, { exportedAt = new Date("2026-12-26T00:00:00Z") } = {}) {
  const root = tmpDir(t);
  const source = path.join(root, "source");
  fs.mkdirSync(path.join(source, "org-1", "project-1"), { recursive: true });
  fs.writeFileSync(path.join(source, "org-1", "project-1", "photo.jpg"), Buffer.from("jpeg-bytes"));
  fs.writeFileSync(path.join(source, "org-1", "logo.png"), Buffer.from("png-bytes!"));
  const exportDir = path.join(root, "export-2026-12-26");
  const result = await runExport({
    source: "local",
    sourceDir: source,
    destDir: exportDir,
    execute: true,
    now: () => exportedAt,
  });
  assert.equal(result.status, "exported");
  return { root, source, exportDir, manifest: result.manifest };
}

// --- Exporter hardening (Dec 26 lane) ---

test("object paths with control chars, trailing dot/space, or non-NFC are refused", () => {
  for (const bad of ["a/b\nc.txt", "a/b\rc.txt", "a/b.txt ", "a./b.txt", "cafe\u0301.txt", `${"x".repeat(256)}.txt`]) {
    assert.equal(validateObjectPath(bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(validateObjectPath("org-1/café.jpg").ok, true);
});

test("export writes owner-only files and an atomically published manifest", async (t) => {
  const { exportDir } = await seedExport(t);
  const fileMode = fs.statSync(path.join(exportDir, "objects", "org-1", "logo.png")).mode & 0o777;
  assert.equal(fileMode, 0o600);
  assert.equal(fs.statSync(path.join(exportDir, "manifest.json")).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(exportDir).sort(), ["MANIFEST.sha256", "manifest.json", "objects"]);
  assert.equal(verifyExport(exportDir).status, "pass");
});

test("verify fails on stray export-root entries, duplicate manifest paths, and symlinked parents", async (t) => {
  const { root, exportDir, manifest } = await seedExport(t);
  fs.writeFileSync(path.join(exportDir, ".manifest.json.tmp-999"), "{}");
  assert.equal(verifyExport(exportDir).status, "fail");
  fs.rmSync(path.join(exportDir, ".manifest.json.tmp-999"));
  assert.equal(verifyExport(exportDir).status, "pass");

  const dup = structuredClone(manifest);
  dup.objects.push({ ...dup.objects[0] });
  dup.totals.objects = dup.objects.length;
  dup.totals.bytes += dup.objects[0].sizeBytes;
  assert.equal(validateManifest(dup).ok, false);
  assert.ok(validateManifest(dup).problems.some((p) => p.includes("duplicate")));

  const badHash = structuredClone(manifest);
  badHash.objects[0].sha256 = "not-a-hash";
  assert.equal(validateManifest(badHash).ok, false);

  // Replace a real object directory with a symlink to identical bytes
  // outside the export: hashing through it must not pass.
  const outside = path.join(root, "outside");
  fs.mkdirSync(path.join(outside, "project-1"), { recursive: true });
  fs.writeFileSync(path.join(outside, "project-1", "photo.jpg"), Buffer.from("jpeg-bytes"));
  fs.writeFileSync(path.join(outside, "logo.png"), Buffer.from("png-bytes!"));
  fs.rmSync(path.join(exportDir, "objects", "org-1"), { recursive: true });
  fs.symlinkSync(outside, path.join(exportDir, "objects", "org-1"));
  const result = verifyExport(exportDir);
  assert.equal(result.status, "fail");
  assert.ok(result.problems.some((p) => p.includes("symlink")));
});

test("a malformed previous manifest is BLOCKED, not a crash", async (t) => {
  const { source } = await seedExport(t);
  for (const previousManifest of [{ objects: "nope" }, { kind: "x" }, 42]) {
    const result = await runExport({ source: "local", sourceDir: source, previousManifest });
    assert.equal(result.status, "blocked");
    assert.match(result.reason, /previous-manifest/);
  }
});

test("transient 500s retry with bounded attempts; deterministic 404s do not", async (t) => {
  const root = tmpDir(t);
  let downloadCalls = 0;
  let calls = 0;
  const flatFetch = async (url, init = {}) => {
    calls += 1;
    if (calls <= 2) return { ok: false, status: 503, headers: new Headers(), json: async () => [] };
    const body = JSON.parse(init.body);
    if (body.prefix !== "") return { ok: true, status: 200, json: async () => [] };
    return {
      ok: true,
      status: 200,
      json: async () => [
        { name: "logo.png", id: "id-1", updated_at: "2026-12-26T00:00:00Z", metadata: { size: 10, mimetype: "image/png" } },
      ],
    };
  };
  const inventory = await listSupabaseObjects({
    origin: new URL(`https://${LIVE_REFS.staging}.supabase.co`),
    secret: "fake",
    fetchImpl: flatFetch,
    sleepImpl: NO_SLEEP,
  });
  assert.deepEqual(inventory.map((o) => o.path), ["logo.png"]);
  assert.equal(calls, 3);

  // Download 404 is deterministic: exactly one attempt, export fails.
  const notFoundFetch = async (url, init = {}) => {
    const href = String(url);
    if (href.includes("/object/list/")) {
      const body = JSON.parse(init.body);
      if (body.prefix !== "") return { ok: true, status: 200, json: async () => [] };
      return {
        ok: true,
        status: 200,
        json: async () => [
          { name: "logo.png", id: "id-1", updated_at: "2026-12-26T00:00:00Z", metadata: { size: 10, mimetype: "image/png" } },
        ],
      };
    }
    downloadCalls += 1;
    return { ok: false, status: 404, body: null, headers: new Headers() };
  };
  const result = await runExport({
    source: "supabase",
    expectedRef: LIVE_REFS.staging,
    confirmSourceRef: LIVE_REFS.staging,
    destDir: path.join(root, "out"),
    execute: true,
    env: { SUPABASE_URL: `https://${LIVE_REFS.staging}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: "fake" },
    fetchImpl: notFoundFetch,
    sleepImpl: NO_SLEEP,
  });
  assert.equal(result.status, "fail");
  assert.equal(downloadCalls, 1);
});

test("list entries carrying a path separator are refused", async () => {
  const evilFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => [{ name: "../escape.txt", id: "id-1", metadata: { size: 1, mimetype: "text/plain" } }],
  });
  await assert.rejects(
    listSupabaseObjects({
      origin: new URL(`https://${LIVE_REFS.staging}.supabase.co`),
      secret: "fake",
      fetchImpl: evilFetch,
      sleepImpl: NO_SLEEP,
    }),
    /path separator/,
  );
});

// --- Restore-verify ---

test("restore dry-run verifies + plans and writes nothing", async (t) => {
  const { root, exportDir } = await seedExport(t);
  const target = path.join(root, "restored");
  const result = runRestore({ exportDir, targetDir: target });
  assert.equal(result.status, "dry-run");
  assert.deepEqual(result.totals, { objects: 2, bytes: 20 });
  assert.equal(fs.existsSync(target), false);
});

test("restore execute materializes, re-verifies, and writes a path-free receipt", async (t) => {
  const { root, exportDir } = await seedExport(t);
  const target = path.join(root, "restored");
  const receiptOut = path.join(root, "receipt.json");
  const result = runRestore({
    exportDir,
    targetDir: target,
    execute: true,
    rowPaths: ["org-1/logo.png", "org-1/project-1/photo.jpg"],
    receiptOut,
  });
  assert.equal(result.status, "restored");
  assert.deepEqual(fs.readFileSync(path.join(target, "org-1", "project-1", "photo.jpg")), Buffer.from("jpeg-bytes"));
  assert.equal(fs.statSync(path.join(target, "org-1", "logo.png")).mode & 0o777, 0o600);
  const receipt = JSON.parse(fs.readFileSync(receiptOut, "utf8"));
  assert.equal(receipt.kind, "tradeos-storage-restore-receipt");
  assert.equal(receipt.orphans.missingObjects, 0);
  assert.ok(!JSON.stringify(receipt).includes("org-1"), "receipt must not carry object paths");
  // Re-running into the same target refuses to overwrite.
  assert.equal(runRestore({ exportDir, targetDir: target, execute: true }).status, "blocked");
});

test("restore refuses a tampered export before copying anything", async (t) => {
  const { root, exportDir } = await seedExport(t);
  fs.writeFileSync(path.join(exportDir, "objects", "org-1", "logo.png"), Buffer.from("png-bytes?"));
  const target = path.join(root, "restored");
  const result = runRestore({ exportDir, targetDir: target, execute: true });
  assert.equal(result.status, "fail");
  assert.equal(fs.existsSync(target), false);
});

test("missing-object rows fail; unreferenced objects report, strict mode fails", async (t) => {
  const { exportDir, manifest } = await seedExport(t);
  const missing = runRestore({ exportDir, rowPaths: ["org-1/logo.png", "org-1/gone.jpg"] });
  assert.equal(missing.status, "fail");
  assert.deepEqual(missing.orphans.missingObjects, ["org-1/gone.jpg"]);

  const reported = runRestore({ exportDir, rowPaths: ["org-1/logo.png"] });
  assert.equal(reported.status, "dry-run");
  assert.deepEqual(reported.orphans.unreferencedObjects, ["org-1/project-1/photo.jpg"]);

  const strict = runRestore({ exportDir, rowPaths: ["org-1/logo.png"], strictOrphans: true });
  assert.equal(strict.status, "fail");

  assert.deepEqual(analyzeOrphans(manifest, []).missingObjects, []);
});

test("row-paths parsing accepts strings and row objects, refuses junk", () => {
  assert.deepEqual(parseRowPaths(["b.txt", { storage_path: "a.txt" }, "b.txt"]).paths, ["a.txt", "b.txt"]);
  assert.equal(parseRowPaths("a.txt").ok, false);
  assert.equal(parseRowPaths([{ nope: 1 }]).ok, false);
  assert.equal(parseRowPaths(["../escape"]).ok, false);
});

test("verifyRestoredTree catches extra and tampered files", async (t) => {
  const { root, exportDir, manifest } = await seedExport(t);
  const target = path.join(root, "restored");
  assert.equal(runRestore({ exportDir, targetDir: target, execute: true }).status, "restored");
  assert.equal(verifyRestoredTree(target, manifest).status, "pass");
  fs.writeFileSync(path.join(target, "extra.txt"), "extra");
  assert.equal(verifyRestoredTree(target, manifest).status, "fail");
  fs.rmSync(path.join(target, "extra.txt"));
  fs.writeFileSync(path.join(target, "org-1", "logo.png"), Buffer.from("png-bytes?"));
  assert.equal(verifyRestoredTree(target, manifest).status, "fail");
});

test("restore CLI exit codes: dry-run 0, unknown flag 2, missing rows 1", async (t) => {
  const { root, exportDir } = await seedExport(t);
  const lines = [];
  const io = { log: (m) => lines.push(m), error: (m) => lines.push(m) };
  assert.equal(restoreMain(["--export-dir", exportDir], io), 0);
  assert.match(lines.join("\n"), /DRY-RUN/);
  assert.equal(restoreMain(["--export-dir", exportDir, "--upload-to-production"], io), 2);
  const rowsFile = path.join(root, "rows.json");
  fs.writeFileSync(rowsFile, JSON.stringify(["org-1/missing.jpg"]));
  assert.equal(restoreMain(["--export-dir", exportDir, "--row-paths", rowsFile], io), 1);
});

// --- Freshness ---

test("freshness passes within 26 h, fails stale, future-dated, and unverifiable", async (t) => {
  const { root, exportDir } = await seedExport(t);
  const candidates = [{ name: path.basename(exportDir), dir: exportDir }];
  const at = (iso) => Date.parse(iso);

  const fresh = evaluateFreshness({ candidates, nowMs: at("2026-12-26T12:00:00Z") });
  assert.equal(fresh.status, "pass");
  assert.equal(fresh.newest.totals.objects, 2);

  const stale = evaluateFreshness({ candidates, nowMs: at("2026-12-27T03:00:00Z") });
  assert.equal(stale.status, "fail");
  assert.match(stale.reason, /freshness limit/);

  const future = evaluateFreshness({ candidates, nowMs: at("2026-12-25T20:00:00Z") });
  assert.equal(future.status, "fail");
  assert.match(future.reason, /future-dated/);

  fs.writeFileSync(path.join(exportDir, "objects", "org-1", "logo.png"), Buffer.from("png-bytes?"));
  const corrupt = evaluateFreshness({ candidates, nowMs: at("2026-12-26T12:00:00Z") });
  assert.equal(corrupt.status, "fail");
  assert.match(corrupt.reason, /no export directory passes verification/);

  const none = evaluateFreshness({ candidates: [], nowMs: at("2026-12-26T12:00:00Z") });
  assert.equal(none.status, "fail");
  assert.ok(root);
});

test("freshness expected-ref mismatch does not count as a backup", async (t) => {
  const { exportDir } = await seedExport(t);
  const result = evaluateFreshness({
    candidates: [{ name: "export-2026-12-26", dir: exportDir }],
    nowMs: Date.parse("2026-12-26T12:00:00Z"),
    expectedRef: LIVE_REFS.production,
  });
  assert.equal(result.status, "fail");
});

test("freshness CLI: --json shape, exit codes, blocked usage", async (t) => {
  const { root, exportDir } = await seedExport(t);
  const lines = [];
  const io = { log: (m) => lines.push(m), error: (m) => lines.push(m) };
  const now = () => new Date("2026-12-26T06:00:00Z");
  assert.equal(freshnessMain(["--exports-dir", root, "--json"], io, now), 0);
  const payload = JSON.parse(lines.at(-1));
  assert.equal(payload.status, "pass");
  assert.equal(payload.newest.objects, 2);
  assert.ok(!lines.join("\n").includes("org-1"), "freshness output must not carry object paths");
  assert.equal(freshnessMain(["--export-dir", exportDir], io, () => new Date("2026-12-28T00:00:00Z")), 1);
  assert.equal(freshnessMain([], io, now), 2);
  assert.equal(freshnessMain(["--exports-dir", path.join(root, "nope")], io, now), 2);
  assert.equal(sha256Hex(Buffer.from("jpeg-bytes")).length, 64);
});
