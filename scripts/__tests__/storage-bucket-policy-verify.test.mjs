import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  EXPECTED_STORAGE_STATE,
  evaluateStorageState,
  parseDatabaseIdentity,
  renderReport,
  scrubSecrets,
  STORAGE_INVENTORY_SQL,
} from "../storage-bucket-policy-verify.mjs";

const PASSING_INVENTORY = {
  buckets: [{ id: "project-files", name: "project-files", public: false }],
  policies: [],
  rls: { objects: true, buckets: true },
};

function evaluate(overrides = {}) {
  return evaluateStorageState({
    target: "staging",
    inventory: structuredClone(PASSING_INVENTORY),
    env: {},
    ...overrides,
  });
}

test("declared expected state is the audited shape: one private bucket, zero policies", () => {
  assert.equal(EXPECTED_STORAGE_STATE.bucket, "project-files");
  assert.equal(EXPECTED_STORAGE_STATE.public, false);
  assert.deepEqual(EXPECTED_STORAGE_STATE.policies, []);
});

test("passing inventory with env vars absent (safe code defaults) passes", () => {
  const result = evaluate();
  assert.equal(result.status, "pass");
  assert.ok(result.rows.every((row) => row.ok));
});

test("public bucket fails loud with a diff row", () => {
  const inventory = structuredClone(PASSING_INVENTORY);
  inventory.buckets[0].public = true;
  const result = evaluate({ inventory });
  assert.equal(result.status, "fail");
  const row = result.rows.find((r) => r.surface.includes("public"));
  assert.equal(row.ok, false);
  assert.match(row.expected, /false/);
  assert.match(row.actual, /true/);
});

test("extra storage policy fails (zero-policy declaration)", () => {
  const inventory = structuredClone(PASSING_INVENTORY);
  inventory.policies = [
    { schemaname: "storage", tablename: "objects", policyname: "allow all", cmd: "SELECT" },
  ];
  const result = evaluate({ inventory });
  assert.equal(result.status, "fail");
  const row = result.rows.find((r) => r.surface.includes("policies"));
  assert.equal(row.ok, false);
  assert.match(row.actual, /allow all/);
});

test("missing bucket fails", () => {
  const inventory = structuredClone(PASSING_INVENTORY);
  inventory.buckets = [];
  const result = evaluate({ inventory });
  assert.equal(result.status, "fail");
  assert.ok(result.rows.some((r) => !r.ok && r.surface.includes("bucket")));
});

test("unexpected extra bucket fails the inventory declaration", () => {
  const inventory = structuredClone(PASSING_INVENTORY);
  inventory.buckets.push({ id: "avatars", name: "avatars", public: true });
  const result = evaluate({ inventory });
  assert.equal(result.status, "fail");
});

test("RLS disabled on storage.objects fails", () => {
  const inventory = structuredClone(PASSING_INVENTORY);
  inventory.rls.objects = false;
  const result = evaluate({ inventory });
  assert.equal(result.status, "fail");
  assert.ok(result.rows.some((r) => !r.ok && r.surface.includes("storage.objects")));
});

test("absent inventory is BLOCKED, never a pass (fail closed)", () => {
  const result = evaluate({ inventory: null, blockedReason: "STAGING_DATABASE_ADMIN_URL is not set" });
  assert.equal(result.status, "blocked");
  assert.ok(result.rows.some((r) => !r.ok));
  assert.match(renderReport(result), /BLOCKED/);
});

test("env split-brain: divergent bucket name fails without printing the value", () => {
  const result = evaluate({ env: { NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET: "some-other-bucket" } });
  assert.equal(result.status, "fail");
  const report = renderReport(result);
  assert.ok(!report.includes("some-other-bucket"), "env value must not be printed");
  assert.match(report, /NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET/);
});

test("env split-brain: matching bucket name and public=false pass, values not printed", () => {
  const result = evaluate({
    env: {
      NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET: "project-files",
      SUPABASE_STORAGE_BUCKET_PUBLIC: "false",
    },
  });
  assert.equal(result.status, "pass");
});

test("env split-brain: SUPABASE_STORAGE_BUCKET_PUBLIC=true fails (effective public)", () => {
  const result = evaluate({ env: { SUPABASE_STORAGE_BUCKET_PUBLIC: " TRUE " } });
  assert.equal(result.status, "fail");
  const row = result.rows.find((r) => r.surface.includes("SUPABASE_STORAGE_BUCKET_PUBLIC"));
  assert.equal(row.ok, false);
});

test("database identity: direct and pooler hosts for the expected ref pass, others fail closed", () => {
  const ref = "qfbgdkbamfaasmtjfyru";
  assert.equal(
    parseDatabaseIdentity(`postgresql://postgres:pw@db.${ref}.supabase.co:5432/postgres`, ref).ok,
    true,
  );
  assert.equal(
    parseDatabaseIdentity(
      `postgresql://postgres.${ref}:pw@aws-0-us-east-2.pooler.supabase.com:6543/postgres`,
      ref,
    ).ok,
    true,
  );
  // Wrong project (production ref presented to the staging check) is refused.
  assert.equal(
    parseDatabaseIdentity("postgresql://postgres:pw@db.kssaceuetdjwfqnbzhly.supabase.co:5432/postgres", ref).ok,
    false,
  );
  assert.equal(parseDatabaseIdentity("not a url", ref).ok, false);
  assert.equal(parseDatabaseIdentity("", ref).ok, false);
  assert.equal(parseDatabaseIdentity(undefined, ref).ok, false);
});

test("identity refusal reasons never carry credentials", () => {
  // The password exists only inside identity.connection (handed to the psql
  // child via PG* env, never argv/log); every printable field is clean.
  const refused = parseDatabaseIdentity(
    "postgresql://postgres:super-secret-pw@db.kssaceuetdjwfqnbzhly.supabase.co:5432/postgres",
    "qfbgdkbamfaasmtjfyru",
  );
  assert.equal(refused.ok, false);
  assert.ok(!JSON.stringify(refused).includes("super-secret-pw"));
  const accepted = parseDatabaseIdentity(
    "postgresql://postgres.qfbgdkbamfaasmtjfyru:super-secret-pw@aws-0-us-east-2.pooler.supabase.com:6543/postgres",
    "qfbgdkbamfaasmtjfyru",
  );
  assert.equal(accepted.ok, true);
  const { connection, ...printable } = accepted;
  assert.ok(!JSON.stringify(printable).includes("super-secret-pw"));
  assert.equal(connection.password, "super-secret-pw");
});

test("scrubSecrets removes credential material from error text", () => {
  const scrubbed = scrubSecrets("connect failed postgresql://postgres:hunter2@host/db pw=hunter2", ["hunter2"]);
  assert.ok(!scrubbed.includes("hunter2"));
});

test("inventory SQL is read-only SELECT against storage catalogs only", () => {
  assert.match(STORAGE_INVENTORY_SQL, /^\s*SELECT/i);
  assert.ok(!/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT|REVOKE|TRUNCATE)\b/i.test(STORAGE_INVENTORY_SQL));
  assert.match(STORAGE_INVENTORY_SQL, /storage\.buckets/);
  assert.match(STORAGE_INVENTORY_SQL, /pg_policies/);
});

test("report renders a surface | expected | actual diff table", () => {
  const report = renderReport(evaluate());
  assert.match(report, /\| surface \| expected \| actual \|/);
  assert.match(report, /PASS/);
});

test("code defaults stay pinned to the audited shape (split-brain guard)", () => {
  // Every web read of the bucket env var must default to project-files, and
  // the public flag must parse fail-closed (only literal "true" is public).
  // If Step 5 pins these in code, update this guard in the same PR.
  const readSites = [
    "web/src/lib/storage.ts",
    "web/src/app/actions/projects.ts",
    "web/src/app/api/project-files/[projectId]/[fileId]/route.ts",
  ];
  for (const file of readSites) {
    const source = fs.readFileSync(file, "utf8");
    const reads = source.match(/process\.env\.NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET[^\n]*/g) ?? [];
    assert.ok(reads.length > 0, `${file} should read the bucket env var`);
    for (const read of reads) {
      assert.match(read, /\?\? "project-files"/, `${file}: bucket read must default to project-files: ${read}`);
    }
  }
  const visibility = fs.readFileSync("web/src/lib/storage-visibility.ts", "utf8");
  assert.match(visibility, /=== "true"/);
});

test("workflow: nightly staging + fail-closed production, existing secrets only", () => {
  const workflow = fs.readFileSync(".github/workflows/storage-bucket-policy-verify.yml", "utf8");
  assert.match(workflow, /schedule:/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /environment: staging/);
  assert.match(workflow, /environment: production/);
  assert.match(workflow, /secrets\.STAGING_DATABASE_ADMIN_URL/);
  assert.match(workflow, /secrets\.DATABASE_ADMIN_URL/);
  // Scheduled production needs a repo-level read-only secret (the production
  // environment requires owner approval, so it cannot run unattended);
  // until provisioned the job fails BLOCKED rather than skipping.
  assert.match(workflow, /secrets\.PRODUCTION_STORAGE_VERIFY_DATABASE_URL/);
  assert.ok(!workflow.includes("continue-on-error"), "verification must fail loud");
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
});
