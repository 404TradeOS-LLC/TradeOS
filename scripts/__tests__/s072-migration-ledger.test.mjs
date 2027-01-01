import test from "node:test";
import assert from "node:assert/strict";
import { compareMigrationLedger, formatComparison, readLedgerRows } from "../compare-migration-ledger.mjs";

const manifest = ["20260101000000_alpha", "20260102000000_beta", "20260103000000_gamma"];
const applied = (name) => ({ name, finished: true, rolledBack: false });
const rolledBack = (name) => ({ name, finished: true, rolledBack: true });
const unfinished = (name) => ({ name, finished: false, rolledBack: false });

test("S072 ledger comparison accepts a fully applied manifest", () => {
  const result = compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: manifest.map(applied) });
  assert.equal(result.ok, true);
  assert.equal(result.expected, 3);
  assert.equal(result.applied, 3);
  assert.deepEqual(result.pending, []);
  assert.deepEqual(result.appliedUntracked, []);
  assert.deepEqual(result.unfinished, []);
  assert.deepEqual(result.errors, []);
});

test("S072 ledger comparison fails closed on a pending migration", () => {
  const result = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [applied("20260101000000_alpha"), applied("20260102000000_beta")],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.pending, ["20260103000000_gamma"]);
  assert.ok(result.errors.some((error) => error.includes("pending migration not applied: 20260103000000_gamma")));
});

test("S072 ledger comparison fails closed on an applied-untracked migration", () => {
  const result = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [...manifest.map(applied), applied("20260104000000_surprise")],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.appliedUntracked, ["20260104000000_surprise"]);
  // A count-only check would miss this: applied (4) vs expected (3) hides
  // nothing here, but the equal-count swap below proves the name set matters.
  const swapped = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [applied("20260101000000_alpha"), applied("20260102000000_beta"), applied("20260104000000_surprise")],
  });
  assert.equal(swapped.ok, false);
  assert.deepEqual(swapped.pending, ["20260103000000_gamma"]);
  assert.deepEqual(swapped.appliedUntracked, ["20260104000000_surprise"]);
});

test("S072 ledger comparison fails closed on an unfinished migration", () => {
  const result = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [applied("20260101000000_alpha"), applied("20260102000000_beta"), unfinished("20260103000000_gamma")],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.unfinished, ["20260103000000_gamma"]);
  assert.deepEqual(result.pending, ["20260103000000_gamma"]);
  // An unfinished row for an untracked name fails too.
  const untrackedUnfinished = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [...manifest.map(applied), unfinished("20260104000000_surprise")],
  });
  assert.equal(untrackedUnfinished.ok, false);
  assert.deepEqual(untrackedUnfinished.unfinished, ["20260104000000_surprise"]);
  assert.deepEqual(untrackedUnfinished.pending, []);
});

test("S072 ledger comparison fails closed on a duplicate applied row", () => {
  const result = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [...manifest.map(applied), applied("20260101000000_alpha")],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.duplicateApplied, ["20260101000000_alpha"]);
});

test("S072 ledger comparison accepts a historical rolled-back row with a later applied row", () => {
  const result = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [...manifest.map(applied), rolledBack("20260102000000_beta")],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.rolledBackRecovered, ["20260102000000_beta"]);
  assert.deepEqual(result.pending, []);
});

test("S072 ledger comparison fails a migration whose only row is rolled back", () => {
  const result = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [applied("20260101000000_alpha"), rolledBack("20260102000000_beta"), applied("20260103000000_gamma")],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.pending, ["20260102000000_beta"]);
  assert.deepEqual(result.rolledBackRecovered, []);
});

test("S072 pre-deploy mode allows pending but still fails untracked, unfinished, and duplicate rows", () => {
  const pendingOnly = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [applied("20260101000000_alpha")],
    mode: "pre-deploy",
  });
  assert.equal(pendingOnly.ok, true);
  assert.deepEqual(pendingOnly.pending, ["20260102000000_beta", "20260103000000_gamma"]);

  for (const rows of [
    [...manifest.map(applied), applied("20260104000000_surprise")],
    [...manifest.map(applied), unfinished("20260104000000_surprise")],
    [...manifest.map(applied), applied("20260101000000_alpha")],
  ]) {
    assert.equal(compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: rows, mode: "pre-deploy" }).ok, false);
  }
  assert.throws(() => compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: [], mode: "bogus" }));
});

test("S072 ledger diagnostics carry migration names and counts only — never the connection URL or password", () => {
  const secretUrl =
    "postgresql://postgres:SUPER_SECRET_PASSWORD@db.aaaaaaaaaaaaaaaaaaaa.supabase.co:5432/postgres?schema=public";
  const result = compareMigrationLedger({
    manifestMigrations: manifest,
    ledgerRows: [applied("20260101000000_alpha")],
  });
  const output = formatComparison(result);
  assert.ok(output.includes("20260103000000_gamma"));
  assert.ok(!output.includes("SUPER_SECRET_PASSWORD"));
  assert.ok(!output.includes("db.example.invalid"));
  assert.ok(!output.includes(secretUrl));

  // Only the Prisma `schema` query key is stripped before execution;
  // on a Supabase-managed host `sslmode` is forced to `require` and
  // PGSSLMODE=require is set, so the admin read never downgrades to
  // libpq's `prefer` default. A psql failure never echoes the URL.
  let seenArgs = null;
  const fakeRun = (...args) => {
    seenArgs = args;
    return { status: 0, stdout: "20260101000000_alpha\tt\tf\n", stderr: "" };
  };
  const rows = readLedgerRows({ adminUrl: secretUrl, run: fakeRun });
  assert.deepEqual(rows, [{ name: "20260101000000_alpha", finished: true, rolledBack: false, checksum: null }]);
  // psql authenticates from the URL, so the URL it receives still carries
  // the credential (the same as the existing workflow psql steps) — the
  // guarantee is that the URL is never printed or logged and TLS is
  // forced, not that psql receives no credential at all.
  assert.equal(
    seenArgs[1][0],
    "postgresql://postgres:SUPER_SECRET_PASSWORD@db.aaaaaaaaaaaaaaaaaaaa.supabase.co:5432/postgres?sslmode=require",
  );
  assert.ok(!seenArgs[1][0].includes("schema=public"));
  assert.equal(seenArgs[2].env.PGSSLMODE, "require");
  assert.throws(
    () => readLedgerRows({ adminUrl: secretUrl, run: () => ({ status: 1, stdout: "", stderr: secretUrl }) }),
    (error) => !error.message.includes("SUPER_SECRET_PASSWORD"),
  );
  assert.throws(() => readLedgerRows({ adminUrl: "" }), /DATABASE_ADMIN_URL is unavailable/);
  assert.throws(
    () => compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: [{ name: "x" }] }),
    /boolean finished\/rolledBack/,
  );
});

test("S072 ledger read forces TLS on Supabase hosts and treats a missing ledger as no applied migrations", () => {
  const capture = (result) => {
    let seen = null;
    const run = (...args) => {
      seen = args;
      return result;
    };
    return { run, seen: () => seen };
  };

  const supabaseUrl = "postgresql://postgres:pw@db.aaaaaaaaaaaaaaaaaaaa.supabase.co:5432/postgres";

  // No query string at all on a Supabase host: sslmode=require is added.
  const noQuery = capture({ status: 0, stdout: "", stderr: "" });
  assert.deepEqual(readLedgerRows({ adminUrl: supabaseUrl, run: noQuery.run }), []);
  assert.ok(noQuery.seen()[1][0].endsWith("/postgres?sslmode=require"));
  assert.equal(noQuery.seen()[2].env.PGSSLMODE, "require");

  // sslmode=prefer is upgraded, never passed through, on a Supabase host.
  const prefer = capture({ status: 0, stdout: "", stderr: "" });
  readLedgerRows({ adminUrl: `${supabaseUrl}?sslmode=prefer&schema=public`, run: prefer.run });
  assert.ok(prefer.seen()[1][0].includes("sslmode=require"));
  assert.ok(!prefer.seen()[1][0].includes("sslmode=prefer"));
  assert.ok(!prefer.seen()[1][0].includes("schema=public"));

  // A disposable/local target without SSL is left alone: no sslmode is
  // forced and PGSSLMODE is not set, so the rehearsal database
  // (postgres:16-alpine, SSL off) stays reachable. Forcing `require`
  // there broke CI while passing locally only because the local
  // install had SSL on.
  const local = capture({ status: 0, stdout: "", stderr: "" });
  assert.deepEqual(
    readLedgerRows({
      adminUrl: "postgresql://postgres:pw@127.0.0.1:55432/tradeos_test?schema=public",
      run: local.run,
    }),
    [],
  );
  assert.equal(local.seen()[1][0], "postgresql://postgres:pw@127.0.0.1:55432/tradeos_test");
  assert.equal(local.seen()[2].env, undefined);

  // A target with no ledger relation has no applied migrations: the
  // deploy step creates the ledger. Strict mode still fails closed
  // (every tracked migration pending); pre-deploy mode proceeds.
  const missing = capture({
    status: 1,
    stdout: "",
    stderr: 'psql: error: relation "public._prisma_migrations" does not exist\n',
  });
  assert.deepEqual(
    readLedgerRows({ adminUrl: "postgresql://postgres:pw@db.example.invalid:5432/postgres", run: missing.run }),
    [],
  );
  const strictEmpty = compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: [] });
  assert.equal(strictEmpty.ok, false);
  assert.deepEqual(strictEmpty.pending, manifest);
  const preDeployEmpty = compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: [], mode: "pre-deploy" });
  assert.equal(preDeployEmpty.ok, true);
  assert.deepEqual(preDeployEmpty.pending, manifest);

  // Any other psql failure still throws, without echoing the URL.
  const secretUrl = "postgresql://postgres:SUPER_SECRET_PASSWORD@db.aaaaaaaaaaaaaaaaaaaa.supabase.co:5432/postgres";
  assert.throws(
    () =>
      readLedgerRows({
        adminUrl: secretUrl,
        run: () => ({ status: 1, stdout: "", stderr: "FATAL:  password authentication failed\n" }),
      }),
    (error) => error.message.includes("Ledger read failed") && !error.message.includes("SUPER_SECRET_PASSWORD"),
  );
  assert.throws(
    () => readLedgerRows({ adminUrl: "not a url", run: capture({ status: 0, stdout: "", stderr: "" }).run }),
    /not a valid PostgreSQL URL/,
  );
});

test("checksum gate: matching applied checksums pass, drifted or missing fail closed", () => {
  const sums = Object.fromEntries(manifest.map((name, i) => [name, String(i).repeat(64)]));
  const withSums = manifest.map((name) => ({ ...applied(name), checksum: sums[name] }));
  assert.equal(compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: withSums, candidateChecksums: sums }).ok, true);
  const drifted = withSums.map((row, i) => (i === 1 ? { ...row, checksum: "f".repeat(64) } : row));
  const drift = compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: drifted, candidateChecksums: sums });
  assert.equal(drift.ok, false);
  assert.deepEqual(drift.checksumMismatches, ["20260102000000_beta"]);
  // Missing ledger checksum evidence fails closed when candidates supplied.
  const missing = compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: manifest.map(applied), candidateChecksums: sums });
  assert.equal(missing.ok, false);
  assert.equal(missing.checksumMismatches.length, 3);
  // Rolled-back historical rows do not trip the checksum gate.
  const recovered = [...withSums, { ...rolledBack("20260102000000_beta"), checksum: "f".repeat(64) }];
  assert.equal(compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: recovered, candidateChecksums: sums }).ok, true);
  // Pre-deploy mode still fails on checksum drift of already-applied rows.
  assert.equal(compareMigrationLedger({ manifestMigrations: manifest, ledgerRows: drifted, mode: "pre-deploy", candidateChecksums: sums }).ok, false);
});
