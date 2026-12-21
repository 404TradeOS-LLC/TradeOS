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
import {
  EXPECTED_PRIVILEGES,
  READER_ROLE,
  auditPrivileges,
  buildProvisionSql,
  buildReaderUrl,
  deriveReaderConnection,
} from "../storage-verify-reader-provision.mjs";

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
  // Step 5 closed the split-brain by removal: the bucket is pinned in code
  // (PROJECT_FILES_BUCKET) and no web surface reads the bucket/public env
  // vars anymore, so a deployment cannot diverge from the audited shape.
  const readSites = [
    "web/src/lib/storage.ts",
    "web/src/app/actions/projects.ts",
    "web/src/app/api/project-files/[projectId]/[fileId]/route.ts",
    "web/src/lib/storage-visibility.ts",
  ];
  for (const file of readSites) {
    const source = fs.readFileSync(file, "utf8");
    assert.ok(
      !/process\.env\.(NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET|SUPABASE_STORAGE_BUCKET_PUBLIC)/.test(source),
      `${file} must not read the storage bucket env vars (pinned in code, Step 5)`,
    );
  }
  const visibility = fs.readFileSync("web/src/lib/storage-visibility.ts", "utf8");
  assert.match(visibility, /PROJECT_FILES_BUCKET = "project-files"/);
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

// --- #1477 reader provisioning (secret-rotation extension) ---

const HEX = "a".repeat(64);

test("provision SQL: least-privilege reader, SELECT on storage.buckets only", () => {
  const sql = buildProvisionSql(HEX);
  assert.match(sql, new RegExp(`CREATE ROLE ${READER_ROLE} WITH LOGIN NOINHERIT NOSUPERUSER`));
  // ALTER must omit the superuser-only clauses (Supabase admin is not a
  // true superuser; see provision-app-role.sql) — audit asserts instead.
  const alter = sql.split("\n").find((line) => line.startsWith("ALTER ROLE") && line.includes("PASSWORD"));
  assert.ok(!/NOSUPERUSER|NOCREATEDB|NOCREATEROLE|NOREPLICATION/.test(alter), alter);
  assert.match(sql, /BYPASSRLS/);
  assert.match(sql, /default_transaction_read_only = on/);
  assert.match(sql, /GRANT USAGE ON SCHEMA storage/);
  assert.match(sql, /GRANT SELECT ON storage\.buckets/);
  assert.ok(!/storage\.objects/.test(sql), "no grant touching storage.objects");
  assert.ok(!/GRANT[^;]*(INSERT|UPDATE|DELETE|ALL)/.test(sql), "no write grants");
  assert.throws(() => buildProvisionSql("not-hex"), /64 lowercase hex/);
  assert.throws(() => buildProvisionSql("A".repeat(64)), /64 lowercase hex/);
});

test("reader connection derives pooler host from admin URL and identity-guards the ref", () => {
  const staging = deriveReaderConnection(
    `postgresql://postgres.qfbgdkbamfaasmtjfyru:pw@aws-0-us-east-2.pooler.supabase.com:6543/postgres`,
    "staging",
  );
  assert.equal(staging.ok, true);
  assert.equal(staging.reader.host, "aws-0-us-east-2.pooler.supabase.com");
  assert.equal(staging.reader.port, "5432");
  assert.equal(staging.reader.user, `${READER_ROLE}.qfbgdkbamfaasmtjfyru`);
  // Cross-target admin URL is refused before connecting.
  assert.equal(
    deriveReaderConnection(
      `postgresql://postgres.qfbgdkbamfaasmtjfyru:pw@aws-0-us-east-2.pooler.supabase.com:5432/postgres`,
      "production",
    ).ok,
    false,
  );
  // Direct-host admin URL: pooler host cannot be derived, fail closed.
  const direct = deriveReaderConnection(
    `postgresql://postgres:pw@db.kssaceuetdjwfqnbzhly.supabase.co:5432/postgres`,
    "production",
  );
  assert.equal(direct.ok, false);
  assert.match(direct.reason, /pooler form/);
  const url = buildReaderUrl(staging.reader, HEX);
  assert.equal(
    parseDatabaseIdentity(url, "qfbgdkbamfaasmtjfyru").ok,
    true,
    "stored reader URL must pass the nightly verification identity guard",
  );
});

test("privilege audit fails closed on any excess privilege", () => {
  assert.deepEqual(auditPrivileges({ ...EXPECTED_PRIVILEGES }), []);
  assert.ok(auditPrivileges({ ...EXPECTED_PRIVILEGES, objects_select: true }).length > 0);
  assert.ok(auditPrivileges({ ...EXPECTED_PRIVILEGES, public_tables_selectable: 1 }).length > 0);
  assert.ok(auditPrivileges(null).length > 0);
});

test("secret-rotation workflow: reader jobs are environment-gated and isolated", () => {
  const workflow = fs.readFileSync(".github/workflows/secret-rotation.yml", "utf8");
  assert.match(workflow, /- PRODUCTION_STORAGE_VERIFY_DATABASE_URL/);
  assert.match(workflow, /- storage-verify-reader-staging-rehearsal/);
  assert.match(workflow, /- storage-verify-reader-production/);
  assert.match(workflow, /storage-verify-reader-provision\.mjs --target staging/);
  assert.match(workflow, /storage-verify-reader-provision\.mjs --target production/);
  // The generic Vercel/GitHub job must never run for this secret.
  assert.match(
    workflow,
    /inputs\.secret_name != 'PRODUCTION_STORAGE_VERIFY_DATABASE_URL'/,
  );
  const rehearsal = workflow.split("storage-verify-reader-staging-rehearsal:")[1].split("storage-verify-reader-production:")[0];
  assert.match(rehearsal, /environment: staging/);
  assert.ok(!rehearsal.includes("secrets.GITHUBPAT_TOKEN"), "rehearsal must not be able to write secrets");
  const production = workflow.split("storage-verify-reader-production:")[1];
  assert.match(production, /environment: production/);
  assert.match(production, /secrets\.DATABASE_ADMIN_URL/);
});
