import { logInfo } from "./logging";

// S076 — Product SLO and error-budget instrumentation.
//
// Bounded instrumentation of the existing SLO/incident policy for named
// authenticated critical journeys, reusing the existing structured-logging
// surface (app/backend/logging.ts) and the readiness surface
// (app/backend/health.ts). No new external observability vendor, no spend,
// no alerting that pages or notifies real people, and no behavior change to
// the journeys measured: emission happens on response finish (or while
// building the readiness payload) and can never throw into a request.
//
// Leakage contract: a signal is built ONLY from the allowlisted fields
// below — journey id, HTTP method, status code/class, duration, outcome,
// emission timestamp, and the journey's own thresholds. Raw paths, query
// strings, resource ids, org/user ids, headers, bodies, and error text
// are never read into a
// signal, so customer data and secrets cannot leak through one. The
// structured logger's redaction remains as defense in depth, not the
// primary control. Leakage-negative tests live in app/tests/slo.test.ts.
//
// Thresholds are actionable review triggers for the named owner (review in
// the hourly PR-queue / incident process), not paging rules. Availability
// and error-budget targets are evaluated over a rolling 30-day window from
// emitted `slo.journey_completed` signals; latency is a per-journey p95
// budget over the same window, with per-request breach flagging on each
// signal so a single slow request is visible without waiting for p95.

export interface SloJourney {
  /** Stable journey identifier emitted in signals. Never a raw path. */
  id: string;
  /** Human-readable journey name for docs and evidence. */
  name: string;
  /**
   * Authenticated API route prefixes (path segments) that belong to this
   * journey. Matching is segment-boundary prefix matching on the path with
   * the query string stripped; the matched prefix itself is never emitted.
   */
  routePrefixes: readonly string[];
  /** Named accountable owner for threshold review. */
  owner: string;
  /** Availability target over the rolling window, e.g. 0.995 = 99.5%. */
  availabilityTarget: number;
  /** Error budget derived from the availability target (1 - target). */
  errorBudgetRate: number;
  /** Rolling evaluation window in days. */
  windowDays: number;
  /** p95 latency budget in milliseconds over the window. */
  latencyP95BudgetMs: number;
  /** Dependency signals this journey depends on (see dependency signals). */
  dependencies: readonly SloDependency[];
  /** What the owner does when a threshold is breached. No paging. */
  thresholdAction: string;
}

export type SloDependency = "database" | "schema";

const OWNER = "Billy Showalter (founder)";
const REVIEW_ACTION =
  "Owner reviews the breaching journey in the hourly PR-queue/incident process, " +
  "files or prioritizes a repair PR, and records the verdict; no page or notification is sent.";

function journey(
  partial: Omit<SloJourney, "owner" | "errorBudgetRate" | "windowDays" | "thresholdAction">,
): SloJourney {
  return {
    ...partial,
    owner: OWNER,
    errorBudgetRate: Number((1 - partial.availabilityTarget).toFixed(6)),
    windowDays: 30,
    thresholdAction: REVIEW_ACTION,
  };
}

// Named authenticated critical journeys, aligned to the route mounts in
// app/backend/server.ts behind requireAuth. Unauthenticated surfaces
// (/health, /ready, webhooks, customer portal, cron) are deliberately not
// journeys; database/schema dependency health is reported separately via
// the readiness dependency signals.
export const SLO_JOURNEYS: readonly SloJourney[] = [
  journey({
    id: "today-and-projects",
    name: "Today board and project workspace",
    routePrefixes: ["/api/v1/projects", "/api/v1/admin"],
    availabilityTarget: 0.995,
    latencyP95BudgetMs: 2_000,
    dependencies: ["database", "schema"],
  }),
  journey({
    id: "customers",
    name: "Customer records",
    routePrefixes: ["/api/v1/customers", "/api/v1/company", "/api/v1/notes"],
    availabilityTarget: 0.995,
    latencyP95BudgetMs: 1_500,
    dependencies: ["database", "schema"],
  }),
  journey({
    id: "estimates",
    name: "Estimate building and pricing",
    routePrefixes: ["/api/v1/estimates", "/api/v1/costbook"],
    availabilityTarget: 0.99,
    latencyP95BudgetMs: 3_000,
    dependencies: ["database", "schema"],
  }),
  journey({
    id: "proposals-contracts",
    name: "Proposals and contracts",
    routePrefixes: ["/api/v1/proposals", "/api/v1/contracts"],
    availabilityTarget: 0.995,
    latencyP95BudgetMs: 2_500,
    dependencies: ["database", "schema"],
  }),
  journey({
    id: "invoices-payments",
    name: "Invoices and payment recording",
    routePrefixes: ["/api/v1/invoices", "/api/v1/payments", "/api/v1/billing"],
    availabilityTarget: 0.995,
    latencyP95BudgetMs: 2_000,
    dependencies: ["database", "schema"],
  }),
  journey({
    id: "jobs-schedule",
    name: "Jobs, scheduling, and field execution",
    routePrefixes: ["/api/v1/jobs", "/api/v1/schedule", "/api/v1/crew-groups", "/api/v1/crew-assignments", "/api/v1/site-visit-crew-assignments", "/api/v1/site-visits", "/api/v1/change-orders", "/api/v1/closeout"],
    availabilityTarget: 0.99,
    latencyP95BudgetMs: 2_500,
    dependencies: ["database", "schema"],
  }),
  journey({
    id: "account-settings",
    name: "Account, onboarding, and settings",
    routePrefixes: ["/api/v1/account", "/api/v1/onboarding", "/api/v1/settings"],
    availabilityTarget: 0.99,
    latencyP95BudgetMs: 1_500,
    dependencies: ["database", "schema"],
  }),
];

export type SloOutcome = "success" | "client_error" | "server_error";

export interface SloJourneySignal {
  journey: string;
  /** ISO-8601 emission time; bounds evaluation to the rolling window. */
  timestamp: string;
  method: string;
  statusCode: number;
  statusClass: "2xx" | "3xx" | "4xx" | "5xx" | "other";
  outcome: SloOutcome;
  durationMs: number;
  latencyP95BudgetMs: number;
  latencyBreached: boolean;
}

export interface SloDependencySignal {
  dependency: SloDependency;
  status: "ok" | "error";
  /** Probe latency when measured; omitted when not measured. */
  latencyMs?: number;
  owner: string;
  thresholdAction: string;
}

function statusClass(statusCode: number): SloJourneySignal["statusClass"] {
  if (statusCode >= 200 && statusCode < 300) return "2xx";
  if (statusCode >= 300 && statusCode < 400) return "3xx";
  if (statusCode >= 400 && statusCode < 500) return "4xx";
  if (statusCode >= 500 && statusCode < 600) return "5xx";
  return "other";
}

function outcomeFor(statusCode: number): SloOutcome {
  // Availability counts server-side failure only: a 4xx is the caller's
  // error (validation, authz denial) and must not burn the error budget,
  // but it is still emitted so error mix stays visible.
  if (statusCode >= 500) return "server_error";
  if (statusCode >= 400) return "client_error";
  return "success";
}

/**
 * Classify a request path into a named journey, or undefined when the path
 * is not part of a measured authenticated journey. The query string is
 * stripped before matching and neither it nor any path segment beyond the
 * registered prefix is retained.
 */
export function classifyJourney(path: string): SloJourney | undefined {
  // Express routing is case-insensitive by default, so a request that
  // reached a journey route as /API/V1/Projects/... is the same journey.
  // Registered prefixes are lowercase; compare lowercased.
  const pathname = (path.split(/[?#]/, 1)[0] ?? "").toLowerCase();
  return SLO_JOURNEYS.find((candidate) =>
    candidate.routePrefixes.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    ),
  );
}

/**
 * Build the allowlisted journey signal. Only the fields on
 * SloJourneySignal can appear; callers cannot inject extra fields because
 * the input type carries no free-form metadata.
 */
export function buildJourneySignal(input: {
  journey: SloJourney;
  method: string;
  statusCode: number;
  durationMs: number;
  /** Emission time; defaults to now. Injectable for window tests. */
  timestamp?: Date;
}): SloJourneySignal {
  const durationMs = Number(Math.max(0, input.durationMs).toFixed(1));
  return {
    journey: input.journey.id,
    timestamp: (input.timestamp ?? new Date()).toISOString(),
    method: input.method.toUpperCase(),
    statusCode: input.statusCode,
    statusClass: statusClass(input.statusCode),
    outcome: outcomeFor(input.statusCode),
    durationMs,
    latencyP95BudgetMs: input.journey.latencyP95BudgetMs,
    latencyBreached: durationMs > input.journey.latencyP95BudgetMs,
  };
}

/**
 * Emit one journey signal on the existing structured-logging surface.
 * Returns the emitted signal, or undefined for unmeasured paths. Never
 * throws: instrumentation must not change the measured journey's behavior.
 */
export function emitJourneySignal(input: {
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  timestamp?: Date;
}): SloJourneySignal | undefined {
  try {
    const matched = classifyJourney(input.path);
    if (!matched) return undefined;
    const signal = buildJourneySignal({ journey: matched, ...input });
    logInfo("slo.journey_completed", { ...signal });
    return signal;
  } catch {
    return undefined;
  }
}

/** Build allowlisted dependency signals from readiness check results. */
export function buildDependencySignals(checks: {
  database: { status: "ok" | "error"; latencyMs?: number };
  schema: { status: "ok" | "error" };
}): SloDependencySignal[] {
  return [
    {
      dependency: "database",
      status: checks.database.status,
      ...(checks.database.latencyMs !== undefined
        ? { latencyMs: Number(checks.database.latencyMs.toFixed(1)) }
        : {}),
      owner: OWNER,
      thresholdAction: REVIEW_ACTION,
    },
    {
      dependency: "schema",
      status: checks.schema.status,
      owner: OWNER,
      thresholdAction: REVIEW_ACTION,
    },
  ];
}

export interface SloEvaluation {
  journey: string;
  owner: string;
  windowDays: number;
  samples: number;
  serverErrors: number;
  clientErrors: number;
  /** Observed availability: 1 - serverErrors/samples (1 when no samples). */
  availability: number;
  availabilityTarget: number;
  errorBudgetRate: number;
  /** Fraction of the error budget consumed; >1 means exhausted. */
  errorBudgetConsumed: number;
  latencyP95Ms: number | null;
  latencyP95BudgetMs: number;
  latencyBreached: boolean;
  status: "ok" | "warning" | "exhausted" | "no_data";
  thresholdAction: string;
}

/**
 * Evaluate emitted journey signals against the journey's thresholds.
 * Pure and deterministic so staging evidence and unit tests evaluate the
 * exact same logic operators read in logs. Only signals inside the
 * rolling window (now - windowDays, now] count; older, future, or
 * unparseable-timestamp signals are excluded. Warning at >=50% budget
 * consumption (or a p95 breach); exhausted at >=100%. Thresholds compare
 * the unrounded consumption; rounding is display-only, so a value just
 * under a threshold cannot round up into the next status.
 */
export function evaluateJourney(
  journeyDef: SloJourney,
  signals: readonly SloJourneySignal[],
  now: Date = new Date(),
): SloEvaluation {
  const windowStartMs = now.getTime() - journeyDef.windowDays * 24 * 60 * 60 * 1000;
  const own = signals.filter((signal) => {
    if (signal.journey !== journeyDef.id) return false;
    const emittedMs = Date.parse(signal.timestamp);
    return emittedMs > windowStartMs && emittedMs <= now.getTime();
  });
  const serverErrors = own.filter((signal) => signal.outcome === "server_error").length;
  const clientErrors = own.filter((signal) => signal.outcome === "client_error").length;
  const samples = own.length;
  const errorRate = samples === 0 ? 0 : serverErrors / samples;
  const errorBudgetConsumedRaw =
    journeyDef.errorBudgetRate === 0 ? 0 : errorRate / journeyDef.errorBudgetRate;
  const errorBudgetConsumed = Number(errorBudgetConsumedRaw.toFixed(4));
  const durations = own.map((signal) => signal.durationMs).sort((a, b) => a - b);
  const latencyP95Ms =
    durations.length === 0
      ? null
      : durations[Math.min(durations.length - 1, Math.ceil(0.95 * durations.length) - 1)] ?? null;
  const latencyBreached = latencyP95Ms !== null && latencyP95Ms > journeyDef.latencyP95BudgetMs;
  const status: SloEvaluation["status"] =
    samples === 0
      ? "no_data"
      : errorBudgetConsumedRaw >= 1
        ? "exhausted"
        : errorBudgetConsumedRaw >= 0.5 || latencyBreached
          ? "warning"
          : "ok";
  return {
    journey: journeyDef.id,
    owner: journeyDef.owner,
    windowDays: journeyDef.windowDays,
    samples,
    serverErrors,
    clientErrors,
    availability: Number((1 - errorRate).toFixed(6)),
    availabilityTarget: journeyDef.availabilityTarget,
    errorBudgetRate: journeyDef.errorBudgetRate,
    errorBudgetConsumed,
    latencyP95Ms,
    latencyP95BudgetMs: journeyDef.latencyP95BudgetMs,
    latencyBreached,
    status,
    thresholdAction: journeyDef.thresholdAction,
  };
}

/**
 * Registry summary published on the readiness surface so retained staging
 * evidence can verify named journeys, thresholds, and owners — and run
 * leakage-negative checks — against the exact deployed SHA. Contains only
 * registry constants: no customer data, no secrets, no runtime state.
 */
export function sloRegistrySummary(): Array<{
  journey: string;
  name: string;
  owner: string;
  availabilityTarget: number;
  errorBudgetRate: number;
  windowDays: number;
  latencyP95BudgetMs: number;
  dependencies: readonly SloDependency[];
}> {
  return SLO_JOURNEYS.map((journeyDef) => ({
    journey: journeyDef.id,
    name: journeyDef.name,
    owner: journeyDef.owner,
    availabilityTarget: journeyDef.availabilityTarget,
    errorBudgetRate: journeyDef.errorBudgetRate,
    windowDays: journeyDef.windowDays,
    latencyP95BudgetMs: journeyDef.latencyP95BudgetMs,
    dependencies: journeyDef.dependencies,
  }));
}
