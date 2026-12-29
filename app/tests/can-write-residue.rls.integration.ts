import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

/**
 * current_app_can_write() residue narrowing, Option 1 (Billy approved
 * Dec 21, 2026; migration
 * 20261225120000_current_app_can_write_residue_narrowing).
 *
 * The policy matrix (matrix.ts) carries behavioral cells for the ten
 * promoted tables plus customer_portal_sessions. This suite covers
 * the remaining residue tables cell-style (technician denial +
 * privileged allow per bucket) and the Bucket D field-write carve-outs
 * that a single target row cannot express (author vs non-author,
 * assigned vs unassigned task). Every probe runs as the restricted
 * app role with runWithDatabaseSession GUCs in a rolled-back
 * transaction.
 */

const appClient = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
const admin = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_ADMIN_URL } } });

const orgA = randomUUID();
const users = {
  owner: randomUUID(),
  admin: randomUUID(),
  dispatcher: randomUUID(),
  estimator: randomUUID(),
  technician: randomUUID(),
  viewer: randomUUID(),
};
const customerA = randomUUID();
const addrA = randomUUID();
const projectA = randomUUID();
const estimateA = randomUUID();
const proposalA = randomUUID();
const contractA = randomUUID();
const invoiceA = randomUUID();
const jobA = randomUUID();
const tagA = randomUUID();
const divisionA = randomUUID();
const categoryA = randomUUID();
const subcategoryA = randomUUID();
const supplierA = randomUUID();
const materialA = randomUUID();
const determinationA = randomUUID();
const ownerCommentA = randomUUID();
const ownerActivityA = randomUUID();
const notificationA = randomUUID();
const ownerSavedViewA = randomUUID();
const assignedTaskA = randomUUID();
const unassignedTaskA = randomUUID();
const portalTokenA = randomUUID();
const portalSessionA = randomUUID();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  role: keyof typeof users,
  sql: string,
  params: unknown[] = []
): Promise<Outcome> {
  try {
    await appClient.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true),
                set_config('app.role', $3, true)`,
        users[role],
        orgA,
        role
      );
      const isSelect = /^\s*select/i.test(sql);
      const count = isSelect
        ? (await tx.$queryRawUnsafe(castParams(sql, params), ...params) as unknown[]).length
        : await tx.$executeRawUnsafe(castParams(sql, params), ...params);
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

let uniq = 0;
const nextUniq = () => ++uniq;

/** Bucket A insert probes (operations writer): technician denied, dispatcher allowed. */
function bucketAInsertProbes(): Array<[string, string, unknown[]]> {
  const id = () => randomUUID();
  return [
    ["proposal_selections", `insert into proposal_selections (id, org_id, proposal_id, label) values ($1, $2, $3, 'sel')`, [id(), orgA, proposalA]],
    ["proposal_allowances", `insert into proposal_allowances (id, org_id, proposal_id, description, amount) values ($1, $2, $3, 'allow', 100)`, [id(), orgA, proposalA]],
    ["proposal_deliveries", `insert into proposal_deliveries (id, org_id, proposal_id, event_type) values ($1, $2, $3, 'sent')`, [id(), orgA, proposalA]],
    ["invoice_deliveries", `insert into invoice_deliveries (id, org_id, invoice_id, event_type) values ($1, $2, $3, 'sent')`, [id(), orgA, invoiceA]],
    ["contract_events", `insert into contract_events (id, org_id, contract_id, event_type) values ($1, $2, $3, 'sent')`, [id(), orgA, contractA]],
    ["service_addresses", `insert into service_addresses (id, org_id, customer_id, address_line_1, city, state, postal_code) values ($1, $2, $3, '2 Main', 'Terre Haute', 'IN', '47802')`, [id(), orgA, customerA]],
    ["service_agreements", `insert into service_agreements (id, org_id, customer_id, name, amount) values ($1, $2, $3, 'agree', 100)`, [id(), orgA, customerA]],
    ["customer_equipment", `insert into customer_equipment (id, org_id, customer_id, name) values ($1, $2, $3, 'unit')`, [id(), orgA, customerA]],
    ["tag_assignments", `insert into tag_assignments (id, org_id, tag_id, entity_type, entity_id) values ($1, $2, $3, 'project', $4)`, [id(), orgA, tagA, id()]],
    ["project_tasks", `insert into project_tasks (id, project_id, title) values ($1, $2, 'task')`, [id(), projectA]],
  ];
}

/** Bucket B insert probes (costbook manage): technician and dispatcher denied, owner allowed. */
function bucketBInsertProbes(): Array<[string, string, unknown[]]> {
  const id = () => randomUUID();
  return [
    ["subcontractors", `insert into subcontractors (id, org_id, name) values ($1, $2, 'sub')`, [id(), orgA]],
    ["regions", `insert into regions (id, org_id, code, name) values ($1, $2, $3, 'region')`, [id(), orgA, `R-${nextUniq()}`]],
    ["cost_items", `insert into cost_items (id, org_id, subcategory_id, code, name, unit_of_measure) values ($1, $2, $3, $4, 'item', 'ea')`, [id(), orgA, subcategoryA, `CI-${nextUniq()}`]],
    ["davis_bacon_determinations", `insert into davis_bacon_determinations (id, org_id, wd_number, revision_number, state) values ($1, $2, $3, 1, 'IN')`, [id(), orgA, `WD-${nextUniq()}`]],
    ["davis_bacon_rates", `insert into davis_bacon_rates (id, org_id, determination_id, wd_number, revision_number, rate_identifier, occupation, base_rate) values ($1, $2, $3, 'WD-1', 1, $4, 'carpenter', 30)`, [id(), orgA, determinationA, `RI-${nextUniq()}`]],
  ];
}

beforeAll(async () => {
  await execAdmin(`insert into organizations (id, name) values ($1, 'CW Org A')`, orgA);
  for (const [role, userId] of Object.entries(users)) {
    await execAdmin(
      `insert into users (id, auth_subject, email) values ($1, $2, $3)`,
      userId,
      `cw-${role}-${userId}`,
      `cw-${role}-${userId}@example.com`
    );
    await execAdmin(
      `insert into organization_memberships (id, org_id, user_id, role, status) values ($1, $2, $3, $4, 'active')`,
      randomUUID(),
      orgA,
      userId,
      role
    );
  }
  await execAdmin(`insert into customers (id, org_id, name) values ($1, $2, 'Cust A')`, customerA, orgA);
  await execAdmin(
    `insert into service_addresses (id, org_id, customer_id, address_line_1, city, state, postal_code)
     values ($1, $2, $3, '1 Main', 'Terre Haute', 'IN', '47802')`,
    addrA, orgA, customerA
  );
  await execAdmin(
    `insert into projects (id, org_id, customer_id, name, status) values ($1, $2, $3, 'Project A', 'estimating')`,
    projectA, orgA, customerA
  );
  await execAdmin(`insert into estimates (id, org_id, project_id, version) values ($1, $2, $3, 1)`, estimateA, orgA, projectA);
  await execAdmin(`insert into proposals (id, project_id, estimate_id, status) values ($1, $2, $3, 'sent')`, proposalA, projectA, estimateA);
  await execAdmin(`insert into contracts (id, project_id, proposal_id, terms_text, status) values ($1, $2, $3, 'terms', 'pending_signature')`, contractA, projectA, proposalA);
  await execAdmin(`insert into invoices (id, project_id, invoice_number, status) values ($1, $2, 1, 'sent')`, invoiceA, projectA);
  await execAdmin(
    `insert into jobs (id, org_id, project_id, customer_id, service_address_id, job_number, title, job_type, created_by_id)
     values ($1, $2, $3, $4, $5, 'CW-1', 'Job A', 'remodel', $6)`,
    jobA, orgA, projectA, customerA, addrA, users.owner
  );
  await execAdmin(
    `insert into job_assignments (id, org_id, job_id, user_id, assignment_role, assigned_by_id)
     values ($1, $2, $3, $4, 'technician', $5)`,
    randomUUID(), orgA, jobA, users.technician, users.owner
  );
  await execAdmin(`insert into tags (id, org_id, name, slug) values ($1, $2, 'CW Tag', 'cw-tag')`, tagA, orgA);
  await execAdmin(`insert into divisions (id, org_id, code, name) values ($1, $2, '01', 'General')`, divisionA, orgA);
  await execAdmin(`insert into categories (id, division_id, code, name, is_active) values ($1, $2, '010', 'Cat', false)`, categoryA, divisionA);
  await execAdmin(`insert into subcategories (id, category_id, code, name, is_active) values ($1, $2, '0101', 'Sub', false)`, subcategoryA, categoryA);
  await execAdmin(`insert into suppliers (id, org_id, name) values ($1, $2, 'CW Supplier')`, supplierA, orgA);
  await execAdmin(
    `insert into materials (id, org_id, name, unit_of_measure, unit_cost, supplier_id) values ($1, $2, 'Mat', 'ea', 10, $3)`,
    materialA, orgA, supplierA
  );
  await execAdmin(
    `insert into davis_bacon_determinations (id, org_id, wd_number, revision_number, state) values ($1, $2, 'WD-1', 1, 'IN')`,
    determinationA, orgA
  );
  await execAdmin(
    `insert into comments (id, org_id, entity_type, entity_id, body, author_user_id) values ($1, $2, 'project', $3, 'owner note', $4)`,
    ownerCommentA, orgA, projectA, users.owner
  );
  await execAdmin(
    `insert into activity_events (id, org_id, entity_type, entity_id, event_type, title, actor_user_id)
     values ($1, $2, 'project', $3, 'cw.event', 'Owner event', $4)`,
    ownerActivityA, orgA, projectA, users.owner
  );
  await execAdmin(
    `insert into notifications (id, org_id, entity_type, entity_id, category, title, body, created_by_user_id)
     values ($1, $2, 'project', $3, 'crew_update', 'Note', 'body', $4)`,
    notificationA, orgA, projectA, users.owner
  );
  await execAdmin(
    `insert into saved_views (id, org_id, entity_type, name, filter_json, created_by_user_id)
     values ($1, $2, 'project', 'Owner view', '{}', $3)`,
    ownerSavedViewA, orgA, users.owner
  );
  await execAdmin(
    `insert into project_tasks (id, project_id, job_id, title, status, assigned_user_id)
     values ($1, $2, $3, 'assigned', 'todo', $4), ($5, $2, $3, 'unassigned', 'todo', null)`,
    assignedTaskA, projectA, jobA, users.technician, unassignedTaskA
  );
  await execAdmin(
    `insert into customer_portal_access_tokens (id, org_id, customer_id, token_hash, expires_at)
     values ($1, $2, $3, $4, now() + interval '7 days')`,
    portalTokenA, orgA, customerA, `cw-pat-${randomUUID()}`
  );
  await execAdmin(
    `insert into customer_portal_sessions (id, org_id, customer_id, access_token_id, session_hash, expires_at)
     values ($1, $2, $3, $4, $5, now() + interval '7 days')`,
    portalSessionA, orgA, customerA, portalTokenA, `cw-ps-${randomUUID()}`
  );
}, 60_000);

afterAll(async () => {
  try {
    await execAdmin(`delete from organizations where id = $1`, orgA);
    await execAdmin(`delete from users where id = any($1::uuid[])`, Object.values(users));
  } finally {
    await Promise.allSettled([appClient.$disconnect(), admin.$disconnect()]);
  }
}, 60_000);

describe("can_write residue Bucket A (operations writer)", () => {
  it("denies technician insert and allows dispatcher insert on every table", async () => {
    for (const [table, sql, params] of bucketAInsertProbes()) {
      expect([table, await attempt("technician", sql, params)]).toEqual([table, "deny-error"]);
      expect([table, await attempt("dispatcher", sql, params)]).toEqual([table, "allow"]);
      expect([table, await attempt("viewer", sql, params)]).toEqual([table, "deny-error"]);
    }
  }, 60_000);
});

describe("can_write residue Bucket B (costbook manage, owner/admin)", () => {
  it("denies technician and dispatcher insert, allows owner insert", async () => {
    for (const [table, sql, params] of bucketBInsertProbes()) {
      expect([table, await attempt("technician", sql, params)]).toEqual([table, "deny-error"]);
      expect([table, await attempt("dispatcher", sql, params)]).toEqual([table, "deny-error"]);
      expect([table, await attempt("estimator", sql, params)]).toEqual([table, "deny-error"]);
      expect([table, await attempt("owner", sql, params)]).toEqual([table, "allow"]);
    }
  }, 60_000);
});

describe("can_write residue Bucket C (admin-adjacent)", () => {
  it("feature_flags: only owner/admin write", async () => {
    const sql = `insert into feature_flags (id, org_id, key) values ($1, $2, $3)`;
    const params = () => [randomUUID(), orgA, `cw-flag-${randomUUID()}`];
    expect(await attempt("technician", sql, params())).toBe("deny-error");
    expect(await attempt("dispatcher", sql, params())).toBe("deny-error");
    expect(await attempt("admin", sql, params())).toBe("allow");
  });

  it("customer_portal_sessions: technician cannot read or mint, dispatcher can mint", async () => {
    expect(
      await attempt("technician", `select 1 from customer_portal_sessions where id = $1`, [portalSessionA])
    ).toBe("deny-zero");
    expect(
      await attempt("dispatcher", `select 1 from customer_portal_sessions where id = $1`, [portalSessionA])
    ).toBe("allow");
    const sql = `insert into customer_portal_sessions (id, org_id, customer_id, access_token_id, session_hash, expires_at)
                 values ($1, $2, $3, $4, $5, now() + interval '7 days')`;
    const params = () => [randomUUID(), orgA, customerA, portalTokenA, `cw-ps-${randomUUID()}`];
    expect(await attempt("technician", sql, params())).toBe("deny-error");
    expect(await attempt("dispatcher", sql, params())).toBe("allow");
  });
});

describe("can_write residue Bucket D (technician field writes preserved, bounded)", () => {
  it("comments: technician inserts own note, cannot update/delete owner's", async () => {
    expect(
      await attempt(
        "technician",
        `insert into comments (id, org_id, entity_type, entity_id, body, author_user_id) values ($1, $2, 'project', $3, 'tech note', $4)`,
        [randomUUID(), orgA, projectA, users.technician]
      )
    ).toBe("allow");
    expect(
      await attempt("technician", `update comments set body = 'hacked' where id = $1`, [ownerCommentA])
    ).toBe("deny-zero");
    expect(await attempt("technician", `delete from comments where id = $1`, [ownerCommentA])).toBe("deny-zero");
    expect(
      await attempt("dispatcher", `update comments set body = body where id = $1`, [ownerCommentA])
    ).toBe("allow");
  });

  it("activity_events: technician inserts, cannot update/delete (append-only below owner/admin)", async () => {
    expect(
      await attempt(
        "technician",
        `insert into activity_events (id, org_id, entity_type, entity_id, event_type, title, actor_user_id)
         values ($1, $2, 'project', $3, 'field.done', 'Done', $4)`,
        [randomUUID(), orgA, projectA, users.technician]
      )
    ).toBe("allow");
    expect(
      await attempt("technician", `update activity_events set title = 'x' where id = $1`, [ownerActivityA])
    ).toBe("deny-zero");
    expect(await attempt("dispatcher", `delete from activity_events where id = $1`, [ownerActivityA])).toBe("deny-zero");
    expect(await attempt("admin", `update activity_events set title = title where id = $1`, [ownerActivityA])).toBe("allow");
  });

  it("recent_items/saved_views: per-user binding", async () => {
    expect(
      await attempt(
        "technician",
        `insert into recent_items (id, org_id, user_id, entity_type, entity_id, title, href)
         values ($1, $2, $3, 'project', $4, 'Recent', '/x')`,
        [randomUUID(), orgA, users.technician, randomUUID()]
      )
    ).toBe("allow");
    expect(
      await attempt(
        "technician",
        `insert into recent_items (id, org_id, user_id, entity_type, entity_id, title, href)
         values ($1, $2, $3, 'project', $4, 'Recent', '/x')`,
        [randomUUID(), orgA, users.owner, randomUUID()]
      )
    ).toBe("deny-error");
    expect(
      await attempt(
        "technician",
        `insert into saved_views (id, org_id, entity_type, name, filter_json, created_by_user_id)
         values ($1, $2, 'project', 'Tech view', '{}', $3)`,
        [randomUUID(), orgA, users.technician]
      )
    ).toBe("allow");
    expect(
      await attempt("technician", `update saved_views set name = 'x' where id = $1`, [ownerSavedViewA])
    ).toBe("deny-zero");
    expect(await attempt("dispatcher", `update saved_views set name = name where id = $1`, [ownerSavedViewA])).toBe("allow");
  });

  it("notifications: technician creates own and marks read, cannot delete", async () => {
    expect(
      await attempt(
        "technician",
        `insert into notifications (id, org_id, entity_type, entity_id, category, title, body, created_by_user_id)
         values ($1, $2, 'project', $3, 'crew_update', 'Tech note', 'body', $4)`,
        [randomUUID(), orgA, projectA, users.technician]
      )
    ).toBe("allow");
    expect(
      await attempt(
        "technician",
        `insert into notifications (id, org_id, entity_type, entity_id, category, title, body, created_by_user_id)
         values ($1, $2, 'project', $3, 'crew_update', 'Forged', 'body', $4)`,
        [randomUUID(), orgA, projectA, users.owner]
      )
    ).toBe("deny-error");
    expect(
      await attempt("technician", `update notifications set read_at = now() where id = $1`, [notificationA])
    ).toBe("allow");
    expect(await attempt("technician", `delete from notifications where id = $1`, [notificationA])).toBe("deny-zero");
    expect(await attempt("dispatcher", `delete from notifications where id = $1`, [notificationA])).toBe("allow");
  });

  it("project_tasks: assigned technician updates own task only", async () => {
    expect(
      await attempt("technician", `update project_tasks set status = 'completed' where id = $1`, [assignedTaskA])
    ).toBe("allow");
    expect(
      await attempt("technician", `update project_tasks set status = 'completed' where id = $1`, [unassignedTaskA])
    ).toBe("deny-zero");
    expect(await attempt("technician", `delete from project_tasks where id = $1`, [assignedTaskA])).toBe("deny-zero");
  });
});

describe("supplier_price_updates enqueue (operations)", () => {
  it("technician denied, estimator and dispatcher allowed", async () => {
    const sql = `insert into supplier_price_updates (id, org_id, supplier_id, material_id, current_unit_cost, proposed_unit_cost)
                 values ($1, $2, $3, $4, 10, 11)`;
    const params = () => [randomUUID(), orgA, supplierA, materialA];
    expect(await attempt("technician", sql, params())).toBe("deny-error");
    expect(await attempt("estimator", sql, params())).toBe("allow");
    expect(await attempt("dispatcher", sql, params())).toBe("allow");
  });
});
