import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildManifest, generateManifest, listTrackedMigrations, readManifest, validateManifest } from "../generate-s072-migration-manifest.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("S072 manifest matches the tracked migration folders exactly", () => {
  assert.deepEqual(validateManifest({ rootDir: root }), []);
  const manifest = readManifest(root);
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.sprint, "S072");
  assert.equal(manifest.generatedFrom, "app/prisma/migrations");
  assert.equal(manifest.count, manifest.migrations.length);
  assert.equal(manifest.count, listTrackedMigrations(root).length);
  assert.deepEqual(manifest.migrations, [...manifest.migrations].sort());
  // The manifest is the tracked inventory, not a count guess: every folder
  // with a migration.sql is listed, and migration_lock.toml is not a folder.
  assert.ok(manifest.migrations.includes("20260623143000_init_schema"));
  assert.ok(!manifest.migrations.includes("migration_lock.toml"));
});

test("S072 manifest generation is deterministic", () => {
  const first = buildManifest(root);
  const second = buildManifest(root);
  assert.deepEqual(first, second);
});

test("S072 manifest rejects a missing tracked migration and an untracked entry", () => {
  const manifest = buildManifest(root);
  const missing = structuredClone(manifest);
  missing.migrations = missing.migrations.slice(1);
  missing.count = missing.migrations.length;
  assert.ok(validateManifest({ rootDir: root, manifest: missing }).some((error) =>
    error.includes(`missing tracked migration ${manifest.migrations[0]}`)));

  const extra = structuredClone(manifest);
  extra.migrations = [...extra.migrations, "20260101000000_not_a_migration"];
  extra.count = extra.migrations.length;
  assert.ok(validateManifest({ rootDir: root, manifest: extra }).some((error) =>
    error.includes("untracked migration 20260101000000_not_a_migration")));
});

test("S072 manifest rejects unsorted entries, a wrong count, and a missing file", () => {
  const manifest = buildManifest(root);
  const unsorted = structuredClone(manifest);
  unsorted.migrations = [...unsorted.migrations].reverse();
  assert.ok(validateManifest({ rootDir: root, manifest: unsorted }).some((error) =>
    error.includes("must be sorted")));

  const wrongCount = structuredClone(manifest);
  wrongCount.count = wrongCount.count + 1;
  assert.ok(validateManifest({ rootDir: root, manifest: wrongCount }).some((error) =>
    error.includes("does not match")));

  assert.ok(validateManifest({ rootDir: root, manifest: null }).some((error) =>
    error.includes("migration manifest is missing")));
});

test("S072 manifest round-trips through a scratch root", () => {
  const tempRoot = fs.mkdtempSync(path.join(root, ".s072-manifest-"));
  try {
    fs.mkdirSync(path.join(tempRoot, "app/prisma/migrations/20260101000000_alpha"), { recursive: true });
    fs.writeFileSync(path.join(tempRoot, "app/prisma/migrations/20260101000000_alpha/migration.sql"), "-- alpha");
    fs.mkdirSync(path.join(tempRoot, "app/prisma/migrations/20260102000000_beta"), { recursive: true });
    fs.writeFileSync(path.join(tempRoot, "app/prisma/migrations/20260102000000_beta/migration.sql"), "-- beta");
    fs.mkdirSync(path.join(tempRoot, "app/prisma/migrations/20260103000000_empty"));
    const generated = generateManifest(tempRoot);
    assert.deepEqual(generated.migrations, ["20260101000000_alpha", "20260102000000_beta"]);
    assert.deepEqual(validateManifest({ rootDir: tempRoot }), []);
    // A folder without migration.sql is not tracked inventory.
    assert.ok(!generated.migrations.includes("20260103000000_empty"));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
