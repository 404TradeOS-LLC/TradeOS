import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

/**
 * KNOWN-GAP Lane 3 (Suite A PR #1480 findings, Billy approved Dec 19, 2026):
 * GAP-TECHNICIAN-WRITE, GAP-DISPATCHER-TEAM, GAP-USERS-INSERT-FOREIGN and
 * GAP-ESTIMATOR-CREW-MEMBER. Each probe runs as the restricted app role
 * with the exact session GUCs runWithDatabaseSession sets, inside a
 * transaction that always rolls back, so probes never persist.
 */

const appClient = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const admin = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_ADMIN_URL } } });

const orgA = randomUUID();
const orgB = randomUUID();
const users = {
  owner: randomUUID(),
  admin: randomUUID(),
  dispatcher: randomUUID(),
  estimator: randomUUID(),
  technician: randomUUID(),
  viewer: randomUUID(),
  foreign: randomUUID(),
  spare: randomUUID(),
};
const customerA = randomUUID();
const projectA = randomUUID();
const estimateA = randomUUID();
const estimateLineA = randomUUID();
const proposalA = randomUUID();
const contractA = randomUUID();
const changeOrderA = randomUUID();
const changeOrderA2 = randomUUID();
const invoiceA = randomUUID();
const invoiceLineA = randomUUID();
const paymentA = randomUUID();
const projectFileA = randomUUID();
const siteVisitA = randomUUID();
const changeOrderBillingA = randomUUID();
const crewGroupA = randomUUID();
const crewMemberA = randomUUID();
const technicianMembershipA = randomUUID();
const viewerMembershipA = randomUUID();


const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Prisma binds JS strings as text; cast uuid-shaped params explicitly. */
function castParams(sql: string, params: unknown[]): string {
  return sql.replace(/\$(\d+)(::uuid\[\])?/g, (match, index: string, cast?: string) => {
    if (cast) return match;
    const value = params[Number(index) - 1];
    return typeof value === "string" && UUID_RE.test(value) ? `$${index}::uuid` : match;
  });
}

async function execAdmin(sql: string, ...params: unknown[]): Promise<number> {
  return admin.$executeRawUnsafe(castParams(sql, params), ...params);
}

type Outcome = "allow" | "deny-zero" | "deny-error";

class Rollback extends Error {
  constructor(readonly count: number) {
    super("rollback");
  }
}

async function attempt(
  session: { userId: string; orgId: string; role: string; provisioning?: boolean },
  sql: string,
  params: unknown[] = []
): Promise<Outcome> {
  try {
    await appClient.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true),
                set_config('app.role', $3, true), set_config('app.provisioning', $4, true)`,
        session.userId,
        session.orgId,
        session.role,
        session.provisioning ? "true" : "false"
      );
      const count = await tx.$executeRawUnsafe(castParams(sql, params), ...params);
      throw new Rollback(count);
    });
    throw new Error("transaction unexpectedly committed");
  } catch (error) {
    if (error instanceof Rollback) return error.count > 0 ? "allow" : "deny-zero";
    const message = error instanceof Error ? error.message : String(error);
    if (/row-level security/i.test(message)) return "deny-error";
    throw error;
  }
}

const as = (role: keyof typeof users) => ({ userId: users[role], orgId: orgA, role });
const asForeign = { userId: users.foreign, orgId: orgB, role: "owner" };

let uniq = 9000;
const nextUniq = () => ++uniq;

/** Insert probes for the 13 GAP-TECHNICIAN-WRITE tables, keyed by table. */
function technicianInsertProbes(): Array<[string, string, unknown[]]> {
  const id = () => randomUUID();
  return [
    ["customers", `insert into customers (id, org_id, name) values ($1, $2, 'New Cust')`, [id(), orgA]],
    ["projects", `insert into projects (id, org_id, customer_id, name) values ($1, $2, $3, 'New Proj')`, [id(), orgA, customerA]],
    ["project_files", `insert into project_files (id, project_id, file_type, file_url, file_name) values ($1, $2, 'document', 'kg3://b', 'b.pdf')`, [id(), projectA]],
    ["estimates", `insert into estimates (id, org_id, project_id, version) values ($1, $2, $3, $4)`, [id(), orgA, projectA, nextUniq()]],
    ["estimate_line_items", `insert into estimate_line_items (id, estimate_id, description, quantity, unit_of_measure, unit_cost, line_cost) values ($1, $2, 'new', 1, 'ea', 5, 5)`, [id(), estimateA]],
    ["proposals", `insert into proposals (id, project_id, estimate_id, status) values ($1, $2, $3, 'draft')`, [id(), projectA, estimateA]],
    ["contracts", `insert into contracts (id, project_id, proposal_id, terms_text) values ($1, $2, $3, 'terms')`, [id(), projectA, proposalA]],
    ["change_orders", `insert into change_orders (id, project_id, co_number, description) values ($1, $2, $3, 'new')`, [id(), projectA, nextUniq()]],
    ["change_order_billings", `insert into change_order_billings (id, invoice_id, change_order_id, billed_amount) values ($1, $2, $3, 50)`, [id(), invoiceA, changeOrderA2]],
    ["invoices", `insert into invoices (id, project_id, invoice_number, status) values ($1, $2, $3, 'draft')`, [id(), projectA, nextUniq()]],
    ["invoice_line_items", `insert into invoice_line_items (id, invoice_id, description, quantity, unit_of_measure, unit_price, line_total) values ($1, $2, 'new', 1, 'ea', 5, 5)`, [id(), invoiceA]],
    ["payments", `insert into payments (id, org_id, invoice_id, amount, payment_date, method) values ($1, $2, $3, 10, now(), 'cash')`, [id(), orgA, invoiceA]],
    ["site_visits", `insert into site_visits (id, project_id) values ($1, $2)`, [id(), projectA]],
  ];
}

/** Seeded target row per GAP-TECHNICIAN-WRITE table for update/delete probes. */
const targets: Array<[string, string]> = [
  ["customers", customerA],
  ["projects", projectA],
  ["project_files", projectFileA],
  ["estimates", estimateA],
  ["estimate_line_items", estimateLineA],
  ["proposals", proposalA],
  ["contracts", contractA],
  ["change_orders", changeOrderA],
  ["change_order_billings", changeOrderBillingA],
  ["invoices", invoiceA],
  ["invoice_line_items", invoiceLineA],
  ["payments", paymentA],
  ["site_visits", siteVisitA],
];

beforeAll(async () => {
  const [role] = await appClient.$queryRawUnsafe<Array<{ rolsuper: boolean; rolbypassrls: boolean }>>(
    "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
  );
  expect(role).toEqual({ rolsuper: false, rolbypassrls: false });

  await execAdmin(`insert into organizations (id, name) values ($1, 'KG3 A'), ($2, 'KG3 B')`, orgA, orgB);
  for (const [name, id] of Object.entries(users)) {
    await execAdmin(
      `insert into users (id, auth_subject, email) values ($1, $2, $3)`,
      id,
      `kg3-${name}-${id}`,
      `kg3-${name}-${id}@example.invalid`
    );
  }
  const memberships: Array<[string, string, string, string]> = [
    [randomUUID(), orgA, users.owner, "owner"],
    [randomUUID(), orgA, users.admin, "admin"],
    [randomUUID(), orgA, users.dispatcher, "dispatcher"],
    [randomUUID(), orgA, users.estimator, "estimator"],
    [technicianMembershipA, orgA, users.technician, "technician"],
    [viewerMembershipA, orgA, users.viewer, "viewer"],
    [randomUUID(), orgB, users.foreign, "owner"],
  ];
  for (const [id, orgId, userId, roleName] of memberships) {
    await execAdmin(
      `insert into organization_memberships (id, org_id, user_id, role, status) values ($1, $2, $3, $4, 'active')`,
      id,
      orgId,
      userId,
      roleName
    );
  }
  await execAdmin(`insert into customers (id, org_id, name) values ($1, $2, 'Cust A')`, customerA, orgA);
  await execAdmin(
    `insert into projects (id, org_id, customer_id, name) values ($1, $2, $3, 'Proj A')`,
    projectA,
    orgA,
    customerA
  );
  await execAdmin(
    `insert into estimates (id, org_id, project_id, version) values ($1, $2, $3, 1)`,
    estimateA,
    orgA,
    projectA
  );
  await execAdmin(
    `insert into estimate_line_items (id, estimate_id, description, quantity, unit_of_measure, unit_cost, line_cost)
     values ($1, $2, 'line', 1, 'ea', 5, 5)`,
    estimateLineA,
    estimateA
  );
  await execAdmin(
    `insert into proposals (id, project_id, estimate_id, status) values ($1, $2, $3, 'draft')`,
    proposalA,
    projectA,
    estimateA
  );
  await execAdmin(
    `insert into contracts (id, project_id, proposal_id, terms_text) values ($1, $2, $3, 'terms')`,
    contractA,
    projectA,
    proposalA
  );
  await execAdmin(
    `insert into change_orders (id, project_id, co_number, description) values ($1, $2, 1, 'co'), ($3, $2, 2, 'co2')`,
    changeOrderA,
    projectA,
    changeOrderA2
  );
  await execAdmin(
    `insert into invoices (id, project_id, invoice_number, status) values ($1, $2, 1, 'draft')`,
    invoiceA,
    projectA
  );
  await execAdmin(
    `insert into invoice_line_items (id, invoice_id, description, quantity, unit_of_measure, unit_price, line_total)
     values ($1, $2, 'line', 1, 'ea', 5, 5)`,
    invoiceLineA,
    invoiceA
  );
  await execAdmin(
    `insert into payments (id, org_id, invoice_id, amount, payment_date, method) values ($1, $2, $3, 10, now(), 'cash')`,
    paymentA,
    orgA,
    invoiceA
  );
  await execAdmin(
    `insert into project_files (id, project_id, file_type, file_url, file_name) values ($1, $2, 'document', 'kg3://a', 'a.pdf')`,
    projectFileA,
    projectA
  );
  await execAdmin(`insert into site_visits (id, project_id) values ($1, $2)`, siteVisitA, projectA);
  await execAdmin(
    `insert into change_order_billings (id, invoice_id, change_order_id, billed_amount) values ($1, $2, $3, 50)`,
    changeOrderBillingA,
    invoiceA,
    changeOrderA
  );
  await execAdmin(
    `insert into crew_groups (id, org_id, name, created_by_id) values ($1, $2, 'Crew A', $3)`,
    crewGroupA,
    orgA,
    users.owner
  );
  await execAdmin(
    `insert into crew_group_members (id, org_id, crew_group_id, user_id) values ($1, $2, $3, $4)`,
    crewMemberA,
    orgA,
    crewGroupA,
    users.technician
  );
}, 60_000);

afterAll(async () => {
  await execAdmin(`delete from organizations where id in ($1, $2)`, orgA, orgB);
  await execAdmin(`delete from users where id = any($1::uuid[])`, Object.values(users));
  await Promise.all([appClient.$disconnect(), admin.$disconnect()]);
});

describe("GAP-TECHNICIAN-WRITE", () => {
  it("denies technician insert on every commercial/CRM table", async () => {
    for (const [table, sql, params] of technicianInsertProbes()) {
      expect([table, await attempt(as("technician"), sql, params)]).toEqual([table, "deny-error"]);
    }
  });

  it("denies technician update and delete on every commercial/CRM table", async () => {
    for (const [table, targetId] of targets) {
      expect([table, "update", await attempt(as("technician"), `update ${table} set id = id where id = $1`, [targetId])]).toEqual([
        table,
        "update",
        "deny-zero",
      ]);
      expect([table, "delete", await attempt(as("technician"), `delete from ${table} where id = $1`, [targetId])]).toEqual([
        table,
        "delete",
        "deny-zero",
      ]);
    }
  });

  it("preserves operations-writer inserts for owner, dispatcher and estimator", async () => {
    for (const role of ["owner", "admin", "dispatcher", "estimator"] as const) {
      const [, sql, params] = technicianInsertProbes()[0];
      expect([role, await attempt(as(role), sql, params)]).toEqual([role, "allow"]);
      const invoice = technicianInsertProbes().find(([table]) => table === "invoices")!;
      expect([role, await attempt(as(role), invoice[1], invoice[2])]).toEqual([role, "allow"]);
    }
  });

  it("preserves legitimate technician field writes (notes) and reads", async () => {
    expect(
      await attempt(
        as("technician"),
        `insert into comments (id, org_id, entity_type, entity_id, body, author_user_id) values ($1, $2, 'job', $3, 'field note', $4)`,
        [randomUUID(), orgA, projectA, users.technician]
      )
    ).toBe("allow");
    expect(await attempt(as("technician"), `update customers set id = id where id = $1 and org_id = $2`, [customerA, orgB])).toBe(
      "deny-zero"
    );
  });
});

describe("GAP-DISPATCHER-TEAM", () => {
  it("denies dispatcher membership insert, update and delete at the DB layer", async () => {
    expect(
      await attempt(
        as("dispatcher"),
        `insert into organization_memberships (id, org_id, user_id, role, status) values ($1, $2, $3, 'technician', 'active')`,
        [randomUUID(), orgA, users.spare]
      )
    ).toBe("deny-error");
    expect(
      await attempt(as("dispatcher"), `update organization_memberships set role = 'admin' where id = $1`, [technicianMembershipA])
    ).toBe("deny-zero");
    expect(await attempt(as("dispatcher"), `delete from organization_memberships where id = $1`, [viewerMembershipA])).toBe(
      "deny-zero"
    );
  });

  it("preserves owner/admin membership writes and dispatcher membership reads", async () => {
    expect(
      await attempt(as("admin"), `update organization_memberships set status = status where id = $1`, [technicianMembershipA])
    ).toBe("allow");
    expect(
      await attempt(
        as("owner"),
        `insert into organization_memberships (id, org_id, user_id, role, status) values ($1, $2, $3, 'viewer', 'active')`,
        [randomUUID(), orgA, users.spare]
      )
    ).toBe("allow");
    // Dispatch/crew pickers list org members under a dispatcher session;
    // the select policy is deliberately unchanged.
    expect(await attempt(as("dispatcher"), `update organization_memberships set id = id where org_id = $1 and user_id = $2`, [orgA, users.technician])).toBe(
      "deny-zero"
    );
  });
});

describe("GAP-USERS-INSERT-FOREIGN", () => {
  it("denies direct user inserts for foreign and same-org staff sessions alike", async () => {
    const insert = `insert into users (id, auth_subject, email) values ($1, $2, $3)`;
    const params = () => {
      const id = randomUUID();
      return [id, `kg3-new-${id}`, `kg3-new-${id}@example.invalid`];
    };
    expect(await attempt(asForeign, insert, params())).toBe("deny-error");
    for (const role of ["owner", "admin", "dispatcher", "estimator", "technician"] as const) {
      expect([role, await attempt(as(role), insert, params())]).toEqual([role, "deny-error"]);
    }
  });

  it("preserves the provisioning plane used by signup, invite-accept and verified admin member creation", async () => {
    const id = randomUUID();
    expect(
      await attempt(
        { ...as("owner"), provisioning: true },
        `insert into users (id, auth_subject, email) values ($1, $2, $3)`,
        [id, `kg3-prov-${id}`, `kg3-prov-${id}@example.invalid`]
      )
    ).toBe("allow");
  });
});


  it("denies dispatcher updates of other users while preserving self and owner/admin updates", async () => {
    expect(await attempt(as("dispatcher"), `update users set full_name = 'x' where id = $1`, [users.owner])).toBe("deny-zero");
    expect(await attempt(as("technician"), `update users set full_name = full_name where id = $1`, [users.technician])).toBe("allow");
    expect(await attempt(as("admin"), `update users set full_name = full_name where id = $1`, [users.technician])).toBe("allow");
    expect(await attempt(asForeign, `update users set full_name = 'x' where id = $1`, [users.owner])).toBe("deny-zero");
  });

describe("GAP-ESTIMATOR-CREW-MEMBER", () => {
  it("denies estimator crew writes consistently (service manager set is owner/admin/dispatcher)", async () => {
    expect(
      await attempt(
        as("estimator"),
        `insert into crew_group_members (id, org_id, crew_group_id, user_id) values ($1, $2, $3, $4)`,
        [randomUUID(), orgA, crewGroupA, users.viewer]
      )
    ).toBe("deny-error");
    expect(await attempt(as("estimator"), `update crew_group_members set removed_at = now() where id = $1`, [crewMemberA])).toBe(
      "deny-zero"
    );
    expect(await attempt(as("estimator"), `delete from crew_group_members where id = $1`, [crewMemberA])).toBe("deny-zero");
    expect(
      await attempt(as("estimator"), `insert into crew_groups (id, org_id, name, created_by_id) values ($1, $2, $3, $4)`, [
        randomUUID(),
        orgA,
        `Crew ${randomUUID()}`,
        users.estimator,
      ])
    ).toBe("deny-error");
  });

  it("preserves dispatcher crew management", async () => {
    expect(
      await attempt(
        as("dispatcher"),
        `insert into crew_group_members (id, org_id, crew_group_id, user_id) values ($1, $2, $3, $4)`,
        [randomUUID(), orgA, crewGroupA, users.viewer]
      )
    ).toBe("allow");
    expect(await attempt(as("dispatcher"), `update crew_group_members set removed_at = now() where id = $1`, [crewMemberA])).toBe(
      "allow"
    );
  });
});
