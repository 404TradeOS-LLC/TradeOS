#!/usr/bin/env node
// Publish one approved knowledge manifest into an environment and run
// the staging-acceptance checks around it (DOE Building America plan,
// AIE-011). Dispatched only from main via
// .github/workflows/knowledge-import.yml, in a job declaring the target
// GitHub environment, so:
//   --target staging     environment: staging (no reviewer gate).
//   --target production  environment: production — Billy's approval
//                        click gates every production publish.
//
// Sequence (fail closed at every step):
//   1. Validate the manifest path against the committed
//      knowledge-manifests/ allowlist shape, gunzip it, and run the
//      importer CLI --dry-run (offline validation, zero writes). The
//      digest must match EXPECTED_DIGEST when the dispatcher pins one.
//   2. Snapshot tenant-table row counts (admin, read-only) so the run
//      can prove tenant prices/actuals were untouched.
//   3. Publish via app/scripts/import-documents.ts as the dedicated
//      importer role (KNOWLEDGE_IMPORTER_DATABASE_URL environment
//      secret, placed by scripts/knowledge-importer-provision.mjs).
//      With --prove-duplicate, publish the same manifest a second time
//      and require a full duplicate no-op (zero inserts).
//   4. Acceptance (admin, read-only): rows carrying this manifest
//      digest match the dry-run document/passage counts; total-row
//      delta equals inserted passages; the privilege audit from the
//      provisioning script still holds (runtime DML denied, importer
//      passage-only, no DELETE); withdrawn/unapproved rows are
//      invisible to the runtime role under RLS while approved current
//      rows are visible identically to two different tenant org
//      contexts (shared org-less content, no tenant data); tenant
//      counts unchanged.
//
// Secrets: the importer URL and admin URL are read from the job
// environment, passed only to their child processes, scrubbed from any
// error text, and never printed. The summary carries counts, digests,
// and one public citation sample (publisher title/URL/locator) only.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  PRIVILEGE_AUDIT_SQL,
  TARGETS,
  auditPrivileges,
} from "./knowledge-importer-provision.mjs";
import { parseDatabaseIdentity, scrubSecrets } from "./storage-bucket-policy-verify.mjs";

export const MANIFEST_PATH_PATTERN = /^knowledge-manifests\/[a-z0-9][a-z0-9/_-]*\.json\.gz$/;
export const TENANT_TABLES = Object.freeze([
  "organizations",
  "customers",
  "projects",
  "cost_items",
  "materials",
  "labor_rates",
]);

export function confirmationFor(target) {
  return `IMPORT_${String(target).toUpperCase()}`;
}

export function acceptanceSql(digest) {
  if (!/^[0-9a-f]{64}$/.test(digest ?? "")) {
    throw new Error("manifest digest must be 64 lowercase hex chars");
  }
  return `
SELECT json_build_object(
  'manifest_passages', (SELECT count(*) FROM public.knowledge_document_passage WHERE manifest_sha256 = '${digest}'),
  'manifest_documents', (SELECT count(DISTINCT document_id) FROM public.knowledge_document_passage WHERE manifest_sha256 = '${digest}'),
  'manifest_current_passages', (SELECT count(*) FROM public.knowledge_document_passage WHERE manifest_sha256 = '${digest}' AND publication_state = 'current' AND review_state = 'approved'),
  'total_passages', (SELECT count(*) FROM public.knowledge_document_passage),
  'withdrawn_rows', (SELECT count(*) FROM public.knowledge_document_passage WHERE publication_state = 'withdrawn'),
  'citation_sample', (
    SELECT json_build_object(
      'title', title,
      'publisher', publisher,
      'canonical_url', canonical_url,
      'source_locator', source_locator,
      'passage_id', passage_id,
      'revision_id', revision_id
    )
    FROM public.knowledge_document_passage
    WHERE manifest_sha256 = '${digest}' AND publication_state = 'current' AND review_state = 'approved'
    ORDER BY document_id, passage_ordinal
    LIMIT 1
  )
)::text;
`.trim();
}

// Runtime-role visibility under RLS, for two distinct tenant org
// contexts, probed by CONNECTING as tradeos_app (the admin role is
// not a member of tradeos_app, so SET ROLE is denied — proven live
// 2026-12-23). app.org_id is the session setting
// current_app_org_id() reads. Withdrawn/unapproved must be 0 for
// both tenants and the visible approved count must be identical
// (shared content). Each probe is its own psql session.
export function visibilitySql(orgId) {
  // Transaction-wrapped with a transaction-local setting so the probe
  // is correct on both session (5432) and transaction (6543) pooler
  // ports; production session-pooler auth for tradeos_app failed
  // 2026-12-24 (run 51532236681) while publish succeeded, so the
  // caller retries across both ports before failing closed.
  return `
BEGIN;
SELECT set_config('app.org_id', '${orgId}', true);
SELECT json_build_object(
  'visible_approved', (SELECT count(*) FROM public.knowledge_document_passage WHERE review_state = 'approved' AND publication_state IN ('current', 'superseded')),
  'visible_withdrawn', (SELECT count(*) FROM public.knowledge_document_passage WHERE publication_state = 'withdrawn'),
  'visible_unapproved', (SELECT count(*) FROM public.knowledge_document_passage WHERE review_state <> 'approved')
)::text;
COMMIT;`;
}

export const VISIBILITY_ORG_IDS = Object.freeze([
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
]);

export function tenantCountsSql() {
  const parts = TENANT_TABLES.map(
    (table) => `'${table}', (SELECT count(*) FROM public.${table})`,
  );
  return `SELECT json_build_object(${parts.join(", ")})::text;`;
}

function psqlReadOnly(connection, sql) {
  const env = {
    ...process.env,
    PGHOST: connection.host,
    PGPORT: connection.port,
    PGUSER: connection.user,
    PGPASSWORD: connection.password,
    PGDATABASE: connection.database,
    // libpq "require" encrypts without verifying the server; verify
    // the pooler certificate against Supabase's public root CA
    // (committed prod-ca-2021.crt, pinned byte-identical to the PEM
    // embedded in app/db/supabaseTls.ts) — never no-verify.
    PGSSLMODE: "verify-full",
    PGSSLROOTCERT: path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "app",
      "db",
      "prod-ca-2021.crt",
    ),
    PGCONNECT_TIMEOUT: "15",
    PGOPTIONS: "-c default_transaction_read_only=on -c statement_timeout=60000",
  };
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

// Runtime visibility probe with pooler-port fallback and bounded
// retries (auth-cache propagation after provisioning can lag).
// Fail-closed: throws with the last error after all attempts.
export function probeVisibility(runtimeConnection, scrub, runPsql = psqlReadOnly) {
  const ports = [runtimeConnection.port, runtimeConnection.port === "6543" ? "5432" : "6543"];
  let lastError = "no attempt made";
  for (const port of ports) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return VISIBILITY_ORG_IDS.map((orgId) => {
          const run = runPsql({ ...runtimeConnection, port }, visibilitySql(orgId));
          if (run.status !== 0) {
            throw new Error(
              `runtime visibility query failed (port ${port}, psql exit ${run.status}): ${scrub(run.stderr).trim().split("\n")[0]}`,
            );
          }
          const lines = (run.stdout ?? "").trim().split("\n").filter((line) => line.startsWith("{"));
          return JSON.parse(lines[lines.length - 1]);
        });
      } catch (error) {
        lastError = error.message;
        if (attempt < 3) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
      }
    }
  }
  throw new Error(lastError);
}

function fail(message) {
  const safeMessage = scrubSecrets(typeof message === "string" ? message : String(message), []);
  console.error(`::error title=Knowledge import BLOCKED::${safeMessage}`);
  return 1;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = { proveDuplicate: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--prove-duplicate") args.proveDuplicate = true;
    else if (argv[i] === "--probe-only") args.probeOnly = true;
    else if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[i + 1];
  }
  const target = args.target;
  const config = TARGETS[target];
  if (!config) return fail("usage: --target <staging|production> --manifest <knowledge-manifests/...json.gz>");
  if (env.GITHUB_REF !== "refs/heads/main") {
    return fail("knowledge import may only be dispatched from main");
  }
  if (env.CONFIRMATION !== confirmationFor(target)) {
    return fail(`confirmation must be exactly ${confirmationFor(target)}`);
  }
  const manifestRel = args.manifest ?? "";
  if (!MANIFEST_PATH_PATTERN.test(manifestRel) || manifestRel.includes("..")) {
    return fail(`manifest must match ${MANIFEST_PATH_PATTERN} (committed, reviewed manifests only)`);
  }
  const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const manifestGzPath = path.join(repoRoot, manifestRel);
  if (!fs.existsSync(manifestGzPath)) return fail(`manifest ${manifestRel} not found in checkout`);

  const adminUrl = env[config.adminUrlEnv];
  if (!adminUrl) return fail(`admin database URL env var is not set in the ${target} environment`);
  const importerUrl = env.KNOWLEDGE_IMPORTER_DATABASE_URL;
  if (!importerUrl) {
    return fail(
      `KNOWLEDGE_IMPORTER_DATABASE_URL is not set in the ${target} environment; ` +
        "provision the importer first (secret-rotation.yml, knowledge-importer target)",
    );
  }
  const identity = parseDatabaseIdentity(adminUrl, config.ref);
  if (!identity.ok) return fail(identity.reason);
  const appPassword = env[config.appPasswordEnv];
  if (!appPassword) {
    return fail(`app password env var is not set in the ${target} environment; runtime visibility probe needs it`);
  }
  if (!identity.connection.host.endsWith(".pooler.supabase.com")) {
    return fail(`admin database URL is not in Supabase pooler form; runtime probe host cannot be derived`);
  }
  const runtimeConnection = {
    host: identity.connection.host,
    port: "5432",
    user: `tradeos_app.${config.ref}`,
    password: appPassword,
    database: "postgres",
  };
  // The importer URL must belong to THIS target before anything is
  // published: a staging dispatch holding a production importer URL
  // would otherwise commit production content without entering the
  // production environment approval gate, and acceptance queries
  // against staging could not undo it.
  const importerIdentity = parseDatabaseIdentity(importerUrl, config.ref);
  if (!importerIdentity.ok) {
    return fail(`KNOWLEDGE_IMPORTER_DATABASE_URL does not identify the ${target} project: ${importerIdentity.reason}`);
  }
  if (importerIdentity.connection.user !== `tradeos_importer.${config.ref}`) {
    return fail(
      `KNOWLEDGE_IMPORTER_DATABASE_URL user is not tradeos_importer.${config.ref}; refusing to publish as another role`,
    );
  }
  const scrub = (text) => scrubSecrets(String(text ?? ""), [adminUrl, importerUrl, appPassword]);

  // Preflight: verify runtime-role visibility BEFORE publishing
  // anything (batch mode runs this first so an auth failure stops
  // the batch with zero manifests published).
  if (args.probeOnly) {
    try {
      const rows = probeVisibility(runtimeConnection, scrub);
      if (
        rows.length !== 2 ||
        rows.some((r) => r.visible_withdrawn !== 0 || r.visible_unapproved !== 0) ||
        rows[0].visible_approved !== rows[1].visible_approved
      ) {
        return fail(`runtime visibility preflight FAILED on ${target}: ${JSON.stringify(rows)}`);
      }
      console.log(
        `runtime visibility preflight PASS on ${target}: both tenant contexts see ${rows[0].visible_approved} approved passages`,
      );
      return 0;
    } catch (error) {
      return fail(error.message);
    }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-import-"));
  const manifestPath = path.join(tmpDir, "manifest.json");
  try {
    fs.writeFileSync(manifestPath, zlib.gunzipSync(fs.readFileSync(manifestGzPath)));
  } catch {
    return fail(`manifest ${manifestRel} could not be gunzipped`);
  }

  const runImporter = (extraArgs, { withImporterUrl }) => {
    const childEnv = { ...process.env };
    delete childEnv[config.adminUrlEnv];
    if (withImporterUrl) childEnv.KNOWLEDGE_IMPORTER_DATABASE_URL = importerUrl;
    else delete childEnv.KNOWLEDGE_IMPORTER_DATABASE_URL;
    return spawnSync(
      "npx",
      ["ts-node", "scripts/import-documents.ts", manifestPath, ...extraArgs],
      {
        cwd: path.join(repoRoot, "app"),
        env: childEnv,
        encoding: "utf8",
        timeout: 600_000,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
  };
  const parseReport = (run) => {
    const lines = (run.stdout ?? "").trim().split("\n").filter(Boolean);
    try {
      return JSON.parse(lines[lines.length - 1] ?? "");
    } catch {
      return null;
    }
  };

  // 1. Offline dry-run (zero writes, no importer URL in the child).
  const dryRun = runImporter(["--dry-run"], { withImporterUrl: false });
  const dryReport = parseReport(dryRun);
  if (dryRun.status !== 0 || dryReport?.status !== "dry-run-valid") {
    return fail(
      `manifest dry-run failed (exit ${dryRun.status}): ${scrub(dryRun.stderr).trim().split("\n").slice(-2).join(" ")}`,
    );
  }
  const { digest, documentCount, passageCount } = dryReport;
  if (env.EXPECTED_DIGEST && env.EXPECTED_DIGEST !== digest) {
    return fail(`manifest digest ${digest} does not match pinned EXPECTED_DIGEST ${env.EXPECTED_DIGEST}`);
  }

  const adminJson = (sql, label) => {
    const run = psqlReadOnly(identity.connection, sql);
    if (run.status !== 0) {
      throw new Error(`${label} query failed (psql exit ${run.status}): ${scrub(run.stderr).trim().split("\n")[0]}`);
    }
    return (run.stdout ?? "")
      .trim()
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line));
  };

  let before;
  let tenantBefore;
  try {
    [before] = adminJson(acceptanceSql(digest), "pre-import acceptance");
    [tenantBefore] = adminJson(tenantCountsSql(), "tenant snapshot");
  } catch (error) {
    return fail(error.message);
  }

  // 2. Publish as the importer role.
  const batchId = `knowledge-import-${target}-${digest.slice(0, 12)}`;
  const publish = runImporter(["--batch-id", batchId], { withImporterUrl: true });
  const publishReport = parseReport(publish);
  if (publish.status !== 0 || publishReport?.status !== "published") {
    return fail(
      `publish failed (exit ${publish.status}): ${scrub(publish.stderr).trim().split("\n").slice(-2).join(" ")}`,
    );
  }

  // 3. Optional duplicate re-publish: must be a full no-op.
  let duplicateReport = null;
  if (args.proveDuplicate) {
    const duplicate = runImporter(["--batch-id", `${batchId}-duplicate`], { withImporterUrl: true });
    duplicateReport = parseReport(duplicate);
    if (duplicate.status !== 0 || duplicateReport?.status !== "published") {
      return fail(`duplicate re-publish failed (exit ${duplicate.status})`);
    }
    if (duplicateReport.insertedPassages !== 0 || duplicateReport.duplicateDocuments !== documentCount) {
      return fail(
        `duplicate re-publish was not a no-op: insertedPassages=${duplicateReport.insertedPassages}, ` +
          `duplicateDocuments=${duplicateReport.duplicateDocuments}/${documentCount}`,
      );
    }
  }

  // 4. Acceptance.
  let after;
  let tenantAfter;
  let audit;
  let visibility;
  try {
    [after] = adminJson(acceptanceSql(digest), "post-import acceptance");
    [tenantAfter] = adminJson(tenantCountsSql(), "tenant snapshot");
    [audit] = adminJson(PRIVILEGE_AUDIT_SQL, "privilege audit");
    visibility = probeVisibility(runtimeConnection, scrub);
  } catch (error) {
    return fail(error.message);
  }

  const failures = [];
  if (after.manifest_passages !== passageCount) {
    failures.push(`manifest passages ${after.manifest_passages} != dry-run ${passageCount}`);
  }
  if (after.manifest_documents !== documentCount) {
    failures.push(`manifest documents ${after.manifest_documents} != dry-run ${documentCount}`);
  }
  if (after.total_passages - before.total_passages !== publishReport.insertedPassages) {
    failures.push(
      `total delta ${after.total_passages - before.total_passages} != insertedPassages ${publishReport.insertedPassages}`,
    );
  }
  const auditMismatches = auditPrivileges(audit);
  if (auditMismatches.length > 0) failures.push(`privilege audit: ${auditMismatches.join("; ")}`);
  if (visibility.length !== 2) {
    failures.push("runtime visibility probe did not return two tenant contexts");
  } else {
    for (const [index, row] of visibility.entries()) {
      if (row.visible_withdrawn !== 0) failures.push(`tenant ${index + 1} sees ${row.visible_withdrawn} withdrawn rows`);
      if (row.visible_unapproved !== 0) failures.push(`tenant ${index + 1} sees ${row.visible_unapproved} unapproved rows`);
      if (!(row.visible_approved > 0)) failures.push(`tenant ${index + 1} sees no approved passages`);
    }
    if (visibility[0].visible_approved !== visibility[1].visible_approved) {
      failures.push(
        `two-tenant visible counts differ: ${visibility[0].visible_approved} vs ${visibility[1].visible_approved}`,
      );
    }
  }
  // Tenant counts are a tripwire, not the proof: the privilege audit
  // above (importer passage-only, no other-table grants) is what
  // establishes the importer cannot touch tenant data. A decrease is
  // a failure; an increase on a live environment is concurrent
  // application activity, reported as a warning — publishing has
  // already committed and must not be reported FAILED for it.
  const tenantWarnings = [];
  for (const table of TENANT_TABLES) {
    if (tenantAfter[table] < tenantBefore[table]) {
      failures.push(`tenant table ${table} decreased ${tenantBefore[table]} -> ${tenantAfter[table]}`);
    } else if (tenantAfter[table] > tenantBefore[table]) {
      tenantWarnings.push(`${table} ${tenantBefore[table]} -> ${tenantAfter[table]}`);
    }
  }
  if (failures.length > 0) {
    return fail(`acceptance FAILED for ${manifestRel} on ${target}: ${failures.join("; ")}`);
  }

  const sample = after.citation_sample ?? {};
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const summary = [
    `## Knowledge import — ${target} PASS`,
    "",
    `- Manifest: \`${manifestRel}\``,
    `- Digest: \`${digest}\``,
    `- Documents/passages (dry-run): ${documentCount}/${passageCount}; rows with digest: ${after.manifest_documents}/${after.manifest_passages} (current+approved ${after.manifest_current_passages})`,
    `- Publish: inserted ${publishReport.insertedDocuments} documents / ${publishReport.insertedPassages} passages, superseded ${publishReport.supersededDocuments}, re-verified ${publishReport.reverifiedDocuments ?? 0}, duplicates ${publishReport.duplicateDocuments}, batch \`${publishReport.batchId}\``,
    ...(duplicateReport
      ? [`- Duplicate re-publish: no-op proven (${duplicateReport.duplicateDocuments}/${documentCount} duplicate documents, 0 inserted)`]
      : []),
    `- Total passages: ${before.total_passages} -> ${after.total_passages}; withdrawn rows (invisible to runtime): ${after.withdrawn_rows}`,
    `- Runtime boundary: passage DML denied for tradeos_app; importer passage-only, DELETE denied (privilege audit clean)`,
    `- Two-tenant visibility: both org contexts see ${visibility[0].visible_approved} approved passages, 0 withdrawn, 0 unapproved`,
    `- Tenant tables: ${TENANT_TABLES.map((t) => `${t}=${tenantAfter[t]}`).join(", ")}${tenantWarnings.length ? ` (concurrent-activity increases, not importer writes — privilege audit proves no grant: ${tenantWarnings.join("; ")})` : " (unchanged)"}`,
    `- Citation sample: "${sample.title}" (${sample.publisher}) ${sample.canonical_url} — ${sample.source_locator}`,
    `- Timestamp (UTC): ${timestamp}`,
  ];
  console.log(summary.join("\n"));
  if (env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary.join("\n")}\n`);
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}

