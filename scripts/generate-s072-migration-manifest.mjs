#!/usr/bin/env node
// S072 — build-time migration manifest.
//
// Generates app/prisma/migration-manifest.json: the exact set of tracked
// Prisma migration folders (directories under app/prisma/migrations/ that
// contain a migration.sql). The manifest is the single inventory the
// deployment-time ledger comparison (scripts/compare-migration-ledger.mjs)
// reads, so workflows stop re-deriving the inventory with ad-hoc `find`
// commands and a stale manifest fails the build instead of a deployment.
//
// The manifest is generated data derived from the tracked folders, not a
// migration: generating it applies, rolls back, or reorders nothing.
// Diagnostics carry migration names and counts only — never credentials,
// URLs, or env inventory.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_RELATIVE = path.join("app", "prisma", "migration-manifest.json");
const MIGRATIONS_RELATIVE = path.join("app", "prisma", "migrations");

export function manifestPath(rootDir = root) {
  return path.join(rootDir, MANIFEST_RELATIVE);
}

export function migrationsDir(rootDir = root) {
  return path.join(rootDir, MIGRATIONS_RELATIVE);
}

// Tracked migrations: subdirectories of app/prisma/migrations/ that contain
// a migration.sql. Sorted so the output is deterministic across machines.
export function listTrackedMigrations(rootDir = root) {
  const dir = migrationsDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(dir, name, "migration.sql")))
    .sort();
}

export function buildManifest(rootDir = root) {
  const migrations = listTrackedMigrations(rootDir);
  return {
    schemaVersion: 1,
    sprint: "S072",
    generatedFrom: "app/prisma/migrations",
    count: migrations.length,
    migrations,
  };
}

export function readManifest(rootDir = root) {
  const target = manifestPath(rootDir);
  if (!fs.existsSync(target)) return null;
  return JSON.parse(fs.readFileSync(target, "utf8"));
}

export function generateManifest(rootDir = root) {
  const manifest = buildManifest(rootDir);
  fs.writeFileSync(manifestPath(rootDir), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

// The committed manifest must match the tracked folders exactly: same set,
// same sorted order, same count, and the same schema markers. Any drift
// (a migration added without regenerating, a hand-edited manifest, a stale
// checkout) fails the build — never the deployment at runtime.
export function validateManifest({ rootDir = root, manifest = readManifest(rootDir) } = {}) {
  const errors = [];
  if (manifest === null) {
    errors.push(`migration manifest is missing: ${MANIFEST_RELATIVE} (run "npm run s072:manifest:generate")`);
    return errors;
  }
  if (manifest.schemaVersion !== 1 || manifest.sprint !== "S072") {
    errors.push("manifest must declare schemaVersion 1 and sprint S072");
  }
  if (manifest.generatedFrom !== "app/prisma/migrations") {
    errors.push('manifest must declare generatedFrom "app/prisma/migrations"');
  }
  if (!Array.isArray(manifest.migrations)) {
    errors.push("manifest migrations must be an array");
    return errors;
  }
  const tracked = listTrackedMigrations(rootDir);
  const sorted = [...manifest.migrations].sort();
  if (manifest.migrations.join("\n") !== sorted.join("\n")) {
    errors.push("manifest migrations must be sorted");
  }
  if (manifest.count !== manifest.migrations.length) {
    errors.push(`manifest count ${manifest.count} does not match ${manifest.migrations.length} listed migrations`);
  }
  if (manifest.count !== tracked.length) {
    errors.push(`manifest lists ${manifest.count} migrations but ${tracked.length} tracked migration folders exist`);
  }
  const missing = tracked.filter((name) => !manifest.migrations.includes(name));
  const extra = manifest.migrations.filter((name) => !tracked.includes(name));
  for (const name of missing) errors.push(`manifest is missing tracked migration ${name}`);
  for (const name of extra) errors.push(`manifest lists untracked migration ${name}`);
  return errors;
}

function printUsage() {
  console.log([
    "Generate or verify the S072 migration manifest.",
    "",
    "Usage:",
    "  node scripts/generate-s072-migration-manifest.mjs [--check]",
    "",
    "Default writes app/prisma/migration-manifest.json from the tracked",
    "app/prisma/migrations/ folders. --check exits non-zero when the",
    "committed manifest differs from the generated one.",
  ].join("\n"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    printUsage();
  } else if (args.includes("--check")) {
    const errors = validateManifest();
    if (errors.length) {
      console.error(`S072 migration manifest is stale or invalid:\n- ${errors.join("\n- ")}\nRegenerate it with "npm run s072:manifest:generate".`);
      process.exitCode = 1;
    } else {
      const manifest = readManifest();
      console.log(`S072 migration manifest matches the ${manifest.count} tracked migration folders exactly.`);
    }
  } else if (args.length === 0) {
    const manifest = generateManifest();
    console.log(`Wrote ${MANIFEST_RELATIVE} with ${manifest.count} tracked migrations.`);
  } else {
    console.error(`Unknown argument: ${args.join(" ")}`);
    printUsage();
    process.exitCode = 1;
  }
}
