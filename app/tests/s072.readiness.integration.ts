import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PrismaClient } from "../generated/prisma/client";
import type { ReadinessPayload } from "../backend/health";

// S072 — schema drift and readiness gate on disposable PostgreSQL.
//
// The main tradeos_test database (all 92 tracked migrations applied by
// scripts/deploy-migrations.sh, the same path production deploys use)
// proves the positive case. A second disposable database with only a
// prefix of the migrations applied proves the negative cases: /ready
// reports not_ready with the missing contract columns listed, and the
// shared ledger comparison lists every pending migration by name. A
// historical rolled-back row, an applied-untracked row, and an unfinished
// row are then added to the subset ledger to prove the per-migration
// fail-closed rule. Nothing here mutates the shared test database's
// ledger; all negative manipulation happens in tradeos_s072_subset,
// which is dropped afterwards.
//
// Fail closed outside the disposable PostgreSQL created by
// test-integration-db.sh (same guard as the invoice-key rehearsal test).

const SUBSET_DB = "tradeos_s072_subset";
// The prefix ends before the estimate-deliverability migration, so the
// estimate/invoice/contract money columns and every later contract pair
// are absent while proposals.final_price, customers.deleted_at, and
// estimate_line_items.source_key are present — a mixed signal, not an
// empty database.
const CUTOFF_MIGRATION = "20260811150000_restrict_costbook_equipment_writes";

const manifestPath = path.resolve(__dirname, "../prisma/migration-manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { migrations: string[] };
const prefixMigrations = manifest.migrations.slice(0, manifest.migrations.indexOf(CUTOFF_MIGRATION) + 1);
const pendingMigrations = manifest.migrations.slice(prefixMigrations.length);

// The 46 contract pairs whose migrations are after the cutoff, in
// contract order. The 3 present pairs are proposals.final_price,
// customers.deleted_at, and estimate_line_items.source_key.
const EXPECTED_MISSING_COLUMNS = [
  "estimates.tax_pct",
  "estimates.tax_amount",
  "invoices.subtotal",
  "invoices.tax_pct",
  "invoices.tax_amount",
  "contracts.contract_amount",
  "contracts.snapshot_json",
  "contracts.signature_user_agent_reported",
  "job_expenses.payment_responsibility",
  "job_expenses.receipt_storage_path",
  "job_expenses.idempotency_key",
  "job_expenses.voided_at",
  "job_expense_events.expense_id",
  "contracts.signature_ip_reported",
  "proposals.idempotency_key",
  "proposals.idempotency_hash",
  "invoices.create_request_key",
  "invoices.create_request_hash",
  "invoices.viewed_at",
  "invoices.notes",
  "proposals.signer_name",
  "proposals.signer_email",
  "proposals.signature_data_url",
  "proposals.signed_at",
  "proposals.declined_reason",
  "proposals.signature_ip_reported",
  "proposals.signature_user_agent_reported",
  "jobs.source_proposal_id",
  "jobs.accepted_baseline_json",
  "estimates.exclusions_reviewed_at",
  "estimates.price_sources_reviewed_at",
  "estimate_line_items.taxable",
  "site_visits.scheduled_at",
  "site_visits.captured_at",
  "crew_groups.lead_user_id",
  "crew_group_members.removed_at",
  "job_crew_assignments.assignment_ids",
  "site_visit_crew_assignments.member_user_ids",
  "site_visit_crew_assignments.lead_user_id",
  "email_outbox.sealed_payload",
  "proposal_payment_terms.total_cents",
  "proposal_payment_schedule_rows.amount_cents",
  "billing_plans.total_cents",
  "billing_milestones.amount_cents",
  "invoices.billing_milestone_id",
  "invoices.billing_cap_override_reason",
  "projects.budget_amount",
  "projects.timeline",
  "projects.source",
  "projects.qualified_at",
  "project_messages.body",
  "project_messages.staff_read_at",
  "project_messages.customer_read_at",
];

function adminUrl(): string {
  const uri = process.env.TEST_DATABASE_ADMIN_URL ?? "";
  if (!/^postgresql:\/\/postgres:tradeos_test@127\.0\.0\.1:\d+\/tradeos_test\?schema=public$/.test(uri)) {
    throw new Error("S072 rehearsal requires isolated local tradeos_test Postgres");
  }
  return uri;
}

function appUrl(): string {
  const uri = process.env.TEST_DATABASE_URL ?? "";
  if (!uri) throw new Error("S072 rehearsal requires TEST_DATABASE_URL");
  return uri;
}

function psqlUrl(database: string): string {
  const uri = adminUrl().split("?")[0];
  return uri.replace(/\/tradeos_test$/, `/${database}`);
}

function psql(database: string, input: string, args: string[] = []): string {
  const result = spawnSync("psql", [psqlUrl(database), "-X", "-v", "ON_ERROR_STOP=1", ...args], {
    input,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new Error("S072 rehearsal requires psql on PATH");
    throw result.error;
  }
  if ((result.status ?? -1) !== 0) throw new Error(`psql failed: ${result.stderr}`);
  return result.stdout;
}

function psqlFile(database: string, file: string): void {
  const result = spawnSync("psql", [psqlUrl(database), "-X", "-v", "ON_ERROR_STOP=1", "-f", file], {
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("S072 rehearsal requires psql on PATH");
    }
    throw result.error;
  }
  if ((result.status ?? -1) !== 0) throw new Error(`psql failed applying ${file}: ${result.stderr}`);
}

function ledgerCli(database: string, mode?: "pre-deploy"): { status: number; output: string } {
  const result = spawnSync(
    "node",
    [
      path.resolve(__dirname, "../../scripts/compare-migration-ledger.mjs"),
      ...(mode ? ["--mode", mode] : []),
    ],
    {
      env: { ...process.env, DATABASE_ADMIN_URL: `${psqlUrl(database)}?schema=public` },
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  if (result.error) throw result.error;
  return { status: result.status ?? -1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

// checkReadiness reads DATABASE_URL once, when ../db/client is first
// imported, and the client is cached on the global object — so each call
// re-imports both modules against the requested URL and disconnects the
// throwaway client afterwards. The caller restores the environment.
async function readinessAgainst(databaseUrl: string): Promise<ReadinessPayload> {
  const previous = process.env.DATABASE_URL;
  delete (globalThis as Record<string, unknown>).prisma;
  jest.resetModules();
  process.env.DATABASE_URL = databaseUrl;
  try {
    const health = require("../backend/health") as typeof import("../backend/health");
    const client = require("../db/client") as { basePrisma: PrismaClient };
    try {
      return await health.checkReadiness(new Date("2026-08-12T22:00:00.000Z"));
    } finally {
      await client.basePrisma.$disconnect().catch(() => undefined);
    }
  } finally {
    jest.resetModules();
    delete (globalThis as Record<string, unknown>).prisma;
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
}

function pendingNamesFrom(output: string): string[] {
  return [...output.matchAll(/pending migration not applied: ([0-9a-z_]+)/g)].map((match) => match[1]);
}

describe("S072 schema drift and readiness gate on disposable PostgreSQL", () => {
  beforeAll(() => {
    adminUrl();
    expect(prefixMigrations.length).toBeGreaterThan(0);
    expect(prefixMigrations[prefixMigrations.length - 1]).toBe(CUTOFF_MIGRATION);
    expect(pendingMigrations.length).toBe(manifest.migrations.length - prefixMigrations.length);
    psql("postgres", `DROP DATABASE IF EXISTS ${SUBSET_DB}; CREATE DATABASE ${SUBSET_DB};`);
    // Prisma creates this table itself on `migrate deploy`; the rehearsal
    // applies migration SQL directly, so it creates the table first with
    // the same columns Prisma uses.
    psql(
      SUBSET_DB,
      `CREATE TABLE public._prisma_migrations (
         id character varying(36) NOT NULL PRIMARY KEY,
         checksum character varying(64) NOT NULL,
         finished_at timestamp with time zone,
         migration_name character varying(255) NOT NULL,
         logs text,
         rolled_back_at timestamp with time zone,
         started_at timestamp with time zone NOT NULL DEFAULT now(),
         applied_steps_count integer NOT NULL DEFAULT 0
       );`,
    );
    for (const name of prefixMigrations) {
      const file = path.resolve(__dirname, `../prisma/migrations/${name}/migration.sql`);
      psqlFile(SUBSET_DB, file);
      const checksum = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      psql(
        SUBSET_DB,
        `INSERT INTO public._prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
         VALUES (gen_random_uuid(), '${checksum}', now(), '${name}', '', NULL, now(), 1);`,
      );
    }
  }, 180_000);

  afterAll(() => {
    psql("postgres", `DROP DATABASE IF EXISTS ${SUBSET_DB};`);
  });

  it("reports not_ready with the missing contract columns on a subset database", async () => {
    const payload = await readinessAgainst(`${psqlUrl(SUBSET_DB)}?schema=public`);
    expect(payload.status).toBe("not_ready");
    expect(payload.checks.database.status).toBe("ok");
    expect(payload.checks.schema.status).toBe("error");
    expect(payload.checks.schema.checkedColumns).toBe(56);
    expect(payload.checks.schema.missingColumns).toEqual(EXPECTED_MISSING_COLUMNS);
  }, 60_000);

  it("lists every pending migration by name and allows pre-deploy mode on the subset", () => {
    const strict = ledgerCli(SUBSET_DB);
    expect(strict.status).toBe(1);
    expect(pendingNamesFrom(strict.output)).toEqual(pendingMigrations);
    expect(strict.output).toContain(`expected=${manifest.migrations.length} applied=${prefixMigrations.length}`);

    const preDeploy = ledgerCli(SUBSET_DB, "pre-deploy");
    expect(preDeploy.status).toBe(0);
    for (const name of pendingMigrations) expect(preDeploy.output).toContain(name);
  });

  it("does not fail on a historical rolled-back row with a later applied row", () => {
    psql(
      SUBSET_DB,
      `INSERT INTO public._prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
       VALUES (gen_random_uuid(), '0000000000000000000000000000000000000000000000000000000000000000', now(), '${prefixMigrations[0]}', '', now(), now(), 1);`,
    );
    const strict = ledgerCli(SUBSET_DB);
    expect(strict.status).toBe(1);
    expect(pendingNamesFrom(strict.output)).toEqual(pendingMigrations);
    expect(strict.output).not.toContain(`pending migration not applied: ${prefixMigrations[0]}`);
    expect(strict.output).toContain(`Recovered rolled-back migrations (historical row + later applied row, not failures): ${prefixMigrations[0]}`);
  });

  it("fails closed on applied-untracked and unfinished ledger rows", () => {
    psql(
      SUBSET_DB,
      `INSERT INTO public._prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
       VALUES (gen_random_uuid(), '1111111111111111111111111111111111111111111111111111111111111111', now(), '20261201000000_not_tracked', '', NULL, now(), 1),
              (gen_random_uuid(), '2222222222222222222222222222222222222222222222222222222222222222', NULL, '20261202000000_unfinished', '', NULL, now(), 1);`,
    );
    const strict = ledgerCli(SUBSET_DB);
    expect(strict.status).toBe(1);
    expect(strict.output).toContain("applied migration is not tracked: 20261201000000_not_tracked");
    expect(strict.output).toContain("unfinished migration: 20261202000000_unfinished");
    expect(pendingNamesFrom(strict.output)).toEqual(pendingMigrations);
    // Pre-deploy mode still fails: only pending is allowed there.
    expect(ledgerCli(SUBSET_DB, "pre-deploy").status).toBe(1);
  });

  it("reports ready on the fully applied database through the runtime role", async () => {
    const payload = await readinessAgainst(appUrl());
    expect(payload.status).toBe("ready");
    expect(payload.checks.database.status).toBe("ok");
    expect(payload.checks.schema).toEqual({ status: "ok", checkedColumns: 56 });
    const strict = ledgerCli("tradeos_test");
    expect(strict.status).toBe(0);
    expect(strict.output).toContain("Migration ledger matches the repository manifest.");
  }, 60_000);
});
