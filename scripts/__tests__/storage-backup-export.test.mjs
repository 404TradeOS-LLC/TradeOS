import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BUCKET,
  LIVE_REFS,
  diffManifests,
  listSupabaseObjects,
  main,
  parseSupabaseOrigin,
  planExport,
  runExport,
  sha256Hex,
  validateObjectPath,
  verifyExport,
} from "../storage-backup-export.mjs";

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "storage-backup-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function seedLocalSource(t) {
  const root = tmpDir(t);
  const source = path.join(root, "source");
  fs.mkdirSync(path.join(source, "org-1", "project-1"), { recursive: true });
  fs.writeFileSync(path.join(source, "org-1", "project-1", "photo.jpg"), Buffer.from("jpeg-bytes"));
  fs.writeFileSync(path.join(source, "org-1", "logo.png"), Buffer.from("png-bytes!"));
  return { root, source, dest: path.join(root, "export-1") };
}

test("object paths that could escape the export root are refused", () => {
  for (const bad of ["", "/etc/passwd", "../secret", "a/../b", "a//b", "a/./b", "a\\b", "a\0b"]) {
    assert.equal(validateObjectPath(bad).ok, false, bad);
  }
  assert.equal(validateObjectPath("org-1/project-1/photo 1.jpg").ok, true);
});

test("supabase origin must be https and exactly the declared ref host", () => {
  assert.equal(parseSupabaseOrigin(`https://${LIVE_REFS.staging}.supabase.co`, LIVE_REFS.staging).ok, true);
  assert.equal(parseSupabaseOrigin(`https://${LIVE_REFS.production}.supabase.co`, LIVE_REFS.staging).ok, false);
  assert.equal(parseSupabaseOrigin(`http://${LIVE_REFS.staging}.supabase.co`, LIVE_REFS.staging).ok, false);
  assert.equal(parseSupabaseOrigin("https://example.com", LIVE_REFS.staging).ok, false);
  assert.equal(parseSupabaseOrigin(undefined, LIVE_REFS.staging).ok, false);
});

test("plan refuses empty, duplicate, un-sized, and over-limit inventories", () => {
  assert.equal(planExport({ inventory: [] }).ok, false);
  assert.equal(planExport({ inventory: [], allowEmpty: true }).ok, true);
  assert.equal(
    planExport({ inventory: [{ path: "a.txt", sizeBytes: 1 }, { path: "a.txt", sizeBytes: 1 }] }).ok,
    false,
  );
  assert.equal(planExport({ inventory: [{ path: "a.txt", sizeBytes: null }] }).ok, false);
  assert.equal(
    planExport({ inventory: [{ path: "A.txt", sizeBytes: 1 }, { path: "a.txt", sizeBytes: 1 }] }).ok,
    false,
    "case-insensitive path collision must be refused",
  );
  assert.equal(
    planExport({
      inventory: [{ path: "a.txt", sizeBytes: 5 }],
      limits: { maxObjects: 10, maxBytes: 4, maxObjectBytes: 10 },
    }).ok,
    false,
  );
});

test("local dry-run is the default shape: plan only, writes nothing", async (t) => {
  const { source, dest } = seedLocalSource(t);
  const result = await runExport({ source: "local", sourceDir: source, destDir: dest });
  assert.equal(result.status, "dry-run");
  assert.deepEqual(result.totals, { objects: 2, bytes: 20 });
  assert.equal(fs.existsSync(dest), false);
});

test("local execute exports bytes + manifest, and verify passes", async (t) => {
  const { source, dest } = seedLocalSource(t);
  const result = await runExport({ source: "local", sourceDir: source, destDir: dest, execute: true });
  assert.equal(result.status, "exported");
  assert.equal(result.manifest.complete, true);
  assert.equal(result.manifest.objects.length, 2);
  const photo = result.manifest.objects.find((o) => o.path.endsWith("photo.jpg"));
  assert.equal(photo.sha256, sha256Hex(Buffer.from("jpeg-bytes")));
  assert.deepEqual(
    fs.readFileSync(path.join(dest, "objects", "org-1", "project-1", "photo.jpg")),
    Buffer.from("jpeg-bytes"),
  );
  const verified = verifyExport(dest);
  assert.equal(verified.status, "pass");
  assert.deepEqual(verified.totals, { objects: 2, bytes: 20 });
});

test("verify fails on tampered bytes, extra files, and a missing manifest", async (t) => {
  const { root, source, dest } = seedLocalSource(t);
  await runExport({ source: "local", sourceDir: source, destDir: dest, execute: true });
  fs.writeFileSync(path.join(dest, "objects", "org-1", "logo.png"), Buffer.from("png-bytes?"));
  assert.equal(verifyExport(dest).status, "fail");

  const dest2 = path.join(root, "export-2");
  await runExport({ source: "local", sourceDir: source, destDir: dest2, execute: true });
  fs.writeFileSync(path.join(dest2, "objects", "sneaky.txt"), "extra");
  const extra = verifyExport(dest2);
  assert.equal(extra.status, "fail");
  assert.ok(extra.problems.some((p) => p.includes("extra file")));

  fs.rmSync(path.join(dest2, "manifest.json"));
  assert.equal(verifyExport(dest2).status, "fail");
});

test("execute refuses a non-empty destination and never overwrites", async (t) => {
  const { source, dest } = seedLocalSource(t);
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, "keep.txt"), "keep me");
  const result = await runExport({ source: "local", sourceDir: source, destDir: dest, execute: true });
  assert.equal(result.status, "blocked");
  assert.equal(fs.readFileSync(path.join(dest, "keep.txt"), "utf8"), "keep me");
  assert.equal(fs.existsSync(path.join(dest, "manifest.json")), false);
});

test("execute refuses destination inside source (and vice versa)", async (t) => {
  const { source } = seedLocalSource(t);
  const result = await runExport({
    source: "local",
    sourceDir: source,
    destDir: path.join(source, "export"),
    execute: true,
  });
  assert.equal(result.status, "blocked");
});

test("empty local source is blocked without --allow-empty", async (t) => {
  const root = tmpDir(t);
  const source = path.join(root, "empty");
  fs.mkdirSync(source);
  const result = await runExport({ source: "local", sourceDir: source, destDir: path.join(root, "out"), execute: true });
  assert.equal(result.status, "blocked");
  assert.match(result.reason, /empty/);
});

test("symlinks in a local source are refused, not followed", async (t) => {
  const { root, source, dest } = seedLocalSource(t);
  fs.symlinkSync(path.join(root, "outside.txt"), path.join(source, "link.txt"));
  fs.writeFileSync(path.join(root, "outside.txt"), "outside");
  const result = await runExport({ source: "local", sourceDir: source, destDir: dest, execute: true });
  assert.equal(result.status, "fail");
  assert.match(result.reason, /symlink/);
  assert.equal(fs.existsSync(dest), false);
});

test("diff reports added/changed/removed without deleting anything", () => {
  const previous = {
    objects: [
      { path: "a.txt", sizeBytes: 1, sha256: "aa" },
      { path: "b.txt", sizeBytes: 2, sha256: "bb" },
      { path: "c.txt", sizeBytes: 3, sha256: "cc" },
    ],
  };
  const next = [
    { path: "a.txt", sizeBytes: 1, sha256: "aa" },
    { path: "b.txt", sizeBytes: 9, sha256: "zz" },
    { path: "d.txt", sizeBytes: 4 },
  ];
  assert.deepEqual(diffManifests(previous, next), {
    added: ["d.txt"],
    changed: ["b.txt"],
    removed: ["c.txt"],
    unchanged: ["a.txt"],
  });
});

// --- Supabase source, fake fetch only: no network, no real credentials. ---

const FAKE_SECRET = "fake-service-role-key-for-tests";
const STAGING_ENV = {
  SUPABASE_URL: `https://${LIVE_REFS.staging}.supabase.co`,
  SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET,
};

// Two folders, three files; pageSize is forced small in one test via the
// list API contract (limit/offset) to prove pagination is followed.
function fakeStorageFetch({ failDownloadFor = null, sizeLieFor = null } = {}) {
  const files = new Map([
    ["org-1/logo.png", { bytes: Buffer.from("png-bytes!"), type: "image/png" }],
    ["org-1/project-1/photo.jpg", { bytes: Buffer.from("jpeg-bytes"), type: "image/jpeg" }],
    ["org-1/project-1/notes.txt", { bytes: Buffer.from("hello"), type: "text/plain" }],
  ]);
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, method: init.method ?? "GET" });
    assert.equal(init.headers.Authorization, `Bearer ${FAKE_SECRET}`);
    if (href.includes(`/storage/v1/object/list/${BUCKET}`)) {
      const body = JSON.parse(init.body);
      const prefix = body.prefix ?? "";
      const children = new Map();
      for (const [objectPath, file] of files) {
        if (!objectPath.startsWith(prefix)) continue;
        const rest = objectPath.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) {
          children.set(rest, {
            name: rest,
            id: `id-${objectPath}`,
            updated_at: "2026-12-25T00:00:00Z",
            metadata: {
              size: sizeLieFor === objectPath ? file.bytes.length + 1 : file.bytes.length,
              mimetype: file.type,
            },
          });
        } else {
          const folder = rest.slice(0, slash);
          if (!children.has(folder)) children.set(folder, { name: folder, id: null, metadata: null });
        }
      }
      const all = [...children.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
      const page = all.slice(body.offset ?? 0, (body.offset ?? 0) + (body.limit ?? 100));
      return { ok: true, status: 200, json: async () => page };
    }
    const match = href.match(new RegExp(`/storage/v1/object/authenticated/${BUCKET}/(.+)$`));
    if (match) {
      const objectPath = match[1].split("/").map(decodeURIComponent).join("/");
      if (failDownloadFor === objectPath) {
        return { ok: false, status: 500, body: null, headers: new Headers() };
      }
      const file = files.get(objectPath);
      if (!file) return { ok: false, status: 404, body: null, headers: new Headers() };
      return new Response(file.bytes, { status: 200, headers: { "content-type": file.type } });
    }
    throw new Error(`unexpected fake fetch: ${href}`);
  };
  return { fetchImpl, calls };
}

test("supabase dry-run lists recursively and downloads nothing", async (t) => {
  const root = tmpDir(t);
  const { fetchImpl, calls } = fakeStorageFetch();
  const result = await runExport({
    source: "supabase",
    expectedRef: LIVE_REFS.staging,
    destDir: path.join(root, "out"),
    env: STAGING_ENV,
    fetchImpl,
  });
  assert.equal(result.status, "dry-run");
  assert.deepEqual(result.totals, { objects: 3, bytes: 25 });
  assert.ok(calls.every((c) => c.href.includes("/object/list/")), "dry-run must not download bytes");
  assert.equal(fs.existsSync(path.join(root, "out")), false);
});

test("supabase listing follows limit/offset pagination at pageSize 1", async () => {
  const { fetchImpl, calls } = fakeStorageFetch();
  const inventory = await listSupabaseObjects({
    origin: new URL(STAGING_ENV.SUPABASE_URL),
    secret: FAKE_SECRET,
    fetchImpl,
    pageSize: 1,
  });
  assert.deepEqual(
    inventory.map((o) => o.path),
    ["org-1/logo.png", "org-1/project-1/notes.txt", "org-1/project-1/photo.jpg"],
  );
  assert.ok(calls.length > 3, "pagination must issue multiple list calls");
});

test("supabase execute requires confirm-source-ref; with it, export + verify pass", async (t) => {
  const root = tmpDir(t);
  const { fetchImpl, calls } = fakeStorageFetch();
  const unconfirmed = await runExport({
    source: "supabase",
    expectedRef: LIVE_REFS.staging,
    destDir: path.join(root, "out"),
    execute: true,
    env: STAGING_ENV,
    fetchImpl,
  });
  assert.equal(unconfirmed.status, "blocked");
  assert.equal(calls.length, 0, "no request may be made before the confirm gate");

  const dest = path.join(root, "out");
  const result = await runExport({
    source: "supabase",
    expectedRef: LIVE_REFS.staging,
    confirmSourceRef: LIVE_REFS.staging,
    destDir: dest,
    execute: true,
    env: STAGING_ENV,
    fetchImpl,
  });
  assert.equal(result.status, "exported");
  assert.equal(result.manifest.source.ref, LIVE_REFS.staging);
  assert.equal(verifyExport(dest).status, "pass");
  assert.ok(!JSON.stringify(result.manifest).includes(FAKE_SECRET));
});

test("production sourcing is blocked before any request without founder approval + confirm", async () => {
  const { fetchImpl, calls } = fakeStorageFetch();
  const env = {
    SUPABASE_URL: `https://${LIVE_REFS.production}.supabase.co`,
    SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET,
  };
  for (const extra of [{}, { founderApproved: true }, { confirmSourceRef: LIVE_REFS.production }]) {
    const result = await runExport({
      source: "supabase",
      expectedRef: LIVE_REFS.production,
      env,
      fetchImpl,
      ...extra,
    });
    assert.equal(result.status, "blocked");
    assert.match(result.reason, /founder-approved/);
  }
  assert.equal(calls.length, 0, "production gate must trip before any network access");
});

test("absent credentials are BLOCKED with env names only, never values", async () => {
  const { fetchImpl, calls } = fakeStorageFetch();
  const noKey = await runExport({
    source: "supabase",
    expectedRef: LIVE_REFS.staging,
    env: { SUPABASE_URL: STAGING_ENV.SUPABASE_URL },
    fetchImpl,
  });
  assert.equal(noKey.status, "blocked");
  assert.match(noKey.reason, /SUPABASE_SERVICE_ROLE_KEY is not set/);
  const wrongProject = await runExport({
    source: "supabase",
    expectedRef: LIVE_REFS.staging,
    env: { SUPABASE_URL: `https://${LIVE_REFS.production}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET },
    fetchImpl,
  });
  assert.equal(wrongProject.status, "blocked");
  assert.ok(!wrongProject.reason.includes(FAKE_SECRET));
  assert.equal(calls.length, 0);
});

test("a size lie from the list API aborts the export with no manifest", async (t) => {
  const root = tmpDir(t);
  const dest = path.join(root, "out");
  const { fetchImpl } = fakeStorageFetch({ sizeLieFor: "org-1/logo.png" });
  const result = await runExport({
    source: "supabase",
    expectedRef: LIVE_REFS.staging,
    confirmSourceRef: LIVE_REFS.staging,
    destDir: dest,
    execute: true,
    env: STAGING_ENV,
    fetchImpl,
  });
  assert.equal(result.status, "fail");
  assert.match(result.reason, /size mismatch|exceeded its listed size/);
  assert.equal(fs.existsSync(path.join(dest, "manifest.json")), false);
  assert.equal(verifyExport(dest).status, "fail");
});

test("a failed download aborts the export with no manifest and no secret in the error", async (t) => {
  const root = tmpDir(t);
  const dest = path.join(root, "out");
  const { fetchImpl } = fakeStorageFetch({ failDownloadFor: "org-1/project-1/notes.txt" });
  const result = await runExport({
    source: "supabase",
    expectedRef: LIVE_REFS.staging,
    confirmSourceRef: LIVE_REFS.staging,
    destDir: dest,
    execute: true,
    env: STAGING_ENV,
    fetchImpl,
  });
  assert.equal(result.status, "fail");
  assert.ok(!result.reason.includes(FAKE_SECRET));
  assert.equal(fs.existsSync(path.join(dest, "manifest.json")), false);
});

test("CLI: dry-run default, unknown flags blocked, verify exit codes", async (t) => {
  const { source, dest } = seedLocalSource(t);
  const lines = [];
  const io = { log: (m) => lines.push(m), error: (m) => lines.push(m) };
  assert.equal(await main(["--source", "local", "--source-dir", source], {}, io), 0);
  assert.match(lines.join("\n"), /DRY-RUN/);
  assert.equal(fs.existsSync(dest), false);
  assert.equal(await main(["--source", "local", "--source-dir", source, "--delete-after"], {}, io), 2);
  assert.equal(
    await main(["--source", "local", "--source-dir", source, "--dest-dir", dest, "--execute"], {}, io),
    0,
  );
  assert.equal(await main(["--verify", "--dest-dir", dest], {}, io), 0);
  fs.writeFileSync(path.join(dest, "objects", "org-1", "logo.png"), Buffer.from("tampered!!"));
  assert.equal(await main(["--verify", "--dest-dir", dest], {}, io), 1);
});
