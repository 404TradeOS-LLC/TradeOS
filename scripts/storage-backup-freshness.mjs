#!/usr/bin/env node
// Backup freshness checker — the dead-man's-switch half of the nightly
// storage backup (see docs/operations/STORAGE_BACKUP_AND_RPO_RTO_PACKET.md,
// "Freshness alert design").
//
// It answers one question: is there a *verified* export young enough to
// meet the approved RPO (≤24 h, alert at 26 h)? An export counts only if
// verifyExport passes on it right now — a manifest timestamp alone proves
// nothing, and a directory full of corrupt exports is a failure, not a
// backup. The scheduler runs this after each nightly export AND on an
// independent cadence (e.g. every 6 h); any non-zero exit alerts. Because
// a dead scheduler cannot alert about itself, the alert channel must also
// be pinged on success (external dead-man's switch) — that wiring is
// operational, this tool is the check it runs.
//
// Safety contract:
// - Read-only: never writes, deletes, or repairs anything.
// - No valid export, a stale newest export, or a future-dated manifest
//   (clock skew / forgery) are FAIL (exit 1), never a silent pass.
//   Usage/guard errors are BLOCKED (exit 2).
// - Output names export directory names, ages, counts, and manifest hash
//   prefixes only — never object paths (they embed tenant/org ids).
// - `--json` emits one machine-readable line for the alerting wrapper.
//
// Usage:
//   node scripts/storage-backup-freshness.mjs --exports-dir <dir> \
//     [--max-age-hours 26] [--expected-ref <ref>] [--json]
//   node scripts/storage-backup-freshness.mjs --export-dir <dir> [--json]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateManifest, verifyExport } from "./storage-backup-export.mjs";

export const DEFAULT_MAX_AGE_HOURS = 26;
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

// Evaluate candidate export directories. Pure given `nowMs` and the
// verify function, so tests use temp dirs + a fixed clock.
export function evaluateFreshness({ candidates, nowMs, maxAgeHours = DEFAULT_MAX_AGE_HOURS, expectedRef = null }) {
  const evaluated = [];
  for (const candidate of candidates) {
    const verified = verifyExport(candidate.dir);
    if (verified.status !== "pass") {
      evaluated.push({ name: candidate.name, valid: false, problems: verified.problems });
      continue;
    }
    const manifestCheck = validateManifest(verified.manifest);
    const exportedAtMs = manifestCheck.exportedAtMs;
    const ref = verified.manifest.source?.ref ?? null;
    if (expectedRef && ref !== expectedRef) {
      evaluated.push({
        name: candidate.name,
        valid: false,
        problems: [`export source ref ${ref ?? "(local)"} does not match expected ref ${expectedRef}`],
      });
      continue;
    }
    evaluated.push({
      name: candidate.name,
      valid: true,
      exportedAt: verified.manifest.exportedAt,
      exportedAtMs,
      ageMs: nowMs - exportedAtMs,
      totals: verified.totals,
      manifestSha256: verified.manifestSha256,
      sourceRef: ref,
    });
  }

  const valid = evaluated.filter((e) => e.valid).sort((a, b) => b.exportedAtMs - a.exportedAtMs);
  const newest = valid[0] ?? null;
  const maxAgeMs = maxAgeHours * 60 * 60 * 1000;
  let status;
  let reason;
  if (!newest) {
    status = "fail";
    reason = candidates.length === 0 ? "no export directories found" : "no export directory passes verification";
  } else if (newest.ageMs < -MAX_CLOCK_SKEW_MS) {
    status = "fail";
    reason = `newest verified export is future-dated by ${Math.round(-newest.ageMs / 60000)} min (clock skew or forged manifest)`;
  } else if (newest.ageMs > maxAgeMs) {
    status = "fail";
    reason = `newest verified export is ${(newest.ageMs / 3600000).toFixed(1)} h old, over the ${maxAgeHours} h freshness limit (RPO ≤24 h breached)`;
  } else {
    status = "pass";
    reason = `newest verified export is ${(Math.max(0, newest.ageMs) / 3600000).toFixed(1)} h old, within the ${maxAgeHours} h freshness limit`;
  }
  return { status, reason, newest, evaluated, maxAgeHours };
}

function listCandidates(exportsDir) {
  const entries = fs.readdirSync(exportsDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, dir: path.join(exportsDir, entry.name) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

const VALUE_FLAGS = new Set(["exports-dir", "export-dir", "max-age-hours", "expected-ref"]);
const BOOLEAN_FLAGS = new Set(["json", "help"]);

export function parseFreshnessArgs(argv) {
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

export function main(argv = process.argv.slice(2), io = console, now = () => new Date()) {
  const { args, error } = parseFreshnessArgs(argv);
  if (error) {
    io.error(`BLOCKED: ${error}`);
    return 2;
  }
  if (args.help) {
    io.log("Usage: storage-backup-freshness.mjs --exports-dir <dir> [--max-age-hours 26] [--expected-ref <ref>] [--json]  (read-only; see file header)");
    return 0;
  }
  if (Boolean(args["exports-dir"]) === Boolean(args["export-dir"])) {
    io.error("BLOCKED: pass exactly one of --exports-dir <dir> or --export-dir <dir>");
    return 2;
  }
  let maxAgeHours = DEFAULT_MAX_AGE_HOURS;
  if (args["max-age-hours"] !== undefined) {
    if (!/^\d+(\.\d+)?$/.test(args["max-age-hours"]) || Number(args["max-age-hours"]) <= 0) {
      io.error("BLOCKED: --max-age-hours must be a positive number");
      return 2;
    }
    maxAgeHours = Number(args["max-age-hours"]);
  }
  if (args["expected-ref"] && !/^[a-z0-9]{20}$/.test(args["expected-ref"])) {
    io.error("BLOCKED: --expected-ref must be a 20-character Supabase project ref");
    return 2;
  }

  let candidates;
  try {
    if (args["export-dir"]) {
      if (!fs.existsSync(args["export-dir"])) throw new Error("missing");
      candidates = [{ name: path.basename(path.resolve(args["export-dir"])), dir: args["export-dir"] }];
    } else {
      if (!fs.existsSync(args["exports-dir"]) || !fs.lstatSync(args["exports-dir"]).isDirectory()) {
        throw new Error("missing");
      }
      candidates = listCandidates(args["exports-dir"]);
    }
  } catch {
    io.error("BLOCKED: exports directory does not exist or cannot be listed");
    return 2;
  }

  const result = evaluateFreshness({
    candidates,
    nowMs: now().getTime(),
    maxAgeHours,
    expectedRef: args["expected-ref"] ?? null,
  });

  if (args.json) {
    io.log(
      JSON.stringify({
        check: "storage-backup-freshness",
        status: result.status,
        reason: result.reason,
        maxAgeHours: result.maxAgeHours,
        newest: result.newest
          ? {
              name: result.newest.name,
              exportedAt: result.newest.exportedAt,
              ageHours: Number((Math.max(0, result.newest.ageMs) / 3600000).toFixed(2)),
              objects: result.newest.totals.objects,
              bytes: result.newest.totals.bytes,
              manifestSha256Prefix: result.newest.manifestSha256.slice(0, 12),
              sourceRef: result.newest.sourceRef,
            }
          : null,
        candidatesEvaluated: result.evaluated.length,
        invalidCandidates: result.evaluated.filter((e) => !e.valid).map((e) => e.name),
      }),
    );
  } else if (result.status === "pass") {
    io.log(
      `FRESHNESS PASS: ${result.reason} (${result.newest.name}, ${result.newest.totals.objects} objects, manifest ${result.newest.manifestSha256.slice(0, 12)}…).`,
    );
  } else {
    io.error(`FRESHNESS FAIL: ${result.reason}.`);
    for (const entry of result.evaluated.filter((e) => !e.valid)) {
      io.error(`  - ${entry.name}: does not verify (${entry.problems[0] ?? "unknown"})`);
    }
  }
  return result.status === "pass" ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
