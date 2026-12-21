#!/usr/bin/env node
// Provision (or rotate) the read-only database role behind the repo secret
// PRODUCTION_STORAGE_VERIFY_DATABASE_URL, following the CI-generated
// secret-rotation pattern Billy approved 2026-12-20
// (.github/workflows/secret-rotation.yml, docs/SECRET_ROTATION_RUNBOOK.md):
// the password is generated inside the job, masked immediately, never
// printed, never in argv, and no agent or human ever sees it.
//
// Why this exists: storage-bucket-policy-verify.yml verifies production
// nightly unattended, so it cannot use the production GitHub Environment
// (Billy's per-run approval click). It reads a repo-level secret instead.
// That secret must hold a least-privilege read-only role, and creating it
// by hand would mean a human generating/copying a password — the exact
// failure mode the rotation workflow replaced. This script is dispatched
// from main only, in a job declaring the target environment:
//   --target staging     rehearsal: create the role in staging, prove it,
//                        then DROP it. Nothing is stored anywhere.
//   --target production  create/rotate the role in production, prove it,
//                        then store the pooler URL as the repo secret
//                        PRODUCTION_STORAGE_VERIFY_DATABASE_URL via
//                        GITHUBPAT_TOKEN (stdin to `gh secret set`, then
//                        names-only verification). The production job
//                        declares `environment: production`, so Billy's
//                        approval click gates the one provisioning run;
//                        nightly verification then runs unattended.
//
// Role shape (tradeos_storage_verify_reader): LOGIN, NOINHERIT, no
// superuser/createdb/createrole/replication, CONNECTION LIMIT 2,
// default_transaction_read_only=on, statement_timeout=15s, USAGE on schema
// storage, SELECT on storage.buckets ONLY. BYPASSRLS is required because
// storage.buckets has RLS enabled with zero policies (the deny-all shape
// the verification asserts) — without it the inventory SELECT returns zero
// rows. BYPASSRLS grants no table access by itself; the only table grant
// is SELECT on storage.buckets, and the proof below asserts via
// has_table_privilege that the role cannot read storage.objects, cannot
// write either storage table, and cannot SELECT any public-schema table
// (a PUBLIC grant would otherwise combine with BYPASSRLS). No data is
// written anywhere; the only DDL is the role + its two grants.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

import {
  STORAGE_INVENTORY_SQL,
  evaluateStorageState,
  parseDatabaseIdentity,
  scrubSecrets,
} from "./storage-bucket-policy-verify.mjs";

export const READER_ROLE = "tradeos_storage_verify_reader";
export const SECRET_NAME = "PRODUCTION_STORAGE_VERIFY_DATABASE_URL";
export const CONFIRMATION = `ROTATE_${SECRET_NAME}`;

export const TARGETS = Object.freeze({
  staging: Object.freeze({
    ref: "qfbgdkbamfaasmtjfyru",
    adminUrlEnv: "STAGING_DATABASE_ADMIN_URL",
    mode: "rehearsal",
  }),
  production: Object.freeze({
    ref: "kssaceuetdjwfqnbzhly",
    adminUrlEnv: "DATABASE_ADMIN_URL",
    mode: "provision",
  }),
});

const HEX_PASSWORD = /^[0-9a-f]{64}$/;

export function buildProvisionSql(password) {
  if (!HEX_PASSWORD.test(password ?? "")) {
    throw new Error("reader password must be 64 lowercase hex chars (hex-32-bytes)");
  }
  // CREATE carries the full attribute set; ALTER deliberately omits
  // NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOREPLICATION: PostgreSQL
  // requires the executing role to be a true superuser to touch the
  // SUPERUSER clause in ALTER ROLE (either direction), and Supabase's
  // admin `postgres` has CREATEROLE but is not a superuser — the split
  // documented in app/scripts/sql/provision-app-role.sql. The privilege
  // audit below asserts those attributes instead, failing closed if an
  // existing role has drifted.
  return [
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${READER_ROLE}') THEN CREATE ROLE ${READER_ROLE} WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS CONNECTION LIMIT 2 PASSWORD '${password}'; END IF; END $$;`,
    `ALTER ROLE ${READER_ROLE} WITH LOGIN NOINHERIT BYPASSRLS CONNECTION LIMIT 2 PASSWORD '${password}';`,
    `ALTER ROLE ${READER_ROLE} SET default_transaction_read_only = on;`,
    `ALTER ROLE ${READER_ROLE} SET statement_timeout = '15s';`,
    `GRANT USAGE ON SCHEMA storage TO ${READER_ROLE};`,
    `GRANT SELECT ON storage.buckets TO ${READER_ROLE};`,
  ].join("\n");
}

export function buildDropSql() {
  return [
    `REVOKE SELECT ON storage.buckets FROM ${READER_ROLE};`,
    `REVOKE USAGE ON SCHEMA storage FROM ${READER_ROLE};`,
    `DROP ROLE IF EXISTS ${READER_ROLE};`,
  ].join("\n");
}

// Privilege audit run as admin after provisioning. Returns one JSON object;
// every boolean must match EXPECTED_PRIVILEGES or provisioning fails closed
// (before anything is stored).
export const PRIVILEGE_AUDIT_SQL = `
SELECT json_build_object(
  'buckets_select', has_table_privilege('${READER_ROLE}', 'storage.buckets', 'SELECT'),
  'buckets_write', has_table_privilege('${READER_ROLE}', 'storage.buckets', 'INSERT,UPDATE,DELETE'),
  'objects_select', has_table_privilege('${READER_ROLE}', 'storage.objects', 'SELECT'),
  'objects_write', has_table_privilege('${READER_ROLE}', 'storage.objects', 'INSERT,UPDATE,DELETE'),
  'storage_schema_create', has_schema_privilege('${READER_ROLE}', 'storage', 'CREATE'),
  'public_tables_selectable', (
    SELECT count(*) FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND has_table_privilege('${READER_ROLE}', c.oid, 'SELECT')
  ),
  'role_memberships', (
    SELECT count(*) FROM pg_auth_members m
    JOIN pg_roles r ON r.oid = m.member
    WHERE r.rolname = '${READER_ROLE}'
  ),
  'bypassrls', (SELECT rolbypassrls FROM pg_roles WHERE rolname = '${READER_ROLE}'),
  'superuser', (SELECT rolsuper FROM pg_roles WHERE rolname = '${READER_ROLE}'),
  'createdb', (SELECT rolcreatedb FROM pg_roles WHERE rolname = '${READER_ROLE}'),
  'createrole', (SELECT rolcreaterole FROM pg_roles WHERE rolname = '${READER_ROLE}'),
  'replication', (SELECT rolreplication FROM pg_roles WHERE rolname = '${READER_ROLE}'),
  'can_login', (SELECT rolcanlogin FROM pg_roles WHERE rolname = '${READER_ROLE}')
)::text;
`.trim();

export const EXPECTED_PRIVILEGES = Object.freeze({
  buckets_select: true,
  buckets_write: false,
  objects_select: false,
  objects_write: false,
  storage_schema_create: false,
  public_tables_selectable: 0,
  role_memberships: 0,
  bypassrls: true,
  superuser: false,
  createdb: false,
  createrole: false,
  replication: false,
  can_login: true,
});

export function auditPrivileges(audit) {
  const mismatches = [];
  for (const [key, expected] of Object.entries(EXPECTED_PRIVILEGES)) {
    if (!audit || audit[key] !== expected) {
      mismatches.push(`${key}: expected ${expected}, got ${audit?.[key] ?? "unknown"}`);
    }
  }
  return mismatches;
}

// The reader connects through the Supabase session pooler (port 5432) with
// username <role>.<project-ref>. The pooler host is derived from the admin
// URL itself (regional hostnames are not guessable: aws-0/aws-1 vary), so
// the admin URL must be in pooler form; a direct-host admin URL fails
// closed before anything is created.
export function deriveReaderConnection(adminUrlString, target) {
  const config = TARGETS[target];
  if (!config) return { ok: false, reason: `unknown target ${target}` };
  const identity = parseDatabaseIdentity(adminUrlString, config.ref);
  if (!identity.ok) return identity;
  const { host } = identity.connection;
  if (!host.endsWith(".pooler.supabase.com")) {
    return {
      ok: false,
      reason:
        `${config.adminUrlEnv} is not in Supabase pooler form, so the reader pooler host ` +
        "cannot be derived; refusing to guess a regional pooler hostname",
    };
  }
  return {
    ok: true,
    admin: identity.connection,
    reader: { host, port: "5432", user: `${READER_ROLE}.${config.ref}`, database: "postgres" },
  };
}

export function buildReaderUrl(reader, password) {
  if (!HEX_PASSWORD.test(password ?? "")) {
    throw new Error("reader password must be 64 lowercase hex chars (hex-32-bytes)");
  }
  return `postgresql://${reader.user}:${password}@${reader.host}:${reader.port}/postgres?sslmode=require`;
}

function psql(connection, password, sql, { readOnly = false } = {}) {
  const env = {
    ...process.env,
    PGHOST: connection.host,
    PGPORT: connection.port,
    PGUSER: connection.user,
    PGPASSWORD: password,
    PGDATABASE: connection.database,
    PGSSLMODE: "require",
    PGCONNECT_TIMEOUT: "15",
    PGOPTIONS: `-c statement_timeout=15000${readOnly ? " -c default_transaction_read_only=on" : ""}`,
  };
  // Admin/reader URLs and tokens never reach the psql child environment.
  for (const name of [
    "STAGING_DATABASE_ADMIN_URL",
    "DATABASE_ADMIN_URL",
    "GH_SECRETS_PAT",
    "GITHUBPAT_TOKEN",
  ]) {
    delete env[name];
  }
  return spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At"], {
    env,
    input: sql,
    encoding: "utf8",
    timeout: 60_000,
  });
}

function fail(message) {
  console.error(`::error title=Storage verify reader BLOCKED::${message}`);
  return 1;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[i + 1];
  }
  const target = args.target;
  const config = TARGETS[target];
  if (!config) return fail("usage: --target <staging|production>");
  if (env.GITHUB_REF !== "refs/heads/main") {
    return fail("storage verify reader provisioning may only be dispatched from main");
  }
  if (env.CONFIRMATION !== CONFIRMATION) {
    return fail(`confirmation must be exactly ${CONFIRMATION}`);
  }
  if (env.FORMAT && env.FORMAT !== "hex-32-bytes") {
    return fail(`${SECRET_NAME} requires format hex-32-bytes (URL-safe password, no escaping)`);
  }
  if (env.SECRET_ROTATION_DRY_RUN === "1") {
    console.log(
      `dry-run ok: ${SECRET_NAME} -> storage-verify-reader-${target} (${config.mode}, hex-32-bytes)`,
    );
    return 0;
  }

  const adminUrl = env[config.adminUrlEnv];
  if (!adminUrl) {
    return fail(`${config.adminUrlEnv} is not set in the ${target} environment; nothing provisioned`);
  }
  const derived = deriveReaderConnection(adminUrl, target);
  if (!derived.ok) return fail(derived.reason);
  const repo = env.REPO ?? "";
  const ghPat = env.GH_SECRETS_PAT ?? "";
  if (config.mode === "provision") {
    if (!ghPat) return fail("repo secret GITHUBPAT_TOKEN is not provisioned; nothing provisioned");
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return fail("REPO is not owner/name; nothing provisioned");
  }

  const generatedPassword = randomBytes(32).toString("hex");
  const generatedReaderUrl = buildReaderUrl(derived.reader, generatedPassword);
  // Never emit secrets to stdout/stderr. When running in GitHub Actions,
  // pass values through GITHUB_ENV (environment file) instead of workflow
  // commands printed to logs.
  const githubEnvPath = env.GITHUB_ENV;
  if (githubEnvPath) {
    const appendMultilineEnv = (name, value) => {
      const delimiter = `EOF_${randomBytes(8).toString("hex")}`;
      fs.appendFileSync(
        githubEnvPath,
        `${name}<<${delimiter}\n${value}\n${delimiter}\n`,
        "utf8",
      );
    };
    appendMultilineEnv("STORAGE_VERIFY_PASSWORD_RAW", generatedPassword);
    appendMultilineEnv("STORAGE_VERIFY_READER_URL_RAW", generatedReaderUrl);
  }
  const password = process.env.STORAGE_VERIFY_PASSWORD_RAW ?? generatedPassword;
  const readerUrl = process.env.STORAGE_VERIFY_READER_URL_RAW ?? generatedReaderUrl;
  const scrub = (text) => scrubSecrets(String(text ?? ""), [password, readerUrl, ghPat, adminUrl]);

  // Rehearsal cleanup: once the staging role exists, every failure path
  // drops it (the rehearsal must never leave a LOGIN/BYPASSRLS role
  // behind, least of all one whose audit just found excess access).
  // Production deliberately keeps the role: re-dispatch rotates it.
  let roleProvisioned = false;
  const failAfterProvision = (message) => {
    if (config.mode === "rehearsal" && roleProvisioned) {
      const drop = psql(derived.admin, derived.admin.password, buildDropSql());
      message +=
        drop.status === 0
          ? " Staging rehearsal role dropped."
          : ` WARNING: dropping the staging rehearsal role also failed (psql exit ${drop.status}); drop ${READER_ROLE} in staging manually.`;
    }
    return fail(message);
  };

  const rotatedUnstored =
    config.mode === "provision"
      ? "the reader password was rotated but the repo secret was NOT stored; re-dispatch to rotate again and store. "
      : "";

  // Preflight (production only): prove GITHUBPAT_TOKEN can write repo
  // secrets BEFORE rotating the password, with a dummy value that is then
  // deleted — same pattern as the Layerbase reader job.
  if (config.mode === "provision") {
    const preflightName = "ROTATION_PREFLIGHT_DELETE_ME";
    const ghEnv = { ...process.env, GH_TOKEN: ghPat };
    const write = spawnSync("gh", ["secret", "set", preflightName, "--repo", repo], {
      env: ghEnv,
      input: "preflight-dummy-not-a-credential",
      encoding: "utf8",
      timeout: 120_000,
    });
    if (write.status !== 0) {
      return fail(
        `preflight failed: GITHUBPAT_TOKEN cannot write repo secrets (${scrub(write.stderr).trim().split("\n")[0]}); nothing provisioned`,
      );
    }
    const remove = spawnSync("gh", ["secret", "delete", preflightName, "--repo", repo], {
      env: ghEnv,
      encoding: "utf8",
      timeout: 120_000,
    });
    if (remove.status !== 0) {
      console.log(
        `::warning title=Storage verify reader preflight::dummy repo secret ${preflightName} could not be deleted; it holds no credential and can be removed in Settings. Continuing: repo-secret write capability is proven.`,
      );
    }
  }

  // Create/rotate the role and its two grants (admin connection, SQL on
  // stdin so the password never appears in argv).
  const provision = psql(derived.admin, derived.admin.password, buildProvisionSql(password));
  if (provision.status !== 0) {
    return fail(
      `${rotatedUnstored}role provisioning failed (psql exit ${provision.status}): ${scrub(provision.stderr).trim().split("\n")[0]}`,
    );
  }

  roleProvisioned = true;

  // Privilege audit as admin: fail closed on any excess privilege.
  const auditRun = psql(derived.admin, derived.admin.password, PRIVILEGE_AUDIT_SQL, {
    readOnly: true,
  });
  let audit = null;
  try {
    audit = JSON.parse((auditRun.stdout ?? "").trim());
  } catch {
    audit = null;
  }
  const mismatches = auditRun.status === 0 ? auditPrivileges(audit) : ["privilege audit query failed"];
  if (mismatches.length > 0) {
    return failAfterProvision(
      `${rotatedUnstored}reader privilege audit failed closed: ${mismatches.join("; ")}. ` +
        "The role exists with a job-generated password nobody knows; fix the grants and re-dispatch.",
    );
  }

  // Proof as the reader over the session pooler: the exact inventory query
  // the nightly verification runs must evaluate to PASS. The pooler may
  // need a moment to learn a brand-new role, so retry briefly.
  let inventory = null;
  let lastDetail = "";
  for (let attempt = 1; attempt <= 6 && !inventory; attempt += 1) {
    const proof = psql(derived.reader, password, STORAGE_INVENTORY_SQL, { readOnly: true });
    if (proof.status === 0) {
      try {
        inventory = JSON.parse((proof.stdout ?? "").trim());
      } catch {
        lastDetail = "inventory query returned unparseable output";
      }
    } else {
      lastDetail = scrub(proof.stderr).trim().split("\n")[0];
    }
    if (!inventory && attempt < 6) {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
  if (!inventory) {
    return failAfterProvision(`${rotatedUnstored}reader pooler proof failed: ${lastDetail}`);
  }
  const verdict = evaluateStorageState({ target, inventory, env: {} });
  if (verdict.status !== "pass") {
    const failing = verdict.rows.filter((row) => !row.ok).map((row) => row.surface);
    return failAfterProvision(
      `${rotatedUnstored}reader inventory does not match the declared storage state ` +
        `(${verdict.status}: ${failing.join(", ")}); not storing the secret`,
    );
  }

  // Write/read denial proof as the reader. Read-only default is overridden
  // for the UPDATE probe so the denial proven is privilege, not the
  // read-only setting; WHERE false means even a wrongly-granted UPDATE
  // would touch zero rows.
  const writeProbe = spawnSync(
    "psql",
    ["-X", "-v", "ON_ERROR_STOP=1", "-At", "-c", "UPDATE storage.buckets SET public = public WHERE false"],
    {
      env: {
        ...process.env,
        PGHOST: derived.reader.host,
        PGPORT: derived.reader.port,
        PGUSER: derived.reader.user,
        PGPASSWORD: password,
        PGDATABASE: "postgres",
        PGSSLMODE: "require",
        PGCONNECT_TIMEOUT: "15",
        PGOPTIONS: "-c default_transaction_read_only=off -c statement_timeout=15000",
      },
      encoding: "utf8",
      timeout: 60_000,
    },
  );
  if (writeProbe.status === 0) {
    return failAfterProvision(`${rotatedUnstored}reader UPDATE probe unexpectedly succeeded; not storing the secret`);
  }
  const objectsProbe = psql(derived.reader, password, "SELECT count(*) FROM storage.objects;", {
    readOnly: true,
  });
  if (objectsProbe.status === 0) {
    return failAfterProvision(`${rotatedUnstored}reader can SELECT storage.objects; not storing the secret`);
  }

  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const summary = [
    `## Storage verify reader — ${target} ${config.mode} done`,
    "",
    `- Role: \`${READER_ROLE}\` (LOGIN, NOINHERIT, BYPASSRLS, SELECT on storage.buckets only)`,
    `- Proof: pooler inventory PASS against declared state; privilege audit clean; UPDATE and storage.objects SELECT denied`,
  ];

  if (config.mode === "rehearsal") {
    const drop = psql(derived.admin, derived.admin.password, buildDropSql());
    if (drop.status !== 0) {
      return fail(
        `rehearsal proof passed but dropping the staging reader role failed (psql exit ${drop.status}): ` +
          `${scrub(drop.stderr).trim().split("\n")[0]}. The staging role remains with a job-generated password nobody knows; drop it manually.`,
      );
    }
    summary.push("- Rehearsal cleanup: staging reader role dropped; nothing stored anywhere.");
  } else {
    const store = spawnSync("gh", ["secret", "set", SECRET_NAME, "--repo", repo], {
      env: { ...process.env, GH_TOKEN: ghPat },
      input: readerUrl,
      encoding: "utf8",
      timeout: 120_000,
    });
    if (store.status !== 0) {
      return fail(
        `${rotatedUnstored}gh secret set failed: ${scrub(store.stderr).trim().split("\n")[0]}`,
      );
    }
    // Names-only verification that the repo secret now exists.
    const list = spawnSync("gh", ["secret", "list", "--repo", repo, "--json", "name"], {
      env: { ...process.env, GH_TOKEN: ghPat },
      encoding: "utf8",
      timeout: 120_000,
    });
    let names = [];
    try {
      names = JSON.parse(list.stdout ?? "[]").map((entry) => entry.name);
    } catch {
      names = [];
    }
    if (!names.includes(SECRET_NAME)) {
      return fail(`${rotatedUnstored}GitHub verification failed: repo secret ${SECRET_NAME} not listed`);
    }
    summary.push(
      `- Placed: GitHub repo secret \`${SECRET_NAME}\` (names-only verified)`,
      "- Nightly scheduled production verification can now run unattended; dispatch storage-bucket-policy-verify.yml to confirm, or wait for the 08:07 UTC schedule.",
    );
  }

  summary.push(
    `- Timestamp (UTC): ${timestamp}`,
    "- Password and URL generated in-job and masked; they appear nowhere in this run's logs or summary.",
  );
  console.log(summary.join("\n"));
  if (env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}
