// Perf budgets for pages beyond S094's Today/Costbook coverage — PREP ONLY.
//
// S094 (lib/s094-performance.mjs) budgets single-read journeys, Costbook
// search, and rendered Today. Every other contractor page is unbudgeted:
// a page can grow its server fan-out or its rendered load time without
// any gate noticing. This module proposes rendered-loading budgets and
// server fan-out caps for those pages, derived — never loosened — from
// the existing S076/S094 numbers:
//
//   rendered p95 = journey p95 + 3000 ms   (Today: 2000 + 3000 = 5000,
//                                           exactly the shipped S094
//                                           rendered-today p95)
//   rendered p50 = rendered p95 / 2        (Today: 2500, as shipped)
//   sample floor = 5 loads per viewport    (as shipped for Today)
//
// No existing S094 budget, floor, or threshold is changed here; the unit
// test pins the shipped Today/Costbook values so this prep cannot drift
// into a loosening. Adoption path (packet: prep-dec25/perf-budgets.md):
// run perf-pages-evidence.mjs report-only on staging first, then either
// adopt these budgets into PERFORMANCE_BUDGETS (app/backend/slo.ts) as
// new rendered-loading entries or tighten them from measured p95s.
// Loosening a proposed value past the formula above is a founder call,
// same boundary as S094.
//
// serverFanoutCap counts authenticated backend reads for one page load:
// the page's own api.ts loader call sites on its default path plus the
// 3 app-shell reads every (app) page pays (Athena capabilities,
// organization settings, workspace memberships in (app)/layout.tsx;
// request-cached settings/capabilities dedupe only when the page uses
// the cached getters — direct getOrganizationSettings/getAthenaCapabilities
// calls are counted separately, as they fetch separately). Cap = counted
// static fan-out + 2 headroom, so one small addition does not breach but
// a new fan-out pattern does. Browser-visible /api/proxy request counts
// are measured report-only by the evidence script (proxyRequestCap is
// null = measure first, cap after the first staging run); RSC server
// fetches are not visible from the browser, which is why the fan-out
// cap is a static count, not a browser assertion.

import { BUDGET_OWNER, BUDGET_THRESHOLD_ACTION, evaluateBudget } from "./s094-performance.mjs";

// S076 journey p95s, mirrored from SLO_JOURNEYS in app/backend/slo.ts.
// The evidence script cross-checks these against /ready before sampling.
export const JOURNEY_P95_MS = {
  "today-and-projects": 2000,
  customers: 1500,
  estimates: 3000,
  "proposals-contracts": 2500,
  "invoices-payments": 2000,
  "jobs-schedule": 2500,
  "account-settings": 1500,
};

export const RENDERED_OVERHEAD_MS = 3000;
export const RENDERED_SAMPLE_FLOOR = 5;
export const VIEWPORTS = [
  { suffix: "1440", width: 1440, height: 1000 },
  { suffix: "390", width: 390, height: 844 },
];

function page({ id, route, journeyId, name, staticFanout, fanoutNote, fixture = null, reportOnly = false }) {
  const journeyP95 = JOURNEY_P95_MS[journeyId];
  const p95BudgetMs = journeyP95 + RENDERED_OVERHEAD_MS;
  return {
    id,
    route,
    journeyId,
    name,
    // Fixture kind the evidence script must discover on the synthetic
    // TEST Org (ids are used in-memory only, never recorded).
    fixture,
    reportOnly,
    staticFanout,
    serverFanoutCap: staticFanout === null ? null : staticFanout + 2,
    proxyRequestCap: null,
    fanoutNote,
    budgets: VIEWPORTS.map(({ suffix }) => ({
      budget: `rendered-${id}-${suffix}`,
      kind: "rendered-loading",
      journeyId,
      name: `Rendered ${name} loading at ${suffix}px viewport`,
      p50BudgetMs: p95BudgetMs / 2,
      p95BudgetMs,
      sampleFloor: RENDERED_SAMPLE_FLOOR,
      regressionOwner: BUDGET_OWNER,
      failureThreshold:
        `Fail when nearest-rank p50 > ${p95BudgetMs / 2} ms or p95 > ${p95BudgetMs} ms ` +
        `over at least ${RENDERED_SAMPLE_FLOOR} samples; below ${RENDERED_SAMPLE_FLOOR} samples ` +
        `the verdict is no_data, never a pass.`,
      thresholdAction: BUDGET_THRESHOLD_ACTION,
    })),
  };
}

// Static fan-out counted 2026-12-25 on main 2e0b3f224 (page loader call
// sites on the default path + 3 shell reads). Detail pages need a
// synthetic fixture record; list pages do not.
export const PAGE_BUDGETS = [
  page({
    id: "projects", route: "/projects", journeyId: "today-and-projects", name: "Projects list",
    staticFanout: 4, fanoutNote: "listProjects + 3 shell",
  }),
  page({
    id: "project-detail", route: "/projects/:id", journeyId: "today-and-projects", name: "Project workspace",
    staticFanout: 7, fixture: "project",
    fanoutNote: "getProject + settings + assignees + billingPlans + 3 shell (default tab; Expenses tab adds 2/job unbounded, Closeout tab +3 — tab loads are report-only until capped per job)",
  }),
  page({
    id: "customers", route: "/customers", journeyId: "customers", name: "Customers list",
    staticFanout: 5, fanoutNote: "listCustomers + settings (uncached) + 3 shell",
  }),
  page({
    id: "customer-detail", route: "/customers/:id", journeyId: "customers", name: "Customer workspace",
    staticFanout: 15, fixture: "customer",
    fanoutNote: "customer + settings + dispatchSummary + jobsForDispatch + up to 8 getProject (CUSTOMER_PROJECT_DETAIL_LIMIT) + 3 shell; cap scales down with fewer projects — worst case pinned",
  }),
  page({
    id: "crm", route: "/crm", journeyId: "customers", name: "CRM overview",
    staticFanout: 8, fanoutNote: "5 settled sources (projects/customers/tasks/proposals/activity) + 3 shell",
  }),
  page({
    id: "estimates", route: "/estimates", journeyId: "estimates", name: "Estimates queue",
    staticFanout: 4, fanoutNote: "listEstimateQueue + 3 shell",
  }),
  page({
    id: "estimate-builder", route: "/projects/:id/estimates/:estimateId", journeyId: "estimates", name: "Estimate builder",
    staticFanout: null, fixture: "estimate", reportOnly: true,
    fanoutNote: "server getProject + 3 shell, but builder/materials client components fetch via proxy — count unmeasured, report-only until first staging run",
  }),
  page({
    id: "proposal-detail", route: "/projects/:id/proposals/:proposalId", journeyId: "proposals-contracts", name: "Proposal workspace",
    staticFanout: 5, fixture: "proposal", fanoutNote: "getProject + getProposal + 3 shell",
  }),
  page({
    id: "invoice-detail", route: "/projects/:id/invoices/:invoiceId", journeyId: "invoices-payments", name: "Invoice workspace",
    staticFanout: 7, fixture: "invoice",
    fanoutNote: "getInvoice + getProject + settings + getEstimate (conditional) + 3 shell",
  }),
  page({
    id: "dispatch", route: "/dispatch", journeyId: "jobs-schedule", name: "Dispatch board",
    staticFanout: 9,
    fanoutNote: "summary + settings + activity + crewGroups + siteVisits + jobs + 3 shell (schedule/week mode swaps to 2 job lists + tasks + visits, same total)",
  }),
  page({
    id: "field", route: "/field", journeyId: "jobs-schedule", name: "Field workspace",
    staticFanout: 10,
    fanoutNote: "listFieldJobs + summary + settings + capabilities + 3 shell; selected job adds getFieldJob + expenses + costSummary",
  }),
  page({
    id: "job-detail", route: "/projects/:id/jobs/:jobId", journeyId: "jobs-schedule", name: "Job workspace",
    staticFanout: 6, fixture: "job", fanoutNote: "getFieldJob + settings + capabilities + 3 shell",
  }),
  page({
    id: "settings", route: "/settings", journeyId: "account-settings", name: "Settings",
    staticFanout: 5,
    fanoutNote: "settings (uncached) + paymentTermsDefaults + capabilities (cached, dedupes with shell) + shell settings/memberships",
  }),
  page({
    id: "onboarding", route: "/onboarding", journeyId: "account-settings", name: "Onboarding",
    staticFanout: 4, reportOnly: true,
    fanoutNote: "getOnboardingState + 3 shell; an onboarded owner may redirect — report-only until a fresh-org fixture exists",
  }),
];

// Deliberately unbudgeted, with reasons (not silently skipped):
export const UNBUDGETED_PAGES = [
  { route: "/athena (+ subpages)", reason: "no S076 journey owns Athena operator surfaces; needs a journey definition before a budget can anchor" },
  { route: "/team-time", reason: "flag-gated workspace, client-fetched; budget after enablement decision" },
  { route: "/costbook/*", reason: "search already budgeted by S094; workspace pages ride getCostbookWorkspace — separate Costbook lane" },
  { route: "/portal/*, /customer-portal/*", reason: "unauthenticated/customer surfaces, deliberately outside S076 journeys" },
  { route: "/dashboard/needs-you, /dashboard/work", reason: "same loadTodayData fan-out as Today; covered by rendered-today budgets" },
  { route: "auth pages (/login, /signup, …)", reason: "unauthenticated, outside S076 journeys" },
];

/**
 * Evaluate rendered samples for one page/viewport against its proposed
 * budget, reusing S094 verdict math (below floor = no_data, never pass).
 */
export function evaluatePageSamples(pageDef, viewportSuffix, samplesMs) {
  const budgetDef = pageDef.budgets.find((b) => b.budget.endsWith(`-${viewportSuffix}`));
  if (!budgetDef) throw new Error(`no budget for ${pageDef.id} at ${viewportSuffix}px`);
  return evaluateBudget(budgetDef, samplesMs);
}

/**
 * Assess a set of page verdicts. In report-only mode breaches are named
 * but do not fail; in gate mode any breach/no_data on a non-reportOnly
 * page is a problem. Returns problem strings.
 */
export function assessPageVerdicts(verdicts, { gate = false } = {}) {
  const problems = [];
  const byBudget = new Map(verdicts.map((v) => [v?.budget, v]));
  for (const pageDef of PAGE_BUDGETS) {
    for (const budgetDef of pageDef.budgets) {
      const verdict = byBudget.get(budgetDef.budget);
      if (!verdict) {
        if (gate && !pageDef.reportOnly) problems.push(`budget ${budgetDef.budget}: verdict missing`);
        continue;
      }
      if (verdict.regressionOwner !== BUDGET_OWNER) {
        problems.push(`budget ${budgetDef.budget}: regression owner is not named exact`);
      }
      if (gate && !pageDef.reportOnly && verdict.status !== "pass") {
        problems.push(
          `budget ${budgetDef.budget}: status ${verdict.status} (p50 ${verdict.p50Ms}ms/${budgetDef.p50BudgetMs}ms, ` +
            `p95 ${verdict.p95Ms}ms/${budgetDef.p95BudgetMs}ms, ${verdict.samples} samples, owner ${verdict.regressionOwner})`,
        );
      }
    }
  }
  return problems;
}
