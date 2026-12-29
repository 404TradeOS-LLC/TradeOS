import { logInfo, logWarn } from "./logging";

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
    recordJourneySignal(signal);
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

// ---------------------------------------------------------------------------
// In-process aggregation (2026-12-27 observability audit).
//
// Before this, slo.journey_completed signals were emitted to structured
// logs and nothing ever aggregated them: evaluateJourney had no production
// caller, so an error-budget burn was invisible until someone grepped raw
// logs, and there was no Fluid CPU warning of any kind. This is the
// free-tier prep: a bounded in-memory ring buffer of the same allowlisted
// signals, evaluated on demand by the readiness payload (health.ts) and
// summarized to the log (throttled) when a journey crosses into
// warning/exhausted. No external vendor, no signup, no spend, no timers
// (a periodic timer would itself burn Fluid CPU).
//
// Honest scope: per-instance only. Serverless instances are ephemeral and
// concurrent, so counts reset on cold start and undercount fleet-wide
// traffic; the summary says so in its `scope` field rather than implying
// a fleet SLO verdict. It answers "is this instance seeing failures or
// burning CPU right now", which is the signal that was missing. A durable
// fleet aggregate still needs a log drain / vendor decision (founder-gated
// spend), and process CPU is not the Fluid billing meter — it is a
// same-instance proxy that warns before the platform pause, not a bill.

/** Bounded so aggregation itself can never grow memory or CPU unbounded. */
export const SLO_AGGREGATION_BUFFER_LIMIT = 1_000;
/** At most one warning log per journey per interval. */
const SLO_AGGREGATION_WARN_THROTTLE_MS = 5 * 60 * 1000;
/** CPU-seconds per wall-second above which the instance warns. */
export const SLO_CPU_RATIO_WARNING = 0.8;

const aggregationBuffer: SloJourneySignal[] = [];
const lastAggregationWarnAt = new Map<string, number>();

function recordJourneySignal(signal: SloJourneySignal): void {
  aggregationBuffer.push(signal);
  if (aggregationBuffer.length > SLO_AGGREGATION_BUFFER_LIMIT) {
    aggregationBuffer.splice(0, aggregationBuffer.length - SLO_AGGREGATION_BUFFER_LIMIT);
  }
  // Warn only on signals that can move the verdict (server error or
  // latency breach); evaluating on every success would tax the hot path
  // this instrumentation promises not to burden.
  if (signal.outcome !== "server_error" && !signal.latencyBreached) return;
  const nowMs = Date.parse(signal.timestamp);
  const lastWarn = lastAggregationWarnAt.get(signal.journey) ?? 0;
  if (Number.isFinite(nowMs) && nowMs - lastWarn < SLO_AGGREGATION_WARN_THROTTLE_MS) return;
  const journeyDef = SLO_JOURNEYS.find((candidate) => candidate.id === signal.journey);
  if (!journeyDef) return;
  const evaluation = evaluateJourney(journeyDef, aggregationBuffer, new Date(signal.timestamp));
  if (evaluation.status !== "warning" && evaluation.status !== "exhausted") return;
  if (Number.isFinite(nowMs)) lastAggregationWarnAt.set(signal.journey, nowMs);
  logWarn("slo.aggregation_warning", {
    journey: evaluation.journey,
    status: evaluation.status,
    samples: evaluation.samples,
    serverErrors: evaluation.serverErrors,
    errorBudgetConsumed: evaluation.errorBudgetConsumed,
    latencyP95Ms: evaluation.latencyP95Ms,
    latencyP95BudgetMs: evaluation.latencyP95BudgetMs,
    scope: "instance",
  });
}

export interface SloAggregationSummary {
  /** Per-instance, resets on cold start; never a fleet-wide verdict. */
  scope: "instance";
  bufferedSignals: number;
  bufferLimit: number;
  /** Worst journey status, or no_data when nothing has been measured. */
  status: SloEvaluation["status"];
  journeys: SloEvaluation[];
  cpu: {
    /** Cumulative process CPU seconds (user+system) since start. */
    cpuSeconds: number;
    uptimeSeconds: number;
    /** CPU-seconds per wall-second; >1 means multi-core saturation. */
    cpuRatio: number;
    warningThreshold: number;
    /** Same-instance proxy warning, not the Fluid billing meter. */
    warning: boolean;
  };
}

/**
 * Evaluate every journey over the buffered signals plus the process CPU
 * proxy. Pure read of the buffer (plus process counters); safe to call
 * from the readiness payload.
 */
export function sloAggregationSummary(now: Date = new Date()): SloAggregationSummary {
  const journeys = SLO_JOURNEYS.map((journeyDef) =>
    evaluateJourney(journeyDef, aggregationBuffer, now),
  );
  const rank: Record<SloEvaluation["status"], number> = {
    no_data: 0,
    ok: 1,
    warning: 2,
    exhausted: 3,
  };
  const status = journeys.reduce<SloEvaluation["status"]>(
    (worst, evaluation) => (rank[evaluation.status] > rank[worst] ? evaluation.status : worst),
    "no_data",
  );
  const usage = process.cpuUsage();
  const cpuSeconds = Number(((usage.user + usage.system) / 1_000_000).toFixed(3));
  const uptimeSeconds = Number(process.uptime().toFixed(3));
  const cpuRatio = uptimeSeconds > 0 ? Number((cpuSeconds / uptimeSeconds).toFixed(4)) : 0;
  return {
    scope: "instance",
    bufferedSignals: aggregationBuffer.length,
    bufferLimit: SLO_AGGREGATION_BUFFER_LIMIT,
    status,
    journeys,
    cpu: {
      cpuSeconds,
      uptimeSeconds,
      cpuRatio,
      warningThreshold: SLO_CPU_RATIO_WARNING,
      warning: cpuRatio >= SLO_CPU_RATIO_WARNING,
    },
  };
}

/** Test-only reset so suites do not leak buffered signals into each other. */
export function resetSloAggregationForTests(): void {
  aggregationBuffer.length = 0;
  lastAggregationWarnAt.clear();
}

// S094 — Critical workflow performance budgets.
//
// Bounded percentile budgets over the S076 registry: one p50/p95 budget per
// named journey (the S076 p95 value is the starting p95 budget, referenced
// from the journey definition so it can never drift or silently loosen;
// p50 starts at half the p95 budget), Costbook search cold (first-hit per
// distinct term), warm, and concurrent budgets, and rendered Today loading
// budgets at the certified 1440/390 viewports. Every budget carries an
// explicit sample floor — below the floor the verdict is `no_data`, never a
// pass — a named regression owner, and an explicit failure threshold.
// Measurement is synthetic-fixture only (bounded `s094` Beta Evidence
// scenario, synthetic TEST Org on staging, exact SHA correlation); this
// module only defines budgets and the pure evaluation both the scenario
// and unit tests share. Threshold action preserves the S076 contract:
// owner review in the hourly PR-queue/incident process, repair PR,
// recorded verdict; no paging, no notification, no vendor, no spend.
// Loosening any budget or floor requires founder review (S094 boundary).

export type PerformanceBudgetKind =
  | "journey"
  | "costbook-search-cold"
  | "costbook-search-warm"
  | "costbook-search-concurrent"
  | "rendered-loading";

export interface PerformanceBudget {
  /** Stable budget identifier recorded in evidence reports. */
  id: string;
  kind: PerformanceBudgetKind;
  /** S076 journey this budget belongs to, when journey-scoped. */
  journeyId: string | null;
  /** Human-readable budget name for docs and evidence. */
  name: string;
  /** Median budget in milliseconds. */
  p50BudgetMs: number;
  /** p95 budget in milliseconds (nearest-rank over the sample set). */
  p95BudgetMs: number;
  /**
   * Minimum samples before a verdict exists. Below the floor the status
   * is `no_data` — never a pass — however fast the samples were.
   */
  sampleFloor: number;
  /** Named regression owner accountable for a breach of this budget. */
  regressionOwner: string;
  /** Explicit failure threshold; a breach fails the evidence scenario. */
  failureThreshold: string;
  /** What the owner does on breach. No paging (S076 contract). */
  thresholdAction: string;
}

function failureThreshold(p50BudgetMs: number, p95BudgetMs: number, sampleFloor: number): string {
  return (
    `Fail when nearest-rank p50 > ${p50BudgetMs} ms or p95 > ${p95BudgetMs} ms ` +
    `over at least ${sampleFloor} samples; below ${sampleFloor} samples the verdict ` +
    `is no_data, never a pass.`
  );
}

function budget(
  partial: Omit<PerformanceBudget, "regressionOwner" | "failureThreshold" | "thresholdAction">,
): PerformanceBudget {
  return {
    ...partial,
    regressionOwner: OWNER,
    failureThreshold: failureThreshold(partial.p50BudgetMs, partial.p95BudgetMs, partial.sampleFloor),
    thresholdAction: REVIEW_ACTION,
  };
}

// Journey budgets derive from SLO_JOURNEYS so the p95 budget is the S076
// value by construction. Sample floor 20: nearest-rank p95 at n=20 is the
// 19th ordered sample, so one slow outlier is visible without dominating.
const JOURNEY_BUDGETS: PerformanceBudget[] = SLO_JOURNEYS.map((journeyDef) =>
  budget({
    id: `journey-${journeyDef.id}`,
    kind: "journey",
    journeyId: journeyDef.id,
    name: `${journeyDef.name} (authenticated read)`,
    p50BudgetMs: journeyDef.latencyP95BudgetMs / 2,
    p95BudgetMs: journeyDef.latencyP95BudgetMs,
    sampleFloor: 20,
  }),
);

// Costbook search budgets anchor to the estimates journey (which owns the
// /api/v1/costbook prefix): warm and concurrent search must hold the
// journey p95; cold first-hit search (first query for a distinct term,
// catalog/cache cold for that term) gets a wider starting budget because
// it pays first-touch catalog cost. True instance cold start is not
// seedable from an evidence runner and is recorded gap-exact there.
const ESTIMATES_P95_MS =
  SLO_JOURNEYS.find((journeyDef) => journeyDef.id === "estimates")?.latencyP95BudgetMs ?? 3_000;

export const PERFORMANCE_BUDGETS: readonly PerformanceBudget[] = [
  ...JOURNEY_BUDGETS,
  budget({
    id: "costbook-search-cold",
    kind: "costbook-search-cold",
    journeyId: "estimates",
    name: "Costbook search, cold first-hit per distinct term",
    p50BudgetMs: 2_000,
    p95BudgetMs: 4_000,
    sampleFloor: 10,
  }),
  budget({
    id: "costbook-search-warm",
    kind: "costbook-search-warm",
    journeyId: "estimates",
    name: "Costbook search, warm repeat query",
    p50BudgetMs: ESTIMATES_P95_MS / 2,
    p95BudgetMs: ESTIMATES_P95_MS,
    sampleFloor: 20,
  }),
  budget({
    id: "costbook-search-concurrent",
    kind: "costbook-search-concurrent",
    journeyId: "estimates",
    name: "Costbook search, concurrent (10 in flight)",
    p50BudgetMs: ESTIMATES_P95_MS / 2,
    p95BudgetMs: ESTIMATES_P95_MS,
    sampleFloor: 30,
  }),
  // Rendered loading: full Today page load (navigation to rendered
  // dashboard) at the certified desktop/phone viewports. Wider than any
  // single API budget because it includes document, assets, and render;
  // floor 5 loads per viewport keeps the scenario bounded.
  budget({
    id: "rendered-today-1440",
    kind: "rendered-loading",
    journeyId: "today-and-projects",
    name: "Rendered Today loading at 1440px viewport",
    p50BudgetMs: 2_500,
    p95BudgetMs: 5_000,
    sampleFloor: 5,
  }),
  budget({
    id: "rendered-today-390",
    kind: "rendered-loading",
    journeyId: "today-and-projects",
    name: "Rendered Today loading at 390px viewport",
    p50BudgetMs: 2_500,
    p95BudgetMs: 5_000,
    sampleFloor: 5,
  }),
];

/**
 * Nearest-rank percentile over a sample set: the smallest sample at or
 * above the p-th percentile rank. Returns null for an empty set. Pure;
 * the s094 evidence lib mirrors this exact math.
 */
export function nearestRankPercentile(samplesMs: readonly number[], percentile: number): number | null {
  if (samplesMs.length === 0) return null;
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((percentile / 100) * sorted.length)));
  return sorted[rank - 1] ?? null;
}

export interface PerformanceBudgetEvaluation {
  budget: string;
  kind: PerformanceBudgetKind;
  journeyId: string | null;
  regressionOwner: string;
  /** Raw sample count retained with the verdict. */
  samples: number;
  sampleFloor: number;
  p50Ms: number | null;
  p95Ms: number | null;
  p50BudgetMs: number;
  p95BudgetMs: number;
  failureThreshold: string;
  thresholdAction: string;
  /** `no_data` below the sample floor — never a pass. */
  status: "pass" | "breach" | "no_data";
}

/**
 * Evaluate measured samples (milliseconds) against one budget. Pure and
 * deterministic so staging evidence and unit tests share the verdict
 * logic. A forced-breach sample set fails closed as `breach`.
 */
export function evaluatePerformanceBudget(
  budgetDef: PerformanceBudget,
  samplesMs: readonly number[],
): PerformanceBudgetEvaluation {
  const p50Ms = nearestRankPercentile(samplesMs, 50);
  const p95Ms = nearestRankPercentile(samplesMs, 95);
  const status: PerformanceBudgetEvaluation["status"] =
    samplesMs.length < budgetDef.sampleFloor
      ? "no_data"
      : (p50Ms !== null && p50Ms > budgetDef.p50BudgetMs) ||
          (p95Ms !== null && p95Ms > budgetDef.p95BudgetMs)
        ? "breach"
        : "pass";
  return {
    budget: budgetDef.id,
    kind: budgetDef.kind,
    journeyId: budgetDef.journeyId,
    regressionOwner: budgetDef.regressionOwner,
    samples: samplesMs.length,
    sampleFloor: budgetDef.sampleFloor,
    p50Ms: p50Ms === null ? null : Number(p50Ms.toFixed(1)),
    p95Ms: p95Ms === null ? null : Number(p95Ms.toFixed(1)),
    p50BudgetMs: budgetDef.p50BudgetMs,
    p95BudgetMs: budgetDef.p95BudgetMs,
    failureThreshold: budgetDef.failureThreshold,
    thresholdAction: budgetDef.thresholdAction,
    status,
  };
}

/**
 * Budget registry summary published on the readiness surface beside the
 * S076 journey summary so retained s094 evidence can verify budgets,
 * floors, and regression owners at the exact deployed SHA. Registry
 * constants only: no customer data, no secrets, no runtime state.
 */
export function performanceBudgetSummary(): Array<{
  budget: string;
  kind: PerformanceBudgetKind;
  journeyId: string | null;
  name: string;
  p50BudgetMs: number;
  p95BudgetMs: number;
  sampleFloor: number;
  regressionOwner: string;
  failureThreshold: string;
  thresholdAction: string;
}> {
  return PERFORMANCE_BUDGETS.map((budgetDef) => ({
    budget: budgetDef.id,
    kind: budgetDef.kind,
    journeyId: budgetDef.journeyId,
    name: budgetDef.name,
    p50BudgetMs: budgetDef.p50BudgetMs,
    p95BudgetMs: budgetDef.p95BudgetMs,
    sampleFloor: budgetDef.sampleFloor,
    regressionOwner: budgetDef.regressionOwner,
    failureThreshold: budgetDef.failureThreshold,
    thresholdAction: budgetDef.thresholdAction,
  }));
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
