import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { validateReaderUrl, validateWriterUrl } from "../modules/supplier-integration/abcStoredCatalog";

/**
 * Live RLS verification for the ABC stored-catalog read service (design
 * docs/architecture/ABC_CATALOG_LAYERBASE_DESIGN.md §3).
 *
 * Runs against the ACTUAL Layerbase staging catalog connection path with
 * synthetic data only — never the real catalog rows. Mocked Prisma tests
 * do not count for this file.
 *
 * Requires both role URLs in the environment:
 *   ABC_CATALOG_READ_DATABASE_URL   (reader login, direct endpoint, sslmode=verify-full)
 *   ABC_CATALOG_WRITE_DATABASE_URL  (writer login, direct endpoint, sslmode=verify-full)
 * Without either, the suite skips: CI has no Layerbase credentials and
 * must not fail on their absence. An operator run exports both URLs and
 * runs: npx jest --config jest.integration.config.js --runInBand tests/abc-stored-catalog-rls.integration.ts
 * Never commit the URLs; the test asserts on counts and booleans only.
 *
 * The one synthetic write uses item_number `TEST-RLS-<uuid>` and is
 * soft-deactivated (is_displayable = false) at the end of its test.
 * Catalog rows are never hard-deleted by design (no DELETE grant exists).
 * TRUNCATE is never executed against the catalog; the suite checks the
 * effective TRUNCATE privilege instead (see expectNoTruncatePrivilege).
 */

const READ_URL = process.env.ABC_CATALOG_READ_DATABASE_URL;
const WRITE_URL = process.env.ABC_CATALOG_WRITE_DATABASE_URL;

const live = READ_URL && WRITE_URL ? describe : describe.skip;

const CATALOG_TABLES = ["abc_catalog_items", "abc_catalog_hierarchy", "abc_catalog_sync_runs", "abc_catalog_sync_state"] as const;

function poolFor(url: string): Pool {
  return new Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 10_000,
    allowExitOnIdle: true,
    ssl: { rejectUnauthorized: true },
  });
}

type QueryTarget = Pick<Pool, "query"> | Pick<PoolClient, "query">;

/**
 * Asserts a query fails with one of the expected SQLSTATE codes. A
 * connection failure or an unrelated error (no code, or a different code)
 * fails the test instead of passing as a permission denial.
 */
async function expectQueryFails(
  target: QueryTarget,
  sql: string,
  values?: unknown[],
  expectedCodes: string[] = ["42501"],
): Promise<string> {
  try {
    await target.query(sql, values);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code !== "string" || !expectedCodes.includes(code)) {
      throw new Error(
        `expected query to fail with ${expectedCodes.join(" or ")}: ${sql} ` +
          `(got ${typeof code === "string" ? code : "no code"}: ${error instanceof Error ? error.message : String(error)})`,
      );
    }
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected query to fail: " + sql);
}

/**
 * Asserts a role holds no TRUNCATE privilege on a table — without
 * executing TRUNCATE against the catalog. Running the statement would
 * clear real catalog rows if either role held the privilege.
 */
async function expectNoTruncatePrivilege(target: QueryTarget, role: string, table: string): Promise<void> {
  const result = await target.query<{ has_privilege: boolean }>(
    "SELECT has_table_privilege($1, $2, $3) AS has_privilege",
    [role, "public." + table, "TRUNCATE"],
  );
  expect(result.rows[0]?.has_privilege).toBe(false);
}

live("ABC stored catalog live RLS (Layerbase staging)", () => {
  let reader: Pool;
  let writer: Pool;
  const syntheticItem = "TEST-RLS-" + randomUUID();

  beforeAll(async () => {
    const readerValidation = validateReaderUrl(READ_URL);
    expect(readerValidation.ok).toBe(true);
    const writerValidation = validateWriterUrl(WRITE_URL);
    expect(writerValidation.ok).toBe(true);
    reader = poolFor(READ_URL as string);
    writer = poolFor(WRITE_URL as string);
    const readerUser = await reader.query<{ current_user: string }>("SELECT current_user");
    expect(readerUser.rows[0]?.current_user).toBe("tradeos_abc_catalog_reader");
    const writerUser = await writer.query<{ current_user: string }>("SELECT current_user");
    expect(writerUser.rows[0]?.current_user).toBe("tradeos_abc_catalog_writer");
  });

  afterAll(async () => {
    await reader?.end().catch(() => undefined);
    await writer?.end().catch(() => undefined);
  });

  it("has forced RLS on all four tables, with no BYPASSRLS and no role inheritance", async () => {
    const rls = await reader.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class " +
        "WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1)",
      [CATALOG_TABLES],
    );
    expect(rls.rows).toHaveLength(4);
    for (const row of rls.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
    const roles = await reader.query<{ rolname: string; rolbypassrls: boolean }>(
      "SELECT rolname, rolbypassrls FROM pg_roles WHERE rolname IN ('tradeos_abc_catalog_reader', 'tradeos_abc_catalog_writer', 'tradeos_abc_catalog_owner')",
    );
    expect(roles.rows).toHaveLength(3);
    for (const row of roles.rows) expect(row.rolbypassrls).toBe(false);
    const memberships = await reader.query(
      "SELECT 1 FROM pg_auth_members m JOIN pg_roles p ON p.oid IN (m.member, m.roleid) " +
        "WHERE p.rolname IN ('tradeos_abc_catalog_reader', 'tradeos_abc_catalog_writer', 'tradeos_abc_catalog_owner')",
    );
    expect(memberships.rows).toHaveLength(0);
  });

  it("grants the reader SELECT only and the writer SELECT/INSERT/UPDATE only — no DELETE anywhere", async () => {
    // information_schema.role_table_grants only shows grants where the
    // grantor or grantee is an enabled role in the querying session, so
    // it cannot see the writer's grants from the reader session (and it
    // would hide a writer DELETE grant too). has_table_privilege
    // evaluates each role's privileges directly.
    const privileges = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;
    const byRole = new Map<string, Set<string>>();
    for (const table of CATALOG_TABLES) {
      for (const role of ["tradeos_abc_catalog_reader", "tradeos_abc_catalog_writer"] as const) {
        const held = new Set<string>();
        for (const privilege of privileges) {
          const result = await reader.query<{ has_privilege: boolean }>(
            "SELECT has_table_privilege($1, $2, $3) AS has_privilege",
            [role, "public." + table, privilege],
          );
          if (result.rows[0]?.has_privilege) held.add(privilege);
        }
        byRole.set(role + "/" + table, held);
      }
    }
    for (const table of CATALOG_TABLES) {
      expect([...(byRole.get("tradeos_abc_catalog_reader/" + table) ?? [])].sort()).toEqual(["SELECT"]);
      expect([...(byRole.get("tradeos_abc_catalog_writer/" + table) ?? [])].sort()).toEqual(["INSERT", "SELECT", "UPDATE"]);
    }
  });

  it("lets two reader sessions read the same shared catalog", async () => {
    const secondReader = poolFor(READ_URL as string);
    try {
      const first = await reader.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM public.abc_catalog_items");
      const second = await secondReader.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM public.abc_catalog_items");
      expect(Number(first.rows[0]?.count ?? 0)).toBeGreaterThan(0);
      expect(second.rows[0]?.count).toBe(first.rows[0]?.count);
      const firstItem = await reader.query<{ item_number: string }>(
        "SELECT item_number FROM public.abc_catalog_items ORDER BY item_number ASC LIMIT 1",
      );
      const secondItem = await secondReader.query<{ item_number: string }>(
        "SELECT item_number FROM public.abc_catalog_items ORDER BY item_number ASC LIMIT 1",
      );
      expect(secondItem.rows[0]?.item_number).toBe(firstItem.rows[0]?.item_number);
      for (const table of ["abc_catalog_hierarchy", "abc_catalog_sync_runs", "abc_catalog_sync_state"]) {
        const result = await reader.query("SELECT 1 FROM public." + table + " LIMIT 1");
        expect(result.rows.length).toBeLessThanOrEqual(1);
      }
    } finally {
      await secondReader.end().catch(() => undefined);
    }
  });

  it("denies the reader every write — including with the ingestion flag set — and denies role switching", async () => {
    const insertError = await expectQueryFails(
      reader,
      "INSERT INTO public.abc_catalog_items (item_number, content_hash) VALUES ($1, $2)",
      [syntheticItem, "a".repeat(64)],
    );
    expect(insertError).toMatch(/permission denied|insufficient_privilege|42501/i);
    // SET of a custom variable needs no privilege, so the flag CAN be set
    // on the reader session — the INSERT must still fail because the reader
    // has no INSERT policy at all. Use one client so the flag and the
    // INSERT share a session.
    const flagged = await reader.connect();
    try {
      await flagged.query("SET app.abc_catalog_ingestion = 'true'");
      const flaggedInsertError = await expectQueryFails(
        flagged,
        "INSERT INTO public.abc_catalog_items (item_number, content_hash) VALUES ($1, $2)",
        [syntheticItem, "a".repeat(64)],
      );
      expect(flaggedInsertError).toMatch(/permission denied|insufficient_privilege|42501/i);
    } finally {
      flagged.release();
    }
    await expectQueryFails(reader, "UPDATE public.abc_catalog_items SET is_displayable = false WHERE item_number = $1", [syntheticItem]);
    await expectQueryFails(reader, "DELETE FROM public.abc_catalog_items WHERE item_number = $1", [syntheticItem]);
    // Never execute TRUNCATE against the staging catalog: if the reader
    // held the privilege it would clear real rows before the failure was
    // reported. Check the effective privilege instead.
    await expectNoTruncatePrivilege(reader, "tradeos_abc_catalog_reader", "abc_catalog_items");
    await expectQueryFails(reader, "SET ROLE tradeos_abc_catalog_writer");
  });

  it("lets the writer insert and update synthetic data only with the transaction-local flag, then soft-deactivates it", async () => {
    const client = await writer.connect();
    try {
      await client.query("BEGIN");
      try {
        await client.query("SET LOCAL app.abc_catalog_ingestion = 'true'");
        await client.query(
          "INSERT INTO public.abc_catalog_items (item_number, description, content_hash) VALUES ($1, $2, $3)",
          [syntheticItem, "RLS synthetic row", "b".repeat(64)],
        );
        await client.query(
          "UPDATE public.abc_catalog_items SET description = $1 WHERE item_number = $2",
          ["RLS synthetic row updated", syntheticItem],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
      // poolFor sets max: 1 and this test still holds that client, so
      // verify the committed write with the checked-out client — a
      // pool query here would wait for the client this test releases
      // only after the query settles.
      const inserted = await client.query<{ description: string }>(
        "SELECT description FROM public.abc_catalog_items WHERE item_number = $1",
        [syntheticItem],
      );
      expect(inserted.rows[0]?.description).toBe("RLS synthetic row updated");
    } finally {
      client.release();
    }

    // Cleanup is a soft-deactivate under the flag; the row stays (no DELETE exists by design).
    const cleanup = await writer.connect();
    try {
      await cleanup.query("BEGIN");
      try {
        await cleanup.query("SET LOCAL app.abc_catalog_ingestion = 'true'");
        await cleanup.query("UPDATE public.abc_catalog_items SET is_displayable = false WHERE item_number = $1", [syntheticItem]);
        await cleanup.query("COMMIT");
      } catch (error) {
        await cleanup.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    } finally {
      cleanup.release();
    }
    const deactivated = await writer.query<{ is_displayable: boolean }>(
      "SELECT is_displayable FROM public.abc_catalog_items WHERE item_number = $1",
      [syntheticItem],
    );
    expect(deactivated.rows[0]?.is_displayable).toBe(false);
  });

  it("denies the writer writes without the flag, after transaction reset, and denies DELETE (no TRUNCATE privilege)", async () => {
    const noFlagError = await expectQueryFails(
      writer,
      "INSERT INTO public.abc_catalog_items (item_number, content_hash) VALUES ($1, $2)",
      ["TEST-RLS-" + randomUUID(), "c".repeat(64)],
    );
    expect(noFlagError).toMatch(/permission denied|insufficient_privilege|42501|new row violates row-level security/i);

    // The flag is transaction-local: set it in one transaction, commit,
    // then write in a new transaction without it.
    const client = await writer.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL app.abc_catalog_ingestion = 'true'");
      await client.query("SELECT 1");
      await client.query("COMMIT");
      const afterResetError = await expectQueryFails(
        client,
        "INSERT INTO public.abc_catalog_items (item_number, content_hash) VALUES ($1, $2)",
        ["TEST-RLS-" + randomUUID(), "d".repeat(64)],
      );
      expect(afterResetError).toMatch(/permission denied|insufficient_privilege|42501|new row violates row-level security/i);
    } finally {
      client.release();
    }

    const deleteError = await expectQueryFails(writer, "DELETE FROM public.abc_catalog_items WHERE item_number = $1", [syntheticItem]);
    expect(deleteError).toMatch(/permission denied|insufficient_privilege|42501/i);
    await expectNoTruncatePrivilege(writer, "tradeos_abc_catalog_writer", "abc_catalog_items");
    await expectQueryFails(writer, "SET ROLE tradeos_abc_catalog_reader");
  });
});
