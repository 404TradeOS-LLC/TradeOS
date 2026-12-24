import fs from "node:fs";
import path from "node:path";

describe("S102 payment terms + billing milestones migration", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "../prisma/migrations/20261224120000_add_payment_terms_billing_milestones/migration.sql",
    ),
    "utf8",
  );
  const schema = fs.readFileSync(path.resolve(__dirname, "../prisma/schema.prisma"), "utf8");
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "../prisma/migration-manifest.json"), "utf8"),
  ) as { migrations: string[] };

  it("is additive: four new tables, one nullable invoice column, no backfill", () => {
    for (const table of [
      "proposal_payment_terms",
      "proposal_payment_schedule_rows",
      "billing_plans",
      "billing_milestones",
    ]) {
      expect(migration).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
      expect(migration).toContain(`ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY`);
    }
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS billing_milestone_id uuid");
    expect(migration).not.toMatch(/UPDATE public\.proposals|INSERT INTO public\.billing_plans/);
    expect(manifest.migrations).toContain("20261224120000_add_payment_terms_billing_milestones");
  });

  it("pins integer cents, basis points, kinds, triggers, and statuses in checks", () => {
    expect(migration).toContain("total_cents bigint NOT NULL");
    expect(migration).toContain("percent_bp BETWEEN 1 AND 10000");
    expect(migration).toContain("kind IN ('deposit', 'milestone', 'final')");
    expect(migration).toContain(
      "due_trigger IN ('on_acceptance', 'on_job_start', 'on_completion', 'fixed_date', 'manual')",
    );
    expect(migration).toContain(
      "status IN ('scheduled', 'due', 'invoiced', 'partially_paid', 'paid', 'waived', 'void')",
    );
    expect(migration).toContain("basis IN ('percent', 'fixed', 'remainder')");
    expect(migration).toContain("UNIQUE (proposal_id)");
    expect(migration).toContain("UNIQUE (change_order_id)");
  });

  it("scopes staff writes to the session org and pins parents to the same org", () => {
    for (const policy of [
      "proposal_payment_terms_write_policy",
      "proposal_payment_schedule_rows_write_policy",
      "billing_plans_write_policy",
      "billing_milestones_write_policy",
    ]) {
      expect(migration).toContain(policy);
    }
    // Commercial writes are operations-writer only (technician billing.read);
    // the technician job-trigger path is narrow + column-guarded.
    expect(migration).toContain("current_app_can_write_operations()");
    expect(migration).not.toContain("(SELECT public.current_app_can_write())");
    expect(migration).toContain("billing_milestones_job_trigger_update_policy");
    expect(migration).toContain("billing_plans_job_link_update_policy");
    expect(migration).toContain("guard_billing_milestone_technician_update");
    expect(migration).toContain("guard_billing_plan_technician_update");
    expect(migration).toContain("assignment.user_id = (SELECT public.current_app_user_id())");
    expect(migration).toContain("job.source_proposal_id = billing_plans.proposal_id");
    // FK checks bypass RLS, so the parent pin must appear in USING + WITH CHECK.
    expect(migration.split("project.org_id = proposal_payment_terms.org_id").length - 1).toBe(2);
    expect(migration.split("plan.org_id = billing_milestones.org_id").length - 1).toBe(4);
  });

  it("restricts portal reads to the verified customer and portal writes to the acceptance freeze", () => {
    for (const policy of [
      "proposal_payment_terms_customer_portal_scope_policy",
      "proposal_payment_schedule_rows_customer_portal_scope_policy",
      "billing_plans_customer_portal_scope_policy",
      "billing_milestones_customer_portal_scope_policy",
    ]) {
      expect(migration).toContain(policy);
    }
    expect(migration).toContain("AS RESTRICTIVE FOR SELECT");
    expect(migration).toContain("billing_plans_portal_acceptance_insert_policy");
    expect(migration).toContain("billing_milestones_portal_acceptance_insert_policy");
    expect(migration).toContain("current_app_portal_proposal_id()");
    expect(migration).not.toMatch(/portal_customer'[\s\S]{0,200}FOR (UPDATE|DELETE)/);
  });

  it("keeps the Prisma schema in step with the migration", () => {
    for (const model of [
      "model ProposalPaymentTerms",
      "model ProposalPaymentScheduleRow",
      "model BillingPlan",
      "model BillingMilestone",
    ]) {
      expect(schema).toContain(model);
    }
    expect(schema).toContain('billingMilestoneId String? @unique @map("billing_milestone_id")');
    expect(schema).toContain("totalCents       BigInt");
    expect(schema).toContain("amountCents   BigInt");
  });
});
