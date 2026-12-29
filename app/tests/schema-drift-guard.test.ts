/**
 * Audit finding 17: schema-drift guard. 14 migration tables have no Prisma
 * model and partial unique indexes (incl. the one-active-payment-attempt
 * guarantee) are unrepresentable in the schema, so `prisma migrate diff`
 * proposes destructive drops. The guard freezes that drift in
 * prisma/schema-drift-baseline.json and fails on any new drop/drift.
 */
// @ts-expect-error plain .cjs guard script, no type declarations
import { checkDiff, checkStatic, parseDiffDrops } from "../scripts/schema-drift-guard.cjs";
import baseline from "../prisma/schema-drift-baseline.json";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const prismaDir = join(__dirname, "..", "prisma");

function loadMigrationSql(): string[] {
  const dir = join(prismaDir, "migrations");
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(dir, entry.name, "migration.sql"))
    .sort()
    .map((path) => readFileSync(path, "utf8"));
}

describe("schema drift guard (audit finding 17)", () => {
  it("baseline names the 14 unmodelled tables and the one-active-payment index", () => {
    expect(baseline.unmodelledTables).toHaveLength(14);
    expect(baseline.unmodelledTables).toContain("email_outbox");
    expect(baseline.partialUniqueIndexes).toContain(
      "uq_portal_payment_attempts_one_active_per_invoice"
    );
  });

  it("static drift in the real migrations/schema matches the baseline exactly", () => {
    const problems = checkStatic({
      migrationSql: loadMigrationSql(),
      schemaText: readFileSync(join(prismaDir, "schema.prisma"), "utf8"),
      baseline,
    });
    expect(problems).toEqual([]);
  });

  it("fails when a new unmodelled table appears", () => {
    const problems = checkStatic({
      migrationSql: [...loadMigrationSql(), "create table public.brand_new_table (id uuid);"],
      schemaText: readFileSync(join(prismaDir, "schema.prisma"), "utf8"),
      baseline,
    });
    expect(problems).toEqual([
      "unmodelledTables: new drift not in baseline: brand_new_table",
    ]);
  });

  it("fails when a partial unique index is dropped from migrations", () => {
    const problems = checkStatic({
      migrationSql: [
        ...loadMigrationSql(),
        "drop index if exists uq_portal_payment_attempts_one_active_per_invoice;",
      ],
      schemaText: readFileSync(join(prismaDir, "schema.prisma"), "utf8"),
      baseline,
    });
    expect(problems.some((p: string) => p.includes("uq_portal_payment_attempts"))).toBe(true);
  });

  it("parses destructive drops from migrate-diff SQL, ignoring FK churn", () => {
    const drops = parseDiffDrops(
      [
        'DROP TABLE "email_outbox";',
        'DROP INDEX "uq_portal_payment_attempts_one_active_per_invoice";',
        'ALTER TABLE "knowledge_document_passage" DROP COLUMN "search_vector";',
        'ALTER TABLE "customers" DROP CONSTRAINT "customers_org_id_fkey";',
      ].join("\n")
    );
    expect([...drops.tables]).toEqual(["email_outbox"]);
    expect([...drops.indexes]).toEqual(["uq_portal_payment_attempts_one_active_per_invoice"]);
    expect([...drops.columns]).toEqual(["knowledge_document_passage.search_vector"]);
  });

  it("diff check passes on exactly the baselined drops and fails on any new drop", () => {
    const baselinedSql = [
      ...baseline.knownDiffDrops.tables.map((t) => `DROP TABLE "${t}";`),
      ...baseline.knownDiffDrops.indexes.map((i) => `DROP INDEX "${i}";`),
      ...baseline.knownDiffDrops.columns.map((c) => {
        const [table, column] = c.split(".");
        return `ALTER TABLE "${table}" DROP COLUMN "${column}";`;
      }),
    ].join("\n");
    expect(checkDiff({ diffSql: baselinedSql, baseline })).toEqual([]);

    const withNewDrop = `${baselinedSql}\nDROP TABLE "customers";\nDROP INDEX "uq_portal_payment_attempts_one_active_per_invoice";`;
    const problems = checkDiff({ diffSql: withNewDrop, baseline });
    expect(problems).toContain("diff DROP TABLE: new drift not in baseline: customers");
    expect(problems).toContain(
      "diff DROP INDEX: new drift not in baseline: uq_portal_payment_attempts_one_active_per_invoice"
    );
  });
});

describe("schema drift guard multi-action ALTER TABLE (#1728)", () => {
  it("parses comma-separated column drops in one statement", () => {
    const drops = parseDiffDrops(
      'ALTER TABLE "customers" DROP COLUMN "email", DROP COLUMN "phone";'
    );
    expect([...drops.columns].sort()).toEqual(["customers.email", "customers.phone"]);
  });

  it("parses drops combined with other alterations, ignoring FK churn", () => {
    const drops = parseDiffDrops(
      [
        'ALTER TABLE "customers" ADD COLUMN "nickname" text, DROP COLUMN "email", DROP CONSTRAINT "customers_org_id_fkey";',
        'ALTER TABLE "invoices" DROP COLUMN IF EXISTS "legacy_total", ALTER COLUMN "amount" TYPE numeric(12,2);',
        'ALTER TABLE ONLY "public"."jobs" DROP COLUMN "old_status";',
      ].join("\n")
    );
    expect([...drops.columns].sort()).toEqual([
      "customers.email",
      "invoices.legacy_total",
      "jobs.old_status",
    ]);
  });

  it("checkDiff fails when a multi-action statement adds a destructive drop", () => {
    const baselinedSql = [
      ...baseline.knownDiffDrops.tables.map((t) => `DROP TABLE "${t}";`),
      ...baseline.knownDiffDrops.indexes.map((i) => `DROP INDEX "${i}";`),
      ...baseline.knownDiffDrops.columns.map((c) => {
        const [table, column] = c.split(".");
        return `ALTER TABLE "${table}" DROP COLUMN "${column}";`;
      }),
      'ALTER TABLE "customers" DROP COLUMN "email", DROP COLUMN "phone";',
    ].join("\n");
    const problems = checkDiff({ diffSql: baselinedSql, baseline });
    expect(problems).toContain("diff DROP COLUMN: new drift not in baseline: customers.email");
    expect(problems).toContain("diff DROP COLUMN: new drift not in baseline: customers.phone");
  });
});
