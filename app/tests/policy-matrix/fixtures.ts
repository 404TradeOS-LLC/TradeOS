/**
 * Fixtures for the policy-matrix suite (Step 7 Suite A).
 *
 * Seeds two orgs (A = target tenant, B = foreign tenant), one user per
 * session plane, and one org-A-owned row for every behavioral table in
 * matrix.ts, using the admin (service-plane) connection. Insert templates
 * create a fresh org-A-owned row (or, for self-owned tables such as
 * password_reset_tokens, a row owned by the session user; non-staff planes
 * attempt an owner-owned row). Every behavioral cell runs in a transaction
 * that is rolled back, so templates are reusable across cells.
 *
 * All ids are random per run and cleanup() removes everything seeded, so
 * the suite can share the disposable integration database with the other
 * integration suites.
 */
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { PolicyMatrixRole } from "./matrix";

export interface PolicyMatrixContext {
  orgA: string;
  orgB: string;
  users: Record<
    | "owner"
    | "admin"
    | "dispatcher"
    | "estimator"
    | "technician"
    | "viewer"
    | "foreign"
    | "disabled"
    | "noMember"
    | "spare",
    string
  >;
  authSubjects: Record<"disabled" | "noMember" | "owner", string>;
  customerA: string;
  customerA2: string;
  projectA: string;
  /** Estimate belonging to a different customer in org A (portal gap evidence). */
  estimateOtherCustomer: string;
  /** Payment belonging to a different customer in org A (portal gap evidence). */
  paymentOtherCustomer: string;
  portalSessionId: string;
  portalSessionHash: string;
  portalTokenHash: string;
  /** table -> [target column, target value] for select/update/delete cells */
  targets: Record<string, [string, string]>;
  /** table -> column patched by update cells (neutral same-value patch) */
  updateColumns: Record<string, string>;
  insertSql: (
    table: string,
    role: PolicyMatrixRole
  ) => { sql: string; params: unknown[] };
  cleanup: () => Promise<void>;
}

const STAFF_ROLES: ReadonlySet<PolicyMatrixRole> = new Set([
  "owner",
  "admin",
  "dispatcher",
  "estimator",
  "technician",
  "viewer",
  "foreign",
  "background",
]);

export async function seedPolicyMatrixFixtures(
  admin: Pool
): Promise<PolicyMatrixContext> {
  const id = () => randomUUID();
  let uniq = 0;
  const nextUniq = () => ++uniq;

  const orgA = id();
  const orgB = id();
  const users = {
    owner: id(),
    admin: id(),
    dispatcher: id(),
    estimator: id(),
    technician: id(),
    viewer: id(),
    foreign: id(),
    disabled: id(),
    noMember: id(),
    spare: id(),
  };
  // Must match the auth_subject values seeded below (`pm-${key}-${id}`),
  // or session-issuance assertions pass for the wrong reason (unknown
  // user instead of membership rejection).
  const authSubjects = {
    owner: `pm-owner-${users.owner}`,
    disabled: `pm-disabled-${users.disabled}`,
    noMember: `pm-noMember-${users.noMember}`,
  };
  const customerA = id();
  const customerA2 = id();
  const customerB = id();
  const addrA = id();
  const projectA = id();
  const projectA2 = id();
  const fileA = id();
  const estimateA = id();
  const estimateOtherCustomer = id();
  const estLineA = id();
  const proposalA = id();
  const contractA = id();
  const coA = id();
  const coA2 = id();
  const invoiceA = id();
  const invoiceA2 = id();
  const invLineA = id();
  const coBillingA = id();
  const paymentA = id();
  const paymentOtherCustomer = id();
  const jobA = id();
  const assignA = id();
  const crewA = id();
  const crewMemberA = id();
  const visitA = id();
  const expenseA = id();
  const settingsA = id();
  const brandProfileA = id();
  const brandAssetA = id();
  const uploadA = id();
  const inviteA = id();
  const resetA = id();
  const refreshA = id();
  const portalTokenA = id();
  const portalSessionA = id();
  const portalSessionHash = `pm-session-hash-${id()}`;
  const portalTokenHash = `pm-token-hash-${id()}`;
  const totpA = id();
  const execA = id();
  const approvalA = id();
  const auditA = id();
  const memoryA = id();
  const eventA = id();
  const idemA = id();
  const emailMsgA = id();
  const emailEvtA = id();
  const membershipTech = id();
  const membershipOwner = id();
  // Dec 21 can_write residue narrowing: behavioral promotion targets.
  const coLineA = id();
  const flagA = id();
  const tagA = id();
  const attachmentA = id();
  const commentA = id();
  const activityA = id();
  const notificationA = id();
  const recentA = id();
  const savedViewA = id();
  const supplierA = id();
  // Dark-gate clearance (Dec 29): B1 payment_disputes + A1/A2
  // project_messages behavioral promotion targets.
  const attemptA = id();
  const disputeA = id();
  const messageA = id();

  const q = (sql: string, params: unknown[] = []) => admin.query(sql, params);

  await q(`insert into organizations (id, name) values ($1, 'PM Org A'), ($2, 'PM Org B')`, [
    orgA,
    orgB,
  ]);
  for (const [name, userId] of Object.entries(users)) {
    await q(`insert into users (id, auth_subject, email) values ($1, $2, $3)`, [
      userId,
      `pm-${name}-${userId}`,
      `pm-${name}-${userId}@example.com`,
    ]);
  }
  const memberships: Array<[string, string, string]> = [
    // user key, role, status
    ["owner", "owner", "active"],
    ["admin", "admin", "active"],
    ["dispatcher", "dispatcher", "active"],
    ["estimator", "estimator", "active"],
    ["technician", "technician", "active"],
    ["viewer", "viewer", "active"],
    ["disabled", "viewer", "disabled"],
  ];
  for (const [key, role, status] of memberships) {
    const membershipId =
      key === "technician" ? membershipTech : key === "owner" ? membershipOwner : id();
    await q(
      `insert into organization_memberships (id, org_id, user_id, role, status)
       values ($1, $2, $3, $4, $5)`,
      [membershipId, orgA, users[key as keyof typeof users], role, status]
    );
  }
  await q(
    `insert into organization_memberships (id, org_id, user_id, role, status)
     values ($1, $2, $3, 'owner', 'active')`,
    [id(), orgB, users.foreign]
  );
  await q(
    `insert into customers (id, org_id, name) values ($1, $3, 'Cust A'), ($2, $3, 'Cust A2')`,
    [customerA, customerA2, orgA]
  );
  await q(`insert into customers (id, org_id, name) values ($1, $2, 'Cust B')`, [
    customerB,
    orgB,
  ]);
  await q(
    `insert into service_addresses (id, org_id, customer_id, address_line_1, city, state, postal_code)
     values ($1, $2, $3, '1 Main', 'Terre Haute', 'IN', '47802')`,
    [addrA, orgA, customerA]
  );
  await q(
    `insert into projects (id, org_id, customer_id, name, status)
     values ($1, $2, $3, 'Project A', 'estimating'), ($4, $2, $5, 'Project A2', 'estimating')`,
    [projectA, orgA, customerA, projectA2, customerA2]
  );
  await q(
    `insert into project_files (id, project_id, file_type, file_url, file_name)
     values ($1, $2, 'document', 'pm://a', 'a.pdf')`,
    [fileA, projectA]
  );
  await q(
    `insert into estimates (id, org_id, project_id, version)
     values ($1, $2, $3, 1), ($4, $2, $5, 1)`,
    [estimateA, orgA, projectA, estimateOtherCustomer, projectA2]
  );
  await q(
    `insert into estimate_line_items (id, estimate_id, description, quantity, unit_of_measure, unit_cost, line_cost)
     values ($1, $2, 'line', 1, 'ea', 10, 10)`,
    [estLineA, estimateA]
  );
  await q(
    `insert into proposals (id, project_id, estimate_id, status) values ($1, $2, $3, 'sent')`,
    [proposalA, projectA, estimateA]
  );
  await q(
    `insert into contracts (id, project_id, proposal_id, terms_text, status)
     values ($1, $2, $3, 'terms', 'pending_signature')`,
    [contractA, projectA, proposalA]
  );
  await q(
    `insert into change_orders (id, project_id, co_number, description)
     values ($1, $2, 1, 'co'), ($3, $2, 2, 'co2')`,
    [coA, projectA, coA2]
  );
  await q(
    `insert into invoices (id, project_id, invoice_number, status)
     values ($1, $2, 1, 'sent'), ($3, $4, 1, 'sent')`,
    [invoiceA, projectA, invoiceA2, projectA2]
  );
  await q(
    `insert into invoice_line_items (id, invoice_id, description, quantity, unit_of_measure, unit_price, line_total)
     values ($1, $2, 'line', 1, 'ea', 10, 10)`,
    [invLineA, invoiceA]
  );
  await q(
    `insert into change_order_billings (id, invoice_id, change_order_id, billed_amount)
     values ($1, $2, $3, 100)`,
    [coBillingA, invoiceA, coA]
  );
  await q(
    `insert into payments (id, org_id, invoice_id, amount, payment_date, method)
     values ($1, $2, $3, 50, now(), 'cash'), ($4, $2, $5, 60, now(), 'cash')`,
    [paymentA, orgA, invoiceA, paymentOtherCustomer, invoiceA2]
  );
  await q(
    `insert into jobs (id, org_id, project_id, customer_id, service_address_id, job_number, title, job_type, created_by_id)
     values ($1, $2, $3, $4, $5, 'PM-1', 'Job A', 'remodel', $6)`,
    [jobA, orgA, projectA, customerA, addrA, users.owner]
  );
  await q(
    `insert into job_assignments (id, org_id, job_id, user_id, assignment_role, assigned_by_id)
     values ($1, $2, $3, $4, 'technician', $5)`,
    [assignA, orgA, jobA, users.technician, users.owner]
  );
  await q(`insert into crew_groups (id, org_id, name, created_by_id) values ($1, $2, 'Crew A', $3)`, [
    crewA,
    orgA,
    users.owner,
  ]);
  await q(
    `insert into crew_group_members (id, org_id, crew_group_id, user_id) values ($1, $2, $3, $4)`,
    [crewMemberA, orgA, crewA, users.technician]
  );
  await q(`insert into site_visits (id, project_id) values ($1, $2)`, [visitA, projectA]);
  await q(
    `insert into job_expenses (id, org_id, job_id, amount_cents, category, incurred_on, created_by_id)
     values ($1, $2, $3, 1000, 'material', now(), $4)`,
    [expenseA, orgA, jobA, users.technician]
  );
  await q(`insert into organization_settings (id, org_id) values ($1, $2)`, [settingsA, orgA]);
  await q(`insert into brand_profiles (id, organization_id) values ($1, $2)`, [
    brandProfileA,
    orgA,
  ]);
  await q(
    `insert into brand_assets (id, organization_id, brand_profile_id, type, url)
     values ($1, $2, $3, 'logo', 'pm://logo')`,
    [brandAssetA, orgA, brandProfileA]
  );
  await q(
    `insert into settings_asset_uploads (id, org_id, asset_key, storage_bucket, storage_path, content_type, size_bytes)
     values ($1, $2, 'logoUrl', 'project-files', 'pm/logo.png', 'image/png', 10)`,
    [uploadA, orgA]
  );
  await q(
    `insert into organization_invites (id, org_id, email, role, token_hash, invited_by_user_id, expires_at)
     values ($1, $2, 'invitee@example.com', 'technician', $3, $4, now() + interval '7 days')`,
    [inviteA, orgA, `pm-invite-${id()}`, users.owner]
  );
  await q(
    `insert into password_reset_tokens (id, user_id, token_hash, expires_at)
     values ($1, $2, $3, now() + interval '1 day')`,
    [resetA, users.owner, `pm-reset-${id()}`]
  );
  await q(
    `insert into auth_refresh_tokens (id, org_id, user_id, membership_id, token_hash, expires_at)
     values ($1, $2, $3, $4, $5, now() + interval '7 days')`,
    [refreshA, orgA, users.owner, membershipOwner, `pm-refresh-${id()}`]
  );
  await q(
    `insert into customer_portal_access_tokens (id, org_id, customer_id, token_hash, expires_at)
     values ($1, $2, $3, $4, now() + interval '7 days')`,
    [portalTokenA, orgA, customerA, portalTokenHash]
  );
  await q(
    `insert into customer_portal_sessions (id, org_id, customer_id, access_token_id, session_hash, expires_at)
     values ($1, $2, $3, $4, $5, now() + interval '7 days')`,
    [portalSessionA, orgA, customerA, portalTokenA, portalSessionHash]
  );
  await q(`insert into user_totp_credentials (id, user_id, secret_encrypted) values ($1, $2, 'pm-secret')`, [
    totpA,
    users.owner,
  ]);
  await q(`insert into organization_billing (org_id) values ($1)`, [orgA]);
  await q(
    `insert into athena_executions (id, org_id, request_id, trace_id, actor_user_id, canonical_role, request_source)
     values ($1, $2, $3, $4, $5, 'owner', 'test')`,
    [execA, orgA, `req-${id()}`, `trace-${id()}`, users.owner]
  );
  await q(
    `insert into athena_approvals (id, org_id, user_id, action_id, tool_id, tool_version, risk_level, expires_at, idempotency_key, input_hash, plan_id, step_id)
     values ($1, $2, $3, $4, 'tool', '1', 'low', now() + interval '1 day', $5, 'hash', 'plan', 'step')`,
    [approvalA, orgA, users.owner, `act-${id()}`, `idem-${id()}`]
  );
  await q(
    `insert into athena_audit_events (id, org_id, event_type, actor_user_id) values ($1, $2, 'test', $3)`,
    [auditA, orgA, users.owner]
  );
  await q(
    `insert into athena_memories (id, org_id, scope, subject_id, kind, source_kind, confidence, visibility, created_by_actor_type, created_by_actor_id, updated_by_actor_type, updated_by_actor_id)
     values ($1, $2, 'organization', $3, 'fact', 'event', 0.9, 'organization', 'user', $4, 'user', $4)`,
    [memoryA, orgA, orgA, users.owner]
  );
  await q(
    `insert into athena_events (id, org_id, type, version, entity_type, entity_id, actor_type, actor_id, occurred_at, payload_json, correlation_id, idempotency_key)
     values ($1, $2, 'test', '1', 'project', $3, 'user', $4, now(), '{}', $5, $6)`,
    [eventA, orgA, projectA, users.owner, `corr-${id()}`, `idem-${id()}`]
  );
  await q(
    `insert into athena_action_idempotency (id, org_id, actor_user_id, tool_id, tool_version, idempotency_key, input_hash)
     values ($1, $2, $3, 'tool', '1', $4, 'hash')`,
    [idemA, orgA, users.owner, `idem-${id()}`]
  );
  await q(
    `insert into email_delivery_messages (id, org_id, provider_message_id, kind)
     values ($1, $2, $3, 'password_reset')`,
    [emailMsgA, orgA, `msg-${id()}`]
  );
  await q(
    `insert into email_delivery_events (id, org_id, svix_id, event_type, payload_digest)
     values ($1, $2, $3, 'test', $4)`,
    [emailEvtA, orgA, `svix-${id()}`, "a".repeat(64)]
  );

  await q(
    `insert into change_order_line_items (id, change_order_id, description, quantity, unit_cost, line_cost)
     values ($1, $2, 'co line', 1, 10, 10)`,
    [coLineA, coA]
  );
  await q(`insert into feature_flags (id, org_id, key) values ($1, $2, 'pm-flag')`, [flagA, orgA]);
  await q(`insert into tags (id, org_id, name, slug) values ($1, $2, 'PM Tag', 'pm-tag')`, [tagA, orgA]);
  await q(
    `insert into attachments (id, org_id, entity_type, entity_id, kind, file_name, file_url, uploaded_by_user_id)
     values ($1, $2, 'project', $3, 'document', 'pm.pdf', 'pm://att', $4)`,
    [attachmentA, orgA, projectA, users.owner]
  );
  await q(
    `insert into comments (id, org_id, entity_type, entity_id, body, author_user_id)
     values ($1, $2, 'project', $3, 'pm comment', $4)`,
    [commentA, orgA, projectA, users.owner]
  );
  await q(
    `insert into activity_events (id, org_id, entity_type, entity_id, event_type, title, actor_user_id)
     values ($1, $2, 'project', $3, 'pm.event', 'PM event', $4)`,
    [activityA, orgA, projectA, users.owner]
  );
  await q(
    `insert into notifications (id, org_id, entity_type, entity_id, category, title, body, created_by_user_id)
     values ($1, $2, 'project', $3, 'crew_update', 'PM note', 'body', $4)`,
    [notificationA, orgA, projectA, users.owner]
  );
  await q(
    `insert into recent_items (id, org_id, user_id, entity_type, entity_id, title, href)
     values ($1, $2, $3, 'project', $4, 'PM recent', '/pm')`,
    [recentA, orgA, users.owner, projectA]
  );
  await q(
    `insert into saved_views (id, org_id, entity_type, name, filter_json, created_by_user_id)
     values ($1, $2, 'project', 'PM view', '{}', $3)`,
    [savedViewA, orgA, users.owner]
  );
  await q(`insert into suppliers (id, org_id, name) values ($1, $2, 'PM Supplier')`, [supplierA, orgA]);
  await q(
    `insert into portal_payment_attempts (id, org_id, invoice_id, customer_id, amount_cents, status, expires_at)
     values ($1, $2, $3, $4, 5000, 'succeeded', now() + interval '1 day')`,
    [attemptA, orgA, invoiceA, customerA]
  );
  await q(
    `insert into payment_disputes (id, org_id, invoice_id, attempt_id, payment_id, provider_dispute_id, amount_cents, status, livemode)
     values ($1, $2, $3, $4, $5, $6, 5000, 'needs_response', false)`,
    [disputeA, orgA, invoiceA, attemptA, paymentA, `pm-dispute-${disputeA}`]
  );
  await q(
    `insert into project_messages (id, org_id, project_id, customer_id, author_kind, author_user_id, author_name, body, staff_read_at)
     values ($1, $2, $3, $4, 'staff', $5, 'PM Owner', 'PM message', now())`,
    [messageA, orgA, projectA, customerA, users.owner]
  );

  const targets: Record<string, [string, string]> = {
    organizations: ["id", orgA],
    organization_memberships: ["id", membershipTech],
    users: ["id", users.owner],
    customers: ["id", customerA],
    projects: ["id", projectA],
    project_files: ["id", fileA],
    estimates: ["id", estimateA],
    estimate_line_items: ["id", estLineA],
    proposals: ["id", proposalA],
    contracts: ["id", contractA],
    change_orders: ["id", coA],
    change_order_billings: ["id", coBillingA],
    invoices: ["id", invoiceA],
    invoice_line_items: ["id", invLineA],
    payments: ["id", paymentA],
    jobs: ["id", jobA],
    job_assignments: ["id", assignA],
    crew_groups: ["id", crewA],
    crew_group_members: ["id", crewMemberA],
    site_visits: ["id", visitA],
    job_expenses: ["id", expenseA],
    organization_settings: ["id", settingsA],
    brand_profiles: ["id", brandProfileA],
    brand_assets: ["id", brandAssetA],
    settings_asset_uploads: ["id", uploadA],
    organization_invites: ["id", inviteA],
    password_reset_tokens: ["id", resetA],
    auth_refresh_tokens: ["id", refreshA],
    customer_portal_access_tokens: ["id", portalTokenA],
    customer_portal_sessions: ["id", portalSessionA],
    user_totp_credentials: ["id", totpA],
    organization_billing: ["org_id", orgA],
    athena_executions: ["id", execA],
    athena_approvals: ["id", approvalA],
    athena_audit_events: ["id", auditA],
    athena_memories: ["id", memoryA],
    athena_events: ["id", eventA],
    athena_action_idempotency: ["id", idemA],
    email_delivery_messages: ["id", emailMsgA],
    email_delivery_events: ["id", emailEvtA],
    change_order_line_items: ["id", coLineA],
    feature_flags: ["id", flagA],
    tags: ["id", tagA],
    attachments: ["id", attachmentA],
    comments: ["id", commentA],
    activity_events: ["id", activityA],
    notifications: ["id", notificationA],
    recent_items: ["id", recentA],
    saved_views: ["id", savedViewA],
    suppliers: ["id", supplierA],
    payment_disputes: ["id", disputeA],
    project_messages: ["id", messageA],
  };

  // Tables without updated_at get a neutral same-value text/numeric patch.
  const updateColumns: Record<string, string> = {
    project_files: "file_name",
    estimate_line_items: "description",
    change_order_billings: "billed_amount",
    invoice_line_items: "description",
    brand_assets: "url",
    password_reset_tokens: "token_hash",
    auth_refresh_tokens: "token_hash",
    customer_portal_access_tokens: "token_hash",
    customer_portal_sessions: "session_hash",
    athena_audit_events: "event_type",
    athena_events: "type",
    email_delivery_events: "event_type",
    change_order_line_items: "description",
    tags: "name",
    attachments: "file_name",
    activity_events: "title",
    notifications: "title",
    recent_items: "title",
    // Read-stamp column: same-value patch passes the append-only trigger.
    project_messages: "staff_read_at",
  };

  function sessionUser(role: PolicyMatrixRole): string {
    if (!STAFF_ROLES.has(role)) return users.owner;
    if (role === "background") return users.admin;
    return users[role as keyof typeof users];
  }

  function insertSql(
    table: string,
    role: PolicyMatrixRole
  ): { sql: string; params: unknown[] } {
    const self = sessionUser(role);
    switch (table) {
      case "organizations":
        return { sql: `insert into organizations (id, name) values ($1, 'PM New')`, params: [id()] };
      case "organization_memberships":
        return {
          sql: `insert into organization_memberships (id, org_id, user_id, role, status) values ($1, $2, $3, 'viewer', 'active')`,
          params: [id(), orgA, users.spare],
        };
      case "users":
        return {
          sql: `insert into users (id, auth_subject, email) values ($1, $2, $3)`,
          params: [id(), `pm-new-${id()}`, `pm-new-${id()}@example.com`],
        };
      case "customers":
        return { sql: `insert into customers (id, org_id, name) values ($1, $2, 'New Cust')`, params: [id(), orgA] };
      case "projects":
        return {
          sql: `insert into projects (id, org_id, customer_id, name) values ($1, $2, $3, 'New Proj')`,
          params: [id(), orgA, customerA],
        };
      case "project_files":
        return {
          sql: `insert into project_files (id, project_id, file_type, file_url, file_name) values ($1, $2, 'document', 'pm://b', 'b.pdf')`,
          params: [id(), projectA],
        };
      case "estimates":
        return {
          sql: `insert into estimates (id, org_id, project_id, version) values ($1, $2, $3, $4)`,
          params: [id(), orgA, projectA, 1000 + nextUniq()],
        };
      case "estimate_line_items":
        return {
          sql: `insert into estimate_line_items (id, estimate_id, description, quantity, unit_of_measure, unit_cost, line_cost) values ($1, $2, 'new', 1, 'ea', 5, 5)`,
          params: [id(), estimateA],
        };
      case "proposals":
        return {
          sql: `insert into proposals (id, project_id, estimate_id, status) values ($1, $2, $3, 'draft')`,
          params: [id(), projectA, estimateA],
        };
      case "contracts":
        return {
          sql: `insert into contracts (id, project_id, proposal_id, terms_text) values ($1, $2, $3, 'terms')`,
          params: [id(), projectA, proposalA],
        };
      case "change_orders":
        return {
          sql: `insert into change_orders (id, project_id, co_number, description) values ($1, $2, $3, 'new')`,
          params: [id(), projectA, 1000 + nextUniq()],
        };
      case "change_order_billings":
        return {
          sql: `insert into change_order_billings (id, invoice_id, change_order_id, billed_amount) values ($1, $2, $3, 50)`,
          params: [id(), invoiceA, coA2],
        };
      case "invoices":
        return {
          sql: `insert into invoices (id, project_id, invoice_number, status) values ($1, $2, $3, 'draft')`,
          params: [id(), projectA, 1000 + nextUniq()],
        };
      case "invoice_line_items":
        return {
          sql: `insert into invoice_line_items (id, invoice_id, description, quantity, unit_of_measure, unit_price, line_total) values ($1, $2, 'new', 1, 'ea', 5, 5)`,
          params: [id(), invoiceA],
        };
      case "payments":
        return {
          sql: `insert into payments (id, org_id, invoice_id, amount, payment_date, method) values ($1, $2, $3, 10, now(), 'cash')`,
          params: [id(), orgA, invoiceA],
        };
      case "jobs":
        return {
          sql: `insert into jobs (id, org_id, project_id, customer_id, service_address_id, job_number, title, job_type, created_by_id) values ($1, $2, $3, $4, $5, $6, 'New Job', 'remodel', $7)`,
          params: [id(), orgA, projectA, customerA, addrA, `PM-${1000 + nextUniq()}`, users.owner],
        };
      case "job_assignments":
        return {
          sql: `insert into job_assignments (id, org_id, job_id, user_id, assignment_role, assigned_by_id) values ($1, $2, $3, $4, 'technician', $5)`,
          params: [id(), orgA, jobA, users.spare, users.owner],
        };
      case "crew_groups":
        return {
          sql: `insert into crew_groups (id, org_id, name, created_by_id) values ($1, $2, $3, $4)`,
          params: [id(), orgA, `Crew ${id()}`, users.owner],
        };
      case "crew_group_members":
        return {
          sql: `insert into crew_group_members (id, org_id, crew_group_id, user_id) values ($1, $2, $3, $4)`,
          params: [id(), orgA, crewA, users.viewer],
        };
      case "site_visits":
        return { sql: `insert into site_visits (id, project_id) values ($1, $2)`, params: [id(), projectA] };
      case "job_expenses":
        return {
          sql: `insert into job_expenses (id, org_id, job_id, amount_cents, category, incurred_on, created_by_id) values ($1, $2, $3, 500, 'material', now(), $4)`,
          params: [id(), orgA, jobA, users.owner],
        };
      case "organization_settings":
        return { sql: `insert into organization_settings (id, org_id) values ($1, $2)`, params: [id(), orgA] };
      case "brand_profiles":
        return { sql: `insert into brand_profiles (id, organization_id) values ($1, $2)`, params: [id(), orgA] };
      case "brand_assets":
        return {
          sql: `insert into brand_assets (id, organization_id, brand_profile_id, type, url) values ($1, $2, $3, 'logo', 'pm://x')`,
          params: [id(), orgA, brandProfileA],
        };
      case "settings_asset_uploads":
        return {
          sql: `insert into settings_asset_uploads (id, org_id, asset_key, storage_bucket, storage_path, content_type, size_bytes) values ($1, $2, 'darkLogoUrl', 'project-files', 'pm/x.png', 'image/png', 10)`,
          params: [id(), orgA],
        };
      case "organization_invites":
        return {
          sql: `insert into organization_invites (id, org_id, email, role, token_hash, invited_by_user_id, expires_at) values ($1, $2, 'x@example.com', 'viewer', $3, $4, now() + interval '7 days')`,
          params: [id(), orgA, `pm-inv-${id()}`, users.owner],
        };
      case "password_reset_tokens":
        return {
          sql: `insert into password_reset_tokens (id, user_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '1 day')`,
          params: [id(), self, `pm-rst-${id()}`],
        };
      case "auth_refresh_tokens":
        return {
          sql: `insert into auth_refresh_tokens (id, org_id, user_id, membership_id, token_hash, expires_at) values ($1, $2, $3, $4, $5, now() + interval '7 days')`,
          params: [id(), orgA, self, membershipOwner, `pm-ref-${id()}`],
        };
      case "customer_portal_access_tokens":
        return {
          sql: `insert into customer_portal_access_tokens (id, org_id, customer_id, token_hash, expires_at) values ($1, $2, $3, $4, now() + interval '7 days')`,
          params: [id(), orgA, customerA, `pm-pat-${id()}`],
        };
      case "customer_portal_sessions":
        return {
          sql: `insert into customer_portal_sessions (id, org_id, customer_id, access_token_id, session_hash, expires_at) values ($1, $2, $3, $4, $5, now() + interval '7 days')`,
          params: [id(), orgA, customerA, portalTokenA, `pm-ps-${id()}`],
        };
      case "user_totp_credentials":
        return {
          sql: `insert into user_totp_credentials (id, user_id, secret_encrypted) values ($1, $2, 'pm-secret-2')`,
          params: [id(), self],
        };
      case "organization_billing":
        return { sql: `insert into organization_billing (org_id) values ($1)`, params: [orgA] };
      case "athena_executions":
        return {
          sql: `insert into athena_executions (id, org_id, request_id, trace_id, actor_user_id, canonical_role, request_source) values ($1, $2, $3, $4, $5, 'owner', 'test')`,
          params: [id(), orgA, `req-${id()}`, `trace-${id()}`, self],
        };
      case "athena_approvals":
        return {
          sql: `insert into athena_approvals (id, org_id, user_id, action_id, tool_id, tool_version, risk_level, expires_at, idempotency_key, input_hash, plan_id, step_id) values ($1, $2, $3, $4, 'tool', '1', 'low', now() + interval '1 day', $5, 'hash', 'plan', 'step')`,
          params: [id(), orgA, self, `act-${id()}`, `idem-${id()}`],
        };
      case "athena_audit_events":
        return {
          sql: `insert into athena_audit_events (id, org_id, event_type, actor_user_id) values ($1, $2, 'test', $3)`,
          params: [id(), orgA, self],
        };
      case "athena_memories":
        return {
          sql: `insert into athena_memories (id, org_id, scope, subject_id, kind, source_kind, confidence, visibility, created_by_actor_type, created_by_actor_id, updated_by_actor_type, updated_by_actor_id) values ($1, $2, 'organization', $3, 'fact', 'event', 0.9, 'organization', 'user', $4, 'user', $4)`,
          params: [id(), orgA, orgA, users.owner],
        };
      case "athena_events":
        return {
          sql: `insert into athena_events (id, org_id, type, version, entity_type, entity_id, actor_type, actor_id, occurred_at, payload_json, correlation_id, idempotency_key) values ($1, $2, 'test', '1', 'project', $3, 'user', $4, now(), '{}', $5, $6)`,
          params: [id(), orgA, projectA, self, `corr-${id()}`, `idem-${id()}`],
        };
      case "athena_action_idempotency":
        return {
          sql: `insert into athena_action_idempotency (id, org_id, actor_user_id, tool_id, tool_version, idempotency_key, input_hash) values ($1, $2, $3, 'tool', '1', $4, 'hash')`,
          params: [id(), orgA, self, `idem-${id()}`],
        };
      case "email_delivery_messages":
        return {
          sql: `insert into email_delivery_messages (id, org_id, provider_message_id, kind) values ($1, $2, $3, 'password_reset')`,
          params: [id(), orgA, `msg-${id()}`],
        };
      case "email_delivery_events":
        return {
          sql: `insert into email_delivery_events (id, org_id, svix_id, event_type, payload_digest) values ($1, $2, $3, 'test', $4)`,
          params: [id(), orgA, `svix-${id()}`, "b".repeat(64)],
        };
      case "change_order_line_items":
        return {
          sql: `insert into change_order_line_items (id, change_order_id, description, quantity, unit_cost, line_cost) values ($1, $2, 'new', 1, 5, 5)`,
          params: [id(), coA],
        };
      case "feature_flags":
        return {
          sql: `insert into feature_flags (id, org_id, key) values ($1, $2, $3)`,
          params: [id(), orgA, `pm-flag-${id()}`],
        };
      case "tags":
        return {
          sql: `insert into tags (id, org_id, name, slug) values ($1, $2, 'New Tag', $3)`,
          params: [id(), orgA, `pm-tag-${id()}`],
        };
      case "attachments":
        return {
          sql: `insert into attachments (id, org_id, entity_type, entity_id, kind, file_name, file_url, uploaded_by_user_id) values ($1, $2, 'project', $3, 'document', 'new.pdf', 'pm://new', $4)`,
          params: [id(), orgA, projectA, self],
        };
      case "comments":
        return {
          sql: `insert into comments (id, org_id, entity_type, entity_id, body, author_user_id) values ($1, $2, 'project', $3, 'new comment', $4)`,
          params: [id(), orgA, projectA, self],
        };
      case "activity_events":
        return {
          sql: `insert into activity_events (id, org_id, entity_type, entity_id, event_type, title, actor_user_id) values ($1, $2, 'project', $3, 'pm.test', 'New event', $4)`,
          params: [id(), orgA, projectA, self],
        };
      case "notifications":
        return {
          sql: `insert into notifications (id, org_id, entity_type, entity_id, category, title, body, created_by_user_id) values ($1, $2, 'project', $3, 'crew_update', 'New note', 'body', $4)`,
          params: [id(), orgA, projectA, self],
        };
      case "recent_items":
        return {
          sql: `insert into recent_items (id, org_id, user_id, entity_type, entity_id, title, href) values ($1, $2, $3, 'project', $4, 'New recent', '/pm-new')`,
          params: [id(), orgA, self, id()],
        };
      case "saved_views":
        return {
          sql: `insert into saved_views (id, org_id, entity_type, name, filter_json, created_by_user_id) values ($1, $2, 'project', 'New view', '{}', $3)`,
          params: [id(), orgA, self],
        };
      case "suppliers":
        return {
          sql: `insert into suppliers (id, org_id, name) values ($1, $2, 'New Supplier')`,
          params: [id(), orgA],
        };
      case "payment_disputes":
        return {
          sql: `insert into payment_disputes (id, org_id, invoice_id, attempt_id, provider_dispute_id, amount_cents, status, livemode)
                values ($1, $2, $3, $4, $5, 1000, 'needs_response', false)`,
          params: [id(), orgA, invoiceA, attemptA, `pm-dispute-${id()}`],
        };
      case "project_messages":
        // Portal plane authors as the customer; every other plane
        // attempts the staff shape authored as its session user.
        if (role === "portal") {
          return {
            sql: `insert into project_messages (id, org_id, project_id, customer_id, author_kind, author_user_id, author_name, body)
                  values ($1, $2, $3, $4, 'customer', null, 'Cust A', 'portal message')`,
            params: [id(), orgA, projectA, customerA],
          };
        }
        return {
          sql: `insert into project_messages (id, org_id, project_id, customer_id, author_kind, author_user_id, author_name, body)
                values ($1, $2, $3, $4, 'staff', $5, 'PM Staff', 'staff message')`,
          params: [id(), orgA, projectA, customerA, self],
        };
      default:
        throw new Error(`policy-matrix fixtures: no insert template for ${table}`);
    }
  }

  async function cleanup(): Promise<void> {
    // Reverse-dependency deletes by seeded org/user ids. Best-effort per
    // statement so one FK surprise does not strand the rest; the suite
    // asserts the orgs are gone afterwards.
    const orgIds = [orgA, orgB];
    const userIds = Object.values(users);
    const statements: Array<[string, unknown[]]> = [
      [`delete from payment_disputes where org_id = any($1)`, [orgIds]],
      [`delete from portal_payment_attempts where org_id = any($1)`, [orgIds]],
      [`delete from project_messages where org_id = any($1)`, [orgIds]],
      [`delete from email_delivery_events where org_id = any($1)`, [orgIds]],
      [`delete from email_delivery_messages where org_id = any($1)`, [orgIds]],
      [`delete from athena_action_idempotency where org_id = any($1)`, [orgIds]],
      [`delete from athena_events where org_id = any($1)`, [orgIds]],
      [`delete from athena_memories where org_id = any($1)`, [orgIds]],
      [`delete from athena_audit_events where org_id = any($1)`, [orgIds]],
      [`delete from athena_approvals where org_id = any($1)`, [orgIds]],
      [`delete from athena_executions where org_id = any($1)`, [orgIds]],
      [`delete from organization_billing where org_id = any($1)`, [orgIds]],
      [`delete from user_totp_credentials where user_id = any($1)`, [userIds]],
      [`delete from customer_portal_sessions where org_id = any($1)`, [orgIds]],
      [`delete from customer_portal_access_tokens where org_id = any($1)`, [orgIds]],
      [`delete from auth_refresh_tokens where org_id = any($1)`, [orgIds]],
      [`delete from password_reset_tokens where user_id = any($1)`, [userIds]],
      [`delete from organization_invites where org_id = any($1)`, [orgIds]],
      [`delete from settings_asset_uploads where org_id = any($1)`, [orgIds]],
      [`delete from brand_assets where organization_id = any($1)`, [orgIds]],
      [`delete from brand_profiles where organization_id = any($1)`, [orgIds]],
      [`delete from organization_settings where org_id = any($1)`, [orgIds]],
      [`delete from job_expenses where org_id = any($1)`, [orgIds]],
      [`delete from site_visits where project_id in (select id from projects where org_id = any($1))`, [orgIds]],
      [`delete from crew_group_members where org_id = any($1)`, [orgIds]],
      [`delete from crew_groups where org_id = any($1)`, [orgIds]],
      [`delete from job_assignments where org_id = any($1)`, [orgIds]],
      [`delete from jobs where org_id = any($1)`, [orgIds]],
      [`delete from payments where org_id = any($1)`, [orgIds]],
      [`delete from change_order_billings where invoice_id in (select i.id from invoices i join projects p on p.id = i.project_id where p.org_id = any($1))`, [orgIds]],
      [`delete from invoice_line_items where invoice_id in (select i.id from invoices i join projects p on p.id = i.project_id where p.org_id = any($1))`, [orgIds]],
      [`delete from invoices where project_id in (select id from projects where org_id = any($1))`, [orgIds]],
      [`delete from change_orders where project_id in (select id from projects where org_id = any($1))`, [orgIds]],
      [`delete from contracts where project_id in (select id from projects where org_id = any($1))`, [orgIds]],
      [`delete from proposals where project_id in (select id from projects where org_id = any($1))`, [orgIds]],
      [`delete from estimate_line_items where estimate_id in (select id from estimates where org_id = any($1))`, [orgIds]],
      [`delete from estimates where org_id = any($1)`, [orgIds]],
      [`delete from project_files where project_id in (select id from projects where org_id = any($1))`, [orgIds]],
      [`delete from projects where org_id = any($1)`, [orgIds]],
      [`delete from service_addresses where org_id = any($1)`, [orgIds]],
      [`delete from customers where org_id = any($1)`, [orgIds]],
      [`delete from organization_memberships where org_id = any($1)`, [orgIds]],
      [`delete from users where id = any($1)`, [userIds]],
      [`delete from organizations where id = any($1)`, [orgIds]],
    ];
    for (const [sql, params] of statements) {
      await admin.query(sql, params);
    }
  }

  return {
    orgA,
    orgB,
    users,
    authSubjects,
    customerA,
    customerA2,
    projectA,
    estimateOtherCustomer,
    paymentOtherCustomer,
    portalSessionId: portalSessionA,
    portalSessionHash,
    portalTokenHash,
    targets,
    updateColumns,
    insertSql,
    cleanup,
  };
}
