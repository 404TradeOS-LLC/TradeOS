/**
 * Policy matrix declaration — audit fix-order Step 7, Suite A
 * (bug-class audit Dec 19, 2026, Sweep 5; Billy approved the fix order
 * Dec 19, 2026 01:59 EST).
 *
 * This is the declared permission surface for every public-schema table:
 * whether RLS is enabled/forced, the exact policy inventory
 * (name / command / permissive-vs-restrictive / bound roles), and — for
 * behavioral tables — the expected outcome of select/insert/update/delete
 * for every session plane. `app/tests/policy-matrix.integration.ts`
 * enforces this declaration against a disposable Postgres with the real
 * migrations applied:
 *
 *   - Completeness guard: any RLS table or policy in the database that is
 *     not declared here (or any declaration that no longer matches the
 *     database) fails the suite. New tables/policies cannot ship
 *     undeclared; changing a policy requires updating this file in the
 *     same PR, which is the security-review forcing function.
 *   - Behavioral cells: each declared cell is executed against the real
 *     policies in a rolled-back transaction and compared.
 *
 * Session planes (roles), in row() order:
 *   anon          app role, no GUCs set (unauthenticated equivalent)
 *   owner/admin/dispatcher/estimator/technician/viewer
 *                 org A member session GUCs (app.user_id/app.org_id/app.role),
 *                 exactly as runWithDatabaseSession sets them. Canonical
 *                 roles are owner/admin/dispatcher/technician; estimator and
 *                 viewer are the legacy roles still supported by the app.
 *   foreign       owner session in org B, targeting org A rows / inserting
 *                 org A rows (cross-tenant probe)
 *   disabled      member whose membership is disabled. No session is ever
 *                 issued for this identity (auth layer rejects it; the
 *                 suite proves that separately), so at the DB layer it is
 *                 equivalent to anon: no GUCs.
 *   portal        customer-portal session for customer A in org A
 *                 (app.role='portal_customer' + portal customer/session GUCs,
 *                 as runWithPortalDatabaseSession sets them)
 *   loginLookup   pre-auth lookup plane (app.login_lookup=true), as used by
 *                 login / invite-accept / password-reset / refresh flows.
 *                 Policies on this plane are deliberately broad; the app
 *                 MUST filter by token hash / auth subject. Declared here
 *                 so the breadth is explicit and reviewed.
 *   resendWebhook legacy Resend webhook GUC probe (app.resend_webhook=true).
 *                 #927 P1 dropped the GUC policies, so this plane must gain
 *                 nothing from setting the flag; journal writes run only
 *                 through tradeos_private SECURITY DEFINER functions.
 *   background    background job identity: an active org A admin membership
 *                 session with a job session_source, as
 *                 runWithBackgroundDatabaseSession issues it (issuance and
 *                 disabled/no-membership rejection are proved separately;
 *                 cells run with the equivalent GUCs)
 *   service       service plane: BYPASSRLS/superuser connection (Supabase
 *                 service_role in deployed environments). Always allowed
 *                 at the DB layer; authorization must happen in app code
 *                 before this plane is used. Storage-bucket service-role
 *                 behavior is Suite B (see README.md in this directory).
 *
 * Cell outcomes (row() characters, one per role in the order above):
 *   A  allow — row visible / statement affects 1 row
 *   0  deny-zero — statement succeeds, affects/returns 0 rows
 *      (SELECT/UPDATE/DELETE filtered by policy; the app sees "not found")
 *   E  deny-error — RLS violation error (SQLSTATE 42501), the INSERT /
 *      WITH CHECK denial shape
 *   C  allow-constraint — policy allowed the statement and it reached a
 *      uniqueness/FK constraint (used only where a second row for the
 *      same org/user cannot exist, e.g. organization_settings insert)
 *
 * KNOWN-GAP cells: where actual policy behavior is broader (or, for
 * GAP-ESTIMATOR-CREW-MEMBER, narrower) than the secure/intended behavior,
 * the cell still asserts the ACTUAL behavior so the suite stays green, but
 * is tagged with a gap id from KNOWN_GAPS below. A gap tag is a finding,
 * not a blessing: fixing the policy means removing the tag and flipping
 * the cell in the same PR. Do not add gap tags to make a red suite green
 * without recording the finding in the PR.
 *
 * GUC trust boundary: policies read app.* GUCs that only server code sets
 * after authentication. A session that can set arbitrary GUCs can claim
 * any org/role; that is why the app role must never be exposed to
 * clients/PostgREST directly, and why disabled/foreign protection lives
 * in session issuance (proved in the suite) as well as in policies.
 */

export const POLICY_MATRIX_ROLES = [
  "anon",
  "owner",
  "admin",
  "dispatcher",
  "estimator",
  "technician",
  "viewer",
  "foreign",
  "disabled",
  "portal",
  "loginLookup",
  "resendWebhook",
  "background",
  "service",
] as const;

export type PolicyMatrixRole = (typeof POLICY_MATRIX_ROLES)[number];
export type PolicyMatrixOp = "select" | "insert" | "update" | "delete";
export const POLICY_MATRIX_OPS: readonly PolicyMatrixOp[] = [
  "select",
  "insert",
  "update",
  "delete",
];

export type CellOutcome = "allow" | "deny-zero" | "deny-error" | "allow-constraint";

export interface PolicyMatrixCell {
  outcome: CellOutcome;
  /** Set when actual behavior differs from secure/intended behavior. */
  knownGap?: KnownGapId;
}

export const KNOWN_GAPS = {
} as const;

export type KnownGapId = keyof typeof KNOWN_GAPS;

export interface PolicyDeclaration {
  name: string;
  cmd: string;
  permissive: string;
  roles: string[];
}

interface TableDeclarationBase {
  table: string;
  rls: boolean;
  forceRls: boolean;
  policies: PolicyDeclaration[];
}

export interface BehavioralTableDeclaration extends TableDeclarationBase {
  coverage: "behavioral";
  /** What the seeded target row / insert row represents. */
  targetNote: string;
  cells: Record<PolicyMatrixOp, Record<PolicyMatrixRole, PolicyMatrixCell>>;
}

export interface PendingTableDeclaration extends TableDeclarationBase {
  coverage: "pending";
  /** Why behavioral cells are not yet declared; inventory still enforced. */
  pendingReason: string;
}

export type TableDeclaration = BehavioralTableDeclaration | PendingTableDeclaration;

const OUTCOME_BY_CHAR: Record<string, CellOutcome> = {
  A: "allow",
  "0": "deny-zero",
  E: "deny-error",
  C: "allow-constraint",
};

/**
 * Decode one op row: one character per role in POLICY_MATRIX_ROLES order,
 * plus optional known-gap tags keyed by role.
 */
function row(
  encoded: string,
  knownGaps: Partial<Record<PolicyMatrixRole, KnownGapId>> = {}
): Record<PolicyMatrixRole, PolicyMatrixCell> {
  if (encoded.length !== POLICY_MATRIX_ROLES.length) {
    throw new Error(
      `policy-matrix row "${encoded}" has ${encoded.length} cells, expected ${POLICY_MATRIX_ROLES.length}`
    );
  }
  const cells = {} as Record<PolicyMatrixRole, PolicyMatrixCell>;
  POLICY_MATRIX_ROLES.forEach((role, index) => {
    const outcome = OUTCOME_BY_CHAR[encoded[index]];
    if (!outcome) {
      throw new Error(`policy-matrix row "${encoded}" has invalid cell "${encoded[index]}"`);
    }
    cells[role] = knownGaps[role] ? { outcome, knownGap: knownGaps[role] } : { outcome };
  });
  return cells;
}

export const POLICY_MATRIX: TableDeclaration[] = [
  {
    table: "_prisma_migrations",
    rls: true,
    forceRls: false,
    policies: [
    ],
    coverage: "pending",
    pendingReason: "Prisma control plane; no policies (deny-all) and app-role grants revoked by provisioning.",
  },
  {
    table: "abc_catalog_hierarchy",
    rls: true,
    forceRls: true,
    policies: [
      { name: "abc_catalog_hierarchy_ingest_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_hierarchy_ingest_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_hierarchy_ingest_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_hierarchy_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "abc_catalog_items",
    rls: true,
    forceRls: true,
    policies: [
      { name: "abc_catalog_items_ingest_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_items_ingest_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_items_ingest_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_items_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "abc_catalog_sync_runs",
    rls: true,
    forceRls: true,
    policies: [
      { name: "abc_catalog_sync_runs_ingest_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_sync_runs_ingest_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_sync_runs_ingest_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_sync_runs_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "abc_catalog_sync_state",
    rls: true,
    forceRls: true,
    policies: [
      { name: "abc_catalog_sync_state_ingest_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_sync_state_ingest_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_sync_state_ingest_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "abc_catalog_sync_state_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "abc_oauth_authorization_states",
    rls: true,
    forceRls: true,
    policies: [
    ],
    coverage: "pending",
    pendingReason: "No policies (deny-all for app role); access only via SECURITY DEFINER wrappers / service plane. Behavioral cells pending Suite A extension.",
  },
  {
    table: "activity_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "activity_events_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "activity_events_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "activity_events_portal_project_message_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "activity_events_portal_proposal_response_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "activity_events_portal_sign_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "activity_events_portal_viewed_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "activity_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "activity_events_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A event (insert: generic event_type, actor = session user; portal insert policies require portal event types)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAAEEEEEEAA"),
      update: row("0AA000000000AA"),
      delete: row("0AA000000000AA"),
    },
  },
  {
    table: "assemblies",
    rls: true,
    forceRls: true,
    policies: [
      { name: "assemblies_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "assemblies_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "assembly_items",
    rls: true,
    forceRls: true,
    policies: [
      { name: "assembly_items_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "assembly_items_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "assembly_recipe_upgrades",
    rls: true,
    forceRls: true,
    policies: [
      { name: "assembly_recipe_upgrades_insert", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "assembly_recipe_upgrades_select", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "athena_action_idempotency",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_action_idempotency_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_action_idempotency_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_action_idempotency_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_action_idempotency_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: idempotency row for owner in org A; insert: row for session user in org A",
    cells: {
      select: row("0A00000000000A"),
      insert: row("EAAAAAAEEEEEAA"),
      update: row("0A00000000000A"),
      delete: row("0A00000000000A"),
    },
  },
  {
    table: "athena_conversation_turns",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_conversation_turns_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_conversation_turns_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_conversation_turns_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena durable conversations (dark-flagged, org+user scoped); policy inventory declared, behavioral cells pending staging proof.",
  },
  {
    table: "athena_conversations",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_conversations_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_conversations_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_conversations_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_conversations_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena durable conversations (dark-flagged, org+user scoped); policy inventory declared, behavioral cells pending staging proof.",
  },
  {
    table: "athena_job_actuals",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_job_actuals_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_job_actuals_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_job_actuals_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_job_actuals_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena Q4 actuals learning facts (dark behind ATHENA_ACTUALS_LEARNING_ENABLED, owner/admin only, no portal policy); behavioral isolation covered by athena-actuals-learning.rls.integration.ts, matrix cells pending staging proof.",
  },
  {
    table: "athena_web_research_findings",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_web_research_findings_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "athena_web_research_findings_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_web_research_findings_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_web_research_findings_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_web_research_findings_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena web-research findings S-B (dark, org-scoped forced RLS, no shared cross-org cache); behavioral proof in athena-web-research-findings.rls.integration.ts, matrix cells pending S-D staging evidence.",
  },
  {
    table: "athena_alerts",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_alerts_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_alerts_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_alerts_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena supporting table; policy inventory declared, behavioral cells pending (core Athena tables are behavioral).",
  },
  {
    table: "athena_approvals",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_approvals_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_approvals_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_approvals_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: approval for owner in org A; insert: approval for session user in org A",
    cells: {
      select: row("0AAA00000000AA"),
      insert: row("EAAAAAAEEEEEAA"),
      update: row("0AAA00000000AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "athena_audit_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_audit_events_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_audit_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: audit event by owner in org A; insert: event by session user in org A",
    cells: {
      select: row("0AAA00000000AA"),
      insert: row("EAAAAAAEEEEEAA"),
      update: row("0000000000000A"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "athena_event_dead_letters",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_event_dead_letters_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_event_dead_letters_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_event_dead_letters_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena supporting table; policy inventory declared, behavioral cells pending (core Athena tables are behavioral).",
  },
  {
    table: "athena_event_deliveries",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_event_deliveries_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_event_deliveries_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_event_deliveries_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena supporting table; policy inventory declared, behavioral cells pending (core Athena tables are behavioral).",
  },
  {
    table: "athena_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_events_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: user-actor event by owner in org A; insert: user-actor event by session user in org A",
    cells: {
      select: row("0AAA00000000AA"),
      insert: row("EAAAAAAEEEEEAA"),
      update: row("0000000000000A"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "athena_execution_transitions",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_execution_transitions_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_execution_transitions_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena supporting table; policy inventory declared, behavioral cells pending (core Athena tables are behavioral).",
  },
  {
    table: "athena_executions",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_executions_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_executions_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_executions_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: execution by owner in org A; insert: execution by session user in org A",
    cells: {
      select: row("0AAA00000000AA"),
      insert: row("EAAAAAAEEEEEAA"),
      update: row("0AAA00000000AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "athena_generation_reviews",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_generation_reviews_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_generation_reviews_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena supporting table; policy inventory declared, behavioral cells pending (core Athena tables are behavioral).",
  },
  {
    table: "athena_generation_runs",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_generation_runs_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_generation_runs_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_generation_runs_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena supporting table; policy inventory declared, behavioral cells pending (core Athena tables are behavioral).",
  },
  {
    table: "athena_memories",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_memories_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "athena_memories_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_memories_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_memories_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: organization-scope memory for org A (insert reaches partial-unique constraint when allowed)",
    cells: {
      select: row("0AAAAAA00000AA"),
      insert: row("ECCCEEEEEEEECC"),
      update: row("0AAA00000000AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "athena_telemetry_records",
    rls: true,
    forceRls: true,
    policies: [
      { name: "athena_telemetry_records_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "athena_telemetry_records_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Athena supporting table; policy inventory declared, behavioral cells pending (core Athena tables are behavioral).",
  },
  {
    table: "attachments",
    rls: true,
    forceRls: true,
    policies: [
      { name: "attachments_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "attachments_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A attachment (operations-writer bucket, Dec 21 residue narrowing)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "auth_mfa_challenges",
    rls: true,
    forceRls: true,
    policies: [
      { name: "auth_mfa_challenges_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "auth_mfa_challenges_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "auth_mfa_challenges_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "TOTP full implementation (dark-flagged): self-only / self-or-login-lookup forced RLS; behavioral coverage in app/tests/totp-rls.integration.ts, matrix cells pending.",
  },
  {
    table: "auth_mfa_sessions",
    rls: true,
    forceRls: true,
    policies: [
      { name: "auth_mfa_sessions_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "auth_mfa_sessions_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "TOTP full implementation (dark-flagged): self-only / self-or-login-lookup forced RLS; behavioral coverage in app/tests/totp-rls.integration.ts, matrix cells pending.",
  },
  {
    table: "auth_security_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "auth_security_events_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "auth_security_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "TOTP full implementation (dark-flagged): self-only / self-or-login-lookup forced RLS; behavioral coverage in app/tests/totp-rls.integration.ts, matrix cells pending.",
  },
  {
    table: "auth_refresh_tokens",
    rls: true,
    forceRls: true,
    policies: [
      { name: "auth_refresh_tokens_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "auth_refresh_tokens_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "auth_refresh_tokens_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: owner refresh token; insert: token for session user in org A (owner for non-staff planes)",
    cells: {
      select: row("0AAA000000A0AA"),
      insert: row("EAAAAAAEEEAEAA"),
      update: row("0AAA000000A0AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "background_job_runs",
    rls: true,
    forceRls: true,
    policies: [
      { name: "background_job_runs_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "background_job_runs_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "background_job_runs_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S077 operator run ledger: owner/admin SELECT, org-match INSERT/UPDATE for cron spec identities; behavioral coverage in app/tests/operations.rls.integration.ts, matrix cells pending.",
  },
  {
    table: "beta_tenant_lifecycle_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "beta_tenant_lifecycle_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "beta_tenant_lifecycle_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S092 beta lifecycle surface (dark, Dec 31); policy inventory declared, behavioral cells pending — tenant isolation covered in app/tests/rls.integration.ts lane D cases.",
  },
  {
    table: "billing_milestones",
    rls: true,
    forceRls: true,
    policies: [
      { name: "billing_milestones_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "billing_milestones_job_trigger_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "billing_milestones_portal_acceptance_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "billing_milestones_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "billing_milestones_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S102 deposit/payment schedules: forced-RLS policy inventory declared; behavioral coverage in app/tests/rls.integration.ts (tenant isolation, portal read-own + acceptance insert), matrix cells pending.",
  },
  {
    table: "billing_plans",
    rls: true,
    forceRls: true,
    policies: [
      { name: "billing_plans_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "billing_plans_job_link_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "billing_plans_portal_acceptance_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "billing_plans_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "billing_plans_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S102 deposit/payment schedules: forced-RLS policy inventory declared; behavioral coverage in app/tests/rls.integration.ts (tenant isolation, portal read-own + acceptance insert), matrix cells pending.",
  },
  {
    table: "brand_assets",
    rls: true,
    forceRls: true,
    policies: [
      { name: "brand_assets_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "brand_assets_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAEEEEEEEEAA"),
      update: row("0AAA00000000AA"),
      delete: row("0AAA00000000AA"),
    },
  },
  {
    table: "brand_document_settings",
    rls: true,
    forceRls: true,
    policies: [
      { name: "brand_document_settings_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "brand_document_settings_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "brand_profiles",
    rls: true,
    forceRls: true,
    policies: [
      { name: "brand_profiles_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "brand_profiles_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A brand profile (insert reaches org-unique constraint when allowed)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("ECCCEEEEEEEECC"),
      update: row("0AAA00000000AA"),
      delete: row("0AAA00000000AA"),
    },
  },
  {
    table: "categories",
    rls: true,
    forceRls: true,
    policies: [
      { name: "categories_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "categories_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "change_order_billings",
    rls: true,
    forceRls: true,
    policies: [
      { name: "change_order_billings_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "change_order_billings_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "change_order_line_items",
    rls: true,
    forceRls: true,
    policies: [
      { name: "change_order_line_items_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "change_order_line_items_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: line on org A change order (operations-writer bucket; parent narrowed Dec 19)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "change_orders",
    rls: true,
    forceRls: true,
    policies: [
      { name: "change_orders_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "change_orders_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "codes_authority",
    rls: true,
    forceRls: true,
    policies: [
      { name: "codes_authority_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "codes_fee_review",
    rls: true,
    forceRls: true,
    policies: [
      { name: "codes_fee_review_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_fee_review_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_fee_review_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_fee_review_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "codes_job_assessment",
    rls: true,
    forceRls: true,
    policies: [
      { name: "codes_job_assessment_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_job_assessment_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_job_assessment_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_job_assessment_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "codes_jurisdiction",
    rls: true,
    forceRls: true,
    policies: [
      { name: "codes_jurisdiction_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "codes_permit_task",
    rls: true,
    forceRls: true,
    policies: [
      { name: "codes_permit_task_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_permit_task_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_permit_task_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_permit_task_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "codes_source",
    rls: true,
    forceRls: true,
    policies: [
      { name: "codes_source_ingest_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_source_ingest_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_source_ingest_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_source_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "codes_source_history",
    rls: true,
    forceRls: true,
    policies: [
      { name: "codes_source_history_ingest_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_source_history_ingest_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "codes_source_history_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "comments",
    rls: true,
    forceRls: true,
    policies: [
      { name: "comments_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "comments_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "comments_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "comments_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: org A comment authored by owner; insert: author = session user (technician insert kept, update/delete author-or-operations)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAAEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "contract_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "contract_events_portal_sign_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "contract_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "contract_events_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "contracts",
    rls: true,
    forceRls: true,
    policies: [
      { name: "contracts_portal_sign_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "contracts_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "contracts_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "cost_items",
    rls: true,
    forceRls: true,
    policies: [
      { name: "cost_items_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "cost_items_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "costbook_composite_price_benchmarks",
    rls: true,
    forceRls: true,
    policies: [
      { name: "costbook_composite_price_benchmarks_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "costbook_composite_price_benchmarks_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "costbook_research_candidates",
    rls: true,
    forceRls: true,
    policies: [
      { name: "costbook_research_candidates_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "costbook_research_candidates_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "costbook_workspace_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "costbook_workspace_events_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "costbook_workspace_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "costbook_workspaces",
    rls: true,
    forceRls: true,
    policies: [
      { name: "costbook_workspaces_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "costbook_workspaces_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "crew_group_members",
    rls: true,
    forceRls: true,
    policies: [
      { name: "crew_group_members_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "crew_group_members_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "crew_group_members_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "crew_group_members_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "crew_group_members_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: technician crew member; insert: viewer as crew member",
    cells: {
      select: row("0AAAAAA00000AA"),
      insert: row("EAAAEEEEEEEEAA"),
      update: row("0AAA00000000AA"),
      delete: row("0AAA00000000AA"),
    },
  },
  {
    table: "crew_groups",
    rls: true,
    forceRls: true,
    policies: [
      { name: "crew_groups_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "crew_groups_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "crew_groups_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "crew_groups_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "crew_groups_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00000AA"),
      insert: row("EAAAEEEEEEEEAA"),
      update: row("0AAA00000000AA"),
      delete: row("0AAA00000000AA"),
    },
  },
  {
    table: "customer_equipment",
    rls: true,
    forceRls: true,
    policies: [
      { name: "customer_equipment_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "customer_equipment_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "customer_portal_access_tokens",
    rls: true,
    forceRls: true,
    policies: [
      { name: "customer_portal_access_tokens_lookup_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "customer_portal_access_tokens_redeem_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "customer_portal_access_tokens_revoke_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "customer_portal_access_tokens_write_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: portal access token for customer A",
    cells: {
      select: row("0AAAA0000000AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "customer_portal_sessions",
    rls: true,
    forceRls: true,
    policies: [
      { name: "customer_portal_sessions_lookup_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "customer_portal_sessions_revoke_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "customer_portal_sessions_touch_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "customer_portal_sessions_write_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: portal session for customer A (portal role carries its session hash); insert: new session for customer A (staff clause operations-only since Dec 21 residue narrowing; technician select/insert denied)",
    cells: {
      select: row("0AAAA0000A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000A00AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "customers",
    rls: true,
    forceRls: true,
    policies: [
      { name: "customers_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "customers_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "customers_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "davis_bacon_determinations",
    rls: true,
    forceRls: true,
    policies: [
      { name: "davis_bacon_determinations_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "davis_bacon_determinations_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "davis_bacon_rates",
    rls: true,
    forceRls: true,
    policies: [
      { name: "davis_bacon_rates_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "davis_bacon_rates_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "divisions",
    rls: true,
    forceRls: true,
    policies: [
      { name: "divisions_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "divisions_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "email_delivery_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "email_delivery_events_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "email_delivery_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A delivery event; writes only via tradeos_private.process_resend_delivery_event (#927 P1), direct insert denied on every app plane incl. resendWebhook GUC probe",
    cells: {
      select: row("0AAAAAA00000AA"),
      insert: row("EEEEEEEEEEEEEA"),
      update: row("0000000000000A"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "email_delivery_messages",
    rls: true,
    forceRls: true,
    policies: [
      { name: "email_delivery_messages_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "email_delivery_messages_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A delivery message; writes only via tradeos_private SECURITY DEFINER functions (#927 P1), direct insert/update denied on every app plane incl. resendWebhook GUC probe",
    cells: {
      select: row("0AAAAAA00000AA"),
      insert: row("EEEEEEEEEEEEEA"),
      update: row("0000000000000A"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "email_outbox",
    rls: true,
    forceRls: true,
    policies: [
      { name: "email_outbox_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S074 sealed email outbox: insert-only tenant policy, dispatch via tradeos_private SECURITY DEFINER functions; behavioral coverage in app/tests/email-outbox.integration.ts, matrix cells pending.",
  },
  {
    table: "equipment",
    rls: true,
    forceRls: true,
    policies: [
      { name: "equipment_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "equipment_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "estimate_line_items",
    rls: true,
    forceRls: true,
    policies: [
      { name: "estimate_line_items_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "estimate_line_items_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "estimate_line_items_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "estimate_scope_clarifications",
    rls: true,
    forceRls: true,
    policies: [
      { name: "estimate_scope_clarifications_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "estimate_scope_clarifications_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "estimate_scope_clarifications_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "estimates",
    rls: true,
    forceRls: true,
    policies: [
      { name: "estimates_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "estimates_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "estimates_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "feature_flags",
    rls: true,
    forceRls: true,
    policies: [
      { name: "feature_flags_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "feature_flags_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A flag (owner/admin write bucket, Dec 21 residue narrowing)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAEEEEEEEEEAA"),
      update: row("0AA000000000AA"),
      delete: row("0AA000000000AA"),
    },
  },
  {
    table: "field_sync_records",
    rls: true,
    forceRls: true,
    policies: [
      { name: "field_sync_records_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "field_sync_records_office_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "field_sync_records_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Field offline receipt/office-review surface (dark, Dec 30); policy inventory declared, behavioral cells pending — tenant isolation covered in app/tests/rls.integration.ts field-sync cases.",
  },
  {
    table: "invoice_deliveries",
    rls: true,
    forceRls: true,
    policies: [
      { name: "invoice_deliveries_portal_viewed_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "invoice_deliveries_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "invoice_deliveries_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "invoice_line_items",
    rls: true,
    forceRls: true,
    policies: [
      { name: "invoice_line_items_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "invoice_line_items_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "invoices",
    rls: true,
    forceRls: true,
    policies: [
      { name: "invoices_portal_viewed_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "invoices_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "invoices_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "job_assignments",
    rls: true,
    forceRls: true,
    policies: [
      { name: "job_assignments_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_assignments_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_assignments_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: technician assignment; insert: spare-user assignment to org A job",
    cells: {
      select: row("0AAA0A000000AA"),
      insert: row("EAAAEEEEEEEEAA"),
      update: row("0AAA0A000000AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "job_crew_assignments",
    rls: true,
    forceRls: true,
    policies: [
      { name: "job_crew_assignments_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "job_crew_assignments_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_crew_assignments_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_crew_assignments_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_crew_assignments_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "job_equipment",
    rls: true,
    forceRls: true,
    policies: [
      { name: "job_equipment_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_equipment_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "job_expense_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "job_expense_events_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_expense_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "job_expenses",
    rls: true,
    forceRls: true,
    policies: [
      { name: "job_expenses_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_expenses_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_expenses_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "job_expenses_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: expense on org A job; insert: expense on org A job",
    cells: {
      select: row("0AAA0A000000AA"),
      insert: row("EAAAEAEEEEEEAA"),
      update: row("0AAA0A000000AA"),
      delete: row("0AAA0A000000AA"),
    },
  },
  {
    table: "jobs",
    rls: true,
    forceRls: true,
    policies: [
      { name: "jobs_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "jobs_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "jobs_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: org A job assigned to technician; insert: new org A job",
    cells: {
      select: row("0AAA0A000000AA"),
      insert: row("EAAAEEEEEEEEAA"),
      update: row("0AAA0A000000AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "knowledge_document_passage",
    rls: true,
    forceRls: true,
    policies: [
      { name: "knowledge_document_passage_ingest_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "knowledge_document_passage_ingest_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["tradeos_importer"] },
      { name: "knowledge_document_passage_ingest_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "knowledge_document_passage_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "labor_rates",
    rls: true,
    forceRls: true,
    policies: [
      { name: "labor_rates_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "labor_rates_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "material_price_audits",
    rls: true,
    forceRls: true,
    policies: [
      { name: "material_price_audits_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "material_price_audits_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "materials",
    rls: true,
    forceRls: true,
    policies: [
      { name: "materials_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "materials_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "notifications",
    rls: true,
    forceRls: true,
    policies: [
      { name: "notifications_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "notifications_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "notifications_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "notifications_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: org A notification created by owner; insert: creator = session user (org-wide inbox, no recipient column)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAAEEEEEEAA"),
      update: row("0AAAAA000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "operator_action_audit",
    rls: true,
    forceRls: true,
    policies: [
      { name: "operator_action_audit_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "operator_action_audit_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S077 append-only operator audit: owner/admin SELECT, session-bound INSERT, no UPDATE/DELETE policy; behavioral coverage in app/tests/operations.rls.integration.ts, matrix cells pending.",
  },
  {
    table: "org_payment_accounts",
    rls: true,
    forceRls: true,
    policies: [
      { name: "org_payment_accounts_portal_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "org_payment_accounts_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "org_payment_accounts_webhook_lookup_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "org_payment_accounts_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S103 portal payments sandbox (livemode fence off): forced-RLS policy inventory declared; behavioral coverage in app/tests/s103.portal-payments.integration.ts, matrix cells pending.",
  },
  {
    table: "organization_billing",
    rls: true,
    forceRls: true,
    policies: [
      { name: "organization_billing_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "organization_billing_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_billing_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A billing row (insert reaches org-unique constraint when allowed)",
    cells: {
      select: row("0AAAAAA00000AA"),
      insert: row("ECCCEEEEEEEECC"),
      update: row("0AAA00000000AA"),
      delete: row("0AAA00000000AA"),
    },
  },
  {
    table: "organization_invites",
    rls: true,
    forceRls: true,
    policies: [
      { name: "organization_invites_accept_lookup_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_invites_accept_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_invites_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_invites_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A invite",
    cells: {
      select: row("0AAA000000A0AA"),
      insert: row("EAEEEEEEEEEEEA"),
      update: row("0A00000000A00A"),
      delete: row("0A00000000000A"),
    },
  },
  {
    table: "organization_membership_audits",
    rls: true,
    forceRls: true,
    policies: [
      { name: "membership_audits_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "membership_audits_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "organization_memberships",
    rls: true,
    forceRls: true,
    policies: [
      { name: "memberships_login_lookup_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "memberships_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "memberships_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: technician membership in org A; insert: spare user into org A",
    cells: {
      select: row("0AAA0A000000AA"),
      insert: row("EAAEEEEEEEEEAA"),
      update: row("0AA000000000AA"),
      delete: row("0AA000000000AA"),
    },
  },
  {
    table: "organization_onboarding_states",
    rls: true,
    forceRls: true,
    policies: [
      { name: "organization_onboarding_states_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_onboarding_states_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_onboarding_states_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_onboarding_states_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "organization_pricing_policies",
    rls: true,
    forceRls: true,
    policies: [
      { name: "organization_pricing_policies_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_pricing_policies_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_pricing_policies_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S081 pricing policy versions: owner/admin full read/write, dispatcher/estimator read of ever-activated rows only, no DELETE policy; behavioral coverage in app/tests/pricing-policy.rls.integration.ts, matrix cells pending.",
  },
  {
    table: "organization_pricing_policy_audit",
    rls: true,
    forceRls: true,
    policies: [
      { name: "organization_pricing_policy_audit_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_pricing_policy_audit_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S081 append-only pricing-policy audit: owner/admin SELECT, session-bound INSERT, no UPDATE/DELETE policy; behavioral coverage in app/tests/pricing-policy.rls.integration.ts, matrix cells pending.",
  },
  {
    // S101: per-user tour progress, own-row RLS (org AND user) on every
    // command. Behavioral cells land with the staging evidence run.
    table: "user_tour_states",
    rls: true,
    forceRls: true,
    policies: [
      { name: "user_tour_states_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "user_tour_states_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "user_tour_states_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "user_tour_states_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S101 supporting tenant surface; policy inventory declared, behavioral cells pending staging evidence (money/token/tenant surfaces prioritized).",
  },
  {
    table: "organization_settings",
    rls: true,
    forceRls: true,
    policies: [
      { name: "organization_settings_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "organization_settings_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organization_settings_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A settings (insert reaches org-unique constraint when allowed)",
    cells: {
      select: row("0AAAAAA00000AA"),
      insert: row("ECCCEEEEEEEECC"),
      update: row("0AAA00000000AA"),
      delete: row("0AAA00000000AA"),
    },
  },
  {
    table: "organizations",
    rls: true,
    forceRls: true,
    policies: [
      { name: "organizations_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organizations_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "organizations_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: org A; insert: brand-new org (provisioning plane tested separately)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EEEEEEEEEEEEEA"),
      update: row("0AAA00000000AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "password_reset_tokens",
    rls: true,
    forceRls: true,
    policies: [
      { name: "password_reset_tokens_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "password_reset_tokens_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "password_reset_tokens_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: owner reset token; insert: token for session user (owner for non-staff planes)",
    cells: {
      select: row("0A00000000A00A"),
      insert: row("EAAAAAAAEEAEAA"),
      update: row("0A00000000A00A"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "payment_disputes",
    rls: true,
    forceRls: true,
    policies: [
      { name: "payment_disputes_owner_admin_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "payment_disputes_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A dispute on invoice A (dark-gate B1: owner/admin only, portal silent, livemode fence off)",
    cells: {
      select: row("0AA000000000AA"),
      insert: row("EAAEEEEEEEEEAA"),
      update: row("0AA000000000AA"),
      delete: row("0AA000000000AA"),
    },
  },
  {
    table: "payment_refunds",
    rls: true,
    forceRls: true,
    policies: [
      { name: "payment_refunds_portal_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "payment_refunds_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "payment_refunds_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S103 portal payments sandbox (livemode fence off): forced-RLS policy inventory declared; behavioral coverage in app/tests/s103.portal-payments.integration.ts, matrix cells pending.",
  },
  {
    table: "payments",
    rls: true,
    forceRls: true,
    policies: [
      { name: "payments_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "payments_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "payments_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "portal_payment_attempts",
    rls: true,
    forceRls: true,
    policies: [
      { name: "portal_payment_attempts_admin_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "portal_payment_attempts_portal_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "portal_payment_attempts_portal_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "portal_payment_attempts_portal_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "portal_payment_attempts_staff_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S103 portal payments sandbox (livemode fence off): forced-RLS policy inventory declared; behavioral coverage in app/tests/s103.portal-payments.integration.ts, matrix cells pending.",
  },
  {
    table: "project_closeouts",
    rls: true,
    forceRls: true,
    policies: [
      { name: "project_closeouts_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "project_closeouts_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_closeouts_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_closeouts_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_closeouts_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "project_files",
    rls: true,
    forceRls: true,
    policies: [
      { name: "project_files_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_files_technician_photo_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_files_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "project_messages",
    rls: true,
    forceRls: true,
    policies: [
      { name: "project_messages_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "project_messages_portal_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_messages_portal_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_messages_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_messages_staff_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_messages_staff_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: staff message exchanged with customer A on project A; insert: staff shape authored as session user (portal plane: customer shape as customer A); update patches staff_read_at same-value (read-stamp trigger). Dark-gate A1: portal scope binds exchanged-with customer, relink scenario in rls.integration.ts.",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEAEEAA"),
      update: row("0AAAA0000A00AA"),
      delete: row("0000000000000A"),
    },
  },
  {
    table: "project_tasks",
    rls: true,
    forceRls: true,
    policies: [
      { name: "project_tasks_assigned_technician_update", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_tasks_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_tasks_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "project_takeoff_applications",
    rls: true,
    forceRls: true,
    policies: [
      { name: "project_takeoff_applications_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "project_takeoff_applications_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_takeoff_applications_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S065 takeoff tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized). Revisions/applications are insert-only by design (no update/delete policy).",
  },
  {
    table: "project_takeoff_revisions",
    rls: true,
    forceRls: true,
    policies: [
      { name: "project_takeoff_revisions_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "project_takeoff_revisions_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_takeoff_revisions_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S065 takeoff tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized). Revisions/applications are insert-only by design (no update/delete policy).",
  },
  {
    table: "project_takeoffs",
    rls: true,
    forceRls: true,
    policies: [
      { name: "project_takeoffs_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "project_takeoffs_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_takeoffs_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "project_takeoffs_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S065 takeoff tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized). Revisions/applications are insert-only by design (no update/delete policy).",
  },
  {
    table: "projects",
    rls: true,
    forceRls: true,
    policies: [
      { name: "projects_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "projects_portal_proposal_award_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "projects_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "projects_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "proposal_allowances",
    rls: true,
    forceRls: true,
    policies: [
      { name: "proposal_allowances_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "proposal_allowances_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "proposal_allowances_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "proposal_deliveries",
    rls: true,
    forceRls: true,
    policies: [
      { name: "proposal_deliveries_portal_response_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "proposal_deliveries_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "proposal_deliveries_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "proposal_payment_schedule_rows",
    rls: true,
    forceRls: true,
    policies: [
      { name: "proposal_payment_schedule_rows_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "proposal_payment_schedule_rows_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "proposal_payment_schedule_rows_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S102 deposit/payment schedules: forced-RLS policy inventory declared; behavioral coverage in app/tests/rls.integration.ts (tenant isolation, portal read-own + acceptance insert), matrix cells pending.",
  },
  {
    table: "proposal_payment_terms",
    rls: true,
    forceRls: true,
    policies: [
      { name: "proposal_payment_terms_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "proposal_payment_terms_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "proposal_payment_terms_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S102 deposit/payment schedules: forced-RLS policy inventory declared; behavioral coverage in app/tests/rls.integration.ts (tenant isolation, portal read-own + acceptance insert), matrix cells pending.",
  },
  {
    table: "proposal_selections",
    rls: true,
    forceRls: true,
    policies: [
      { name: "proposal_selections_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "proposal_selections_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "proposal_selections_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "proposals",
    rls: true,
    forceRls: true,
    policies: [
      { name: "proposals_portal_response_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "proposals_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "proposals_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "punch_items",
    rls: true,
    forceRls: true,
    policies: [
      { name: "punch_items_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "punch_items_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "punch_items_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "punch_items_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "punch_items_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "recent_items",
    rls: true,
    forceRls: true,
    policies: [
      { name: "recent_items_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "recent_items_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: org A recent item owned by owner; insert: user = session user (per-user write binding)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAAEEEEEEAA"),
      update: row("0A00000000000A"),
      delete: row("0A00000000000A"),
    },
  },
  {
    table: "regions",
    rls: true,
    forceRls: true,
    policies: [
      { name: "regions_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "regions_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "support_feedback_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "support_feedback_events_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "support_feedback_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S093 feedback triage audit (dark, Dec 31); policy inventory declared, behavioral cells pending — tenant isolation covered in app/tests/rls.integration.ts lane D cases.",
  },
  {
    table: "support_feedback_items",
    rls: true,
    forceRls: true,
    policies: [
      { name: "support_feedback_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "support_feedback_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "support_feedback_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "S093 feedback queue (dark, Dec 31); policy inventory declared, behavioral cells pending — tenant isolation covered in app/tests/rls.integration.ts lane D cases.",
  },
  {
    table: "saved_views",
    rls: true,
    forceRls: true,
    policies: [
      { name: "saved_views_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "saved_views_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "saved_views_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "saved_views_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: org A view created by owner; insert: creator = session user (update/delete creator-or-operations)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAAEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "service_addresses",
    rls: true,
    forceRls: true,
    policies: [
      { name: "service_addresses_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "service_addresses_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "service_agreements",
    rls: true,
    forceRls: true,
    policies: [
      { name: "service_agreements_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "service_agreements_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "settings_asset_uploads",
    rls: true,
    forceRls: true,
    policies: [
      { name: "settings_asset_uploads_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "settings_asset_uploads_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "settings_asset_uploads_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAEEEEEEEEAA"),
      update: row("0AAA00000000AA"),
      delete: row("0AAA00000000AA"),
    },
  },
  {
    table: "site_visit_crew_assignments",
    rls: true,
    forceRls: true,
    policies: [
      { name: "site_visit_crew_assignments_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "site_visit_crew_assignments_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "site_visit_crew_assignments_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "site_visit_crew_assignments_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "site_visit_crew_assignments_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "site_visits",
    rls: true,
    forceRls: true,
    policies: [
      { name: "site_visits_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "site_visits_technician_capture_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "site_visits_technician_capture_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "site_visits_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A row (insert: new org A row); technician fixture is actively assigned to a job on the project, so capture insert/update allow (role coherence Dec 27), delete still denies",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAAEEEEEEAA"),
      update: row("0AAAAA000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "stripe_webhook_events",
    rls: true,
    forceRls: true,
    policies: [
      { name: "stripe_webhook_events_connect_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "stripe_webhook_events_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "stripe_webhook_events_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "subcategories",
    rls: true,
    forceRls: true,
    policies: [
      { name: "subcategories_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "subcategories_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "subcontractors",
    rls: true,
    forceRls: true,
    policies: [
      { name: "subcontractors_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "subcontractors_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "supplier_price_observations",
    rls: true,
    forceRls: true,
    policies: [
      { name: "supplier_price_observations_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "supplier_price_observations_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "supplier_price_updates",
    rls: true,
    forceRls: true,
    policies: [
      { name: "supplier_price_updates_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "supplier_price_updates_review_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "supplier_price_updates_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "supplier_products",
    rls: true,
    forceRls: true,
    policies: [
      { name: "supplier_products_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "supplier_products_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Costbook/catalog/reference surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "suppliers",
    rls: true,
    forceRls: true,
    policies: [
      { name: "suppliers_global_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "suppliers_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "suppliers_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A supplier (costbook-manage owner/admin bucket; global org-less row not targeted)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAEEEEEEEEEAA"),
      update: row("0AA000000000AA"),
      delete: row("0AA000000000AA"),
    },
  },
  {
    table: "tag_assignments",
    rls: true,
    forceRls: true,
    policies: [
      { name: "tag_assignments_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "tag_assignments_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
  {
    table: "tags",
    rls: true,
    forceRls: true,
    policies: [
      { name: "tags_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "tags_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target/insert: org A tag (operations-writer bucket, Dec 21 residue narrowing)",
    cells: {
      select: row("0AAAAAA00A00AA"),
      insert: row("EAAAAEEEEEEEAA"),
      update: row("0AAAA0000000AA"),
      delete: row("0AAAA0000000AA"),
    },
  },
  {
    table: "team_time_events",
    rls: true,
    forceRls: true,
    policies: [
    ],
    coverage: "pending",
    pendingReason: "No policies (deny-all for app role); access only via SECURITY DEFINER wrappers / service plane. Behavioral cells pending Suite A extension.",
  },
  {
    table: "team_time_live_locations",
    rls: true,
    forceRls: true,
    policies: [
    ],
    coverage: "pending",
    pendingReason: "No policies (deny-all for app role); access only via SECURITY DEFINER wrappers / service plane. Behavioral cells pending Suite A extension.",
  },
  {
    table: "team_time_location_stops",
    rls: true,
    forceRls: true,
    policies: [
    ],
    coverage: "pending",
    pendingReason: "No policies (deny-all for app role); access only via SECURITY DEFINER wrappers / service plane. Behavioral cells pending Suite A extension.",
  },
  {
    table: "team_time_profiles",
    rls: true,
    forceRls: true,
    policies: [
    ],
    coverage: "pending",
    pendingReason: "No policies (deny-all for app role); access only via SECURITY DEFINER wrappers / service plane. Behavioral cells pending Suite A extension.",
  },
  {
    table: "team_time_shifts",
    rls: true,
    forceRls: true,
    policies: [
    ],
    coverage: "pending",
    pendingReason: "No policies (deny-all for app role); access only via SECURITY DEFINER wrappers / service plane. Behavioral cells pending Suite A extension.",
  },
  {
    table: "user_totp_recovery_codes",
    rls: true,
    forceRls: true,
    policies: [
      { name: "user_totp_recovery_codes_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "user_totp_recovery_codes_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "TOTP full implementation (dark-flagged): self-only / self-or-login-lookup forced RLS; behavioral coverage in app/tests/totp-rls.integration.ts, matrix cells pending.",
  },
  {
    table: "user_totp_credentials",
    rls: true,
    forceRls: true,
    policies: [
      { name: "user_totp_credentials_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "user_totp_credentials_write_policy", cmd: "ALL", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: owner TOTP credential; insert: credential for session user (owner for non-staff planes)",
    cells: {
      select: row("0A00000000000A"),
      insert: row("ECAAAAAAEEEEAC"),
      update: row("0A00000000000A"),
      delete: row("0A00000000000A"),
    },
  },
  {
    table: "users",
    rls: true,
    forceRls: true,
    policies: [
      { name: "users_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "users_login_lookup_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "users_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "users_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "behavioral",
    targetNote: "target: org A owner user; insert: brand-new user",
    cells: {
      select: row("0AAA000000A0AA"),
      insert: row("EEEEEEEEEEEEEA"),
      update: row("0AA000000000AA"),
      delete: row("0000000000000C"),
    },
  },
  {
    table: "warranty_records",
    rls: true,
    forceRls: true,
    policies: [
      { name: "warranty_records_customer_portal_scope_policy", cmd: "SELECT", permissive: "RESTRICTIVE", roles: ["public"] },
      { name: "warranty_records_delete_policy", cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "warranty_records_insert_policy", cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "warranty_records_select_policy", cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"] },
      { name: "warranty_records_update_policy", cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"] },
    ],
    coverage: "pending",
    pendingReason: "Supporting tenant surface; policy inventory declared, behavioral cells pending (money/token/tenant surfaces prioritized).",
  },
];
