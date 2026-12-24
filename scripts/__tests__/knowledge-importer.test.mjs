import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import zlib from "node:zlib";

import {
  EXPECTED_PRIVILEGES,
  auditPrivileges,
  buildImporterUrl,
  buildProvisionInput,
  deriveImporterConnection,
  psqlSetLine,
} from "../knowledge-importer-provision.mjs";
import { batchManifests } from "../knowledge-import-batch-list.mjs";
import {
  MANIFEST_PATH_PATTERN,
  acceptanceSql,
  confirmationFor,
  tenantCountsSql,
  visibilitySql,
} from "../knowledge-import-run.mjs";

// Contract coverage for knowledge importer provisioning + manifest
// publishing (Billy, 2026-12-23: "run the importer"). Static/unit
// assertions only — no secret values exist in these files by design.

const rotation = fs.readFileSync(".github/workflows/secret-rotation.yml", "utf8");
const importWorkflow = fs.readFileSync(".github/workflows/knowledge-import.yml", "utf8");

test("secret-rotation allowlists the importer secret and both targets", () => {
  assert.match(rotation, /- KNOWLEDGE_IMPORTER_DATABASE_URL/);
  assert.match(rotation, /- knowledge-importer-staging/);
  assert.match(rotation, /- knowledge-importer-production/);
  assert.match(rotation, /inputs\.secret_name != 'KNOWLEDGE_IMPORTER_DATABASE_URL'/);
  assert.match(rotation, /knowledge-importer-staging/);
  assert.match(rotation, /scripts\/knowledge-importer-provision\.mjs --target staging/);
  assert.match(rotation, /scripts\/knowledge-importer-provision\.mjs --target production/);
  // The Vercel/GitHub job refuses the importer secret and targets.
  assert.match(rotation, /only rotates via the knowledge importer jobs/);
  assert.match(rotation, /only valid for KNOWLEDGE_IMPORTER_DATABASE_URL/);
});

test("knowledge-import workflow is dispatch-only, main-only, environment-gated", () => {
  assert.match(importWorkflow, /workflow_dispatch:/);
  assert.doesNotMatch(importWorkflow, /^\s+push:/m);
  assert.doesNotMatch(importWorkflow, /schedule:/);
  assert.match(importWorkflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(importWorkflow, /environment: staging/);
  assert.match(importWorkflow, /environment: production/);
  assert.match(importWorkflow, /secrets\.KNOWLEDGE_IMPORTER_DATABASE_URL/);
  assert.match(importWorkflow, /scripts\/knowledge-import-run\.mjs/);
});

test("psql \\set lines escape backslash and quote", () => {
  assert.equal(psqlSetLine("role_password", "plain"), "\\set role_password 'plain'");
  assert.equal(psqlSetLine("role_password", "a'b\\c"), "\\set role_password 'a\\'b\\\\c'");
});

test("provision input carries both roles and rejects a non-hex importer password", () => {
  const input = buildProvisionInput("SELECT 1;", {
    appPassword: "app-pw",
    importerPassword: "a".repeat(64),
  });
  assert.match(input, /\\set role_name 'tradeos_app'/);
  assert.match(input, /\\set importer_role_name 'tradeos_importer'/);
  assert.match(input, /SELECT 1;/);
  assert.throws(
    () => buildProvisionInput("SELECT 1;", { appPassword: "x", importerPassword: "short" }),
    /64 lowercase hex/,
  );
  assert.throws(
    () => buildProvisionInput("SELECT 1;", { appPassword: "", importerPassword: "a".repeat(64) }),
    /runtime role password is required/,
  );
});

test("importer connection derives session-pooler form and fails closed otherwise", () => {
  const pooler = deriveImporterConnection(
    "postgresql://postgres.qfbgdkbamfaasmtjfyru:pw@aws-0-us-east-2.pooler.supabase.com:6543/postgres",
    "staging",
  );
  assert.equal(pooler.ok, true);
  assert.equal(pooler.importer.user, "tradeos_importer.qfbgdkbamfaasmtjfyru");
  assert.equal(pooler.importer.port, "5432");
  assert.equal(
    buildImporterUrl(pooler.importer, "b".repeat(64)),
    `postgresql://tradeos_importer.qfbgdkbamfaasmtjfyru:${"b".repeat(64)}@aws-0-us-east-2.pooler.supabase.com:5432/postgres?sslmode=require`,
  );
  const direct = deriveImporterConnection(
    "postgresql://postgres:pw@db.qfbgdkbamfaasmtjfyru.supabase.co:5432/postgres",
    "staging",
  );
  assert.equal(direct.ok, false);
  const wrongProject = deriveImporterConnection(
    "postgresql://postgres.kssaceuetdjwfqnbzhly:pw@aws-0-us-east-2.pooler.supabase.com:5432/postgres",
    "staging",
  );
  assert.equal(wrongProject.ok, false);
});

test("privilege audit expects passage-only importer and denied runtime DML", () => {
  assert.deepEqual(auditPrivileges({ ...EXPECTED_PRIVILEGES, passage_rows: 0 }), []);
  const drifted = { ...EXPECTED_PRIVILEGES, runtime_passage_insert: true };
  assert.match(auditPrivileges(drifted).join(";"), /runtime_passage_insert/);
  const excess = { ...EXPECTED_PRIVILEGES, importer_other_public_tables: 3 };
  assert.match(auditPrivileges(excess).join(";"), /importer_other_public_tables/);
});

test("manifest path allowlist only admits committed gzipped manifests", () => {
  assert.equal(MANIFEST_PATH_PATTERN.test("knowledge-manifests/doe/doe-manifest-04.json.gz"), true);
  assert.equal(MANIFEST_PATH_PATTERN.test("knowledge-manifests/doe/doe-manifest-04.json"), false);
  assert.equal(MANIFEST_PATH_PATTERN.test("../knowledge-manifests/doe/x.json.gz"), false);
  assert.equal(MANIFEST_PATH_PATTERN.test("app/scripts/import-documents.ts"), false);
  assert.equal(confirmationFor("staging"), "IMPORT_STAGING");
  assert.equal(confirmationFor("production"), "IMPORT_PRODUCTION");
});

test("acceptance SQL pins the digest and probes two tenant contexts", () => {
  const digest = "63fe4f6129a348ba27dcdc433f9c7f3c26c2db902b2e7800a50345ad0ece73d5";
  assert.match(acceptanceSql(digest), new RegExp(digest));
  assert.throws(() => acceptanceSql("not-a-digest"), /64 lowercase hex/);
  const visibility = visibilitySql("00000000-0000-4000-8000-000000000001");
  assert.doesNotMatch(visibility, /SET ROLE/);
  assert.match(visibility, /app\.org_id/);
  assert.match(visibility, /visible_withdrawn/);
  assert.match(tenantCountsSql(), /cost_items/);
});

test("committed DOE manifests gunzip to JSON with recorded digests present", () => {
  const digests = JSON.parse(fs.readFileSync("knowledge-manifests/doe/digests.json", "utf8"));
  assert.equal(digests.length, 4);
  assert.equal(
    digests.reduce((n, entry) => n + entry.passages, 0),
    8080,
  );
  for (const entry of digests) {
    const gz = fs.readFileSync(`knowledge-manifests/doe/${entry.file}.gz`);
    const manifest = JSON.parse(zlib.gunzipSync(gz).toString("utf8"));
    assert.equal(manifest.documents.length, entry.documents, entry.file);
    assert.equal(
      manifest.documents.reduce((n, doc) => n + doc.passages.length, 0),
      entry.passages,
      entry.file,
    );
  }
});

test("batch list is all 38 approved manifests, DOE acceptance first, digests pinned", () => {
  const batch = batchManifests(process.cwd());
  assert.equal(batch.length, 38);
  assert.equal(batch[0].manifest, "knowledge-manifests/doe/doe-manifest-04.json.gz");
  assert.deepEqual(
    batch.slice(1, 4).map((e) => e.manifest),
    [
      "knowledge-manifests/doe/doe-manifest-01.json.gz",
      "knowledge-manifests/doe/doe-manifest-02.json.gz",
      "knowledge-manifests/doe/doe-manifest-03.json.gz",
    ],
  );
  assert.equal(new Set(batch.map((e) => e.manifest)).size, 38);
  for (const entry of batch) {
    assert.match(entry.digest, /^[0-9a-f]{64}$/);
    assert.equal(fs.existsSync(entry.manifest), true, entry.manifest);
  }
  // Workflow batch mode: one job, preflight before publish, fail-stop loop.
  assert.match(importWorkflow, /batch-all/);
  assert.match(importWorkflow, /--probe-only/);
  assert.match(importWorkflow, /knowledge-import-batch-list\.mjs/);
  assert.match(importWorkflow, /set -euo pipefail/);
});

test("visibility probe is transaction-wrapped for either pooler port", () => {
  const visibility = visibilitySql("00000000-0000-4000-8000-000000000002");
  assert.match(visibility, /BEGIN;/);
  assert.match(visibility, /set_config\('app\.org_id', '[^']+', true\)/);
  assert.match(visibility, /COMMIT;/);
});
