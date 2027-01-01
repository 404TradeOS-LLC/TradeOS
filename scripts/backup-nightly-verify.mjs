#!/usr/bin/env node
// Verification helpers for .github/workflows/backup-nightly.yml (see
// docs/operations/BACKUP_NIGHTLY_WORKFLOW.md).
//
// Why a script instead of inline shell: the workflow carries identical
// staging/production job copies, and these checks are exactly the ones
// that must not drift or be hand-waved — database identity, snapshot
// row counts, restore-source completion, pg_restore error
// classification, and restored-count comparison. Pure functions are
// unit-tested in scripts/__tests__/backup-nightly-verify.test.mjs.
//
// Fail-closed contract: every subcommand exits non-zero on mismatch,
// unparseable input, or an unexplained failure. Secret values are
// never printed: the database URL is read from the environment (never
// argv), child-process stderr is captured and discarded (restore
// diagnostics can contain customer row values in DETAIL/CONTEXT, which
// Actions secret masking does not cover), and only fixed messages,
// counts, table names, and the non-secret project ref reach stdout.
//
// Subcommands:
//   validate-db-identity --expected-ref <ref>
//       BACKUP_DATABASE_URL (env) must identify <ref> before any
//       pg_isready/pg_dump touches it.
//   snapshot-dump --expected-ref <ref> --dump-out <file> --counts-out <file>
//       Open a REPEATABLE READ transaction, export its snapshot, record
//       key-table counts from that snapshot, then pg_dump --snapshot
//       so the recorded counts and the dump describe the same instant.
//   select-restore-prefix --target <staging|production>
//       Read an `rclone lsf --recursive --files-only` listing on stdin;
//       print the newest dated prefix that is COMPLETE (both encrypted
//       objects + counts + MANIFEST.sha256 completion marker, which
//       the execute job publishes last). Incomplete prefixes left by an
//       interrupted upload are skipped, never selected.
//   classify-restore --stderr-file <file> --exit-code <n>
//       pg_restore stderr was captured to a restricted file, never
//       printed. Only explicitly permitted extension/role error
//       classes pass; anything else (or an unexplained non-zero exit)
//       fails the drill.
//   compare-counts --expected <counts.json> --actual <actual.json>
//       Restored counts must equal the counts recorded at dump time,
//       exactly, for every key table. Zero is a value, not a pass.
//   counts-sql / row-paths-sql
//       Print the canonical SQL the drill runs against the restored
//       throwaway database (single source for both drill jobs).
//   freshness-report --target <staging|production> [--max-age-hours 26]
//       Read the bucket-root listing on stdin; print one JSON line
//       naming the newest COMPLETE prefix and its age. Exit 1 when no
//       complete backup exists or the newest is older than the limit
//       (the watchdog's no-success-in-26h alert signal).
//   retention-plan --target <staging|production> --keep-daily <n>
//       --keep-weekly <n> [--max-delete <n>]
//       Read the bucket-root listing on stdin; print the dated
//       prefixes retention may delete, one per line, oldest first.
//       Planning only — the workflow deletes exactly what is printed
//       and nothing else. Fail-closed: invalid input, no complete
//       backup, or a plan larger than --max-delete prints nothing and
//       exits 2, so a bad listing can never widen into a mass delete.

import { spawn } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { parseDatabaseIdentity } from "./storage-bucket-policy-verify.mjs";

export const COUNT_TABLES = Object.freeze([
  "public.customers",
  "public.projects",
  "public.invoices",
  "storage.objects",
]);

export const COUNTS_SQL =
  "SELECT json_build_object(" +
  COUNT_TABLES.map((table) => `'${table}', (SELECT count(*) FROM ${table})`).join(", ") +
  ")::text";

// Every database column that references an object in the exported
// `project-files` bucket (docs/operations/STORAGE_BACKUP_AND_RPO_RTO_PACKET.md).
// The restore planner fails if any of these paths is missing from the
// storage export; without --row-paths that check is skipped entirely.
export const ROW_PATHS_SQL = [
  "SELECT COALESCE(json_agg(p ORDER BY p), '[]'::json)::text FROM (",
  "SELECT storage_path AS p FROM public.project_files",
  "  WHERE storage_path IS NOT NULL AND storage_path <> ''",
  "UNION SELECT storage_path FROM public.attachments",
  "  WHERE storage_path IS NOT NULL AND storage_path <> ''",
  "UNION SELECT receipt_storage_path FROM public.job_expenses",
  "  WHERE receipt_storage_path IS NOT NULL AND receipt_storage_path <> ''",
  "UNION SELECT storage_path FROM public.settings_asset_uploads",
  "  WHERE storage_path IS NOT NULL AND storage_path <> ''",
  ") refs",
].join(" ");

// ---------------------------------------------------------------------
// Database identity (finding: exporter validates SUPABASE_URL, not
// BACKUP_DATABASE_URL — a production DB URL beside staging storage
// secrets would dump production under the staging prefix).
// ---------------------------------------------------------------------

// PG* variables that could redirect libpq away from the validated URL.
// The workflow sets none of them; if a future edit adds one, fail
// closed instead of validating one connection and dumping another.
const PG_OVERRIDE_VARS = [
  "PGHOST", "PGHOSTADDR", "PGPORT", "PGUSER", "PGPASSWORD",
  "PGDATABASE", "PGSERVICE", "PGSERVICEFILE", "PGOPTIONS", "PGPASSFILE",
];

// Query parameters allowed on the backup URL. Anything else (host=,
// user=, dbname=, service=, options=, Prisma's schema=, ...) could
// change the effective connection away from the validated identity or
// break pg_dump, so it is refused rather than interpreted.
const ALLOWED_URL_PARAMS = new Set(["sslmode", "connect_timeout", "application_name", "sslrootcert"]);

export function validateDatabaseIdentity(urlString, expectedRef, env = {}) {
  if (!expectedRef || !/^[a-z0-9]{20}$/.test(expectedRef)) {
    return { ok: false, reason: "expected ref must be a 20-character Supabase project ref" };
  }
  for (const name of PG_OVERRIDE_VARS) {
    if (env[name]) {
      return {
        ok: false,
        reason: `${name} is set and could redirect the database connection away from the validated BACKUP_DATABASE_URL; refusing`,
      };
    }
  }
  if (!urlString || typeof urlString !== "string") {
    return { ok: false, reason: "BACKUP_DATABASE_URL is absent" };
  }
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return { ok: false, reason: "BACKUP_DATABASE_URL is not a valid URL; refusing to connect" };
  }
  if (url.hash) {
    return { ok: false, reason: "BACKUP_DATABASE_URL carries a fragment; refusing to connect" };
  }
  for (const [key, value] of url.searchParams) {
    if (!ALLOWED_URL_PARAMS.has(key)) {
      return {
        ok: false,
        reason: `BACKUP_DATABASE_URL carries unsupported parameter "${key}"; use the plain session-pooler URL (port 5432) with no extra parameters`,
      };
    }
    if (key === "sslmode" && !["require", "verify-ca", "verify-full"].includes(value)) {
      return { ok: false, reason: "BACKUP_DATABASE_URL sslmode must be require, verify-ca, or verify-full" };
    }
    if (key === "sslrootcert" && value !== "system") {
      return { ok: false, reason: "BACKUP_DATABASE_URL sslrootcert must be \"system\" when present" };
    }
  }
  const identity = parseDatabaseIdentity(urlString, expectedRef);
  if (!identity.ok) {
    // Reason names the expected ref only; it never echoes the URL.
    return { ok: false, reason: identity.reason.replace("database URL", "BACKUP_DATABASE_URL") };
  }
  if (identity.connection.port !== "5432") {
    return {
      ok: false,
      reason:
        "BACKUP_DATABASE_URL must use port 5432 (session pooler or direct); " +
        "the transaction pooler (6543) breaks pg_dump and snapshot export",
    };
  }
  return { ok: true, ref: expectedRef };
}

// ---------------------------------------------------------------------
// Restore-source selection (finding: an interrupted upload leaves the
// newest dated prefix incomplete; the drill must fall back to the
// newest COMPLETE backup). MANIFEST.sha256 is the completion marker:
// the execute job uploads both encrypted objects and the encrypted
// counts first, verifies them, and publishes the manifest last.
// ---------------------------------------------------------------------

const COMPLETE_PREFIX_FILES = Object.freeze([
  "db.dump.age",
  "storage-export.tar.age",
  "counts.json.age",
  "MANIFEST.sha256",
]);

// Parse a bucket-root `rclone lsf --recursive --files-only` listing
// into the target's dated prefixes. Only the four known backup files
// count; anything else in the bucket is invisible here and therefore
// never selected, reported, or pruned. Prefix timestamps are UTC
// (the execute job stamps with `date -u`).
export function parseBackupPrefixes(lines, target) {
  if (!["staging", "production"].includes(target)) return null;
  const prefixPattern = new RegExp(
    `^(${target}/(\\d{4})/(\\d{2})/(\\d{2})/(\\d{2})(\\d{2})(\\d{2}))/(${COMPLETE_PREFIX_FILES.map((f) =>
      f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    ).join("|")})$`,
  );
  const byPrefix = new Map();
  for (const raw of lines) {
    const line = String(raw).trim().replace(/^\.\//, "");
    const match = prefixPattern.exec(line);
    if (!match) continue;
    const [, prefix, year, month, day, hour, minute, second, file] = match;
    if (!byPrefix.has(prefix)) {
      const at = new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute, +second));
      // Reject impossible stamps (e.g. month 13) that Date.UTC would
      // silently roll over: an unparseable prefix is never complete,
      // never fresh, and never prunable.
      const roundTrips =
        at.getUTCFullYear() === +year && at.getUTCMonth() === +month - 1 &&
        at.getUTCDate() === +day && at.getUTCHours() === +hour &&
        at.getUTCMinutes() === +minute && at.getUTCSeconds() === +second;
      byPrefix.set(prefix, { prefix, at: roundTrips ? at : null, files: new Set() });
    }
    byPrefix.get(prefix).files.add(file);
  }
  return [...byPrefix.values()]
    .map((entry) => ({
      ...entry,
      complete: entry.at !== null && COMPLETE_PREFIX_FILES.every((f) => entry.files.has(f)),
    }))
    .sort((a, b) => a.prefix.localeCompare(b.prefix));
}

export function selectRestorePrefix(lines, target) {
  const prefixes = parseBackupPrefixes(lines, target);
  if (!prefixes) return null;
  const complete = prefixes.filter((entry) => entry.complete);
  return complete.length > 0 ? complete[complete.length - 1].prefix : null;
}

// ---------------------------------------------------------------------
// Freshness watchdog + retention planning (D4). The schedule alone
// does not meet RPO <= 24 h: a silently failing nightly is the same
// as no backup. The watchdog reports the newest complete prefix age
// per target; retention keeps the 10 GB free tier from filling with
// full storage tars while never deleting the newest complete backup.
// ---------------------------------------------------------------------

export function freshnessReport(lines, target, { maxAgeHours = 26, now = new Date() } = {}) {
  const prefixes = parseBackupPrefixes(lines, target);
  if (!prefixes) return { ok: false, reason: "target must be staging or production" };
  if (!Number.isFinite(maxAgeHours) || maxAgeHours <= 0) {
    return { ok: false, reason: "max age hours must be a positive number" };
  }
  const complete = prefixes.filter((entry) => entry.complete);
  if (complete.length === 0) {
    return {
      ok: false, target, newestCompletePrefix: null, ageHours: null, maxAgeHours,
      reason: `no complete ${target} backup exists in the bucket`,
    };
  }
  const newest = complete[complete.length - 1];
  const ageHours = (now.getTime() - newest.at.getTime()) / 3_600_000;
  // A future-dated newest prefix must never read as fresh: it would
  // keep the watchdog green while real backups go stale. Same 5 min
  // clock-skew tolerance as scripts/storage-backup-freshness.mjs.
  const futureDated = ageHours < -5 / 60;
  const ok = !futureDated && ageHours <= maxAgeHours;
  return {
    ok,
    target,
    newestCompletePrefix: newest.prefix,
    ageHours: Math.round(ageHours * 10) / 10,
    maxAgeHours,
    reason: ok
      ? null
      : futureDated
        ? `newest complete ${target} backup is future-dated by ${Math.round(-ageHours * 10) / 10}h (clock skew or forged prefix)`
        : `newest complete ${target} backup is ${Math.round(ageHours * 10) / 10}h old (limit ${maxAgeHours}h)`,
  };
}

const DAY_MS = 86_400_000;
// Nothing younger than the freshness limit is ever pruned, whatever
// the keep counts say — a same-day re-run must not delete the backup
// it just proved, and clock skew must not widen the delete set.
const RETENTION_MIN_AGE_MS = 26 * 3_600_000;
// Incomplete prefixes are interrupted uploads. They are kept a week
// for diagnosis, then pruned only when a newer complete backup
// exists to fall back to.
const INCOMPLETE_MIN_AGE_MS = 7 * DAY_MS;

function utcDayStart(date) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function utcWeekStart(date) {
  // ISO weeks start Monday.
  const dayStart = utcDayStart(date);
  const weekday = new Date(dayStart).getUTCDay(); // 0 = Sunday
  return dayStart - ((weekday + 6) % 7) * DAY_MS;
}

export function retentionPlan(lines, target, { keepDaily, keepWeekly, maxDelete = 31, now = new Date() } = {}) {
  const prefixes = parseBackupPrefixes(lines, target);
  if (!prefixes) return { ok: false, reason: "target must be staging or production", delete: [] };
  for (const [name, value] of [["keep-daily", keepDaily], ["keep-weekly", keepWeekly], ["max-delete", maxDelete]]) {
    if (!Number.isInteger(value) || value < 0 || (name !== "keep-weekly" && value === 0)) {
      return { ok: false, reason: `--${name} must be a ${name === "keep-weekly" ? "non-negative" : "positive"} integer`, delete: [] };
    }
  }
  const complete = prefixes.filter((entry) => entry.complete);
  if (complete.length === 0) {
    return { ok: false, reason: `no complete ${target} backup exists; refusing to plan any deletion`, delete: [] };
  }
  const newestComplete = complete[complete.length - 1];

  const keep = new Set([newestComplete.prefix]);
  // Newest complete per UTC day, for today and the previous
  // keepDaily-1 days.
  const dailyFloor = utcDayStart(now) - (keepDaily - 1) * DAY_MS;
  const newestPerDay = new Map();
  for (const entry of complete) {
    const day = utcDayStart(entry.at);
    if (day >= dailyFloor) newestPerDay.set(day, entry.prefix);
  }
  for (const prefix of newestPerDay.values()) keep.add(prefix);
  // Newest complete per ISO week, for this week and the previous
  // keepWeekly-1 weeks (the longer tail beyond the daily window).
  if (keepWeekly > 0) {
    const weeklyFloor = utcWeekStart(now) - (keepWeekly - 1) * 7 * DAY_MS;
    const newestPerWeek = new Map();
    for (const entry of complete) {
      const week = utcWeekStart(entry.at);
      if (week >= weeklyFloor) newestPerWeek.set(week, entry.prefix);
    }
    for (const prefix of newestPerWeek.values()) keep.add(prefix);
  }

  const toDelete = [];
  for (const entry of prefixes) {
    if (keep.has(entry.prefix) || entry.at === null) continue;
    const ageMs = now.getTime() - entry.at.getTime();
    if (ageMs < RETENTION_MIN_AGE_MS) continue; // includes future stamps
    if (!entry.complete) {
      if (ageMs < INCOMPLETE_MIN_AGE_MS) continue;
      if (newestComplete.at.getTime() <= entry.at.getTime()) continue;
    }
    toDelete.push(entry.prefix);
  }
  if (toDelete.length > maxDelete) {
    return {
      ok: false,
      reason:
        `retention plan would delete ${toDelete.length} ${target} prefixes, over the ` +
        `--max-delete ${maxDelete} cap; refusing (raise the cap deliberately if this is expected)`,
      delete: [],
    };
  }
  return { ok: true, target, keep: [...keep].sort(), delete: toDelete.sort() };
}

// ---------------------------------------------------------------------
// pg_restore error classification (findings: stderr must stay out of
// Actions logs, and `|| true` must not accept an incomplete restore).
// The workflow captures stderr to a mode-0600 file and hands it here;
// this function returns counts and categories only, never line text.
// Permitted classes are deliberately narrow — Supabase extension/role
// objects that cannot exist in the stock throwaway Postgres. Data
// errors (COPY, constraints, missing public tables, ...) are fatal,
// and the exact count comparison afterwards is the second bar.
// ---------------------------------------------------------------------

const PERMITTED_RESTORE_ERRORS = Object.freeze([
  ["extension-unavailable", /^extension "[^"]+" is not available$/],
  ["extension-does-not-exist", /^extension "[^"]+" does not exist$/],
  ["extension-control-file-missing", /^could not open extension control file "[^"]+": No such file or directory$/],
  ["role-missing", /^role "[^"]+" does not exist$/],
  [
    "supabase-schema-missing",
    /^schema "(extensions|graphql|graphql_public|vault|realtime|supabase_functions|supabase_migrations|pgbouncer|auth|storage)" does not exist$/,
  ],
  [
    "extension-type-missing",
    /^type "(extensions|graphql|graphql_public|vault|realtime|auth|storage)\.[^"]+" does not exist$/,
  ],
  [
    "extension-function-missing",
    /^function (extensions|graphql|graphql_public|vault|realtime|auth|storage)\.[^(]+\([^)]*\) does not exist$/,
  ],
  [
    "extension-relation-missing",
    /^relation "(extensions|graphql|graphql_public|vault|realtime|supabase_functions)\.[^"]+" does not exist$/,
  ],
]);

export function classifyRestoreStderr(text, exitCode) {
  const categories = {};
  let permitted = 0;
  let fatal = 0;
  let warnings = 0;
  const unexpectedTemplates = [];
  for (const rawLine of String(text ?? "").split("\n")) {
    const line = rawLine.trim();
    if (line === "") continue;
    if (/^pg_restore: warning: errors ignored on restore: \d+$/.test(line)) continue;
    if (line.startsWith("pg_restore: warning:")) {
      warnings += 1;
      continue;
    }
    // Continuation lines belong to the preceding error and are never
    // printed; they do not independently pass or fail the drill.
    if (/^(DETAIL|CONTEXT|HINT|NOTICE):/.test(line)) continue;
    if (line.startsWith("Command was:")) continue;
    if (/^LINE \d+:/.test(line) || /^\^+$/.test(line)) continue;

    let message = null;
    const queryError = /^pg_restore: error: could not execute query: ERROR:\s+(.*)$/.exec(line);
    const plainError = /^ERROR:\s+(.*)$/.exec(line);
    if (queryError) message = queryError[1].trim();
    else if (plainError) message = plainError[1].trim();
    else if (line.startsWith("pg_restore: error:") || line.startsWith("FATAL:")) {
      fatal += 1;
      categories["restore-fatal"] = (categories["restore-fatal"] ?? 0) + 1;
      continue;
    } else {
      // Unrecognized output is not assumed benign.
      fatal += 1;
      categories["unrecognized-output"] = (categories["unrecognized-output"] ?? 0) + 1;
      continue;
    }

    const permittedClass = PERMITTED_RESTORE_ERRORS.find(([, pattern]) => pattern.test(message));
    if (permittedClass) {
      permitted += 1;
      categories[permittedClass[0]] = (categories[permittedClass[0]] ?? 0) + 1;
    } else {
      fatal += 1;
      categories["unexpected-error"] = (categories["unexpected-error"] ?? 0) + 1;
      if (unexpectedTemplates.length < 5) unexpectedTemplates.push(safePsqlStderrTemplate(message.split(":")[0]));
    }
  }

  if (!Number.isInteger(exitCode)) {
    return { ok: false, permitted, fatal: fatal + 1, warnings, categories, unexpectedTemplates, reason: "pg_restore did not exit normally" };
  }
  if (fatal > 0) {
    return { ok: false, permitted, fatal, warnings, categories, unexpectedTemplates, reason: "pg_restore reported unexpected errors" };
  }
  if (exitCode !== 0 && permitted === 0) {
    return {
      ok: false, permitted, fatal: fatal + 1, warnings, categories, unexpectedTemplates,
      reason: "pg_restore exited non-zero with no recognized permitted errors",
    };
  }
  return { ok: true, permitted, fatal, warnings, categories, unexpectedTemplates, reason: null };
}

// ---------------------------------------------------------------------
// Restored-count comparison (finding: printed counts with no bar let
// an empty restore pass).
// ---------------------------------------------------------------------

function normalizeCounts(payload, label) {
  const counts = payload && typeof payload === "object" && payload.counts ? payload.counts : payload;
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) {
    return { ok: false, reason: `${label} counts payload is not an object` };
  }
  const keys = Object.keys(counts).sort();
  const expectedKeys = [...COUNT_TABLES].sort();
  if (keys.length !== expectedKeys.length || keys.some((k, i) => k !== expectedKeys[i])) {
    return { ok: false, reason: `${label} counts must cover exactly: ${COUNT_TABLES.join(", ")}` };
  }
  for (const table of COUNT_TABLES) {
    if (!Number.isSafeInteger(counts[table]) || counts[table] < 0) {
      return { ok: false, reason: `${label} count for ${table} is not a non-negative integer` };
    }
  }
  return { ok: true, counts };
}

export function compareCounts(expectedPayload, actualPayload) {
  const expected = normalizeCounts(expectedPayload, "recorded");
  if (!expected.ok) return { ok: false, reason: expected.reason, mismatches: [] };
  const actual = normalizeCounts(actualPayload, "restored");
  if (!actual.ok) return { ok: false, reason: actual.reason, mismatches: [] };
  const mismatches = COUNT_TABLES.filter(
    (table) => expected.counts[table] !== actual.counts[table],
  ).map((table) => ({ table, expected: expected.counts[table], actual: actual.counts[table] }));
  return {
    ok: mismatches.length === 0,
    reason: mismatches.length === 0 ? null : "restored row counts do not match the counts recorded at dump time",
    mismatches,
    expected: expected.counts,
    actual: actual.counts,
  };
}

// ---------------------------------------------------------------------
// Snapshot dump: counts and pg_dump from one exported snapshot, so
// the drill compares against the dump's own instant — not a query
// that raced concurrent writes. Child stderr is captured and
// discarded; only fixed failure reasons leave this function.
// ---------------------------------------------------------------------

const SENTINEL = "__BACKUP_SNAPSHOT_SENTINEL__";

export function cleanPgEnv(databaseUrl) {
  const env = { ...process.env };
  for (const name of PG_OVERRIDE_VARS) delete env[name];
  // Discrete libpq variables, parsed from the validated URL.
  // Credentials stay in the child environment, never in argv.
  const url = new URL(String(databaseUrl ?? "").trim());
  env.PGHOST = url.hostname;
  env.PGPORT = url.port || "5432";
  env.PGUSER = decodeURIComponent(url.username);
  env.PGPASSWORD = decodeURIComponent(url.password);
  env.PGDATABASE = decodeURIComponent(url.pathname.replace(/^\//, "")) || "postgres";
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;
  const sslrootcert = url.searchParams.get("sslrootcert");
  if (sslrootcert) env.PGSSLROOTCERT = sslrootcert;
  const appName = url.searchParams.get("application_name");
  if (appName) env.PGAPPNAME = appName;
  env.PGCONNECT_TIMEOUT = url.searchParams.get("connect_timeout") || "15";
  return env;
}

function runChild(command, args, env, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let stderrBytes = 0;
    child.stderr.on("data", (chunk) => { stderrBytes += chunk.length; });
    child.stdout.on("data", () => {});
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    timer.unref?.();
    child.on("error", () => { clearTimeout(timer); resolve({ ok: false, reason: "spawn-failed" }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? { ok: true } : { ok: false, reason: `exit-${code ?? "signal"}`, stderrBytes });
    });
  });
}

// Safe psql failure classification: category names only, raw stderr
// (which can carry connection details) is never returned or printed.
export function classifyPsqlStderr(text) {
  const s = String(text ?? "");
  if (/password authentication failed/i.test(s)) return "password-authentication-failed";
  if (/no password supplied/i.test(s)) return "no-password-supplied";
  if (/database .* does not exist/i.test(s)) return "database-does-not-exist";
  if (/permission denied/i.test(s)) return "permission-denied";
  if (/SSL|sslmode|certificate/i.test(s)) return "ssl-error";
  if (/could not connect|connection refused|timeout expired|name or service not known|no route to host/i.test(s)) return "could-not-connect";
  if (/server closed the connection|terminating connection|connection to server .* lost/i.test(s)) return "server-closed-connection";
  if (/invalid connection option|invalid URI|missing "="|unsupported.*option/i.test(s)) return "invalid-connection-option";
  if (/could not translate host|temporary failure in name resolution/i.test(s)) return "dns-failure";
  if (/fe_sendauth|SCRAM|channel binding|authentication method/i.test(s)) return "auth-method-error";
  if (/Tenant or user not found|tenant.*not found/i.test(s)) return "tenant-or-user-not-found";
  if (/prepared statement|pgbouncer|pooler/i.test(s)) return "pooler-error";
  const state = /SQLSTATE\s+([0-9A-Z]{5})/.exec(s) ?? /\b(28P01|28000|3D000|42501|08006|08001|57P03)\b/.exec(s);
  if (state) return `sqlstate-${state[1]}`;
  if (/FATAL:|ERROR:/.test(s)) return "server-error";
  return "unknown";
}

// Allowlist-redacted stderr template: only known libpq/psql words
// survive; every other token (hosts, users, values) becomes *.
const PSQL_SAFE_WORDS = new Set(("psql error fatal warning notice connection server at port failed could not connect to database user role password authentication supplied ssl required support does exist permission denied tenant found remaining slots reserved superuser attribute sorry too many clients already prepared statement pgbouncer pooler timeout expired refused route host name service known translate temporary failure resolution invalid option uri missing unsupported sendauth scram channel binding method closing closed terminating lost unexpected eof reading writing packet startup packet length version protocol unsupported frontend backend cancel request operator class access method data type default function relation schema extension available exist does for with without using index constraint column table view sequence trigger policy publication subscription cast aggregate collation conversion domain event language procedure routine rule statistics text search configuration dictionary parser template transform wrapper mapping server foreign").split(" "));
export function safePsqlStderrTemplate(text) {
  // Quoted values and percent-encoded/URL-ish tokens are removed
  // whole before the allowlist, so credential fragments that happen
  // to be allowlisted words cannot survive.
  const scrubbed = String(text ?? "")
    .replace(/"[^"]*"/g, " * ")
    .replace(/'[^']*'/g, " * ")
    .split(/\s+/).map((tok) => (/%|@|:\/\//.test(tok) ? "*" : tok)).join(" ");
  return scrubbed.toLowerCase().replace(/[^a-z ]+/g, " ").split(/\s+/).filter(Boolean)
    .map((w) => (PSQL_SAFE_WORDS.has(w) ? w : "*")).join(" ").slice(0, 200);
}

// Interactive psql session over pipes. Each phase sends its SQL plus a
// sentinel SELECT and reads lines until the sentinel, so command tags
// (BEGIN/COMMIT) and result rows are unambiguous. stderr is drained
// and discarded — it can carry connection details, never printed.
function openPsqlSession(psqlBin, env) {
  const child = spawn(psqlBin, ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderrText = "";
  child.stderr.on("data", (chunk) => { if (stderrText.length < 8192) stderrText += chunk; });
  // A psql that dies mid-protocol must surface as a failed phase via
  // the close handler, not an unhandled EPIPE crashing the helper.
  child.stdin.on("error", () => {});
  child.stdout.on("error", () => {});
  let buffer = "";
  const lines = [];
  const waiters = [];
  let closed = false;
  let exitInfo = "no-exit-info";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      lines.push(buffer.slice(0, index).trim());
      buffer = buffer.slice(index + 1);
    }
    while (waiters.length > 0 && lines.length > 0) waiters.shift()();
  });
  child.on("close", (code, signal) => {
    closed = true;
    exitInfo = `exit=${code ?? "null"} signal=${signal ?? "none"} stderrBytes=${stderrText.length} template="${safePsqlStderrTemplate(stderrText)}"`;
    while (waiters.length > 0) waiters.shift()();
  });
  child.on("error", (err) => {
    closed = true;
    exitInfo = `spawn-error=${err?.code ?? "unknown"} stderrBytes=${stderrText.length}`;
    while (waiters.length > 0) waiters.shift()();
  });

  async function query(sql, timeoutMs) {
    const collected = [];
    child.stdin.write(`${sql}\nSELECT '${SENTINEL}';\n`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      while (lines.length > 0) {
        const line = lines.shift();
        if (line === SENTINEL) return { ok: true, lines: collected };
        collected.push(line);
      }
      if (closed) return { ok: false, reason: `psql session ended unexpectedly (${classifyPsqlStderr(stderrText)}; ${exitInfo})` };
      const remaining = deadline - Date.now();
      if (remaining <= 0) return { ok: false, reason: "psql query timed out" };
      await Promise.race([
        new Promise((resolveWait) => waiters.push(resolveWait)),
        new Promise((resolveWait) => setTimeout(resolveWait, Math.min(remaining, 1000)).unref?.()),
      ]);
    }
  }

  return {
    query,
    async close() {
      if (closed) return;
      try {
        child.stdin.write("\\q\n");
        child.stdin.end();
      } catch { /* already gone */ }
      await Promise.race([
        new Promise((resolveWait) => child.on("close", resolveWait)),
        new Promise((resolveWait) => setTimeout(resolveWait, 10000).unref?.()),
      ]);
      if (!closed) child.kill("SIGKILL");
    },
    kill() {
      child.kill("SIGKILL");
    },
  };
}

export async function runSnapshotDump({
  databaseUrl,
  expectedRef,
  dumpOut,
  countsOut,
  env = process.env,
  psqlBin = "psql",
  pgDumpBin = "pg_dump",
  queryTimeoutMs = 120_000,
  dumpTimeoutMs = 45 * 60_000,
  now = () => new Date(),
}) {
  const identity = validateDatabaseIdentity(databaseUrl, expectedRef, env);
  if (!identity.ok) return { ok: false, blocked: true, reason: identity.reason };
  if (!dumpOut || !countsOut) return { ok: false, blocked: true, reason: "--dump-out and --counts-out are required" };
  for (const file of [dumpOut, countsOut]) {
    if (fs.existsSync(file)) {
      return { ok: false, blocked: true, reason: "dump/counts output already exists; refusing to overwrite" };
    }
  }

  const childEnv = cleanPgEnv(databaseUrl);
  const session = openPsqlSession(psqlBin, childEnv);
  try {
    const begin = await session.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();",
      queryTimeoutMs,
    );
    if (!begin.ok) return { ok: false, reason: `snapshot transaction failed (${begin.reason}); diagnostics withheld` };
    const snapshotId = begin.lines.find((line) => /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{8}-[0-9A-Fa-f]+$/.test(line));
    if (!snapshotId) return { ok: false, reason: "pg_export_snapshot returned no usable snapshot id; diagnostics withheld" };

    const countsResult = await session.query(`${COUNTS_SQL};`, queryTimeoutMs);
    if (!countsResult.ok) return { ok: false, reason: `snapshot count query failed (${countsResult.reason}); diagnostics withheld` };
    let countsPayload;
    try {
      countsPayload = JSON.parse(countsResult.lines.find((line) => line.startsWith("{")) ?? "");
    } catch {
      return { ok: false, reason: "snapshot count query returned unparseable output" };
    }
    const normalized = normalizeCounts(countsPayload, "recorded");
    if (!normalized.ok) return { ok: false, reason: normalized.reason };

    const dump = await runChild(
      pgDumpBin,
      ["--format=custom", "--no-owner", "--no-privileges", `--snapshot=${snapshotId}`, `--file=${dumpOut}`],
      childEnv,
      dumpTimeoutMs,
    );
    if (!dump.ok) {
      fs.rmSync(dumpOut, { force: true });
      return { ok: false, reason: `pg_dump failed (${dump.reason}); diagnostics withheld, partial dump removed` };
    }

    // Counts file is written only after the dump succeeds, so its
    // presence in the uploaded prefix means dump + counts are a pair.
    const countsRecord = {
      kind: "tradeos-backup-counts",
      sourceRef: expectedRef,
      recordedAt: now().toISOString(),
      counts: normalized.counts,
    };
    fs.writeFileSync(countsOut, `${JSON.stringify(countsRecord, null, 2)}\n`, { flag: "wx", mode: 0o600 });

    // Ending the read-only snapshot transaction is housekeeping; the
    // dump and its counts are already consistent without it.
    await session.query("COMMIT;", 30_000).catch(() => null);
    return { ok: true, counts: normalized.counts };
  } finally {
    await session.close().catch(() => session.kill());
  }
}

// ---------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) return { error: `unexpected argument "${token}"` };
    if (i + 1 >= argv.length) return { error: `--${token.slice(2)} requires a value` };
    args[token.slice(2)] = argv[i + 1];
    i += 1;
  }
  return { args };
}

function readJsonFile(file, label, io) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    io.error(`BLOCKED: ${label} could not be read as JSON (missing or corrupt; not a pass)`);
    return null;
  }
}

export async function main(argv = process.argv.slice(2), env = process.env, io = console, stdinText = null) {
  const [command, ...rest] = argv;
  const { args, error } = parseArgs(rest);
  if (error) {
    io.error(`BLOCKED: ${error}`);
    return 2;
  }

  if (command === "counts-sql") {
    io.log(COUNTS_SQL);
    return 0;
  }
  if (command === "row-paths-sql") {
    io.log(ROW_PATHS_SQL);
    return 0;
  }
  if (command === "validate-db-identity") {
    const result = validateDatabaseIdentity(env.BACKUP_DATABASE_URL, args["expected-ref"], env);
    if (!result.ok) {
      io.error(`BLOCKED: ${result.reason}`);
      return 2;
    }
    io.log(`Database identity ok: BACKUP_DATABASE_URL identifies project ref ${result.ref} (URL not printed).`);
    return 0;
  }
  if (command === "snapshot-dump") {
    const result = await runSnapshotDump({
      databaseUrl: env.BACKUP_DATABASE_URL,
      expectedRef: args["expected-ref"],
      dumpOut: args["dump-out"],
      countsOut: args["counts-out"],
      env,
    });
    if (!result.ok) {
      io.error(`${result.blocked ? "BLOCKED" : "FAIL"}: ${result.reason}`);
      return result.blocked ? 2 : 1;
    }
    for (const table of COUNT_TABLES) io.log(`snapshot row count ${table} = ${result.counts[table]}`);
    io.log("Snapshot dump complete: counts recorded from the dump's own snapshot.");
    return 0;
  }
  if (command === "select-restore-prefix") {
    const text = stdinText ?? fs.readFileSync(0, "utf8");
    const prefix = selectRestorePrefix(text.split("\n"), args.target);
    if (!prefix) {
      io.error(
        "FAIL: no complete backup prefix found (a complete prefix carries db.dump.age, " +
          "storage-export.tar.age, counts.json.age, and the MANIFEST.sha256 completion marker " +
          "published last; interrupted uploads are skipped, and pre-marker backups need a fresh execute run).",
      );
      return 1;
    }
    io.log(prefix);
    return 0;
  }
  if (command === "classify-restore") {
    if (!args["stderr-file"] || args["exit-code"] === undefined) {
      io.error("BLOCKED: classify-restore requires --stderr-file and --exit-code");
      return 2;
    }
    let text;
    try {
      text = fs.readFileSync(args["stderr-file"], "utf8");
    } catch {
      io.error("BLOCKED: pg_restore stderr capture file is missing; restore outcome unverified, not a pass");
      return 2;
    }
    const result = classifyRestoreStderr(text, Number(args["exit-code"]));
    const categorySummary = Object.entries(result.categories)
      .map(([name, count]) => `${name}=${count}`)
      .join(", ") || "none";
    io.log(
      `pg_restore classification: permitted=${result.permitted} fatal=${result.fatal} ` +
        `warnings=${result.warnings} categories: ${categorySummary} (diagnostics withheld from logs).` +
        (result.unexpectedTemplates?.length ? ` unexpected templates: ${JSON.stringify(result.unexpectedTemplates)}` : ""),
    );
    if (!result.ok) {
      io.error(`FAIL: ${result.reason}; the drill does not accept an incomplete restore.`);
      return 1;
    }
    return 0;
  }
  if (command === "compare-counts") {
    const expected = readJsonFile(args.expected, "recorded counts", io);
    if (expected === null) return 2;
    const actual = readJsonFile(args.actual, "restored counts", io);
    if (actual === null) return 2;
    const result = compareCounts(expected, actual);
    if (!result.ok) {
      io.error(`FAIL: ${result.reason}.`);
      for (const mismatch of result.mismatches) {
        io.error(`  ${mismatch.table}: recorded=${mismatch.expected} restored=${mismatch.actual}`);
      }
      return 1;
    }
    for (const table of COUNT_TABLES) io.log(`row count ${table} = ${result.actual[table]} (matches recorded)`);
    return 0;
  }

  if (command === "freshness-report") {
    const text = stdinText ?? fs.readFileSync(0, "utf8");
    const report = freshnessReport(text.split("\n"), args.target, {
      maxAgeHours: args["max-age-hours"] === undefined ? 26 : Number(args["max-age-hours"]),
    });
    io.log(JSON.stringify(report));
    if (!report.ok) {
      io.error(`FAIL: ${report.reason}.`);
      return 1;
    }
    return 0;
  }
  if (command === "retention-plan") {
    const text = stdinText ?? fs.readFileSync(0, "utf8");
    const plan = retentionPlan(text.split("\n"), args.target, {
      keepDaily: Number(args["keep-daily"]),
      keepWeekly: Number(args["keep-weekly"]),
      maxDelete: args["max-delete"] === undefined ? 31 : Number(args["max-delete"]),
    });
    if (!plan.ok) {
      // Nothing on stdout: the workflow deletes exactly what stdout
      // names, so a refused plan must name nothing.
      io.error(`BLOCKED: ${plan.reason}.`);
      return 2;
    }
    for (const prefix of plan.delete) io.log(prefix);
    io.error(
      `retention-plan ${plan.target}: keep=${plan.keep.length} delete=${plan.delete.length} ` +
        "(newest complete backup is always kept).",
    );
    return 0;
  }

  io.error(
    "BLOCKED: usage: backup-nightly-verify.mjs " +
      "<validate-db-identity|snapshot-dump|select-restore-prefix|classify-restore|compare-counts|counts-sql|row-paths-sql|freshness-report|retention-plan> [flags]",
  );
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(await main());
}
