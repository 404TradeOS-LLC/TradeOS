#!/usr/bin/env node
// Read-only verification of the Supabase Storage shape the Dec 19, 2026
// bug-class audit (finding 3) found dashboard-only and unverified from the
// repo: the `project-files` bucket exists, is private (public=false), is
// the only bucket, storage RLS is enabled, and there are zero Storage RLS
// policies (deny-all for anon/authenticated; service-role only after app
// authorization — the shape #1473 relies on). Also asserts the env
// split-brain surface (finding 10): NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET /
// SUPABASE_STORAGE_BUCKET_PUBLIC, when present in this process's
// environment, must not diverge from the audited shape. Values are never
// printed — presence and match/mismatch booleans only.
//
// Fail-closed contract: absent credentials, an unverifiable database
// identity, a missing psql client, or a failed query are BLOCKED (exit 2),
// never a pass and never a silent skip. A verified mismatch is FAIL
// (exit 1) with a surface | expected | actual diff. Only a fully verified
// match exits 0.
//
// Read-only: one SELECT against storage.buckets / pg_policies / pg_class,
// run with default_transaction_read_only=on. No writes, ever. The database
// URL is taken from the environment variable named by --database-url-env
// and is never printed; psql receives credentials via PG* environment
// variables, not argv.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const EXPECTED_STORAGE_STATE = Object.freeze({
  bucket: "project-files",
  buckets: Object.freeze(["project-files"]),
  public: false,
  policies: Object.freeze([]),
  rls: Object.freeze({ objects: true, buckets: true }),
});

export const STORAGE_INVENTORY_SQL = `
SELECT json_build_object(
  'buckets', coalesce((
    SELECT json_agg(json_build_object('id', id, 'name', name, 'public', public) ORDER BY id)
    FROM storage.buckets
  ), '[]'::json),
  'policies', coalesce((
    SELECT json_agg(json_build_object(
      'schemaname', schemaname, 'tablename', tablename,
      'policyname', policyname, 'cmd', cmd
    ) ORDER BY schemaname, tablename, policyname)
    FROM pg_policies WHERE schemaname = 'storage'
  ), '[]'::json),
  'rls', json_build_object(
    'objects', coalesce((SELECT relrowsecurity FROM pg_class WHERE oid = 'storage.objects'::regclass), false),
    'buckets', coalesce((SELECT relrowsecurity FROM pg_class WHERE oid = 'storage.buckets'::regclass), false)
  )
)::text;
`.trim();

// Mirrors web/src/lib/storage-visibility.ts: only literal "true"
// (trimmed, case-insensitive) means public; everything else fails closed.
export function isPublicStorageBucketValue(value) {
  return typeof value === "string" && value.trim().toLowerCase() === "true";
}

function envRows(env) {
  const bucketValue = env.NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET;
  const bucketPresent = typeof bucketValue === "string" && bucketValue !== "";
  const publicValue = env.SUPABASE_STORAGE_BUCKET_PUBLIC;
  const publicPresent = typeof publicValue === "string" && publicValue !== "";
  return [
    {
      surface: "env NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET (effective bucket)",
      expected: `unset (code default) or "${EXPECTED_STORAGE_STATE.bucket}"`,
      actual: bucketPresent
        ? bucketValue === EXPECTED_STORAGE_STATE.bucket
          ? "present, matches declared bucket"
          : "present, DOES NOT match declared bucket (value withheld)"
        : "absent (code default applies)",
      ok: !bucketPresent || bucketValue === EXPECTED_STORAGE_STATE.bucket,
    },
    {
      surface: "env SUPABASE_STORAGE_BUCKET_PUBLIC (effective public flag)",
      expected: "unset or non-\"true\" (effective false, private-proxy access)",
      actual: publicPresent
        ? isPublicStorageBucketValue(publicValue)
          ? "present, effective TRUE (public URLs) — diverges from audited shape"
          : "present, effective false"
        : "absent (code default false applies)",
      ok: !isPublicStorageBucketValue(publicValue),
    },
  ];
}

export function evaluateStorageState({ target, inventory, env = {}, blockedReason = null }) {
  const rows = [];
  if (!inventory) {
    rows.push({
      surface: `${target} storage inventory`,
      expected: "verified read-only inventory from the declared database",
      actual: `BLOCKED — ${blockedReason ?? "inventory unavailable"}`,
      ok: false,
    });
    rows.push(...envRows(env));
    return { target, status: "blocked", rows };
  }

  const bucketIds = (inventory.buckets ?? []).map((bucket) => bucket.id).sort();
  const declared = [...EXPECTED_STORAGE_STATE.buckets].sort();
  rows.push({
    surface: `${target} bucket inventory`,
    expected: JSON.stringify(declared),
    actual: JSON.stringify(bucketIds),
    ok: JSON.stringify(bucketIds) === JSON.stringify(declared),
  });

  const bucket = (inventory.buckets ?? []).find((entry) => entry.id === EXPECTED_STORAGE_STATE.bucket);
  rows.push({
    surface: `${target} bucket "${EXPECTED_STORAGE_STATE.bucket}" exists`,
    expected: "present",
    actual: bucket ? "present" : "MISSING",
    ok: Boolean(bucket),
  });
  rows.push({
    surface: `${target} bucket "${EXPECTED_STORAGE_STATE.bucket}" public`,
    expected: "false (private)",
    actual: bucket ? String(bucket.public) : "unknown (bucket missing)",
    ok: Boolean(bucket) && bucket.public === false,
  });

  const policies = inventory.policies ?? [];
  rows.push({
    surface: `${target} storage RLS policies (schemaname=storage)`,
    expected: "[] (zero — deny-all; service-role only after app authorization)",
    actual:
      policies.length === 0
        ? "[] (zero)"
        : JSON.stringify(
            policies.map((p) => `${p.schemaname}.${p.tablename}:${p.policyname} (${p.cmd})`),
          ),
    ok: policies.length === 0,
  });

  for (const table of ["objects", "buckets"]) {
    rows.push({
      surface: `${target} RLS enabled on storage.${table}`,
      expected: "true",
      actual: String(inventory.rls?.[table] ?? "unknown"),
      ok: inventory.rls?.[table] === true,
    });
  }

  rows.push(...envRows(env));
  return { target, status: rows.every((row) => row.ok) ? "pass" : "fail", rows };
}

export function renderReport(result) {
  const verdict =
    result.status === "pass"
      ? "PASS"
      : result.status === "blocked"
        ? "BLOCKED (fail-closed — not verified, not a pass)"
        : "FAIL (declared state does not match actual)";
  const lines = [
    `## Storage bucket/policy verification — ${result.target}: ${verdict}`,
    "",
    "| surface | expected | actual | ok |",
    "|---|---|---|---|",
    ...result.rows.map(
      (row) =>
        `| ${row.surface} | ${row.expected} | ${row.actual} | ${row.ok ? "yes" : "**NO**"} |`,
    ),
    "",
  ];
  return lines.join("\n");
}

// Verify the URL targets the declared Supabase project before connecting:
// direct host db.<ref>.supabase.co, or a pooler host whose username carries
// the project ref suffix. Returns connection parts for PG* env vars; the
// password is returned only inside `connection` for the psql child process
// environment and must never be logged.
export function parseDatabaseIdentity(urlString, expectedRef) {
  if (!urlString || typeof urlString !== "string") {
    return { ok: false, reason: "database URL is absent" };
  }
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return { ok: false, reason: "database URL is not a valid URL" };
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.pathname !== "/postgres") {
    return { ok: false, reason: "database URL is not a PostgreSQL /postgres URL" };
  }
  const username = decodeURIComponent(url.username);
  const directMatch =
    url.hostname === `db.${expectedRef}.supabase.co` && (url.port === "" || url.port === "5432");
  const poolerMatch =
    url.hostname.endsWith(".pooler.supabase.com") &&
    (url.port === "5432" || url.port === "6543") &&
    /^[a-zA-Z_][a-zA-Z0-9_]*\.[a-z0-9]{20}$/.test(username) &&
    username.endsWith(`.${expectedRef}`);
  if (!directMatch && !poolerMatch) {
    return {
      ok: false,
      reason: `database URL does not identify the declared project ref ${expectedRef} (direct host or pooler username); refusing to connect`,
    };
  }
  return {
    ok: true,
    connection: {
      host: url.hostname,
      port: url.port || "5432",
      user: username,
      password: decodeURIComponent(url.password),
      database: "postgres",
    },
  };
}

export function scrubSecrets(text, secrets) {
  let scrubbed = String(text ?? "");
  for (const secret of secrets) {
    if (secret) scrubbed = scrubbed.split(secret).join("[redacted]");
  }
  // Belt and braces: redact any URL userinfo that survived.
  return scrubbed.replace(/(\w+:\/\/)[^@\s/]+@/g, "$1[redacted]@");
}

function fetchInventory(connection, urlEnvName) {
  const childEnv = { ...process.env };
  delete childEnv[urlEnvName];
  Object.assign(childEnv, {
    PGHOST: connection.host,
    PGPORT: connection.port,
    PGUSER: connection.user,
    PGPASSWORD: connection.password,
    PGDATABASE: connection.database,
    PGSSLMODE: "require",
    PGCONNECT_TIMEOUT: "15",
    PGOPTIONS: "-c default_transaction_read_only=on -c statement_timeout=15000",
  });
  const run = spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At", "-c", STORAGE_INVENTORY_SQL], {
    env: childEnv,
    encoding: "utf8",
    timeout: 60_000,
  });
  if (run.error) {
    return {
      inventory: null,
      blockedReason: `psql client unavailable (${run.error.code ?? "spawn error"}); inventory not verified`,
    };
  }
  if (run.status !== 0) {
    const detail = scrubSecrets((run.stderr || "").trim().split("\n")[0] ?? "", [connection.password]);
    return {
      inventory: null,
      blockedReason: `read-only inventory query failed (psql exit ${run.status})${detail ? `: ${detail}` : ""}`,
    };
  }
  try {
    return { inventory: JSON.parse(run.stdout.trim()) };
  } catch {
    return { inventory: null, blockedReason: "inventory query returned unparseable output" };
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) {
      args[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  const target = args.target;
  const expectedRef = args["expected-ref"];
  const urlEnvName = args["database-url-env"];
  if (!target || !expectedRef || !urlEnvName) {
    console.error(
      "Usage: storage-bucket-policy-verify.mjs --target <staging|production> --expected-ref <supabase-project-ref> --database-url-env <ENV_VAR_NAME>",
    );
    return 2;
  }

  const splitBrainEnv = {
    NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET: env.NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET,
    SUPABASE_STORAGE_BUCKET_PUBLIC: env.SUPABASE_STORAGE_BUCKET_PUBLIC,
  };

  let result;
  const urlString = env[urlEnvName];
  if (!urlString) {
    result = evaluateStorageState({
      target,
      inventory: null,
      env: splitBrainEnv,
      blockedReason: `${urlEnvName} is not set (secret absent — owner provisioning required; a skip is not a pass)`,
    });
  } else {
    const identity = parseDatabaseIdentity(urlString, expectedRef);
    if (!identity.ok) {
      result = evaluateStorageState({
        target,
        inventory: null,
        env: splitBrainEnv,
        blockedReason: identity.reason,
      });
    } else {
      const { inventory, blockedReason } = fetchInventory(identity.connection, urlEnvName);
      result = evaluateStorageState({ target, inventory, env: splitBrainEnv, blockedReason });
    }
  }

  const report = renderReport(result);
  console.log(report);
  if (env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${report}\n`);
  }
  if (result.status === "pass") return 0;
  if (result.status === "blocked") return 2;
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
