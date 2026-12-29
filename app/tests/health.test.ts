jest.mock("../db/client", () => {
  const queryRawUnsafe = jest.fn();
  const transaction = jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback({ $queryRawUnsafe: queryRawUnsafe }));
  const basePrisma = {
    $queryRawUnsafe: queryRawUnsafe,
    // The probe runs inside one transaction (SET LOCAL statement_timeout
    // + SELECT 1 + schema lookup); the transaction delegates to the same
    // $queryRawUnsafe mock so existing call assertions keep working.
    $transaction: transaction,
  };
  return { basePrisma };
});

jest.mock("../backend/logging", () => ({ logError: jest.fn(), logWarn: jest.fn() }));

import { basePrisma } from "../db/client";
import { logError, logWarn } from "../backend/logging";
import {
  FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS,
  buildHealthPayload,
  checkReadiness,
  resolveDatabaseProjectRef,
  resolveRuntimeEnvironment,
} from "../backend/health";

const queryRawUnsafe = basePrisma.$queryRawUnsafe as jest.Mock;
const transaction = basePrisma.$transaction as jest.Mock;
const mockedLogError = logError as jest.Mock;
const mockedLogWarn = logWarn as jest.Mock;

describe("production health surfaces", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.VERCEL_GIT_COMMIT_SHA;
    delete process.env.GIT_COMMIT_SHA;
    delete process.env.VERCEL_ENV;
    delete process.env.DATABASE_URL;
    delete process.env.SUPABASE_URL;
  });

  it("builds a dependency-free liveness payload", () => {
    process.env.GIT_COMMIT_SHA = "abc123";
    const payload = buildHealthPayload(new Date("2026-08-12T22:00:00.000Z"));
    expect(payload.status).toBe("ok");
    expect(payload.service).toBe("tradeos-costbook-api");
    expect(payload.timestamp).toBe("2026-08-12T22:00:00.000Z");
    expect(payload.commitSha).toBe("abc123");
    expect(payload.uptimeSeconds).toEqual(expect.any(Number));
    expect(queryRawUnsafe).not.toHaveBeenCalled();
  });

  it("publishes the Vercel environment on the liveness payload, and omits it when unrecognized", () => {
    process.env.VERCEL_ENV = "preview";
    expect(buildHealthPayload(new Date("2026-08-12T22:00:00.000Z")).environment).toBe("preview");
    process.env.VERCEL_ENV = "production";
    expect(buildHealthPayload(new Date("2026-08-12T22:00:00.000Z")).environment).toBe("production");
    delete process.env.VERCEL_ENV;
    expect(buildHealthPayload(new Date("2026-08-12T22:00:00.000Z")).environment).toBeUndefined();
  });

  it("recognizes only the exact Vercel environment values", () => {
    expect(resolveRuntimeEnvironment({ VERCEL_ENV: "preview" } as NodeJS.ProcessEnv)).toBe("preview");
    expect(resolveRuntimeEnvironment({ VERCEL_ENV: "production" } as NodeJS.ProcessEnv)).toBe("production");
    expect(resolveRuntimeEnvironment({ VERCEL_ENV: "development" } as NodeJS.ProcessEnv)).toBe("development");
    expect(resolveRuntimeEnvironment({} as NodeJS.ProcessEnv)).toBeUndefined();
    expect(resolveRuntimeEnvironment({ VERCEL_ENV: "" } as NodeJS.ProcessEnv)).toBeUndefined();
    expect(resolveRuntimeEnvironment({ VERCEL_ENV: "staging" } as NodeJS.ProcessEnv)).toBeUndefined();
    expect(resolveRuntimeEnvironment({ VERCEL_ENV: "Preview" } as NodeJS.ProcessEnv)).toBeUndefined();
    expect(resolveRuntimeEnvironment({ VERCEL_ENV: "PRODUCTION" } as NodeJS.ProcessEnv)).toBeUndefined();
  });

  it("reports ready when the database probe succeeds", async () => {
    process.env.DATABASE_URL = "postgresql://app:example@db.qfbgdkbamfaasmtjfyru.supabase.co:5432/postgres";
    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockResolvedValueOnce([
      { table_name: "estimates", column_name: "tax_pct" },
      { table_name: "estimates", column_name: "tax_amount" },
      { table_name: "invoices", column_name: "subtotal" },
      { table_name: "invoices", column_name: "tax_pct" },
      { table_name: "invoices", column_name: "tax_amount" },
      { table_name: "contracts", column_name: "contract_amount" },
      { table_name: "contracts", column_name: "snapshot_json" },
      { table_name: "contracts", column_name: "signature_user_agent_reported" },
      { table_name: "job_expenses", column_name: "payment_responsibility" },
      { table_name: "job_expenses", column_name: "receipt_storage_path" },
      { table_name: "job_expenses", column_name: "idempotency_key" },
      { table_name: "job_expenses", column_name: "voided_at" },
      { table_name: "job_expense_events", column_name: "expense_id" },
      // S072 generalized contract: the 21 Tier-1 additions from the
      // derivation record (docs/architecture/S072_FRONTEND_CRITICAL_CONTRACT.md).
      { table_name: "contracts", column_name: "signature_ip_reported" },
      { table_name: "proposals", column_name: "final_price" },
      { table_name: "proposals", column_name: "idempotency_key" },
      { table_name: "proposals", column_name: "idempotency_hash" },
      { table_name: "invoices", column_name: "create_request_key" },
      { table_name: "invoices", column_name: "create_request_hash" },
      { table_name: "invoices", column_name: "viewed_at" },
      { table_name: "invoices", column_name: "notes" },
      { table_name: "proposals", column_name: "signer_name" },
      { table_name: "proposals", column_name: "signer_email" },
      { table_name: "proposals", column_name: "signature_data_url" },
      { table_name: "proposals", column_name: "signed_at" },
      { table_name: "proposals", column_name: "declined_reason" },
      { table_name: "proposals", column_name: "signature_ip_reported" },
      { table_name: "proposals", column_name: "signature_user_agent_reported" },
      { table_name: "jobs", column_name: "source_proposal_id" },
      { table_name: "jobs", column_name: "accepted_baseline_json" },
      { table_name: "customers", column_name: "deleted_at" },
      { table_name: "estimates", column_name: "exclusions_reviewed_at" },
      { table_name: "estimates", column_name: "price_sources_reviewed_at" },
      { table_name: "estimate_line_items", column_name: "taxable" },
      { table_name: "estimate_line_items", column_name: "source_key" },
      { table_name: "site_visits", column_name: "scheduled_at" },
      { table_name: "site_visits", column_name: "captured_at" },
      { table_name: "crew_groups", column_name: "lead_user_id" },
      { table_name: "crew_group_members", column_name: "removed_at" },
      { table_name: "job_crew_assignments", column_name: "assignment_ids" },
      { table_name: "site_visit_crew_assignments", column_name: "member_user_ids" },
      { table_name: "site_visit_crew_assignments", column_name: "lead_user_id" },
            { table_name: "email_outbox", column_name: "sealed_payload" },
      { table_name: "proposal_payment_terms", column_name: "total_cents" },
      { table_name: "proposal_payment_schedule_rows", column_name: "amount_cents" },
      { table_name: "billing_plans", column_name: "total_cents" },
      { table_name: "billing_milestones", column_name: "amount_cents" },
      { table_name: "invoices", column_name: "billing_milestone_id" },
      { table_name: "invoices", column_name: "billing_cap_override_reason" },
      { table_name: "projects", column_name: "budget_amount" },
      { table_name: "projects", column_name: "timeline" },
      { table_name: "projects", column_name: "source" },
      { table_name: "projects", column_name: "qualified_at" },
      { table_name: "project_messages", column_name: "body" },
      { table_name: "project_messages", column_name: "staff_read_at" },
      { table_name: "project_messages", column_name: "customer_read_at" },
    ]);
    const payload = await checkReadiness(new Date("2026-08-12T22:00:00.000Z"));
    expect(queryRawUnsafe).toHaveBeenCalledWith("SET LOCAL statement_timeout = '5s'");
    // The probe transaction budgets connection acquisition at the same
    // 5 s as the outer race: Prisma's interactive-transaction default
    // maxWait is 2,000 ms, and with a one-connection pool that would 503
    // /ready early under ordinary contention.
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { maxWait: 5_000 });
    expect(queryRawUnsafe).toHaveBeenCalledWith("SELECT 1");
    expect(payload.status).toBe("ready");
    expect(payload.checks.database.status).toBe("ok");
    expect(payload.checks.database.projectRef).toBe("qfbgdkbamfaasmtjfyru");
    expect(payload.checks.schema.status).toBe("ok");
    // Additive S072 field: the probe checked all 56 frontend-critical pairs.
    expect(payload.checks.schema.checkedColumns).toBe(56);
    expect(payload.checks.database.latencyMs).toEqual(expect.any(Number));
    expect(mockedLogError).not.toHaveBeenCalled();
  });

  it("identifies the data plane from a pooled DATABASE_URL or SUPABASE_URL, and omits it when neither parses", () => {
    expect(resolveDatabaseProjectRef({
      DATABASE_URL: "postgresql://postgres.qfbgdkbamfaasmtjfyru@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
    } as NodeJS.ProcessEnv)).toBe("qfbgdkbamfaasmtjfyru");
    expect(resolveDatabaseProjectRef({
      SUPABASE_URL: "https://qfbgdkbamfaasmtjfyru.supabase.co",
    } as NodeJS.ProcessEnv)).toBe("qfbgdkbamfaasmtjfyru");
    expect(resolveDatabaseProjectRef({} as NodeJS.ProcessEnv)).toBeUndefined();
    expect(resolveDatabaseProjectRef({ DATABASE_URL: "not-a-url" } as NodeJS.ProcessEnv)).toBeUndefined();
  });

  it("refuses an unverified DATABASE_URL even when SUPABASE_URL claims staging", () => {
    const stagingUrl = "https://qfbgdkbamfaasmtjfyru.supabase.co";
    const ambiguousDatabaseUrls = [
      "not-a-url",
      "postgresql://app@db.example.com:5432/postgres",
      "https://db.qfbgdkbamfaasmtjfyru.supabase.co/postgres",
      "postgresql://app@aws-0-us-east-2.pooler.supabase.com:6543/postgres",
      "postgresql://app@db.qfbgdkbamfaasmtjfyru.supabase.co:5432/postgres?host=db.kssaceuetdjwfqnbzhly.supabase.co",
    ];
    for (const databaseUrl of ambiguousDatabaseUrls) {
      expect(resolveDatabaseProjectRef({
        DATABASE_URL: databaseUrl,
        SUPABASE_URL: stagingUrl,
      } as NodeJS.ProcessEnv)).toBeUndefined();
    }
    expect(resolveDatabaseProjectRef({
      DATABASE_URL: "postgresql://app@db.kssaceuetdjwfqnbzhly.supabase.co:5432/postgres",
      SUPABASE_URL: stagingUrl,
    } as NodeJS.ProcessEnv)).toBe("kssaceuetdjwfqnbzhly");
  });

  it("retries the probe and reports ready when a later attempt succeeds", async () => {
    process.env.DATABASE_URL = "postgresql://app:example@db.qfbgdkbamfaasmtjfyru.supabase.co:5432/postgres";
    const allColumns = FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS.map(([table, column]) => ({
      table_name: table,
      column_name: column,
    }));
    // First attempt fails like the transient pooler auth rejection
    // (issue #1111: Prisma P1000 on the first connection after idle).
    queryRawUnsafe.mockRejectedValueOnce(new Error("Authentication failed against database server"));
    // Second attempt succeeds.
    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockResolvedValueOnce(allColumns);

    const payload = await checkReadiness(new Date("2026-08-12T22:00:00.000Z"));

    expect(transaction).toHaveBeenCalledTimes(2);
    expect(payload.status).toBe("ready");
    expect(payload.checks.database.status).toBe("ok");
    expect(payload.checks.database.projectRef).toBe("qfbgdkbamfaasmtjfyru");
    expect(payload.checks.schema.status).toBe("ok");
    expect(payload.checks.schema.checkedColumns).toBe(56);
    expect(mockedLogWarn).toHaveBeenCalledTimes(1);
    expect(mockedLogWarn).toHaveBeenCalledWith(
      "health.readiness_attempt_failed",
      expect.objectContaining({ attempt: 1, maxAttempts: 3 }),
    );
    expect(mockedLogError).not.toHaveBeenCalled();
  });

  it("does not retry when schema columns are missing", async () => {
    process.env.DATABASE_URL = "postgresql://app:example@db.qfbgdkbamfaasmtjfyru.supabase.co:5432/postgres";
    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockResolvedValueOnce([{ table_name: "estimates", column_name: "tax_pct" }]);

    const payload = await checkReadiness(new Date("2026-08-12T22:00:00.000Z"));

    expect(payload.status).toBe("not_ready");
    expect(payload.checks.database.status).toBe("ok");
    expect(payload.checks.schema).toEqual(expect.objectContaining({
      status: "error",
      missingColumns: expect.arrayContaining(["estimates.tax_amount", "invoices.tax_pct"]),
    }));
    // A real schema gap will not heal on retry: exactly one probe attempt.
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(mockedLogWarn).not.toHaveBeenCalled();
    expect(mockedLogError).toHaveBeenCalledWith(
      "health.readiness_failed",
      expect.objectContaining({ component: "schema" }),
    );
  });

  it("reports not_ready when site_visits.scheduled_at is missing (Dec 14, 2026 incident)", async () => {
    const allButScheduledAt = FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS
      .filter(([table, column]) => !(table === "site_visits" && column === "scheduled_at"))
      .map(([table, column]) => ({ table_name: table, column_name: column }));
    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockResolvedValueOnce(allButScheduledAt);

    const payload = await checkReadiness(new Date("2026-12-14T19:00:00.000Z"));

    expect(payload.status).toBe("not_ready");
    expect(payload.checks.schema).toEqual(expect.objectContaining({
      status: "error",
      checkedColumns: 56,
      missingColumns: ["site_visits.scheduled_at"],
    }));
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it("fails closed and logs when the database probe fails", async () => {
    // Persistent failure: every attempt rejects, so all three attempts
    // run before the service reports not_ready.
    queryRawUnsafe.mockRejectedValue(new Error("database unavailable"));
    const payload = await checkReadiness(new Date("2026-08-12T22:00:00.000Z"));
    expect(transaction).toHaveBeenCalledTimes(3);
    expect(payload.status).toBe("not_ready");
    expect(payload.checks.database.status).toBe("error");
    expect(mockedLogWarn).toHaveBeenCalledTimes(2);
    expect(mockedLogWarn).toHaveBeenCalledWith(
      "health.readiness_attempt_failed",
      expect.objectContaining({ attempt: 1, maxAttempts: 3, error: "database unavailable" }),
    );
    expect(mockedLogWarn).toHaveBeenCalledWith(
      "health.readiness_attempt_failed",
      expect.objectContaining({ attempt: 2, maxAttempts: 3, error: "database unavailable" }),
    );
    expect(mockedLogError).toHaveBeenCalledWith(
      "health.readiness_failed",
      expect.objectContaining({ component: "database", error: "database unavailable" }),
    );
  });

  it("fails closed within ~16s when the database probe hangs on every attempt", async () => {
    // A hung database must 503 instead of holding the function: each
    // probe attempt is bounded by the statement timeout server-side and
    // by the application-level race, and the bounded retry runs at most
    // three attempts (3 x 5 s + 2 x 500 ms backoff) before giving up.
    jest.useFakeTimers();
    try {
      queryRawUnsafe.mockImplementation(() => new Promise(() => undefined));
      const pending = checkReadiness(new Date("2026-08-12T22:00:00.000Z"));
      await jest.advanceTimersByTimeAsync(16_500);
      const payload = await pending;
      expect(transaction).toHaveBeenCalledTimes(3);
      expect(payload.status).toBe("not_ready");
      expect(payload.checks.database.status).toBe("error");
      expect(mockedLogWarn).toHaveBeenCalledTimes(2);
      expect(mockedLogError).toHaveBeenCalledWith(
        "health.readiness_failed",
        expect.objectContaining({ component: "database", error: "readiness probe timed out" }),
      );
    } finally {
      queryRawUnsafe.mockReset();
      jest.useRealTimers();
    }
  });

  it("fails closed when dashboard-critical schema columns are missing", async () => {
    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockResolvedValueOnce([{ table_name: "estimates", column_name: "tax_pct" }]);

    const payload = await checkReadiness(new Date("2026-08-12T22:00:00.000Z"));

    expect(payload.status).toBe("not_ready");
    expect(payload.checks.database.status).toBe("ok");
    expect(payload.checks.schema).toEqual(expect.objectContaining({
      status: "error",
      missingColumns: expect.arrayContaining(["estimates.tax_amount", "invoices.tax_pct"]),
    }));
    expect(mockedLogError).toHaveBeenCalledWith(
      "health.readiness_failed",
      expect.objectContaining({ component: "schema" }),
    );
  });

  it("fails closed when expense migration columns are missing", async () => {
    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockResolvedValueOnce([
      { table_name: "estimates", column_name: "tax_pct" },
      { table_name: "estimates", column_name: "tax_amount" },
      { table_name: "invoices", column_name: "subtotal" },
      { table_name: "invoices", column_name: "tax_pct" },
      { table_name: "invoices", column_name: "tax_amount" },
      { table_name: "contracts", column_name: "contract_amount" },
      { table_name: "contracts", column_name: "snapshot_json" },
      { table_name: "contracts", column_name: "signature_user_agent_reported" },
    ]);

    const payload = await checkReadiness(new Date("2026-08-12T22:00:00.000Z"));

    expect(payload.status).toBe("not_ready");
    expect(payload.checks.database.status).toBe("ok");
    expect(payload.checks.schema).toEqual(expect.objectContaining({
      status: "error",
      missingColumns: expect.arrayContaining([
        "job_expenses.payment_responsibility",
        "job_expense_events.expense_id",
      ]),
    }));
  });

  it("fails closed when a generalized-contract column is missing (proposal price, invoice idempotency)", async () => {
    // Every pair except the proposal pricing/idempotency and invoice
    // idempotency pairs is present: the S072 additions must fail the
    // deployment the same way the original 13 did.
    const present: Array<{ table_name: string; column_name: string }> = [
      { table_name: "estimates", column_name: "tax_pct" },
      { table_name: "estimates", column_name: "tax_amount" },
      { table_name: "invoices", column_name: "subtotal" },
      { table_name: "invoices", column_name: "tax_pct" },
      { table_name: "invoices", column_name: "tax_amount" },
      { table_name: "contracts", column_name: "contract_amount" },
      { table_name: "contracts", column_name: "snapshot_json" },
      { table_name: "contracts", column_name: "signature_user_agent_reported" },
      { table_name: "job_expenses", column_name: "payment_responsibility" },
      { table_name: "job_expenses", column_name: "receipt_storage_path" },
      { table_name: "job_expenses", column_name: "idempotency_key" },
      { table_name: "job_expenses", column_name: "voided_at" },
      { table_name: "job_expense_events", column_name: "expense_id" },
      { table_name: "contracts", column_name: "signature_ip_reported" },
      { table_name: "invoices", column_name: "viewed_at" },
      { table_name: "invoices", column_name: "notes" },
      { table_name: "proposals", column_name: "signer_name" },
      { table_name: "proposals", column_name: "signer_email" },
      { table_name: "proposals", column_name: "signature_data_url" },
      { table_name: "proposals", column_name: "signed_at" },
      { table_name: "proposals", column_name: "declined_reason" },
      { table_name: "proposals", column_name: "signature_ip_reported" },
      { table_name: "proposals", column_name: "signature_user_agent_reported" },
      { table_name: "jobs", column_name: "source_proposal_id" },
      { table_name: "jobs", column_name: "accepted_baseline_json" },
      { table_name: "customers", column_name: "deleted_at" },
      { table_name: "estimates", column_name: "exclusions_reviewed_at" },
      { table_name: "estimates", column_name: "price_sources_reviewed_at" },
      { table_name: "estimate_line_items", column_name: "taxable" },
      { table_name: "estimate_line_items", column_name: "source_key" },
      { table_name: "site_visits", column_name: "scheduled_at" },
      { table_name: "site_visits", column_name: "captured_at" },
      { table_name: "crew_groups", column_name: "lead_user_id" },
      { table_name: "crew_group_members", column_name: "removed_at" },
      { table_name: "job_crew_assignments", column_name: "assignment_ids" },
      { table_name: "site_visit_crew_assignments", column_name: "member_user_ids" },
      { table_name: "site_visit_crew_assignments", column_name: "lead_user_id" },
            { table_name: "email_outbox", column_name: "sealed_payload" },
      { table_name: "proposal_payment_terms", column_name: "total_cents" },
      { table_name: "proposal_payment_schedule_rows", column_name: "amount_cents" },
      { table_name: "billing_plans", column_name: "total_cents" },
      { table_name: "billing_milestones", column_name: "amount_cents" },
      { table_name: "invoices", column_name: "billing_milestone_id" },
      { table_name: "invoices", column_name: "billing_cap_override_reason" },
      { table_name: "projects", column_name: "budget_amount" },
      { table_name: "projects", column_name: "timeline" },
      { table_name: "projects", column_name: "source" },
      { table_name: "projects", column_name: "qualified_at" },
      { table_name: "project_messages", column_name: "body" },
      { table_name: "project_messages", column_name: "staff_read_at" },
      { table_name: "project_messages", column_name: "customer_read_at" },
    ];
    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockResolvedValueOnce(present);

    const payload = await checkReadiness(new Date("2026-08-12T22:00:00.000Z"));

    expect(payload.status).toBe("not_ready");
    expect(payload.checks.database.status).toBe("ok");
    expect(payload.checks.schema).toEqual({
      status: "error",
      checkedColumns: 56,
      missingColumns: [
        "proposals.final_price",
        "proposals.idempotency_key",
        "proposals.idempotency_hash",
        "invoices.create_request_key",
        "invoices.create_request_hash",
      ],
    });
  });

  it("fails closed when the contract signature twin column is missing", async () => {
    // Only contracts.signature_ip_reported is absent: the S072 addition
    // that the original 13 overlooked must hold the gate on its own.
    const present: Array<{ table_name: string; column_name: string }> = [
      { table_name: "estimates", column_name: "tax_pct" },
      { table_name: "estimates", column_name: "tax_amount" },
      { table_name: "invoices", column_name: "subtotal" },
      { table_name: "invoices", column_name: "tax_pct" },
      { table_name: "invoices", column_name: "tax_amount" },
      { table_name: "contracts", column_name: "contract_amount" },
      { table_name: "contracts", column_name: "snapshot_json" },
      { table_name: "contracts", column_name: "signature_user_agent_reported" },
      { table_name: "job_expenses", column_name: "payment_responsibility" },
      { table_name: "job_expenses", column_name: "receipt_storage_path" },
      { table_name: "job_expenses", column_name: "idempotency_key" },
      { table_name: "job_expenses", column_name: "voided_at" },
      { table_name: "job_expense_events", column_name: "expense_id" },
      { table_name: "proposals", column_name: "final_price" },
      { table_name: "proposals", column_name: "idempotency_key" },
      { table_name: "proposals", column_name: "idempotency_hash" },
      { table_name: "invoices", column_name: "create_request_key" },
      { table_name: "invoices", column_name: "create_request_hash" },
      { table_name: "invoices", column_name: "viewed_at" },
      { table_name: "invoices", column_name: "notes" },
      { table_name: "proposals", column_name: "signer_name" },
      { table_name: "proposals", column_name: "signer_email" },
      { table_name: "proposals", column_name: "signature_data_url" },
      { table_name: "proposals", column_name: "signed_at" },
      { table_name: "proposals", column_name: "declined_reason" },
      { table_name: "proposals", column_name: "signature_ip_reported" },
      { table_name: "proposals", column_name: "signature_user_agent_reported" },
      { table_name: "jobs", column_name: "source_proposal_id" },
      { table_name: "jobs", column_name: "accepted_baseline_json" },
      { table_name: "customers", column_name: "deleted_at" },
      { table_name: "estimates", column_name: "exclusions_reviewed_at" },
      { table_name: "estimates", column_name: "price_sources_reviewed_at" },
      { table_name: "estimate_line_items", column_name: "taxable" },
      { table_name: "estimate_line_items", column_name: "source_key" },
      { table_name: "site_visits", column_name: "scheduled_at" },
      { table_name: "site_visits", column_name: "captured_at" },
      { table_name: "crew_groups", column_name: "lead_user_id" },
      { table_name: "crew_group_members", column_name: "removed_at" },
      { table_name: "job_crew_assignments", column_name: "assignment_ids" },
      { table_name: "site_visit_crew_assignments", column_name: "member_user_ids" },
      { table_name: "site_visit_crew_assignments", column_name: "lead_user_id" },
            { table_name: "email_outbox", column_name: "sealed_payload" },
      { table_name: "proposal_payment_terms", column_name: "total_cents" },
      { table_name: "proposal_payment_schedule_rows", column_name: "amount_cents" },
      { table_name: "billing_plans", column_name: "total_cents" },
      { table_name: "billing_milestones", column_name: "amount_cents" },
      { table_name: "invoices", column_name: "billing_milestone_id" },
      { table_name: "invoices", column_name: "billing_cap_override_reason" },
      { table_name: "projects", column_name: "budget_amount" },
      { table_name: "projects", column_name: "timeline" },
      { table_name: "projects", column_name: "source" },
      { table_name: "projects", column_name: "qualified_at" },
      { table_name: "project_messages", column_name: "body" },
      { table_name: "project_messages", column_name: "staff_read_at" },
      { table_name: "project_messages", column_name: "customer_read_at" },
    ];
    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockResolvedValueOnce(present);

    const payload = await checkReadiness(new Date("2026-08-12T22:00:00.000Z"));

    expect(payload.status).toBe("not_ready");
    expect(payload.checks.schema).toEqual({
      status: "error",
      checkedColumns: 56,
      missingColumns: ["contracts.signature_ip_reported"],
    });
  });

  it("coalesces concurrent readiness probes into one transaction, then re-probes", async () => {
    // Fluid CPU audit: concurrent /ready hits share one in-flight probe;
    // a call after it settles must probe again (no cached readiness).
    let releaseProbe: (rows: unknown[]) => void = () => undefined;
    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockImplementationOnce(
      () => new Promise((resolve) => { releaseProbe = resolve as (rows: unknown[]) => void; }),
    );
    const first = checkReadiness(new Date("2026-12-25T20:00:00.000Z"));
    const second = checkReadiness(new Date("2026-12-25T20:00:00.000Z"));
    // Let both callers reach the probe before releasing it.
    await new Promise((resolve) => setImmediate(resolve));
    releaseProbe([]);
    const [a, b] = await Promise.all([first, second]);
    expect(a.status).toBe("not_ready"); // empty schema result, both callers
    expect(b.status).toBe("not_ready");
    expect(transaction).toHaveBeenCalledTimes(1);

    queryRawUnsafe.mockResolvedValueOnce([]);
    queryRawUnsafe.mockResolvedValueOnce([{ "?column?": 1 }]);
    queryRawUnsafe.mockResolvedValueOnce([]);
    await checkReadiness(new Date("2026-12-25T20:00:01.000Z"));
    expect(transaction).toHaveBeenCalledTimes(2);
  });
});

describe("readiness probe coalescing", () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it("shares one probe across concurrent callers and re-probes after it settles", async () => {
    let release: ((rows: unknown) => void) | undefined;
    queryRawUnsafe.mockImplementation(
      () => new Promise((resolve) => { release = resolve; }),
    );
    const first = checkReadiness(new Date("2026-12-26T23:00:00.000Z"));
    const second = checkReadiness(new Date("2026-12-26T23:00:01.000Z"));
    const third = checkReadiness(new Date("2026-12-26T23:00:02.000Z"));
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(transaction).toHaveBeenCalledTimes(1);

    // Drain the probe: SET LOCAL, SELECT 1, then the schema lookup (empty
    // result -> not_ready, which still proves the shared verdict path).
    for (let i = 0; i < 3; i++) {
      await Promise.resolve();
      release?.([]);
    }
    const payload = await first;
    expect(payload.timestamp).toBe("2026-12-26T23:00:00.000Z");
    expect(payload.status).toBe("not_ready");

    // No post-settle caching: the next caller opens a fresh probe.
    queryRawUnsafe.mockReset();
    queryRawUnsafe.mockResolvedValue([]);
    await checkReadiness(new Date("2026-12-26T23:00:03.000Z"));
    expect(transaction).toHaveBeenCalledTimes(2);
  });
});
