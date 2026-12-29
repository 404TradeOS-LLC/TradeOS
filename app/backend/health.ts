import { basePrisma } from "../db/client";
import { logError, logWarn } from "./logging";
import {
  buildDependencySignals,
  performanceBudgetSummary,
  sloAggregationSummary,
  sloRegistrySummary,
  type SloDependencySignal,
} from "./slo";

export type RuntimeEnvironment = "production" | "preview" | "development";

export interface HealthPayload {
  status: "ok";
  service: string;
  version: string;
  timestamp: string;
  uptimeSeconds: number;
  commitSha?: string;
  // The Vercel environment the deployment runs in (a public identifier, not
  // a secret). Evidence automation verifies it from the deployment instead
  // of trusting an operator attestation: staging and PR-preview deployments
  // report "preview", production reports "production". Omitted when the
  // runtime does not publish a recognized value, so callers fail closed
  // rather than guessing.
  environment?: RuntimeEnvironment;
}

export interface ReadinessPayload {
  status: "ready" | "not_ready";
  service: string;
  timestamp: string;
  checks: {
    database: {
      status: "ok" | "error";
      latencyMs: number;
      // The Supabase project ref of the configured data plane (a public
      // identifier, not a secret). The staging attestation script requires
      // it in /ready before excusing missing database bindings: healthy
      // connectivity alone cannot prove the deployment talks to staging
      // rather than production. Omitted when no configured URL parses.
      projectRef?: string;
    };
    schema: {
      status: "ok" | "error";
      // How many frontend-critical pairs the probe checked. Additive: the
      // S071 identity contract does not read it, and existing consumers
      // only assert status/missingColumns.
      checkedColumns?: number;
      missingColumns?: string[];
    };
  };
  // S076 additive SLO summary: named-journey registry (thresholds/owners)
  // plus dependency signals derived from the checks above. Registry
  // constants and check status/latency only — no customer data, no
  // secrets, no project ref. Existing consumers ignore it; retained
  // staging evidence asserts signal shape and leakage-negative properties
  // against the exact deployed SHA.
  slo: {
    journeys: ReturnType<typeof sloRegistrySummary>;
    dependencies: SloDependencySignal[];
    // S094 additive performance-budget registry (p50/p95 budgets, sample
    // floors, regression owners). Registry constants only, same leakage
    // contract as the journey summary above.
    performanceBudgets: ReturnType<typeof performanceBudgetSummary>;
    // 2026-12-27 observability audit: aggregated evaluation of the
    // slo.journey_completed signals this instance has emitted (bounded
    // ring buffer in slo.ts) plus a process-CPU proxy warning. Before
    // this, signals were emitted and nothing aggregated them. Scope is
    // per-instance and labeled as such in the payload; counts reset on
    // cold start and are not a fleet-wide SLO verdict. Allowlisted
    // signal fields only — same leakage contract as above.
    aggregation: ReturnType<typeof sloAggregationSummary>;
  };
}

function sloReadinessSummary(checks: ReadinessPayload["checks"]): ReadinessPayload["slo"] {
  return {
    journeys: sloRegistrySummary(),
    dependencies: buildDependencySignals(checks),
    performanceBudgets: performanceBudgetSummary(),
    aggregation: sloAggregationSummary(),
  };
}

// Frontend-critical schema contract (S072). Each pair is named in a
// `where`/`data`/DTO path of a release-critical read, so a missing column
// breaks that journey instead of degrading it — see the derivation record
// in docs/architecture/S072_FRONTEND_CRITICAL_CONTRACT.md for the matrix
// action (or live route, for the expense pairs the S051 matrix predates),
// the reading code, and the migration that added each pair. The list is
// checked against that record by scripts/validate-s072-schema-contract.mjs,
// so the record and the code cannot drift apart. It is deliberately not
// exhaustive: bare Prisma reads make any column of a bare-queried model
// breaking, and the migration-head (manifest-vs-ledger) gate is what
// covers the rest — see scripts/compare-migration-ledger.mjs.
export const FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS = [
  // Estimate totals feed the workbench, finalization, and invoice tax.
  ["estimates", "tax_pct"],
  ["estimates", "tax_amount"],
  // Invoice money fields feed invoice detail, send/mark-paid/void, the
  // project workspace, and the customer portal.
  ["invoices", "subtotal"],
  ["invoices", "tax_pct"],
  ["invoices", "tax_amount"],
  // Contract value/snapshot feed contract creation, the portal, and PDF.
  ["contracts", "contract_amount"],
  ["contracts", "snapshot_json"],
  ["contracts", "signature_user_agent_reported"],
  // Expense routes read columns only the expense migrations add, and the
  // audit listing reads the events table. Until those migrations are
  // applied, readiness stays not_ready rather than letting expense requests
  // fail per-call: apply the expense migrations before relying on a ready
  // deployment for expense traffic.
  ["job_expenses", "payment_responsibility"],
  ["job_expenses", "receipt_storage_path"],
  ["job_expenses", "idempotency_key"],
  ["job_expenses", "voided_at"],
  ["job_expense_events", "expense_id"],
  // S072 additions: the contract signature twin, proposal pricing and
  // idempotency, invoice idempotency and viewed state, portal signature
  // fields, the accepted-proposal job handoff, the customer soft-delete
  // flag, estimate review gates, and the line-item tax/source keys.
  ["contracts", "signature_ip_reported"],
  ["proposals", "final_price"],
  ["proposals", "idempotency_key"],
  ["proposals", "idempotency_hash"],
  ["invoices", "create_request_key"],
  ["invoices", "create_request_hash"],
  ["invoices", "viewed_at"],
  ["invoices", "notes"],
  ["proposals", "signer_name"],
  ["proposals", "signer_email"],
  ["proposals", "signature_data_url"],
  ["proposals", "signed_at"],
  ["proposals", "declined_reason"],
  ["proposals", "signature_ip_reported"],
  ["proposals", "signature_user_agent_reported"],
  ["jobs", "source_proposal_id"],
  ["jobs", "accepted_baseline_json"],
  ["customers", "deleted_at"],
  ["estimates", "exclusions_reviewed_at"],
  ["estimates", "price_sources_reviewed_at"],
  ["estimate_line_items", "taxable"],
  ["estimate_line_items", "source_key"],
  // Dec 14, 2026 production incident: project detail 500'd for days
  // because site_visits.scheduled_at was missing while /ready reported
  // schema ok — the probe did not cover the site-visit scheduling or
  // crew tables added after S072. These pairs name the columns the
  // project-detail, Dispatch, and crew reads/writes actually query, so
  // a database behind those migrations reports not_ready instead of
  // failing per-request.
  ["site_visits", "scheduled_at"],
  ["site_visits", "captured_at"],
  ["crew_groups", "lead_user_id"],
  ["crew_group_members", "removed_at"],
  ["job_crew_assignments", "assignment_ids"],
  ["site_visit_crew_assignments", "member_user_ids"],
  ["site_visit_crew_assignments", "lead_user_id"],
  // S074: invite/recovery/portal issuance writes the sealed email outbox
  // row in the issuance transaction; a database without the outbox
  // migration fails those journeys per-call, so readiness must say so.
  ["email_outbox", "sealed_payload"],
  // S102: payment-terms reads/writes, acceptance freeze, and milestone
  // billing query these tables/column; a database behind the S102 migration
  // reports not_ready instead of 500ing proposal acceptance.
  ["proposal_payment_terms", "total_cents"],
  ["proposal_payment_schedule_rows", "amount_cents"],
  ["billing_plans", "total_cents"],
  ["billing_milestones", "amount_cents"],
  ["invoices", "billing_milestone_id"],
  // Cumulative billing cap (audit finding 10): invoice reads select the
  // override record columns; a database behind that migration reports
  // not_ready instead of 500ing invoice reads.
  ["invoices", "billing_cap_override_reason"],
  // Lead qualification: bare Prisma Project reads (list/detail/portal
  // allowlist aside) name every Project column, and the Lead overview
  // renders these four; a database behind the migration reports
  // not_ready instead of 500ing project reads.
  ["projects", "budget_amount"],
  ["projects", "timeline"],
  ["projects", "source"],
  ["projects", "qualified_at"],
  // In-app project messaging (dark): the thread reads/writes name this
  // table; a database behind the migration reports not_ready instead of
  // 500ing the first enabled request.
  ["project_messages", "body"],
  ["project_messages", "staff_read_at"],
  ["project_messages", "customer_read_at"],
] as const;

type SchemaColumn = { table_name: string; column_name: string };

// The probe is two cheap queries; its healthy latency is connection
// establishment, not query cost — but a hung database must fail fast
// with 503 instead of holding the function until the platform limit.
// Two bounds, belt and suspenders: SET LOCAL statement_timeout cancels
// a hung query server-side inside the probe transaction, and the
// application-level race bounds the wall clock even when the hang is
// before any query runs (e.g. waiting on the single pooled connection).
// Neither changes the response shape.
const HEALTH_PROBE_STATEMENT_TIMEOUT = "5s";
const HEALTH_PROBE_TIMEOUT_MS = 5_000;

// Bounded retry for transient probe failures (issue #1111). The Supabase
// shared transaction pooler (Supavisor) intermittently rejects the first
// database connection after a long idle period with a Prisma P1000 auth
// error even though the credentials are valid; the immediate next attempt
// succeeds. A single failed probe therefore must not mark the service
// not_ready. Retry only on probe *errors* (exceptions): a probe that
// succeeds but reports missing schema columns is a real schema gap that
// will not heal on retry, so it reports not_ready immediately without
// retrying (that path never reaches this helper). Worst case is three
// 5 s attempts plus two 500 ms backoffs (~16 s) when the database is
// hung; the observed transient failures resolve on the first retry at
// ~1.5 s.
const HEALTH_PROBE_MAX_ATTEMPTS = 3;
const HEALTH_PROBE_RETRY_DELAY_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Fluid CPU audit (2026-12-25): single-flight the readiness probe.
// Evidence scripts, deployment checks, and uptime probes can hit /ready
// concurrently; each uncoalesced call opened its own Prisma transaction
// (SET LOCAL + SELECT 1 + information_schema scan, up to 3 attempts) on
// the single-connection pool, serializing against real traffic. Callers
// that arrive while a probe is in flight share that probe's result;
// nothing is cached after it settles, so a later call always re-probes
// and readiness can never go stale.
let readinessProbeInFlight: Promise<SchemaColumn[]> | null = null;

function runReadinessProbesCoalesced(): Promise<SchemaColumn[]> {
  if (!readinessProbeInFlight) {
    readinessProbeInFlight = runReadinessProbesWithRetry().finally(() => {
      readinessProbeInFlight = null;
    });
  }
  return readinessProbeInFlight;
}

async function runReadinessProbesWithRetry(): Promise<SchemaColumn[]> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= HEALTH_PROBE_MAX_ATTEMPTS; attempt++) {
    try {
      return await runReadinessProbes();
    } catch (error) {
      lastError = error;
      if (attempt === HEALTH_PROBE_MAX_ATTEMPTS) break;
      // Warn, not error: only the terminal failure emits
      // health.readiness_failed, so the error group keeps counting real
      // outages rather than absorbed transient blips.
      logWarn("health.readiness_attempt_failed", {
        component: "database",
        attempt,
        maxAttempts: HEALTH_PROBE_MAX_ATTEMPTS,
        error: error instanceof Error ? error.message : "Unknown readiness error",
      });
      await sleep(HEALTH_PROBE_RETRY_DELAY_MS);
    }
  }
  throw lastError ?? new Error("readiness probe failed");
}

async function runReadinessProbes(): Promise<SchemaColumn[]> {
  // Explicit maxWait: Prisma defaults interactive-transaction acquisition
  // to 2,000 ms, and the pool holds one connection — without this, an
  // ordinary request holding that connection for 2–5 s would make /ready
  // 503 before its advertised 5 s budget even though the connection would
  // free in time. The acquisition budget matches the outer race so normal
  // contention does not prematurely mark the service unready.
  const probes = basePrisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(`SET LOCAL statement_timeout = '${HEALTH_PROBE_STATEMENT_TIMEOUT}'`);
    await tx.$queryRawUnsafe("SELECT 1");
    return tx.$queryRawUnsafe<SchemaColumn[]>(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (table_name, column_name) IN (${FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS.map(([table, column]) => `('${table}', '${column}')`).join(", ")})
    `);
  }, { maxWait: HEALTH_PROBE_TIMEOUT_MS });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      probes,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("readiness probe timed out")), HEALTH_PROBE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

function serviceMetadata() {
  return {
    service: "tradeos-costbook-api",
    version: process.env.npm_package_version ?? "0.1.0",
    commitSha: process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GIT_COMMIT_SHA,
  };
}

// Identify the Vercel environment the deployment runs in. Only the exact
// values Vercel publishes are recognized; anything else (including a
// differently-cased value) is unrecognized and returns undefined, so
// callers fail closed rather than treating an unknown runtime as a
// non-production target.
export function resolveRuntimeEnvironment(env: NodeJS.ProcessEnv = process.env): RuntimeEnvironment | undefined {
  const value = env.VERCEL_ENV;
  if (value === "production" || value === "preview" || value === "development") {
    return value;
  }
  return undefined;
}

// Identify the configured Supabase data plane from the connection URLs:
// DATABASE_URL first (direct `db.<ref>.supabase.co` host, or the pooler
// username `postgres.<ref>`), then SUPABASE_URL (`<ref>.supabase.co`).
// Returns undefined when neither parses, so callers fail closed rather
// than guessing. The ref is a public identifier, never a secret.
export function resolveDatabaseProjectRef(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const databaseUrl = env.DATABASE_URL;
  if (databaseUrl) {
    try {
      const db = new URL(databaseUrl);
      // A configured database URL must prove its own project. Never let a
      // separate SUPABASE_URL conceal an unrecognized or overridden DB target.
      if (!["postgres:", "postgresql:"].includes(db.protocol) || db.searchParams.has("host")) {
        return undefined;
      }
      const direct = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(db.hostname)?.[1];
      if (direct) return direct;
      if (/(^|\.)pooler\.supabase\.com$/.test(db.hostname)) {
        const poolerRef = /^[a-z_][a-z0-9_]*\.([a-z0-9]{20})$/i.exec(decodeURIComponent(db.username))?.[1];
        if (poolerRef) return poolerRef;
      }
    } catch {
      // Invalid configured database identity is not a staging attestation.
    }
    return undefined;
  }
  // Fallback is allowed only if no DATABASE_URL was configured.
  const supabaseUrl = env.SUPABASE_URL;
  if (!supabaseUrl) return undefined;
  try {
    return /^([a-z0-9]{20})\.supabase\.co$/.exec(new URL(supabaseUrl).hostname)?.[1];
  } catch {
    return undefined;
  }
}

export function buildHealthPayload(now: Date = new Date()): HealthPayload {
  const metadata = serviceMetadata();
  const environment = resolveRuntimeEnvironment();
  return {
    status: "ok",
    service: metadata.service,
    version: metadata.version,
    timestamp: now.toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    ...(metadata.commitSha ? { commitSha: metadata.commitSha } : {}),
    ...(environment ? { environment } : {}),
  };
}

// Coalesce concurrent readiness probes (Lane 8 sweep, Dec 26): /ready is
// unauthenticated and automation polls it in bursts, but every call opened
// its own transaction against the single-connection pool (the S094
// contention shape) and paid the full retry ladder on failure. Callers
// arriving while a probe is in flight share that probe's verdict; the
// first caller's timestamp wins. Nothing is cached after the probe
// settles, so a later call always re-probes — no stale "ready" window.
let readinessInFlight: Promise<ReadinessPayload> | null = null;

export function checkReadiness(now: Date = new Date()): Promise<ReadinessPayload> {
  if (!readinessInFlight) {
    readinessInFlight = runReadinessCheck(now).finally(() => {
      readinessInFlight = null;
    });
  }
  return readinessInFlight;
}

async function runReadinessCheck(now: Date): Promise<ReadinessPayload> {
  const startedAt = process.hrtime.bigint();
  const projectRef = resolveDatabaseProjectRef();

  try {
    const columns = await runReadinessProbesCoalesced();
    const present = new Set((columns ?? []).map(({ table_name, column_name }) => `${table_name}.${column_name}`));
    const missingColumns = FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS
      .map(([table, column]) => `${table}.${column}`)
      .filter((column) => !present.has(column));
    const latencyMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    if (missingColumns.length > 0) {
      logError("health.readiness_failed", {
        component: "schema",
        missingColumns,
      });
      const checks: ReadinessPayload["checks"] = {
        database: { status: "ok", latencyMs: Number(latencyMs.toFixed(1)), ...(projectRef ? { projectRef } : {}) },
        schema: { status: "error", checkedColumns: FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS.length, missingColumns },
      };
      return {
        status: "not_ready",
        service: serviceMetadata().service,
        timestamp: now.toISOString(),
        checks,
        slo: sloReadinessSummary(checks),
      };
    }
    const checks: ReadinessPayload["checks"] = {
      database: {
        status: "ok",
        latencyMs: Number(latencyMs.toFixed(1)),
        ...(projectRef ? { projectRef } : {}),
      },
      schema: { status: "ok", checkedColumns: FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS.length },
    };
    return {
      status: "ready",
      service: serviceMetadata().service,
      timestamp: now.toISOString(),
      checks,
      slo: sloReadinessSummary(checks),
    };
  } catch (error) {
    const latencyMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    logError("health.readiness_failed", {
      component: "database",
      latencyMs: Number(latencyMs.toFixed(1)),
      error: error instanceof Error ? error.message : "Unknown readiness error",
    });

    const checks: ReadinessPayload["checks"] = {
      database: {
        status: "error",
        latencyMs: Number(latencyMs.toFixed(1)),
        ...(projectRef ? { projectRef } : {}),
      },
      schema: { status: "error" },
    };
    return {
      status: "not_ready",
      service: serviceMetadata().service,
      timestamp: now.toISOString(),
      checks,
      slo: sloReadinessSummary(checks),
    };
  }
}
