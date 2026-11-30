import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const loadWorkflow = (name) => yaml.load(fs.readFileSync(path.join(root, ".github/workflows", name), "utf8"));
const stepsOf = (workflow, job) => workflow.jobs[job].steps;
const stepNamed = (workflow, job, name) => stepsOf(workflow, job).find((step) => step.name === name);
const stepText = (step) => JSON.stringify(step ?? {});

test("S072 staging orchestrator verifies the manifest instead of re-deriving a count", () => {
  const workflow = loadWorkflow("staging-orchestrator.yml");
  const preflightStatic = workflow.jobs["preflight-static"];
  assert.equal(preflightStatic.outputs, undefined);
  const inventory = stepNamed(workflow, "preflight-static", "Verify committed manifest matches tracked migrations");
  assert.ok(inventory, "preflight-static must verify the committed manifest");
  assert.match(inventory.run, /generate-s072-migration-manifest\.mjs --check/);
  assert.ok(!stepText(preflightStatic).includes("migration_count"));
  // The DB preflight no longer consumes a count output.
  const preflightDb = workflow.jobs["preflight-db"];
  assert.ok(!JSON.stringify(preflightDb.env ?? {}).includes("EXPECTED_MIGRATIONS"));
  assert.ok(!stepText(preflightDb).includes("EXPECTED_MIGRATIONS"));
});

test("S072 staging orchestrator ledger step uses the shared comparison in strict mode", () => {
  const workflow = loadWorkflow("staging-orchestrator.yml");
  const step = stepNamed(workflow, "preflight-db", "Verify Prisma ledger against the repository inventory");
  assert.ok(step, "preflight-db must keep the ledger verification step");
  assert.match(step.run, /node scripts\/compare-migration-ledger\.mjs/);
  assert.ok(!step.run.includes("--mode pre-deploy"), "staging preflight must not allow pending migrations");
  assert.ok(!step.run.includes("find prisma/migrations"), "the ledger step must not re-derive the inventory");
  assert.equal(step.env.DATABASE_ADMIN_URL, "${{ secrets.STAGING_DATABASE_ADMIN_URL }}");
  // The orchestrator coordinates; it never applies a migration.
  assert.ok(!JSON.stringify(workflow).includes("deploy-migrations.sh"));
  assert.ok(!JSON.stringify(workflow).includes("prisma migrate deploy"));
});

test("S072 staging deploy workflow verifies the ledger with the shared comparison", () => {
  const workflow = loadWorkflow("deploy-staging-migrations.yml");
  const step = stepNamed(workflow, "deploy", "Verify Prisma migration ledger");
  assert.ok(step, "deploy-staging-migrations must keep the ledger verification step");
  assert.match(step.run, /node scripts\/compare-migration-ledger\.mjs/);
  assert.ok(!step.run.includes("--mode pre-deploy"));
  assert.ok(!step.run.includes("find prisma/migrations"));
});

test("S072 production path gates on the ledger before deploying and verifies strictly after", () => {
  const workflow = loadWorkflow("deploy-migrations.yml");
  assert.equal(workflow.jobs.deploy.environment, "production");
  assert.equal(workflow.concurrency.group, "deploy-migrations-production");
  assert.equal(workflow.concurrency["cancel-in-progress"], false);
  const steps = stepsOf(workflow, "deploy");
  const names = steps.map((step) => step.name);
  const preIndex = names.indexOf("Verify production migration ledger (pre-deploy gate)");
  const deployIndex = names.indexOf("Deploy migrations and provision application role");
  const postIndex = names.indexOf("Verify production migration ledger (post-deploy)");
  assert.ok(preIndex >= 0 && deployIndex > preIndex, "pre-deploy gate must run before the deploy step");
  assert.ok(postIndex > deployIndex, "strict post-deploy verification must run after the deploy step");
  assert.match(steps[preIndex].run, /node scripts\/compare-migration-ledger\.mjs --mode pre-deploy/);
  assert.match(steps[postIndex].run, /node scripts\/compare-migration-ledger\.mjs\s*$/);
  assert.ok(!steps[postIndex].run.includes("pre-deploy"));
  for (const step of [steps[preIndex], steps[postIndex]]) {
    assert.equal(step.env.DATABASE_ADMIN_URL, "${{ secrets.DATABASE_ADMIN_URL }}");
  }
  // No new secret handling: the gate reuses the workflow's existing
  // privileged DATABASE_ADMIN_URL; no other secret is referenced.
  const secrets = [...JSON.stringify(workflow).matchAll(/secrets\.([A-Z_]+)/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(secrets)].sort(), ["APP_DB_ROLE_NAME", "APP_DB_ROLE_PASSWORD", "DATABASE_ADMIN_URL"]);
});

test("S072 workflows never widen runtime-role ledger access or add a deploy path", () => {
  for (const name of ["staging-orchestrator.yml", "deploy-staging-migrations.yml", "deploy-migrations.yml"]) {
    const text = fs.readFileSync(path.join(root, ".github/workflows", name), "utf8");
    assert.ok(!text.includes("GRANT"), `${name} must not grant database access`);
    assert.ok(!text.includes("_prisma_migrations") || text.includes("public._prisma_migrations"),
      `${name} must only read the ledger through the existing privileged path`);
  }
  // The one-time PR #30 reconcile workflow is out of scope: it performs no
  // ledger-vs-inventory comparison and this sprint does not change it.
  const reconcile = loadWorkflow("reconcile-production-migration.yml");
  assert.ok(!JSON.stringify(reconcile).includes("compare-migration-ledger"));
});
