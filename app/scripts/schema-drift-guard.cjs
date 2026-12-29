#!/usr/bin/env node
/**
 * Schema-drift guard (audit finding 17).
 *
 * 14 tables created by migrations have no Prisma model, and 14 partial
 * unique indexes (including `uq_portal_payment_attempts_one_active_per_invoice`,
 * the one-active-payment-attempt guarantee) cannot be represented in the
 * Prisma schema at all. A `prisma migrate diff` from a migrated database
 * to the schema therefore proposes DROP TABLE / DROP INDEX / DROP COLUMN
 * statements; applying such a generated migration would silently delete
 * live tables (email outbox, team time, billing, ...) and uniqueness
 * guarantees.
 *
 * This guard makes that drift explicit and frozen:
 *
 *   node scripts/schema-drift-guard.cjs
 *     Static check (no database): recomputes unmodelled tables and
 *     partial unique indexes from prisma/migrations + prisma/schema.prisma
 *     and fails if they differ from prisma/schema-drift-baseline.json in
 *     either direction (new drift, or a stale baseline after modelling).
 *
 *   node scripts/schema-drift-guard.cjs --diff-sql <file|->
 *     Diff check: parses `prisma migrate diff --script` output and fails
 *     if it proposes dropping any table/index/column beyond the baseline's
 *     knownDiffDrops, or if a baselined drop no longer appears (baseline
 *     must shrink in the same PR that models the object). Foreign-key
 *     constraint drops are ignored: the current diff drops/re-adds ~300
 *     FKs purely from constraint-naming churn, which is not destructive.
 *
 * CI (migration-safety.yml) runs both: static, then migrate deploy into a
 * throwaway PostgreSQL 16, migrate diff, and the diff check.
 */
const { readFileSync, readdirSync, existsSync } = require("node:fs");
const { join } = require("node:path");

const appRoot = join(__dirname, "..");
const prismaDir = join(appRoot, "prisma");

function parseMigrationTables(sqlTexts) {
  const tables = new Set();
  for (const sql of sqlTexts) {
    for (const match of sql.matchAll(
      /create table (?:if not exists )?((?:\w+\.)?"?[\w]+"?)/gi
    )) {
      tables.add(match[1].replaceAll('"', "").split(".").at(-1));
    }
    for (const match of sql.matchAll(/drop table (?:if exists )?((?:\w+\.)?"?[\w]+"?)/gi)) {
      tables.delete(match[1].replaceAll('"', "").split(".").at(-1));
    }
  }
  return tables;
}

function parsePartialUniqueIndexes(sqlTexts) {
  const indexes = new Set();
  for (const sql of sqlTexts) {
    for (const match of sql.matchAll(
      /create unique index (?:if not exists )?(\w+)\s+on\s+[\w."]+\s*\([^)]*\)\s*where\s+[^;]+;/gi
    )) {
      indexes.add(match[1]);
    }
    for (const match of sql.matchAll(/drop index (?:if exists )?(\w+)/gi)) {
      indexes.delete(match[1]);
    }
  }
  return indexes;
}

function parseSchemaTables(schemaText) {
  const tables = new Set();
  for (const match of schemaText.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const mapped = match[2].match(/@@map\("([^"]+)"\)/);
    tables.add(mapped ? mapped[1] : match[1]);
  }
  return tables;
}

function parseDiffDrops(sql) {
  const tables = new Set();
  const indexes = new Set();
  const columns = new Set();
  // DROP TABLE / DROP INDEX may list several objects in one statement.
  for (const match of sql.matchAll(/DROP TABLE (?:IF EXISTS )?([^;]+);/gi)) {
    for (const name of match[1].matchAll(/"([^"]+)"/g)) tables.add(name[1]);
  }
  for (const match of sql.matchAll(/DROP INDEX (?:IF EXISTS )?([^;]+);/gi)) {
    for (const name of match[1].matchAll(/"([^"]+)"/g)) indexes.add(name[1]);
  }
  // ALTER TABLE may carry several comma-separated actions in one
  // statement (#1728): `ALTER TABLE "customers" DROP COLUMN "email",
  // DROP COLUMN "phone";` or drops combined with other alterations.
  // Parse every action of every ALTER TABLE statement, not just a
  // lone DROP COLUMN immediately before the semicolon. DROP CONSTRAINT
  // (FK churn) deliberately does not match DROP COLUMN.
  for (const match of sql.matchAll(
    /ALTER TABLE (?:ONLY )?(?:"[^"]+"\.)?"([^"]+)"\s+([^;]+);/gi
  )) {
    const table = match[1];
    for (const drop of match[2].matchAll(/DROP COLUMN (?:IF EXISTS )?"([^"]+)"/gi)) {
      columns.add(`${table}.${drop[1]}`);
    }
  }
  return { tables, indexes, columns };
}

function compareSet(label, actual, baseline, problems) {
  for (const item of actual) {
    if (!baseline.has(item)) {
      problems.push(`${label}: new drift not in baseline: ${item}`);
    }
  }
  for (const item of baseline) {
    if (!actual.has(item)) {
      problems.push(
        `${label}: baseline entry no longer present (shrink schema-drift-baseline.json in this PR): ${item}`
      );
    }
  }
}

function checkStatic({ migrationSql, schemaText, baseline }) {
  const problems = [];
  const migrationTables = parseMigrationTables(migrationSql);
  const schemaTables = parseSchemaTables(schemaText);
  const unmodelled = new Set([...migrationTables].filter((t) => !schemaTables.has(t)));
  compareSet("unmodelledTables", unmodelled, new Set(baseline.unmodelledTables), problems);
  compareSet(
    "partialUniqueIndexes",
    parsePartialUniqueIndexes(migrationSql),
    new Set(baseline.partialUniqueIndexes),
    problems
  );
  return problems;
}

function checkDiff({ diffSql, baseline }) {
  const problems = [];
  const drops = parseDiffDrops(diffSql);
  compareSet("diff DROP TABLE", drops.tables, new Set(baseline.knownDiffDrops.tables), problems);
  compareSet("diff DROP INDEX", drops.indexes, new Set(baseline.knownDiffDrops.indexes), problems);
  compareSet(
    "diff DROP COLUMN",
    drops.columns,
    new Set(baseline.knownDiffDrops.columns),
    problems
  );
  return problems;
}

function loadBaseline() {
  return JSON.parse(readFileSync(join(prismaDir, "schema-drift-baseline.json"), "utf8"));
}

function loadMigrationSql() {
  const migrationsDir = join(prismaDir, "migrations");
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(migrationsDir, entry.name, "migration.sql"))
    .filter((path) => existsSync(path))
    .sort()
    .map((path) => readFileSync(path, "utf8"));
}

function main(argv) {
  const baseline = loadBaseline();
  const diffFlag = argv.indexOf("--diff-sql");
  let problems;
  if (diffFlag !== -1) {
    const source = argv[diffFlag + 1];
    if (!source) {
      console.error("usage: schema-drift-guard.cjs [--diff-sql <file|->]");
      return 2;
    }
    const diffSql = source === "-" ? readFileSync(0, "utf8") : readFileSync(source, "utf8");
    problems = checkDiff({ diffSql, baseline });
  } else {
    problems = checkStatic({
      migrationSql: loadMigrationSql(),
      schemaText: readFileSync(join(prismaDir, "schema.prisma"), "utf8"),
      baseline,
    });
  }
  if (problems.length > 0) {
    console.error("Schema drift guard FAILED (audit finding 17):");
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(
      "Do not apply a migrate-diff migration that drops unmodelled objects. " +
        "Model the object in prisma/schema.prisma, or update prisma/schema-drift-baseline.json with a reviewed reason."
    );
    return 1;
  }
  console.log("Schema drift guard passed: drift matches prisma/schema-drift-baseline.json.");
  return 0;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  parseMigrationTables,
  parsePartialUniqueIndexes,
  parseSchemaTables,
  parseDiffDrops,
  checkStatic,
  checkDiff,
};
