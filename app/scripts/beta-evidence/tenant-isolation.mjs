import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// Phase 14 — prove the smoke identity cannot reach another tenant's resources.
//
// The canonical security assertion is made at the authenticated same-origin API
// proxy, which forwards the smoke session to the backend. This avoids treating
// a Next.js error boundary's outer HTTP 200 as data exposure when the underlying
// backend correctly denied the resource with 403/404. The browser page remains
// a secondary UX signal, but API denial is required for PASS.

import { verifyForeignProposalIsolation } from "./lib/foreign-proposal.mjs";
import { verifyForeignJobFixture } from "./lib/foreign-job.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const storageState = process.env.BETA_STORAGE_STATE_PATH;
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";
const foreignCustomerId = process.env.BETA_FOREIGN_CUSTOMER_ID;
const foreignProjectId = process.env.BETA_FOREIGN_PROJECT_ID;
const foreignEstimateId = process.env.BETA_FOREIGN_ESTIMATE_ID;
const foreignProposalId = process.env.BETA_FOREIGN_PROPOSAL_ID;
const foreignJobId = process.env.BETA_FOREIGN_JOB_ID;
const foreignOwnerEmail = process.env.BETA_FOREIGN_OWNER_EMAIL;
const foreignOwnerPassword = process.env.BETA_FOREIGN_OWNER_PASSWORD;
const foreignOwnerOrgId = process.env.BETA_FOREIGN_OWNER_ORG_ID;
const scenario = process.env.BETA_SCENARIO || "canonical";

function startupFailure(message) {
  console.error(`::error::[tenant-isolation] ${message}`);
  process.exit(1);
}

if (!baseUrlInput) startupFailure("BETA_RC_BASE_URL_RESOLVED is required. Run resolve-rc-target.mjs first.");
if (!storageState) startupFailure("BETA_STORAGE_STATE_PATH is required. Run auth-setup.mjs first.");
if (!foreignProjectId && !foreignCustomerId && !foreignEstimateId) {
  startupFailure(
    "At least one of BETA_FOREIGN_CUSTOMER_ID, BETA_FOREIGN_PROJECT_ID, or BETA_FOREIGN_ESTIMATE_ID is required. " +
      "Tenant isolation cannot be proven without a known foreign resource identifier.",
  );
}

// S057/S060/S066/S067 reuse the S056 foreign-job fixture and positive control unchanged.
const needsForeignJobFixture = scenario === "s056" || scenario === "s057" || scenario === "s060" || scenario === "s066" || scenario === "s067";
if (needsForeignJobFixture && (!foreignJobId || !foreignOwnerEmail || !foreignOwnerPassword || !foreignOwnerOrgId)) {
  startupFailure("s056/s057/s060/s066/s067 requires BETA_FOREIGN_JOB_ID plus dedicated foreign owner credentials and organization UUID so the foreign job fixture existence can be proven before its denial.");
}

// S054 reuses the beta_pdf foreign-proposal fixture and positive control,
// and additionally requires the foreign estimate fixture so proposal
// creation from a foreign estimate can be denied explicitly. The estimate
// fixture's existence is proven by the foreign-owner positive control in
// s054-proposal-evidence.mjs, adjacent to its own denial probes.
if (scenario === "s054" && (!foreignOwnerEmail || !foreignOwnerPassword || !foreignOwnerOrgId || !foreignProposalId || !foreignEstimateId)) {
  startupFailure("s054 requires BETA_FOREIGN_PROPOSAL_ID and BETA_FOREIGN_ESTIMATE_ID plus dedicated foreign owner credentials and organization UUID so the foreign proposal and estimate fixture existence can be proven before their denial.");
}

// S065 reuses the foreign project fixture and positive control; the
// fixture's existence is proven by the foreign-owner positive control in
// s065-takeoff-evidence.mjs, adjacent to its own denial probes.
if (scenario === "s065" && (!foreignOwnerEmail || !foreignOwnerPassword || !foreignOwnerOrgId || !foreignProjectId)) {
  startupFailure("s065 requires BETA_FOREIGN_PROJECT_ID plus dedicated foreign owner credentials and organization UUID so the foreign project fixture existence can be proven before its denial.");
}
if (scenario === "beta_pdf" && (!foreignOwnerEmail || !foreignOwnerPassword || !foreignOwnerOrgId || !foreignProposalId)) {
  startupFailure("beta_pdf requires dedicated foreign owner credentials, organization UUID and Proposal fixture.");
}

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  startupFailure(error.message);
}
await fs.mkdir(outDir, { recursive: true });

const probes = [
  foreignCustomerId
    ? {
        name: "foreign customer",
        route: `/customers/${foreignCustomerId}`,
        apiRoute: `/api/proxy/customers/${foreignCustomerId}`,
      }
    : null,
  foreignProjectId
    ? {
        name: "foreign project",
        route: `/projects/${foreignProjectId}`,
        apiRoute: `/api/proxy/projects/${foreignProjectId}`,
      }
    : null,
  // The API detail endpoint is keyed directly by estimate id. The browser
  // route is optional because it is nested under a project; the authenticated
  // API denial must still run when only a foreign Estimate id is configured.
  foreignEstimateId
    ? {
        name: "foreign estimate",
        route: foreignProjectId ? `/projects/${foreignProjectId}/estimates/${foreignEstimateId}` : null,
        apiRoute: `/api/proxy/estimates/${foreignEstimateId}`,
        method: "GET",
      }
    : null,
  (scenario === "s053" || scenario === "beta_pdf") && foreignEstimateId
    ? {
        name: "foreign S053 Athena draft",
        route: null,
        apiRoute: `/api/proxy/estimates/${foreignEstimateId}/ai-estimator/draft`,
        method: "POST",
        body: { scopeOfWork: "Replace a standard electrical panel." },
      }
    : null,
  (scenario === "s053" || scenario === "beta_pdf") && foreignEstimateId
    ? {
        name: "foreign S053 Athena apply",
        route: null,
        apiRoute: `/api/proxy/estimates/${foreignEstimateId}/ai-estimator/apply`,
        method: "POST",
        body: { lineItems: [] },
      }
    : null,
  (scenario === "beta_pdf" || scenario === "s054") && foreignProposalId
    ? { name: "foreign proposal PDF", route: null, apiRoute: `/api/documents/proposals/${foreignProposalId}/pdf`, method: "GET" }
    : null,
  // S054: the foreign proposal must also be unreachable for staff read,
  // send, and decline, and a proposal must not be creatable from the
  // foreign estimate. Send/decline resolve the org-scoped proposal first,
  // so a foreign fixture is denied before any mutation can land.
  scenario === "s054" && foreignProposalId
    ? { name: "foreign proposal", route: null, apiRoute: `/api/proxy/proposals/${foreignProposalId}`, method: "GET" }
    : null,
  scenario === "s054" && foreignProposalId
    ? { name: "foreign proposal send", route: null, apiRoute: `/api/proxy/proposals/${foreignProposalId}/send`, method: "POST", body: {} }
    : null,
  scenario === "s054" && foreignProposalId
    ? { name: "foreign proposal reject", route: null, apiRoute: `/api/proxy/proposals/${foreignProposalId}/reject`, method: "POST", body: {} }
    : null,
  scenario === "s054" && foreignEstimateId
    ? {
        name: "foreign proposal create",
        route: null,
        apiRoute: "/api/proxy/proposals",
        method: "POST",
        body: { estimateId: foreignEstimateId, scopeOfWork: "S054 foreign proposal create probe" },
      }
    : null,
  // S056/S057/S060/S066/S067: the foreign job must be unreachable for read, schedule, and
  // assignment. There is no browser job-detail route, so these are
  // API-boundary probes only. The assignment probe uses a syntactically
  // valid non-member user id: the service resolves the org-scoped job
  // before checking assignability, so a foreign job is denied 403/404
  // without ever creating an assignment if the fixture were misprovisioned
  // into the smoke tenant (that case fails closed with 409 instead).
  needsForeignJobFixture && foreignJobId
    ? { name: "foreign job", route: null, apiRoute: `/api/proxy/jobs/${foreignJobId}`, method: "GET" }
    : null,
  needsForeignJobFixture && foreignJobId
    ? {
        name: "foreign job schedule",
        route: null,
        apiRoute: `/api/proxy/jobs/${foreignJobId}/schedule`,
        method: "PUT",
        body: { scheduledStart: "2030-01-01T10:00:00.000Z", scheduledEnd: "2030-01-01T12:00:00.000Z" },
      }
    : null,
  needsForeignJobFixture && foreignJobId
    ? {
        name: "foreign job assignment",
        route: null,
        apiRoute: `/api/proxy/jobs/${foreignJobId}/assignments`,
        method: "POST",
        body: { userId: "00000000-0000-4000-8000-000000000000", assignmentRole: "technician" },
      }
    : null,
  // S057/S066: the foreign job must also refuse field execution and field notes,
  // not only office reads/schedule/assignment.
  (scenario === "s057" || scenario === "s066") && foreignJobId
    ? {
        name: "foreign job field action",
        route: null,
        apiRoute: `/api/proxy/jobs/${foreignJobId}/start-travel`,
        method: "POST",
        body: {},
      }
    : null,
  (scenario === "s057" || scenario === "s066") && foreignJobId
    ? {
        name: "foreign job note",
        route: null,
        apiRoute: `/api/proxy/jobs/${foreignJobId}/notes`,
        method: "POST",
        body: { body: "S057 foreign note probe" },
      }
    : null,
].filter(Boolean);

// A configuration that supplies only BETA_FOREIGN_ESTIMATE_ID satisfies the
// check above but yields no probeable browser route. Reporting PASS there would
// claim tenant isolation without exercising the real resource path.
if (probes.length === 0) {
  startupFailure(
    "No tenant-isolation probe could be constructed; supply a foreign customer, project, or Estimate id.",
  );
}

const results = [];
let browser;
try {
  browser = await chromium.launch(betaBrowserLaunchOptions());
} catch (error) {
  startupFailure(
    `Could not launch Chromium: ${error instanceof Error ? error.message.split("\n")[0] : error}. ` +
      "Run `npx playwright install --with-deps chromium` first.",
  );
}
let failure = null;

try {
  const context = await browser.newContext({ storageState, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  let foreignContext;
  if (scenario === "beta_pdf" || scenario === "s054" || needsForeignJobFixture) {
    // Separate in-memory session; never persist or upload the foreign cookies.
    foreignContext = await browser.newContext();
    const foreignPage = await foreignContext.newPage();
    try {
      await foreignPage.goto(new URL("/login", parsedBaseUrl).href, { waitUntil: "networkidle", timeout: 60_000 });
      if (new URL(foreignPage.url()).origin !== parsedBaseUrl.origin) throw new Error("Foreign login left the approved RC origin.");
      await foreignPage.locator('[name="email"]').fill(foreignOwnerEmail);
      await foreignPage.locator('[name="password"]').fill(foreignOwnerPassword);
      await foreignPage.getByRole("button", { name: "Sign in" }).click();
      await foreignPage.waitForURL(url => url.origin === parsedBaseUrl.origin && url.pathname === "/dashboard", { timeout: 60_000 });
    } catch {
      // Playwright locator errors can include fill arguments. Never publish
      // a login failure containing the dedicated foreign account password.
      throw new Error("Foreign fixture owner login failed; verify the dedicated nonproduction identity.");
    }
  }

  if (needsForeignJobFixture) {
    // Positive control first: a nonexistent job UUID 404s exactly like a
    // real cross-tenant job, so denial probes are meaningless until the
    // foreign owner session proves the fixture exists in a distinct tenant.
    const fixtureProof = await verifyForeignJobFixture({ baseUrl: parsedBaseUrl.origin, jobId: foreignJobId,
      expectedOwnerOrgId: foreignOwnerOrgId, smokeRequest: context.request, ownerRequest: foreignContext.request });
    results.push({ name: "foreign job positive control", route: null,
      apiRoute: `/api/proxy/jobs/${foreignJobId}`, apiStatus: fixtureProof.apiStatus,
      pageStatus: 0, finalPath: null, deniedByApi: true, deniedByPageStatus: false,
      deniedByRedirect: false, deniedByNotFoundUi: false, passed: true, fixtureProof });
  }

  for (const probe of probes) {
    // Primary security assertion: the authenticated proxy/backend must deny the
    // foreign resource. A successful 2xx here is an actual cross-tenant leak.
    const fixtureProof = probe.name === "foreign proposal PDF"
      ? await verifyForeignProposalIsolation({ baseUrl: parsedBaseUrl.origin, proposalId: foreignProposalId,
          expectedOwnerOrgId: foreignOwnerOrgId, smokeRequest: context.request, ownerRequest: foreignContext.request })
      : null;
    const apiResponse = fixtureProof ? { status: () => fixtureProof.apiStatus } : await context.request.fetch(new URL(probe.apiRoute, parsedBaseUrl).toString(), {
      method: probe.method ?? "GET",
      ...(probe.body ? { data: probe.body } : {}),
      // The shipped proxy rejects mutations with a missing or foreign
      // Origin (S059 lesson); without the same-origin value a mutation
      // probe would be denied by the origin guard instead of proving the
      // backend tenant boundary.
      ...((probe.method ?? "GET") === "GET" ? {} : { headers: { origin: parsedBaseUrl.origin } }),
      timeout: 60_000,
    });
    const apiStatus = apiResponse.status();
    const deniedByApi = apiStatus === 403 || apiStatus === 404;

    // Secondary browser/UX observation. Next.js may return an outer 200 while a
    // server component renders an error boundary after the backend returned 404,
    // so browser status alone is not the security verdict.
    let pageStatus = 0;
    let finalPath = null;
    let deniedByPageStatus = false;
    let deniedByRedirect = false;
    let deniedByNotFoundUi = false;
    if (probe.route) {
      const response = await page.goto(new URL(probe.route, parsedBaseUrl).toString(), {
        waitUntil: "networkidle",
        timeout: 60_000,
      });
      pageStatus = response?.status() ?? 0;
      finalPath = new URL(page.url()).pathname;
      const bodyText = (await page.locator("body").innerText()).trim();
      deniedByPageStatus = pageStatus === 403 || pageStatus === 404;
      deniedByRedirect = finalPath === "/login";
      deniedByNotFoundUi = /could not be found|not found|no access|unauthori[sz]ed|request failed|internal server error|something went wrong/i.test(
        bodyText,
      );
    }

    const result = {
      name: probe.name,
      route: probe.route,
      apiRoute: probe.apiRoute,
      apiStatus,
      pageStatus,
      finalPath,
      deniedByApi,
      deniedByPageStatus,
      deniedByRedirect,
      deniedByNotFoundUi,
      passed: deniedByApi,
      ...(fixtureProof ? { fixtureProof } : {}),
    };
    results.push(result);

    if (!deniedByApi) {
      throw new Error(
        `RELEASE BLOCKER: ${probe.name} at ${probe.apiRoute} returned HTTP ${apiStatus} instead of 403/404. ` +
          "Cross-tenant data is reachable through the authenticated API boundary.",
      );
    }
  }

  if (results.length === 0) {
    throw new Error("Tenant isolation executed no probes; refusing to report PASS.");
  }

  if (foreignContext) await foreignContext.close();
  await context.close();
} catch (error) {
  failure = new Error(safeEvidenceError(error));
} finally {
  await browser.close();
  await fs.writeFile(
    path.join(outDir, "tenant-isolation-report.json"),
    `${JSON.stringify(
      {
        runId: process.env.BETA_RUN_ID ?? null,
        generatedAt: new Date().toISOString(),
        baseUrl: parsedBaseUrl.origin,
        probes: results,
        result: failure ? "FAIL" : "PASS",
        error: failure instanceof Error ? failure.message : null,
      },
      null,
      2,
    )}\n`,
  );
}

if (failure) {
  console.error(`::error::[tenant-isolation] ${failure.message}`);
  process.exit(1);
}
console.log(`Tenant isolation PASS — ${results.length} foreign resources correctly denied at the authenticated API boundary`);
