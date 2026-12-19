/**
 * Policy-matrix Suite A (audit fix-order Step 7, Sweep 5).
 *
 * Enforces app/tests/policy-matrix/matrix.ts against the real migrations
 * in the disposable integration Postgres:
 *   1. completeness guard — every public table's RLS flags and every
 *      policy must be declared, and every declaration must match;
 *   2. behavioral cells — select/insert/update/delete × session plane
 *      for behavioral tables, executed in rolled-back transactions;
 *   3. session-issuance proofs — disabled / no-membership identities are
 *      rejected before any GUC session exists (their matrix column is
 *      therefore anon-equivalent), background identity issuance works for
 *      an active admin membership, and the provisioning plane can create
 *      an org + membership while ordinary sessions cannot.
 *
 * Failure output is a diff table (surface | op | role | expected |
 * actual | policies) plus the actual policy inventory, per the audit
 * design. Suite B (Storage/PostgREST plane) is separate; see
 * policy-matrix/README.md.
 */
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { PrismaClient } from "@prisma/client";
import {
  KNOWN_GAPS,
  POLICY_MATRIX,
  POLICY_MATRIX_OPS,
  POLICY_MATRIX_ROLES,
  type CellOutcome,
  type PolicyMatrixOp,
  type PolicyMatrixRole,
  type TableDeclaration,
} from "./policy-matrix/matrix";
import {
  seedPolicyMatrixFixtures,
  type PolicyMatrixContext,
} from "./policy-matrix/fixtures";
import { runWithBackgroundDatabaseSession } from "../db/requestSession";
import { resolveAuthContext } from "../backend/auth/session";

const appDatabaseUrl = requiredEnvironment("TEST_DATABASE_URL");
const adminDatabaseUrl = requiredEnvironment("TEST_DATABASE_ADMIN_URL");

const appPool = new Pool({ connectionString: appDatabaseUrl, max: 4 });
const adminPool = new Pool({ connectionString: adminDatabaseUrl, max: 2 });
const appPrisma = new PrismaClient({ datasources: { db: { url: appDatabaseUrl } } });

let ctx: PolicyMatrixContext;

beforeAll(async () => {
  ctx = await seedPolicyMatrixFixtures(adminPool);
}, 60_000);

afterAll(async () => {
  try {
    if (ctx) {
      await ctx.cleanup();
      const remaining = await adminPool.query(
        `select count(*)::int as n from organizations where id = any($1)`,
        [[ctx.orgA, ctx.orgB]]
      );
      expect(remaining.rows[0].n).toBe(0);
    }
  } finally {
    // Attempt every close even if cleanup or another close fails, so a
    // teardown failure cannot strand pools and hang the suite; the
    // original failure still propagates.
    await Promise.allSettled([
      appPool.end(),
      adminPool.end(),
      appPrisma.$disconnect(),
    ]);
  }
}, 60_000);

describe("policy matrix completeness guard", () => {
  it("declares every public table, RLS flag, and policy exactly", async () => {
    const actual = await loadActualInventory(adminPool);
    const problems = diffInventory(POLICY_MATRIX, actual);
    if (problems.length > 0) {
      throw new Error(
        [
          "Policy matrix declaration does not match the migrated database.",
          "Update app/tests/policy-matrix/matrix.ts in the same PR as the schema/policy change (security review).",
          "",
          "surface | problem",
          ...problems,
          "",
          "Actual policy inventory:",
          ...actual.policies.map(
            (p) => `${p.tablename} | ${p.cmd} | ${p.permissive} | ${p.policyname} | roles=${p.roles}`
          ),
        ].join("\n")
      );
    }
    expect(actual.tables.length).toBe(POLICY_MATRIX.length);
  });

  it("fails when a matrix entry is removed (guard self-test)", async () => {
    const actual = await loadActualInventory(adminPool);
    const withoutInvoices = POLICY_MATRIX.filter((entry) => entry.table !== "invoices");
    const problems = diffInventory(withoutInvoices, actual);
    expect(problems.some((problem) => problem.startsWith("invoices |"))).toBe(true);

    const withoutPolicy: TableDeclaration[] = POLICY_MATRIX.map((entry) =>
      entry.table === "payments"
        ? { ...entry, policies: entry.policies.slice(1) }
        : entry
    );
    const policyProblems = diffInventory(withoutPolicy, actual);
    expect(policyProblems.some((problem) => problem.startsWith("payments |"))).toBe(true);
  });

  it("keeps behavioral declarations complete and known gaps accounted for", () => {
    const usedGaps = new Set<string>();
    let behavioral = 0;
    let pending = 0;
    let cells = 0;
    for (const entry of POLICY_MATRIX) {
      if (entry.coverage === "pending") {
        pending += 1;
        expect(entry.pendingReason.length).toBeGreaterThan(0);
        continue;
      }
      behavioral += 1;
      expect(ctx.targets[entry.table]).toBeDefined();
      for (const op of POLICY_MATRIX_OPS) {
        for (const role of POLICY_MATRIX_ROLES) {
          const cell = entry.cells[op][role];
          expect(cell).toBeDefined();
          cells += 1;
          if (cell.knownGap) usedGaps.add(cell.knownGap);
        }
      }
    }
    // Every registered gap must be attached to at least one cell, and the
    // behavioral surface must not silently shrink.
    expect([...usedGaps].sort()).toEqual(Object.keys(KNOWN_GAPS).sort());
    expect(behavioral).toBeGreaterThanOrEqual(40);
    expect(cells).toBe(behavioral * POLICY_MATRIX_OPS.length * POLICY_MATRIX_ROLES.length);
    // eslint-disable-next-line no-console
    console.log(
      `policy-matrix: ${behavioral} behavioral tables, ${pending} pending-declared, ${cells} cells, ${usedGaps.size} known gaps`
    );
  });
});

describe("policy matrix behavioral cells", () => {
  for (const entry of POLICY_MATRIX) {
    if (entry.coverage !== "behavioral") continue;
    it(`${entry.table}: select/insert/update/delete × ${POLICY_MATRIX_ROLES.length} session planes`, async () => {
      const failures: string[] = [];
      for (const op of POLICY_MATRIX_OPS) {
        for (const role of POLICY_MATRIX_ROLES) {
          const expected = entry.cells[op][role];
          const actual = await runCell(entry.table, op, role);
          if (actual !== expected.outcome) {
            failures.push(
              `${entry.table} | ${op} | ${role} | ${expected.outcome}` +
                `${expected.knownGap ? ` (KNOWN-GAP ${expected.knownGap})` : ""} | ${actual} | ` +
                entry.policies.map((p) => `${p.cmd}:${p.name}`).join(", ")
            );
          }
        }
      }
      if (failures.length > 0) {
        throw new Error(
          [
            `Policy matrix mismatches for ${entry.table} (${entry.targetNote}).`,
            "If this change is intentional, update matrix.ts in this PR and say so;",
            "if not, the policy change is a regression. Never weaken a cell silently.",
            "",
            "surface | op | role | expected | actual | policies",
            ...failures,
          ].join("\n")
        );
      }
    }, 60_000);
  }
});

describe("session issuance planes behind the matrix columns", () => {
  it("rejects disabled and no-membership identities before any session exists", async () => {
    // resolveAuthContext is the staff session issuer: a disabled member
    // and a user with no membership must both be refused, which is why
    // their DB-layer matrix column is anon-equivalent (no GUCs).
    // Message matters: "does not belong" proves the user was found and
    // rejected at the membership boundary, not merely unknown.
    await expect(
      resolveAuthContext({ sub: ctx.authSubjects.disabled, orgId: ctx.orgA })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining("does not belong"),
    });
    await expect(
      resolveAuthContext({ sub: ctx.authSubjects.noMember, orgId: ctx.orgA })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringContaining("does not belong"),
    });
    // Control: the active owner resolves.
    const owner = await resolveAuthContext({
      sub: ctx.authSubjects.owner,
      orgId: ctx.orgA,
    });
    expect(owner.orgId).toBe(ctx.orgA);
    expect(owner.role).toBe("owner");
  });

  it("issues background sessions only for active memberships", async () => {
    const role = await runWithBackgroundDatabaseSession(
      appPrisma,
      { jobName: "policy-matrix", orgId: ctx.orgA, userId: ctx.users.admin },
      async (auth) => auth.role
    );
    expect(role).toBe("admin");
    await expect(
      runWithBackgroundDatabaseSession(
        appPrisma,
        { jobName: "policy-matrix", orgId: ctx.orgA, userId: ctx.users.disabled },
        async () => "unreachable"
      )
    ).rejects.toThrow(/active organization membership/);
    await expect(
      runWithBackgroundDatabaseSession(
        appPrisma,
        { jobName: "policy-matrix", orgId: ctx.orgA, userId: ctx.users.noMember },
        async () => "unreachable"
      )
    ).rejects.toThrow(/active organization membership/);
  });

  it("allows org creation only on the provisioning plane", async () => {
    const newOrg = randomUUID();
    const provisioned = await inAppTransaction(
      {
        "app.org_id": newOrg,
        "app.user_id": ctx.users.spare,
        "app.provisioning": "true",
      },
      async (client) => {
        const org = await client.query(
          `insert into organizations (id, name) values ($1, 'PM Provisioned')`,
          [newOrg]
        );
        const membership = await client.query(
          `insert into organization_memberships (id, org_id, user_id, role, status)
           values ($1, $2, $3, 'owner', 'active')`,
          [randomUUID(), newOrg, ctx.users.spare]
        );
        return { org: org.rowCount, membership: membership.rowCount };
      }
    );
    expect(provisioned).toEqual({ org: 1, membership: 1 });

    // Without the provisioning flag the same insert is an RLS error
    // (also asserted cell-wise in the organizations insert row).
    await expect(
      inAppTransaction({ "app.org_id": randomUUID() }, async (client) => {
        await client.query(`insert into organizations (id, name) values ($1, 'PM Nope')`, [
          randomUUID(),
        ]);
      })
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("records portal cross-customer evidence for the known gaps", async () => {
    // GAP-PORTAL-ESTIMATES / GAP-PORTAL-PAYMENTS / GAP-PORTAL-BILLING:
    // a portal session for customer A can currently select another
    // customer's estimate and payment, and the org billing row. Asserted
    // as actual behavior with the gap tags in matrix.ts; fixing the
    // policies flips these to 0 and removes the tags.
    const visible = await inAppTransaction(portalGucs(), async (client) => {
      const estimate = await client.query(`select 1 from estimates where id = $1`, [
        ctx.estimateOtherCustomer,
      ]);
      const payment = await client.query(`select 1 from payments where id = $1`, [
        ctx.paymentOtherCustomer,
      ]);
      const billing = await client.query(
        `select 1 from organization_billing where org_id = $1`,
        [ctx.orgA]
      );
      // Control: portal scope DOES restrict projects to the own customer.
      const otherProject = await client.query(
        `select 1 from projects where org_id = $1 and customer_id = $2`,
        [ctx.orgA, ctx.customerA2]
      );
      return {
        estimate: estimate.rowCount,
        payment: payment.rowCount,
        billing: billing.rowCount,
        otherProject: otherProject.rowCount,
      };
    });
    expect(visible).toEqual({ estimate: 1, payment: 1, billing: 1, otherProject: 0 });
  });

  it("records portal athena_events insert evidence", async () => {
    // athena_events insert allows actor_type='user' when actor_id equals
    // app.user_id; a portal session's user_id is the customer id, so a
    // portal session can insert Athena events for the org. Recorded as
    // evidence alongside GAP-PORTAL-ATHENA-MEMORY; the matrix cell uses
    // an owner-actor insert (denied) to keep cell semantics uniform.
    const inserted = await inAppTransaction(portalGucs(), async (client) => {
      const result = await client.query(
        `insert into athena_events (id, org_id, type, version, entity_type, entity_id, actor_type, actor_id, occurred_at, payload_json, correlation_id, idempotency_key)
         values ($1, $2, 'test', '1', 'project', $3, 'user', $4, now(), '{}', $5, $6)`,
        [randomUUID(), ctx.orgA, ctx.projectA, ctx.customerA, `corr-${randomUUID()}`, `idem-${randomUUID()}`]
      );
      return result.rowCount;
    });
    expect(inserted).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Runner internals
// ---------------------------------------------------------------------------

function portalGucs(): Record<string, string> {
  return {
    "app.user_id": ctx.customerA,
    "app.org_id": ctx.orgA,
    "app.role": "portal_customer",
    "app.portal_customer_id": ctx.customerA,
    "app.portal_session_id": ctx.portalSessionId,
    "app.portal_session_hash": ctx.portalSessionHash,
  };
}

function roleGucs(role: PolicyMatrixRole): Record<string, string> {
  const staff = (userId: string, roleName: string) => ({
    "app.user_id": userId,
    "app.org_id": ctx.orgA,
    "app.role": roleName,
  });
  switch (role) {
    case "anon":
    case "disabled":
    case "service":
      return {};
    case "owner":
      return staff(ctx.users.owner, "owner");
    case "admin":
      return staff(ctx.users.admin, "admin");
    case "dispatcher":
      return staff(ctx.users.dispatcher, "dispatcher");
    case "estimator":
      return staff(ctx.users.estimator, "estimator");
    case "technician":
      return staff(ctx.users.technician, "technician");
    case "viewer":
      return staff(ctx.users.viewer, "viewer");
    case "foreign":
      return {
        "app.user_id": ctx.users.foreign,
        "app.org_id": ctx.orgB,
        "app.role": "owner",
      };
    case "portal":
      return portalGucs();
    case "loginLookup":
      return { "app.login_lookup": "true" };
    case "resendWebhook":
      return { "app.resend_webhook": "true" };
    case "background":
      return { ...staff(ctx.users.admin, "admin"), "app.session_source": "job:policy-matrix" };
  }
}

async function inAppTransaction<T>(
  gucs: Record<string, string>,
  operation: (client: PoolClient) => Promise<T>,
  pool: Pool = appPool
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const [name, value] of Object.entries(gucs)) {
      await client.query(`select set_config($1, $2, true)`, [name, value]);
    }
    const result = await operation(client);
    await client.query("rollback");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function runCell(
  table: string,
  op: PolicyMatrixOp,
  role: PolicyMatrixRole
): Promise<CellOutcome | string> {
  const pool = role === "service" ? adminPool : appPool;
  try {
    const rowCount = await inAppTransaction(
      roleGucs(role),
      async (client) => {
        const [targetColumn, targetValue] = ctx.targets[table];
        let result;
        if (op === "select") {
          result = await client.query(
            `select 1 from "${table}" where "${targetColumn}" = $1`,
            [targetValue]
          );
        } else if (op === "insert") {
          const { sql, params } = ctx.insertSql(table, role);
          result = await client.query(sql, params);
        } else if (op === "update") {
          const column = ctx.updateColumns[table] ?? "updated_at";
          const expression = column === "updated_at" ? "now()" : `"${column}"`;
          result = await client.query(
            `update "${table}" set "${column}" = ${expression} where "${targetColumn}" = $1`,
            [targetValue]
          );
        } else {
          result = await client.query(
            `delete from "${table}" where "${targetColumn}" = $1`,
            [targetValue]
          );
        }
        return result.rowCount ?? 0;
      },
      pool
    );
    return rowCount > 0 ? "allow" : "deny-zero";
  } catch (error) {
    const code = (error as { code?: string }).code;
    // 42501 is also ordinary insufficient-privilege (e.g. a missing table
    // grant); only the RLS-specific diagnostic counts as a policy denial,
    // anything else surfaces as an error so a grant regression cannot
    // masquerade as an expected deny-error cell.
    if (
      code === "42501" &&
      /row-level security/i.test((error as Error).message)
    ) {
      return "deny-error";
    }
    // 23505 unique / 23503 FK / 23001 FK RESTRICT: the policy allowed the
    // statement and a constraint stopped it.
    if (code === "23505" || code === "23503" || code === "23001") {
      return "allow-constraint";
    }
    return `error:${code ?? "unknown"}:${(error as Error).message.slice(0, 160)}`;
  }
}

interface ActualInventory {
  tables: Array<{ tablename: string; rowsecurity: boolean; force_rls: boolean }>;
  policies: Array<{
    tablename: string;
    policyname: string;
    cmd: string;
    permissive: string;
    roles: string;
  }>;
}

async function loadActualInventory(pool: Pool): Promise<ActualInventory> {
  const tables = await pool.query(
    `select t.tablename, t.rowsecurity, cl.relforcerowsecurity as force_rls
       from pg_tables t
       join pg_class cl on cl.relname = t.tablename
       join pg_namespace n on n.oid = cl.relnamespace and n.nspname = t.schemaname
      where t.schemaname = 'public'
      order by t.tablename`
  );
  const policies = await pool.query(
    `select tablename, policyname, cmd, permissive, roles::text as roles
       from pg_policies
      where schemaname = 'public'
      order by tablename, policyname`
  );
  return { tables: tables.rows, policies: policies.rows };
}

function diffInventory(
  declared: TableDeclaration[],
  actual: ActualInventory
): string[] {
  const problems: string[] = [];
  const declaredByTable = new Map(declared.map((entry) => [entry.table, entry]));
  const actualByTable = new Map(actual.tables.map((table) => [table.tablename, table]));

  for (const table of actual.tables) {
    const entry = declaredByTable.get(table.tablename);
    if (!entry) {
      problems.push(
        `${table.tablename} | RLS table in database (rls=${table.rowsecurity}, force=${table.force_rls}) has no matrix declaration`
      );
      continue;
    }
    if (entry.rls !== table.rowsecurity || entry.forceRls !== table.force_rls) {
      problems.push(
        `${table.tablename} | RLS flags declared rls=${entry.rls}/force=${entry.forceRls}, actual rls=${table.rowsecurity}/force=${table.force_rls}`
      );
    }
  }
  for (const entry of declared) {
    if (!actualByTable.has(entry.table)) {
      problems.push(`${entry.table} | declared in matrix but not present in database`);
    }
  }

  const policyKey = (p: {
    tablename: string;
    policyname: string;
    cmd: string;
    permissive: string;
    roles: string;
  }) => `${p.tablename}|${p.policyname}|${p.cmd}|${p.permissive}|${p.roles}`;
  const actualPolicies = new Map(actual.policies.map((p) => [policyKey(p), p]));
  const declaredPolicies = new Map<string, string>();
  for (const entry of declared) {
    for (const policy of entry.policies) {
      const key = policyKey({
        tablename: entry.table,
        policyname: policy.name,
        cmd: policy.cmd,
        permissive: policy.permissive,
        roles: `{${policy.roles.join(",")}}`,
      });
      declaredPolicies.set(key, entry.table);
      if (!actualPolicies.has(key)) {
        problems.push(
          `${entry.table} | declared policy ${policy.cmd} ${policy.permissive} ${policy.name} roles={${policy.roles.join(",")}} not found in database`
        );
      }
    }
  }
  for (const policy of actual.policies) {
    if (!declaredPolicies.has(policyKey(policy))) {
      problems.push(
        `${policy.tablename} | policy ${policy.cmd} ${policy.permissive} ${policy.policyname} roles=${policy.roles} in database has no matrix declaration`
      );
    }
  }
  return problems;
}

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for policy-matrix integration tests`);
  return value;
}
