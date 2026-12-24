#!/usr/bin/env node
// Provision (or rotate) the knowledge document importer database role
// behind the environment secret KNOWLEDGE_IMPORTER_DATABASE_URL,
// following the CI-generated secret-rotation pattern Billy approved
// 2026-12-20 (.github/workflows/secret-rotation.yml,
// docs/SECRET_ROTATION_RUNBOOK.md): the importer password is generated
// inside the job, masked immediately, never printed, never in argv, and
// no agent or human ever sees it.
//
// Why this exists: the AIE-011 document importer
// (app/scripts/import-documents.ts) must write
// `knowledge_document_passage` as a dedicated role
// (`tradeos_importer`, SELECT/INSERT/UPDATE on that table only, no
// DELETE, no other table grants) so the request runtime role
// (`tradeos_app`) can be denied DML on the passage table. Provisioning
// runs the governed, idempotent app/scripts/sql/provision-app-role.sql
// with both the runtime and importer variables in one invocation — the
// runtime DML revoke and the ingestion SELECT policy binding land in
// the same run, with no gap. Passwords travel to psql on stdin via
// `\set`, never in argv (provision-app-role.sh passes them as -v argv;
// this CI path deliberately does not).
//
// Dispatched from main only, in a job declaring the target environment:
//   --target staging     environment: staging (no reviewer gate).
//   --target production  environment: production, so Billy's approval
//                        click gates the provisioning run.
// Both targets store the pooler URL as the KNOWLEDGE_IMPORTER_DATABASE_URL
// secret of their own GitHub environment (via GITHUBPAT_TOKEN, stdin to
// `gh secret set`, then names-only verification). The knowledge-import
// workflow declares the same environment, so a production publish also
// waits on Billy's click; staging publishes run unattended. Re-dispatch
// rotates the importer password and re-stores the URL.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseDatabaseIdentity, scrubSecrets } from "./storage-bucket-policy-verify.mjs";

export const IMPORTER_ROLE = "tradeos_importer";
export const RUNTIME_ROLE = "tradeos_app";
export const SECRET_NAME = "KNOWLEDGE_IMPORTER_DATABASE_URL";
export const CONFIRMATION = `ROTATE_${SECRET_NAME}`;

export const TARGETS = Object.freeze({
  staging: Object.freeze({
    ref: "qfbgdkbamfaasmtjfyru",
    adminUrlEnv: "STAGING_DATABASE_ADMIN_URL",
    appPasswordEnv: "STAGING_APP_DB_ROLE_PASSWORD",
  }),
  production: Object.freeze({
    ref: "kssaceuetdjwfqnbzhly",
    adminUrlEnv: "DATABASE_ADMIN_URL",
    appPasswordEnv: "APP_DB_ROLE_PASSWORD",
  }),
});

const HEX_PASSWORD = /^[0-9a-f]{64}$/;

// psql `\set name 'value'` literal: backslash and single quote are the
// only escapes inside a single-quoted psql variable value.
export function psqlSetLine(name, value) {
  const escaped = String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  return `\\set ${name} '${escaped}'`;
}

export function buildProvisionInput(sqlFileText, { appPassword, importerPassword }) {
  if (!HEX_PASSWORD.test(importerPassword ?? "")) {
    throw new Error("importer password must be 64 lowercase hex chars (hex-32-bytes)");
  }
  if (!appPassword) {
    throw new Error("runtime role password is required for the joint provisioning run");
  }
  return [
    psqlSetLine("role_name", RUNTIME_ROLE),
    psqlSetLine("role_password", appPassword),
    psqlSetLine("importer_role_name", IMPORTER_ROLE),
    psqlSetLine("importer_role_password", importerPassword),
    sqlFileText,
  ].join("\n");
}

// Privilege audit run as admin after provisioning. Every boolean must
// match EXPECTED_PRIVILEGES or provisioning fails closed (before the
// secret is stored). The importer must hold exactly passage-table
// SELECT/INSERT/UPDATE; the runtime role must hold passage SELECT only
// (its DML revoke is the effective boundary, AIE-011 §2); neither role
// may be a member of the other; the importer must not bypass RLS (the
// ingestion-flag policies still gate its writes) and must not be able
// to read any other public table (tenant prices/actuals untouched).
export const PRIVILEGE_AUDIT_SQL = `
SELECT json_build_object(
  'importer_passage_select', has_table_privilege('${IMPORTER_ROLE}', 'public.knowledge_document_passage', 'SELECT'),
  'importer_passage_insert', has_table_privilege('${IMPORTER_ROLE}', 'public.knowledge_document_passage', 'INSERT'),
  'importer_passage_update', has_table_privilege('${IMPORTER_ROLE}', 'public.knowledge_document_passage', 'UPDATE'),
  'importer_passage_delete', has_table_privilege('${IMPORTER_ROLE}', 'public.knowledge_document_passage', 'DELETE'),
  'importer_other_public_tables', (
    SELECT count(*) FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND c.relname <> 'knowledge_document_passage'
      AND has_table_privilege('${IMPORTER_ROLE}', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
  ),
  'runtime_passage_select', has_table_privilege('${RUNTIME_ROLE}', 'public.knowledge_document_passage', 'SELECT'),
  'runtime_passage_insert', has_table_privilege('${RUNTIME_ROLE}', 'public.knowledge_document_passage', 'INSERT'),
  'runtime_passage_update', has_table_privilege('${RUNTIME_ROLE}', 'public.knowledge_document_passage', 'UPDATE'),
  'runtime_passage_delete', has_table_privilege('${RUNTIME_ROLE}', 'public.knowledge_document_passage', 'DELETE'),
  'importer_bypassrls', (SELECT rolbypassrls FROM pg_roles WHERE rolname = '${IMPORTER_ROLE}'),
  'importer_superuser', (SELECT rolsuper FROM pg_roles WHERE rolname = '${IMPORTER_ROLE}'),
  'importer_createdb', (SELECT rolcreatedb FROM pg_roles WHERE rolname = '${IMPORTER_ROLE}'),
  'importer_createrole', (SELECT rolcreaterole FROM pg_roles WHERE rolname = '${IMPORTER_ROLE}'),
  'importer_can_login', (SELECT rolcanlogin FROM pg_roles WHERE rolname = '${IMPORTER_ROLE}'),
  'role_memberships', (
    SELECT count(*) FROM pg_auth_members m
    JOIN pg_roles r ON r.oid = m.member
    JOIN pg_roles g ON g.oid = m.roleid
    WHERE (r.rolname = '${IMPORTER_ROLE}' AND g.rolname = '${RUNTIME_ROLE}')
       OR (r.rolname = '${RUNTIME_ROLE}' AND g.rolname = '${IMPORTER_ROLE}')
  ),
  'ingest_select_policy_roles', (
    SELECT coalesce(json_agg(r.rolname ORDER BY r.rolname), '[]'::json)
    FROM pg_policies p
    JOIN pg_roles r ON r.rolname = ANY (p.roles)
    WHERE p.schemaname = 'public'
      AND p.tablename = 'knowledge_document_passage'
      AND p.policyname = 'knowledge_document_passage_ingest_select_policy'
  ),
  'passage_rows', (SELECT count(*) FROM public.knowledge_document_passage)
)::text;
`.trim();

export const EXPECTED_PRIVILEGES = Object.freeze({
  importer_passage_select: true,
  importer_passage_insert: true,
  importer_passage_update: true,
  importer_passage_delete: false,
  importer_other_public_tables: 0,
  runtime_passage_select: true,
  runtime_passage_insert: false,
  runtime_passage_update: false,
  runtime_passage_delete: false,
  importer_bypassrls: false,
  importer_superuser: false,
  importer_createdb: false,
  importer_createrole: false,
  importer_can_login: true,
  role_memberships: 0,
  ingest_select_policy_roles: [IMPORTER_ROLE],
});

export function auditPrivileges(audit) {
  const mismatches = [];
  for (const [key, expected] of Object.entries(EXPECTED_PRIVILEGES)) {
    if (!audit || JSON.stringify(audit[key]) !== JSON.stringify(expected)) {
      mismatches.push(`${key}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(audit?.[key] ?? "unknown")}`);
    }
  }
  return mismatches;
}

// The importer connects through the Supabase session pooler (port 5432)
// with username <role>.<project-ref> — session mode, because the
// importer sets a transaction-local ingestion flag and runs multi-
// statement transactions. The pooler host is derived from the admin
// URL itself (regional hostnames are not guessable: aws-0/aws-1 vary),
// so the admin URL must be in pooler form; a direct-host admin URL
// fails closed before anything is created.
export function deriveImporterConnection(adminUrlString, target) {
  const config = TARGETS[target];
  if (!config) return { ok: false, reason: `unknown target ${target}` };
  const identity = parseDatabaseIdentity(adminUrlString, config.ref);
  if (!identity.ok) return identity;
  const { host } = identity.connection;
  if (!host.endsWith(".pooler.supabase.com")) {
    return {
      ok: false,
      reason:
        `${config.adminUrlEnv} is not in Supabase pooler form, so the importer pooler host ` +
        "cannot be derived; refusing to guess a regional pooler hostname",
    };
  }
  return {
    ok: true,
    admin: identity.connection,
    importer: { host, port: "5432", user: `${IMPORTER_ROLE}.${config.ref}`, database: "postgres" },
  };
}

export function buildImporterUrl(importer, password) {
  if (!HEX_PASSWORD.test(password ?? "")) {
    throw new Error("importer password must be 64 lowercase hex chars (hex-32-bytes)");
  }
  return `postgresql://${importer.user}:${password}@${importer.host}:${importer.port}/postgres?sslmode=require`;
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
    PGOPTIONS: `-c statement_timeout=60000${readOnly ? " -c default_transaction_read_only=on" : ""}`,
  };
  // Admin/importer URLs, passwords, and tokens never reach the psql
  // child environment.
  for (const name of [
    "STAGING_DATABASE_ADMIN_URL",
    "DATABASE_ADMIN_URL",
    "STAGING_APP_DB_ROLE_PASSWORD",
    "APP_DB_ROLE_PASSWORD",
    "KNOWLEDGE_IMPORTER_DATABASE_URL",
    "GH_SECRETS_PAT",
    "GITHUBPAT_TOKEN",
  ]) {
    delete env[name];
  }
  return spawnSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-At"], {
    env,
    input: sql,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function fail(message) {
  console.error(`::error title=Knowledge importer BLOCKED::${message}`);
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
    return fail("knowledge importer provisioning may only be dispatched from main");
  }
  if (env.CONFIRMATION !== CONFIRMATION) {
    return fail(`confirmation must be exactly ${CONFIRMATION}`);
  }
  if (env.FORMAT && env.FORMAT !== "hex-32-bytes") {
    return fail(`${SECRET_NAME} requires format hex-32-bytes (URL-safe password, no escaping)`);
  }
  if (env.SECRET_ROTATION_DRY_RUN === "1") {
    console.log(`dry-run ok: ${SECRET_NAME} -> knowledge-importer-${target} (hex-32-bytes)`);
    return 0;
  }

  const adminUrl = env[config.adminUrlEnv];
  if (!adminUrl) {
    return fail(`${config.adminUrlEnv} is not set in the ${target} environment; nothing provisioned`);
  }
  const appPassword = env[config.appPasswordEnv];
  if (!appPassword) {
    return fail(
      `${config.appPasswordEnv} is not set in the ${target} environment; the joint runtime+importer ` +
        "provisioning run needs the current runtime role password (re-grant run). Nothing provisioned",
    );
  }
  const derived = deriveImporterConnection(adminUrl, target);
  if (!derived.ok) return fail(derived.reason);
  const repo = env.REPO ?? "";
  const ghPat = env.GH_SECRETS_PAT ?? "";
  if (!ghPat) return fail("repo secret GITHUBPAT_TOKEN is not provisioned; nothing provisioned");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return fail("REPO is not owner/name; nothing provisioned");

  const sqlPath = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "app",
    "scripts",
    "sql",
    "provision-app-role.sql",
  );
  let sqlFileText;
  try {
    sqlFileText = fs.readFileSync(sqlPath, "utf8");
  } catch {
    return fail("app/scripts/sql/provision-app-role.sql not found in checkout; nothing provisioned");
  }

  const password = randomBytes(32).toString("hex");
  const importerUrl = buildImporterUrl(derived.importer, password);
  // Mask before any use. Values are never printed, never in argv (psql
  // SQL and `gh secret set` both travel on stdin), never in the summary.
  // ::add-mask:: is GitHub Actions' sanctioned secret-masking command.
  console.log(`::add-mask::${password}`); // codeql[js/clear-text-logging]
  console.log(`::add-mask::${importerUrl}`); // codeql[js/clear-text-logging]
  const scrub = (text) =>
    scrubSecrets(String(text ?? ""), [password, importerUrl, ghPat, adminUrl, appPassword]);
  const rotatedUnstored =
    "the importer password was rotated but the environment secret was NOT stored; re-dispatch to rotate again and store. ";

  // Preflight: prove GITHUBPAT_TOKEN can write environment secrets for
  // this target BEFORE rotating the password, with a dummy value that
  // is then deleted — same pattern as the Layerbase/storage readers.
  const ghEnv = { ...process.env, GH_TOKEN: ghPat };
  const preflightName = "ROTATION_PREFLIGHT_DELETE_ME";
  const write = spawnSync("gh", ["secret", "set", preflightName, "--env", target, "--repo", repo], {
    env: ghEnv,
    input: "preflight-dummy-not-a-credential",
    encoding: "utf8",
    timeout: 120_000,
  });
  if (write.status !== 0) {
    return fail(
      `preflight failed: GITHUBPAT_TOKEN cannot write ${target} environment secrets ` +
        `(${scrub(write.stderr).trim().split("\n")[0]}); nothing provisioned`,
    );
  }
  const remove = spawnSync("gh", ["secret", "delete", preflightName, "--env", target, "--repo", repo], {
    env: ghEnv,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (remove.status !== 0) {
    console.log(
      `::warning title=Knowledge importer preflight::dummy ${target} environment secret ${preflightName} could not be deleted; it holds no credential and can be removed in Settings. Continuing: environment-secret write capability is proven.`,
    );
  }

  // Joint provisioning run (admin connection, SQL on stdin so no
  // password appears in argv): runtime role re-grant + passage DML
  // revoke, importer role create/rotate + passage grants + ingestion
  // SELECT policy binding, all idempotent.
  const provision = psql(
    derived.admin,
    derived.admin.password,
    buildProvisionInput(sqlFileText, { appPassword, importerPassword: password }),
  );
  if (provision.status !== 0) {
    return fail(
      `${rotatedUnstored}provisioning failed (psql exit ${provision.status}): ${scrub(provision.stderr).trim().split("\n")[0]}`,
    );
  }

  // Privilege audit as admin: fail closed on any excess or missing
  // privilege before storing anything.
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
    return fail(
      `${rotatedUnstored}importer privilege audit failed closed: ${mismatches.join("; ")}. ` +
        "The role exists with a job-generated password nobody knows; fix the grants and re-dispatch.",
    );
  }

  // Proof as the importer over the session pooler: with the ingestion
  // flag set transaction-locally (exactly as the importer CLI does),
  // the passage table is readable and an UPDATE probe is admitted by
  // privilege+policy (WHERE false touches zero rows; rolled back
  // regardless). The pooler may need a moment to learn a brand-new
  // role, so retry briefly.
  const proofSql = [
    "BEGIN;",
    "SELECT set_config('app.knowledge_document_ingestion', 'true', true);",
    "SELECT count(*) FROM public.knowledge_document_passage;",
    "UPDATE public.knowledge_document_passage SET publication_state = publication_state WHERE false;",
    "ROLLBACK;",
  ].join("\n");
  let proofOk = false;
  let lastDetail = "";
  for (let attempt = 1; attempt <= 6 && !proofOk; attempt += 1) {
    const proof = psql(derived.importer, password, proofSql);
    if (proof.status === 0) {
      proofOk = true;
    } else {
      lastDetail = scrub(proof.stderr).trim().split("\n")[0];
      if (attempt < 6) await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
  if (!proofOk) {
    return fail(`${rotatedUnstored}importer pooler proof failed: ${lastDetail}`);
  }

  // Write-denial proof as the importer: DELETE must be denied (no
  // grant, no policy). WHERE false means even a wrongly-granted DELETE
  // would touch zero rows.
  const deleteProbe = psql(
    derived.importer,
    password,
    "DELETE FROM public.knowledge_document_passage WHERE false;",
  );
  if (deleteProbe.status === 0) {
    return fail(`${rotatedUnstored}importer DELETE probe unexpectedly succeeded; not storing the secret`);
  }

  const store = spawnSync("gh", ["secret", "set", SECRET_NAME, "--env", target, "--repo", repo], {
    env: ghEnv,
    input: importerUrl,
    encoding: "utf8",
    timeout: 120_000,
  });
  if (store.status !== 0) {
    return fail(`${rotatedUnstored}gh secret set failed: ${scrub(store.stderr).trim().split("\n")[0]}`);
  }
  // Names-only verification that the environment secret now exists.
  const list = spawnSync("gh", ["secret", "list", "--env", target, "--repo", repo, "--json", "name"], {
    env: ghEnv,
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
    return fail(`${rotatedUnstored}GitHub verification failed: ${target} environment secret ${SECRET_NAME} not listed`);
  }

  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const summary = [
    `## Knowledge importer — ${target} provisioning done`,
    "",
    `- Role: \`${IMPORTER_ROLE}\` (LOGIN, NOINHERIT, no BYPASSRLS, SELECT/INSERT/UPDATE on knowledge_document_passage only)`,
    `- Runtime boundary: \`${RUNTIME_ROLE}\` passage DML denied (INSERT/UPDATE/DELETE audited false); ingestion SELECT policy bound to \`${IMPORTER_ROLE}\``,
    `- Passage rows at provisioning: ${audit.passage_rows}`,
    `- Proof: importer session-pooler connection + ingestion-flag read/update probe PASS; DELETE denied`,
    `- Placed: GitHub \`${target}\` environment secret \`${SECRET_NAME}\` (names-only verified)`,
    `- Timestamp (UTC): ${timestamp}`,
    "- Password and URL generated in-job and masked; they appear nowhere in this run's logs or summary.",
    "- Next: dispatch knowledge-import.yml for this environment with an approved manifest.",
  ];
  console.log(summary.join("\n"));
  if (env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}
