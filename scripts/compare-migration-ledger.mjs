#!/usr/bin/env node
// S072 — shared manifest-vs-ledger comparison.
//
// One comparison for every deployment-time migration-head gate: the staging
// orchestrator preflight, the staging post-deploy verification, and the
// production promotion path. It compares the build-time manifest
// (app/prisma/migration-manifest.json, generated from the tracked
// app/prisma/migrations/ folders) against the target database's
// public._prisma_migrations ledger, read through the existing privileged
// DATABASE_ADMIN_URL path. It never applies, rolls back, reorders, or
// stamps a migration, and it never widens the runtime role's access: the
// runtime role still cannot read the ledger by design.
//
// Fail-closed rule — per migration, not per ledger row:
//   - pending: a tracked migration with no effective applied row fails.
//     (An effective applied row is finished_at NOT NULL and
//     rolled_back_at IS NULL. A migration whose only rows are rolled back
//     is pending; a historical rolled-back row does NOT fail when the same
//     migration has a later applied row — Prisma records the recovery as a
//     separate row.)
//   - applied-untracked: an effectively applied row whose name is not in
//     the manifest fails.
//   - unfinished: a row with finished_at NULL and rolled_back_at NULL
//     fails, whatever its name.
//   - duplicate applied: the same migration effectively applied more than
//     once fails (a count-only check would hide one unexpected plus one
//     missing migration; the name-set check catches it).
//   - checksum mismatch: when candidate checksums are supplied (the CLI
//     always supplies them, sha256 of each tracked migration.sql — the
//     same value Prisma records in _prisma_migrations.checksum), an
//     effectively applied tracked migration whose ledger checksum differs
//     or is missing fails. Different SQL under an already-applied name
//     must not pass the parity gate.
//
// Modes:
//   - strict (default): pending fails. Used where the head must already be
//     fully applied before it is accepted (staging preflight, staging
//     post-deploy verification, production post-deploy verification).
//   - pre-deploy: pending is allowed and reported as the deployment's work
//     list; everything else still fails. Used as the pre-step on the
//     production promotion path, where the workflow's job is to apply the
//     pending migrations — a strict pre-step there would fail every deploy
//     and could never pass. The post-deploy strict step closes the loop.
//
// Diagnostics carry migration names and counts only — never the connection
// URL, password, or any env inventory. The URL is stripped of its query
// string before psql sees it (libpq rejects Prisma's ?schema= param).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_RELATIVE = path.join("app", "prisma", "migration-manifest.json");

// A ledger row as read from public._prisma_migrations. `finished` is
// finished_at IS NOT NULL; `rolledBack` is rolled_back_at IS NOT NULL.
export function compareMigrationLedger({ manifestMigrations, ledgerRows, mode = "strict", candidateChecksums = null }) {
  if (mode !== "strict" && mode !== "pre-deploy") {
    throw new Error(`Unknown comparison mode: ${mode}`);
  }
  const tracked = [...new Set(manifestMigrations)];
  const effectiveApplied = new Map(); // name -> count of effective applied rows
  const unfinished = [];
  const rolledBackRecovered = [];
  const namesWithRolledBackRow = new Set();
  const namesWithEffectiveRow = new Set();
  for (const row of ledgerRows) {
    if (typeof row?.name !== "string" || row.name === "") {
      throw new Error("Ledger rows must carry a non-empty migration name.");
    }
    if (typeof row.finished !== "boolean" || typeof row.rolledBack !== "boolean") {
      throw new Error(`Ledger row ${row.name} must carry boolean finished/rolledBack state.`);
    }
    if (!row.finished && !row.rolledBack) {
      unfinished.push(row.name);
    } else if (row.finished && !row.rolledBack) {
      effectiveApplied.set(row.name, (effectiveApplied.get(row.name) ?? 0) + 1);
      namesWithEffectiveRow.add(row.name);
    } else if (row.rolledBack) {
      namesWithRolledBackRow.add(row.name);
    }
  }
  for (const name of namesWithRolledBackRow) {
    if (namesWithEffectiveRow.has(name)) rolledBackRecovered.push(name);
  }
  const pending = tracked.filter((name) => !namesWithEffectiveRow.has(name)).sort();
  const appliedUntracked = [...effectiveApplied.keys()].filter((name) => !tracked.includes(name)).sort();
  const duplicateApplied = [...effectiveApplied.entries()]
    .filter(([, count]) => count > 1)
    .map(([name]) => name)
    .sort();
  const checksumMismatches = [];
  if (candidateChecksums !== null) {
    const expected = candidateChecksums instanceof Map
      ? candidateChecksums
      : new Map(Object.entries(candidateChecksums));
    for (const row of ledgerRows) {
      if (!row.finished || row.rolledBack || !tracked.includes(row.name)) continue;
      const candidate = expected.get(row.name);
      if (typeof candidate !== "string" || candidate === "" ||
          typeof row.checksum !== "string" || row.checksum.toLowerCase() !== candidate.toLowerCase()) {
        checksumMismatches.push(row.name);
      }
    }
  }
  const errors = [];
  if (mode === "strict") {
    for (const name of pending) errors.push(`pending migration not applied: ${name}`);
  }
  for (const name of appliedUntracked) errors.push(`applied migration is not tracked: ${name}`);
  for (const name of [...new Set(unfinished)].sort()) errors.push(`unfinished migration: ${name}`);
  for (const name of duplicateApplied) errors.push(`migration applied more than once: ${name}`);
  for (const name of [...new Set(checksumMismatches)].sort()) {
    errors.push(`migration checksum mismatch (applied SQL differs from candidate file): ${name}`);
  }
  return {
    ok: errors.length === 0,
    mode,
    expected: tracked.length,
    applied: namesWithEffectiveRow.size,
    pending,
    appliedUntracked,
    unfinished: [...new Set(unfinished)].sort(),
    duplicateApplied,
    checksumMismatches: [...new Set(checksumMismatches)].sort(),
    rolledBackRecovered: rolledBackRecovered.sort(),
    errors,
  };
}

const LEDGER_QUERY = [
  "SELECT migration_name, (finished_at IS NOT NULL) AS finished, (rolled_back_at IS NOT NULL) AS rolled_back, checksum",
  "FROM public._prisma_migrations",
  "ORDER BY migration_name",
].join(" ");

// Reads the ledger through psql on the privileged admin URL. The URL is
// never printed, logged, or included in an error: failures report counts
// and migration names only.
//
// TLS is preserved, never downgraded on managed targets: only the
// Prisma-specific `schema` query key is removed (libpq rejects
// `?schema=`); every other parameter passes through. Dropping the whole
// query string would silently fall back to libpq's `prefer` default and
// could send the admin password over an unencrypted connection, so on
// Supabase-managed hosts (direct `db.<ref>.supabase.co` or the pooler,
// where SSL is always available) `sslmode` is forced to `require` on
// the URL and `PGSSLMODE=require` is set in the psql environment.
// Disposable/local targets (loopback, Docker) may not offer SSL at all,
// so no TLS mode is forced there — forcing `require` broke the
// disposable-PostgreSQL rehearsal in CI (postgres:16-alpine, SSL off)
// while passing locally only because the local install had SSL on.
//
// A target with no `public._prisma_migrations` relation has no applied
// migrations: the deploy step creates the ledger when it applies the
// first migration. That case returns an empty ledger — strict mode still
// fails closed (every tracked migration is pending) and pre-deploy mode
// proceeds to apply. Any other psql failure (connection, permission)
// still throws, and psql's stderr is never echoed: it can contain the
// connection URL.
export function readLedgerRows({ adminUrl, psql = "psql", run = spawnSync } = {}) {
  if (typeof adminUrl !== "string" || adminUrl.length === 0) {
    throw new Error("DATABASE_ADMIN_URL is unavailable.");
  }
  let psqlUrl;
  let requireTls = false;
  try {
    const url = new URL(adminUrl);
    url.searchParams.delete("schema");
    // Supabase-managed hosts always offer SSL; force TLS there. Other
    // hosts (disposable/local targets) keep the URL's own sslmode, if
    // any — forcing `require` would refuse connections to databases
    // without SSL (see the header comment).
    requireTls =
      /(^|\.)supabase\.co$/.test(url.hostname) || /(^|\.)pooler\.supabase\.com$/.test(url.hostname);
    if (requireTls) url.searchParams.set("sslmode", "require");
    psqlUrl = url.toString();
  } catch {
    throw new Error("DATABASE_ADMIN_URL is not a valid PostgreSQL URL.");
  }
  const result = run(psql, [psqlUrl, "-X", "-v", "ON_ERROR_STOP=1", "-At", "-F", "\t", "-c", LEDGER_QUERY], {
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
    ...(requireTls ? { env: { ...process.env, PGSSLMODE: "require" } } : {}),
  });
  if (result.error) throw new Error(`Ledger read failed: ${result.error.message}`);
  if (result.status !== 0) {
    const stderr = typeof result.stderr === "string" ? result.stderr : "";
    if (/relation "public\._prisma_migrations" does not exist/.test(stderr)) {
      return [];
    }
    throw new Error("Ledger read failed: psql exited non-zero (connection or permission failure; URL not shown).");
  }
  const rows = [];
  for (const line of (result.stdout ?? "").split("\n")) {
    if (line === "") continue;
    const [name, finished, rolledBack, checksum] = line.split("\t");
    if (name === undefined || (finished !== "t" && finished !== "f") || (rolledBack !== "t" && rolledBack !== "f")) {
      throw new Error("Ledger read returned an unparseable row; refusing to compare.");
    }
    rows.push({ name, finished: finished === "t", rolledBack: rolledBack === "t", checksum: checksum ?? null });
  }
  return rows;
}

// Candidate checksums: sha256 of each tracked migration.sql, matching
// the value Prisma records in _prisma_migrations.checksum. A tracked
// migration whose file is missing fails closed here, before any compare.
export function candidateChecksumsFor(manifestMigrations, migrationsDir) {
  const checksums = new Map();
  for (const name of manifestMigrations) {
    const file = path.join(migrationsDir, name, "migration.sql");
    if (!fs.existsSync(file)) {
      throw new Error(`Tracked migration file is missing: ${name}/migration.sql; refusing to compare.`);
    }
    checksums.set(name, createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
  }
  return checksums;
}

export function formatComparison(result) {
  const lines = [
    `Migration ledger: expected=${result.expected} applied=${result.applied} pending=${result.pending.length} untracked=${result.appliedUntracked.length} unfinished=${result.unfinished.length} duplicates=${result.duplicateApplied.length} checksumMismatches=${result.checksumMismatches?.length ?? 0}`,
  ];
  if (result.mode === "pre-deploy" && result.pending.length > 0) {
    lines.push("Pending migrations (deployment work list):");
    for (const name of result.pending) lines.push(`  - ${name}`);
  }
  for (const error of result.errors) lines.push(`::error::${error}`);
  if (result.rolledBackRecovered.length > 0) {
    lines.push(`Recovered rolled-back migrations (historical row + later applied row, not failures): ${result.rolledBackRecovered.join(", ")}`);
  }
  return lines.join("\n");
}

function printUsage() {
  console.log([
    "Compare the S072 migration manifest against a database ledger.",
    "",
    "Usage:",
    "  DATABASE_ADMIN_URL=<privileged url> node scripts/compare-migration-ledger.mjs [--manifest <path>] [--mode strict|pre-deploy]",
    "",
    "Defaults: manifest app/prisma/migration-manifest.json, mode strict.",
    "Exits non-zero with migration names and counts only when the ledger",
    "mismatches; never prints the connection URL or credentials.",
  ].join("\n"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    printUsage();
  } else {
    let manifestArg = null;
    let mode = "strict";
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === "--manifest") {
        manifestArg = args[i + 1] ?? null;
        i += 1;
      } else if (args[i] === "--mode") {
        mode = args[i + 1] ?? mode;
        i += 1;
      } else {
        console.error(`Unknown argument: ${args[i]}`);
        printUsage();
        process.exitCode = 1;
        break;
      }
    }
    if (process.exitCode !== 1) {
      try {
        const manifestPath = manifestArg ? path.resolve(manifestArg) : path.join(root, MANIFEST_RELATIVE);
        if (!fs.existsSync(manifestPath)) {
          throw new Error(`Migration manifest is missing: ${manifestPath} (run "npm run s072:manifest:generate").`);
        }
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if (!Array.isArray(manifest.migrations)) throw new Error("Migration manifest has no migrations array.");
        const result = compareMigrationLedger({
          manifestMigrations: manifest.migrations,
          ledgerRows: readLedgerRows({ adminUrl: process.env.DATABASE_ADMIN_URL }),
          mode,
          candidateChecksums: candidateChecksumsFor(
            manifest.migrations,
            path.join(path.dirname(manifestPath), "migrations"),
          ),
        });
        console.log(formatComparison(result));
        if (!result.ok) {
          console.error("Migration ledger mismatch: the deployment head is not accepted.");
          process.exitCode = 1;
        } else if (mode === "pre-deploy" && result.pending.length > 0) {
          console.log(`Pre-deploy gate passed with ${result.pending.length} pending migration(s) to apply.`);
        } else {
          console.log("Migration ledger matches the repository manifest.");
        }
      } catch (error) {
        console.error(`Migration ledger comparison failed: ${error instanceof Error ? error.message : "unknown error"}`);
        process.exitCode = 1;
      }
    }
  }
}
