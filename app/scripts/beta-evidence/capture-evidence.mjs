import { betaBrowserLaunchOptions, safeEvidenceError, isPreviewFeedbackRequest, partitionPreviewConsoleErrors } from "./lib/browser-runtime.mjs";
// Phase 11/12/13/16/17/18/19/23 — drive the canonical contractor workflow at a
// single viewport, capturing a screenshot checkpoint at each meaningful product
// state and asserting business meaning rather than DOM presence.
//
// One viewport per invocation so a failure names the viewport that failed and
// so each viewport renders in a genuinely separate browser context. Desktop
// screenshots are never resized to fake a smaller viewport.

import { verifyProposalPdfDownload } from "./lib/proposal-pdf.mjs";
import { openEstimateCustomEntry } from "./lib/estimate-entry.mjs";
import { waitForEstimateTotal } from "./lib/estimate-total-poll.mjs";
import { waitForChecklistAttestations } from "./lib/checklist-attestation-poll.mjs";
import { createdCustomerIdFromUrl } from "./lib/customer-detail-url.mjs";
import { createdProjectIdFromUrl } from "./lib/project-detail-url.mjs";
import { createdProposalIdFromUrl } from "./lib/proposal-detail-url.mjs";
import { matchesReviewedSavedLine, renderedVerifiedRowMatches, reloadEstimateAndRead } from "./lib/saved-line-verification.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import {
  VIEWPORTS,
  assessResponsiveQuality,
  assessScreenshotTruth,
  screenshotFileName,
} from "./lib/evidence-artifacts.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const storageState = process.env.BETA_STORAGE_STATE_PATH;
const viewportName = process.env.BETA_VIEWPORT;
const runId = process.env.BETA_RUN_ID;
const tenantLabel = process.env.BETA_SMOKE_TENANT_LABEL || "TradeOS Beta Smoke";
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const scenario = process.env.BETA_SCENARIO || "canonical";
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function startupFailure(message) {
  console.error(`::error::[capture-evidence viewport=${viewportName ?? "unset"}] ${message}`);
  process.exit(1);
}

if (!baseUrlInput) startupFailure("BETA_RC_BASE_URL_RESOLVED is required. Run resolve-rc-target.mjs first.");
if (!storageState) startupFailure("BETA_STORAGE_STATE_PATH is required. Run auth-setup.mjs first.");
if (!runId) startupFailure("BETA_RUN_ID is required so synthetic records can be correlated with this run.");
if (!["canonical", "s052", "s053", "s054", "s055", "s056", "s057", "s058", "s060", "s061", "s062", "s063", "s064", "s065", "s066", "s067", "s076", "s077", "s081", "s094", "s097", "s098", "s102", "beta_pdf"].includes(scenario)) startupFailure(`BETA_SCENARIO must be canonical, s052, s053, s054, s055, s056, s057, s058, s060, s061, s062, s063, s064, s065, s066, s067, s076, s077, s081, s094, s097, s098, s102, or beta_pdf; received "${scenario}".`);
if (scenario === "beta_pdf") {
  for (const name of ["BETA_FOREIGN_OWNER_EMAIL", "BETA_FOREIGN_OWNER_PASSWORD", "BETA_FOREIGN_OWNER_ORG_ID"]) {
    if (!process.env[name]?.trim()) startupFailure(`${name} is required before beta_pdf capture.`);
  }
  for (const name of ["BETA_FOREIGN_CUSTOMER_ID", "BETA_FOREIGN_PROJECT_ID", "BETA_FOREIGN_ESTIMATE_ID", "BETA_FOREIGN_PROPOSAL_ID", "BETA_FOREIGN_OWNER_ORG_ID"]) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(process.env[name] ?? "")) startupFailure(`${name} must identify a known foreign resource before beta_pdf capture.`);
  }
}
if (!allowMutations) {
  startupFailure(
    "BETA_ALLOW_MUTATIONS=true is required. The canonical workflow creates records and must never run unintentionally.",
  );
}

const viewport = VIEWPORTS.find((entry) => entry.name === viewportName);
if (!viewport) {
  startupFailure(
    `BETA_VIEWPORT must be one of ${VIEWPORTS.map((entry) => entry.name).join(", ")}; received "${viewportName}".`,
  );
}

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  startupFailure(error.message);
}
const screenshotDir = path.join(outDir, viewport.name, "screenshots");
await fs.mkdir(screenshotDir, { recursive: true });

// Phase 13 — deterministic structure, run-scoped uniqueness. The viewport is
// part of the identity so parallel viewport runs cannot collide.
const scopeSuffix = `${runId}-${viewport.name}`;
const customerName = `Acme Test Customer ${scopeSuffix}`;
const projectName = `RC Evidence Remodel ${scopeSuffix}`;
const scope =
  "Demolition: remove carpet, glued-down linoleum, damaged bedroom ceiling, bathroom demolition, appliance removal, closet/shelving demolition, debris handling. Reconstruction / Finish: drywall repair/replacement, flooring, painting, trim, miscellaneous carpentry, cleanup.";

const checkpoints = [];
const assertions = [];
const rawConsoleErrors = [];
const failedPreviewRequests = [];
let consoleErrors = [];
let excludedPreviewConsoleErrors = [];
function classifyConsoleErrors() {
  ({ consoleErrors, excludedPreviewConsoleErrors } = partitionPreviewConsoleErrors(rawConsoleErrors, failedPreviewRequests));
}
const failedRequests = [];
const excludedPreviewRequests = [];

function assertBusiness(name, condition, detail) {
  assertions.push({ name, passed: Boolean(condition), ...(detail ? { detail } : {}) });
  if (!condition) throw new Error(`Business assertion failed: ${name}${detail ? ` — ${detail}` : ""}`);
}

// A missing browser is a setup problem, not a product failure; say so
// instead of surfacing a raw stack trace.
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
let failureDiagnostics = null;
let failureBodyText = null;
let context;
let page;

async function checkpoint(sequence, name, { optional = false } = {}) {
  const file = screenshotFileName(viewport.name, sequence, name);
  const target = path.join(screenshotDir, file);

  const state = await page.evaluate(() => ({
    pathname: location.pathname,
    title: document.title,
    bodyText: document.body?.innerText ?? "",
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));

  // Phase 23 — a screenshot of a login page or an error screen is not evidence.
  const truth = assessScreenshotTruth({
    pathname: state.pathname,
    title: state.title,
    bodyText: state.bodyText,
    checkpoint: name,
  });
  // Phase 18/19 — responsive quality gate, applied at every viewport.
  const quality = assessResponsiveQuality({
    viewport: viewport.name,
    scrollWidth: state.scrollWidth,
    clientWidth: state.clientWidth,
  });

  // fullPage:false keeps the captured image exactly the viewport width, which
  // is what the artifact validator asserts against.
  await page.screenshot({ path: target, fullPage: false });

  checkpoints.push({
    sequence,
    name,
    file,
    optional,
    pathname: state.pathname,
    scrollWidth: state.scrollWidth,
    clientWidth: state.clientWidth,
    truth,
    quality,
  });

  if (!truth.ok) throw new Error(`Checkpoint ${sequence}-${name} is not valid evidence: ${truth.problems.join("; ")}`);
  if (!quality.ok) {
    throw new Error(`Checkpoint ${sequence}-${name} failed the ${viewport.name}px quality gate: ${quality.problems.join("; ")}`);
  }
}

async function navigateEstimateStage(stage) {
  const navigation = page.getByRole("navigation", { name: "Estimate stages" });
  // The builder is a client component with an async query: while it loads it
  // renders only "Loading estimate…" — no stage nav at all. An instant probe
  // mistakes that transient absence for a nav-less workbench and returns
  // without switching stages, leaving the editor hidden behind two closed
  // disclosures. Wait for the nav to appear before deciding; only a genuine
  // timeout falls through to the legacy nav-less-workbench path.
  try {
    await navigation.waitFor({ state: "visible", timeout: 30_000 });
  } catch {
    // Older desktop workbenches expose all sections; focused mobile stages do not.
    assertBusiness("mobile estimate stage navigation exists", viewport.width >= 1024, `Missing at ${viewport.name}px`);
    return;
  }
  const button = navigation.getByRole("button", { name: new RegExp(`\\b${stage}$`) });
  await button.click();
  await page.waitForFunction(
    (label) => Array.from(document.querySelectorAll('nav[aria-label="Estimate stages"] button'))
      .some((control) => control.textContent?.trim().endsWith(label) &&
        control.getAttribute("aria-current") === "step"),
    stage,
    { timeout: 30_000 },
  );
  assertBusiness(
    `Estimate stage ${stage} becomes current after navigation`,
    (await button.getAttribute("aria-current")) === "step",
  );
}

// Best-effort DOM-only snapshot for the Items-entry race site: URL, stage
// nav presence, which stage (if any) is current, disclosure button state,
// and editor visibility. Reads attributes and text only — never cookies,
// storage, tokens, or page content beyond these controls.
async function captureEstimateEntryDiagnostics() {
  try {
    const nav = page.getByRole("navigation", { name: "Estimate stages" });
    const action = page.getByRole("button", { name: "Custom item", exact: true });
    const editor = page.getByLabel("Custom line item", { exact: true });
    const domState = await page.evaluate(() => {
      const current = document.querySelector('nav[aria-label="Estimate stages"] button[aria-current="step"]');
      const editorEl = document.querySelector("#custom-description");
      return {
        currentStageButton: current?.textContent?.trim() ?? null,
        loadingEstimateVisible: document.body?.innerText?.includes("Loading estimate…") ?? false,
        editorDoublyHidden: Boolean(editorEl?.closest("[hidden]")),
      };
    });
    return {
      url: page.url(),
      navCount: await nav.count(),
      navVisible: await nav.isVisible().catch(() => false),
      buttonCount: await action.count(),
      buttonVisible: await action.isVisible().catch(() => false),
      buttonExpanded: await action.getAttribute("aria-expanded").catch(() => null),
      editorCount: await editor.count(),
      editorVisible: await editor.isVisible().catch(() => false),
      ...domState,
    };
  } catch {
    return null;
  }
}

async function readProposalDetail(proposalId) {
  const result = await page.evaluate(async (id) => {
    const response = await fetch(`/api/proxy/proposals/${id}`, { cache: "no-store", headers: { Accept: "application/json" } });
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    return { ok: response.ok, status: response.status, body };
  }, proposalId);
  assertBusiness("proposal detail API is readable during evidence capture", result.ok,
    `GET proposal returned HTTP ${result.status}`);
  return result.body;
}

async function readEstimateDetail(estimateId) {
  const result = await page.evaluate(async (id) => {
    // Authoritative read: never serve this from the browser HTTP cache.
    // The builder's own mutation refreshes already fetch with
    // `cache: "no-store"` for the same reason — a plain fetch of this URL
    // could return the pre-edit lines while the UI showed the fresh ones
    // (staging beta-evidence FAIL Dec 4 2026, runs 47327889084 and
    // 47329739100). The proxy no longer caches estimate detail, and this
    // keeps the evidence read fresh even if the allowlist changes again.
    const response = await fetch(`/api/proxy/estimates/${id}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { ok: response.ok, status: response.status, body };
  }, estimateId);

  assertBusiness(
    "estimate detail API is readable during evidence capture",
    result.ok,
    `GET estimate returned HTTP ${result.status}`,
  );
  assertBusiness(
    "estimate detail includes lineItems",
    Array.isArray(result.body?.lineItems),
    "expected the authoritative estimate response to include lineItems",
  );
  return result.body;
}

async function deleteEvidenceLineItems(estimateId, lineItemIds) {
  for (const lineItemId of lineItemIds) {
    const result = await page.evaluate(
      async ({ id, itemId }) => {
        const response = await fetch(`/api/proxy/estimates/${id}/line-items/${itemId}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
        });
        return { ok: response.ok, status: response.status };
      },
      { id: estimateId, itemId: lineItemId },
    );
    assertBusiness(
      "S053 evidence cleanup removes only the run-created Athena line",
      result.ok,
      `DELETE line item returned HTTP ${result.status}`,
    );
  }
}

/**
 * Capture authenticated S053 review, apply, saved-line, and reload evidence for one Estimate.
 * @param {string} projectId Smoke-tenant project used to create the Estimate.
 * @param {string} estimateId Newly created Estimate id.
 * @returns {Promise<void>} Resolves after assertions and cleanup complete.
 */
async function runS053Certification(projectId, estimateId) {
  const baseline = await readEstimateDetail(estimateId);
  const baselineIds = new Set(baseline.lineItems.map((item) => item.id));
  const baselineCost = Number(baseline.subtotalCost ?? 0);
  const baselinePrice = Number(baseline.totalPrice ?? 0);

  await page.goto(new URL(`/projects/${projectId}/estimates/${estimateId}/assist`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  // The shared CardTitle is a div; wait for the actual labelled control,
  // whose accessible name is the stable interaction contract.
  const scopeInput = page.getByRole("textbox", { name: "Scope of work", exact: true });
  await scopeInput.waitFor({ timeout: 60_000 });

  const setupScope = `qzxvplm ntrksw unmapped certification scope ${scopeSuffix}`;

  async function generateAthenaDraft(scopeValue) {
    await scopeInput.fill(scopeValue);
    const [response] = await Promise.all([
      page.waitForResponse(
        (candidate) =>
          candidate.request().method() === "POST" &&
          new URL(candidate.url()).pathname === `/api/proxy/estimates/${estimateId}/ai-estimator/draft`,
        { timeout: 60_000 },
      ),
      page.getByRole("button", { name: "Run Athena review" }).click(),
    ]);
    assertBusiness(
      "Athena draft request succeeds before its result is inspected",
      response.ok(),
      `Athena draft returned HTTP ${response.status()}`,
    );
    await page.getByRole("button", { name: "Run Athena review" }).waitFor({ timeout: 60_000 });
    return response.json();
  }

  const setupDraft = await generateAthenaDraft(setupScope);
  // Current contract: an unmapped scope fails safe as a review-gated draft —
  // "Setup required" when nothing is reviewable (blocked), or "Needs review"
  // when only unresolved reference-priced custom lines are offered. Either
  // way nothing may carry a resolved Costbook target or write silently.
  await page.getByText(/^(Setup required|Needs review)$/).first().waitFor({ timeout: 60_000 });
  const setupText = await page.locator("body").innerText();
  assertBusiness(
    "unmapped Athena scope fails safe as setup required",
    /(Setup required|Needs review)/i.test(setupText) &&
      ["blocked", "needs_review"].includes(setupDraft.validation?.status) &&
      Array.isArray(setupDraft.lineItems) && setupDraft.lineItems.every((line) => !line.targetId),
    `expected a blocked/needs-review draft with no resolved targets for the unmapped certification scope; validation=${setupDraft.validation?.status}`,
  );
  const afterSetupDraft = await readEstimateDetail(estimateId);
  assertBusiness(
    "setup-required Athena draft does not write estimate lines",
    afterSetupDraft.lineItems.length === baseline.lineItems.length,
    `baseline lines=${baseline.lineItems.length}; after setup-required draft=${afterSetupDraft.lineItems.length}`,
  );
  const setupApplyButton = page.getByRole("button", { name: /^Add \d+ accepted suggestion/ });
  assertBusiness(
    "setup-required Athena draft cannot be applied",
    !(await setupApplyButton.isEnabled()),
    "apply control was enabled for an unresolved setup-required draft",
  );
  await checkpoint("03a", "s053-setup-required", { optional: true });

  const candidateScopes = [
    "Replace 250 sq ft concrete driveway with a 4 inch slab and haul-off.",
    "Build a 12x16 pressure-treated deck with stairs, guard rails, and concrete footings.",
    "Replace a 50-gallon gas water heater and remove the old unit.",
    "Replace a standard electrical panel.",
  ];

  let applyButton = page.getByRole("button", { name: /^Add \d+ accepted suggestion/ });
  let resolvedScope = null;

  for (const candidateScope of candidateScopes) {
    await generateAthenaDraft(candidateScope);

    const acceptButtons = page.getByRole("button", { name: "Accept", exact: true });
    const acceptCount = await acceptButtons.count();
    if (acceptCount === 0) continue;

    // Accept every reviewed suggestion, not just the first: the leading
    // scope-parsed line is placeholder-priced, so stopping there would
    // apply a $0 custom line and never prove pricing refresh. The Accept
    // button keeps its label after acceptance, so click by index.
    for (let index = 0; index < acceptCount; index += 1) {
      await acceptButtons.nth(index).click();
    }
    if (await applyButton.isEnabled()) {
      resolvedScope = candidateScope;
      break;
    }
  }

  assertBusiness(
    "Athena returns at least one explicitly reviewable resolved suggestion",
    Boolean(resolvedScope) && (await applyButton.isEnabled()),
    "none of the deterministic certification scopes produced a resolved suggestion",
  );

  const reviewText = await page.locator("body").innerText();
  assertBusiness(
    "Athena review exposes confidence",
    /\d+% confidence/i.test(reviewText),
    "expected a visible confidence value in the review",
  );
  assertBusiness(
    "Athena review exposes provenance state",
    /Documented source|Unverified pricing|Placeholder pricing/i.test(reviewText),
    "expected a governed provenance label",
  );
  assertBusiness(
    "Athena review states that generated output is review-only",
    /Nothing is committed until you explicitly apply accepted items/i.test(reviewText),
    "review-first language was not visible",
  );

  const afterGenerate = await readEstimateDetail(estimateId);
  assertBusiness(
    "Athena generation and local acceptance do not silently write estimate lines",
    afterGenerate.lineItems.length === baseline.lineItems.length,
    `baseline lines=${baseline.lineItems.length}; after review=${afterGenerate.lineItems.length}`,
  );
  await checkpoint("03b", "s053-athena-review", { optional: true });

  try {
    const [applyResponse] = await Promise.all([
      page.waitForResponse(
        (candidate) => candidate.request().method() === "POST" &&
          new URL(candidate.url()).pathname === `/api/proxy/estimates/${estimateId}/ai-estimator/apply`,
        { timeout: 60_000 },
      ),
      applyButton.click(),
    ]);
    assertBusiness("reviewed Apply acknowledgement succeeds", applyResponse.ok(), `Apply returned HTTP ${applyResponse.status()}`);
    await page.getByText("Saved line verification", { exact: true }).waitFor({ timeout: 60_000 });
    const acknowledgement = await applyResponse.json();
    const requestBody = applyResponse.request().postDataJSON();
    const reviewedById = new Map(requestBody.lineItems.map((line) => [line.draftLineItemId, line]));
    const identified = [
      ...acknowledgement.applied,
      ...acknowledgement.skipped.filter((line) => line.lineItemId && line.quantity !== undefined && line.description !== undefined),
    ];
    const afterApply = await readEstimateDetail(estimateId);
    const savedById = new Map(afterApply.lineItems.map((line) => [line.id, line]));
    const verifiedResult = page.getByRole("list", { name: "Verified saved estimate lines" });
    const verifiedRows = await verifiedResult.locator("li").all();
    const verifiedRowText = [];
    for (const row of verifiedRows) {
      const visible = await row.isVisible();
      assertBusiness("each saved-line verification row is visible", visible, "a verified result row was hidden");
      verifiedRowText.push(visible ? await row.innerText() : "");
    }
    assertBusiness(
      "authenticated full review presents identified saved-line results",
      identified.length > 0 && verifiedRowText.filter(Boolean).length === identified.length,
      `acknowledged saved ids=${identified.length}; visible verified rows=${verifiedRowText.filter(Boolean).length}`,
    );
    const unmatchedRowIndexes = new Set(verifiedRowText.map((_, index) => index));
    for (const ack of identified) {
      const reviewed = reviewedById.get(ack.draftLineItemId);
      const saved = savedById.get(ack.lineItemId);
      assertBusiness(
        `saved line ${ack.lineItemId} matches the authenticated review`,
        matchesReviewedSavedLine({ acknowledgement: ack, reviewed, saved }),
        `saved id/target/description/quantity did not match reviewed request ${ack.draftLineItemId}`,
      );
      const matchingRowIndex = [...unmatchedRowIndexes].find((index) =>
        renderedVerifiedRowMatches(verifiedRowText[index], ack),
      );
      assertBusiness(
        `saved line ${ack.lineItemId} is rendered with its description and quantity`,
        matchingRowIndex !== undefined,
        `visible verification rows did not render description/quantity for ${ack.lineItemId}`,
      );
      if (matchingRowIndex !== undefined) unmatchedRowIndexes.delete(matchingRowIndex);
    }
    const added = afterApply.lineItems.filter((item) => !baselineIds.has(item.id));
    assertBusiness(
      "explicit Athena apply persists at least one reviewed estimate line",
      added.length > 0,
      `baseline lines=${baseline.lineItems.length}; after apply=${afterApply.lineItems.length}`,
    );
    assertBusiness(
      "pricing refreshes after the reviewed Athena apply",
      Number(afterApply.subtotalCost ?? 0) !== baselineCost || Number(afterApply.totalPrice ?? 0) !== baselinePrice,
      `before cost/price=${baselineCost}/${baselinePrice}; after=${afterApply.subtotalCost}/${afterApply.totalPrice}`,
    );
    await checkpoint("03c", "s053-athena-applied", { optional: true });

    await page.goto(new URL(`/projects/${projectId}/estimates/${estimateId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    const afterReload = await reloadEstimateAndRead({
      page,
      estimateId,
      readEstimateDetail,
    });
    const persistedAdded = afterReload.lineItems.filter((item) => !baselineIds.has(item.id));
    const persistedById = new Map(afterReload.lineItems.map((item) => [item.id, item]));
    assertBusiness(
      "reviewed Athena saved-line IDs survive an authenticated hard reload",
      identified.every((item) => persistedById.has(item.lineItemId)) &&
        persistedAdded.length === added.length && persistedAdded.length > 0,
      `expected saved IDs ${identified.map((item) => item.lineItemId).join(",")}; found ${persistedAdded.map((item) => item.id).join(",")}`,
    );
    for (const ack of identified) {
      const reviewed = reviewedById.get(ack.draftLineItemId);
      const saved = persistedById.get(ack.lineItemId);
      assertBusiness(
        `reloaded saved line ${ack.lineItemId} keeps reviewed identity and target`,
        matchesReviewedSavedLine({ acknowledgement: ack, reviewed, saved }),
        "saved line id, reviewed target, description, or persisted quantity changed after reload",
      );
    }
  } finally {
    // Preserve the original S053 failure if cleanup also has trouble. Any line
    // not present in the baseline belongs to this evidence pass and must not
    // contaminate the next viewport or the canonical fixed-price assertions.
    const current = await readEstimateDetail(estimateId).catch(() => null);
    const leftoverIds = (current?.lineItems ?? [])
      .filter((item) => !baselineIds.has(item.id))
      .map((item) => item.id);
    if (leftoverIds.length > 0) {
      await deleteEvidenceLineItems(estimateId, leftoverIds).catch(() => {});
    }
  }

  const afterCleanup = await readEstimateDetail(estimateId);
  assertBusiness(
    "S053 evidence cleanup restores the baseline estimate before canonical pricing checks",
    afterCleanup.lineItems.length === baseline.lineItems.length,
    `expected ${baseline.lineItems.length} baseline lines; found ${afterCleanup.lineItems.length}`,
  );
}

try {
  context = await browser.newContext({
    storageState,
    viewport: { width: viewport.width, height: viewport.height },
  });
  page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") rawConsoleErrors.push({ text: message.text(), url: message.location().url });
  });
  page.on("requestfailed", (request) => {
    const failure = request.failure();
    const requestUrl = new URL(request.url());
    // Next.js and the browser can cancel stale same-origin navigations or
    // mutation fetches while a newer route transition wins. These are expected
    // browser cancellations, not failed product requests; keep real transport
    // failures fail-closed.
    if (
      failure?.errorText === "net::ERR_ABORTED" &&
      requestUrl.origin === parsedBaseUrl.origin
    ) {
      return;
    }
    if (isPreviewFeedbackRequest(request.url(), request.method())) {
      failedPreviewRequests.push({ method: request.method(), url: request.url(), errorText: failure?.errorText });
      excludedPreviewRequests.push({ method: request.method(), url: `${requestUrl.origin}${requestUrl.pathname}`, reason: "optional Vercel preview feedback" });
      return;
    }
    failedRequests.push(`${request.method()} ${request.url()}`);
  });

  // ---- 01 authenticated shell -------------------------------------------
  await page.goto(new URL("/dashboard", parsedBaseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
  assertBusiness(
    "authenticated shell is not the login screen",
    new URL(page.url()).pathname !== "/login",
    `landed on ${new URL(page.url()).pathname}`,
  );
  await checkpoint("01", "authenticated-shell");

  if (scenario === "s052") {
    const ownerSettings = await page.evaluate(async () => {
      const response = await fetch("/api/proxy/settings", { headers: { Accept: "application/json" } });
      return { status: response.status, body: response.ok ? await response.json() : null };
    });
    assertBusiness(
      "S052 smoke identity is the owner role",
      ownerSettings.status === 200 && ownerSettings.body?.currentRole === "owner",
      `HTTP ${ownerSettings.status}, role=${ownerSettings.body?.currentRole ?? "missing"}`,
    );
  }

  // ---- 02 customer + project --------------------------------------------
  const customerEmail = `rc-evidence-${scopeSuffix}@example.invalid`;
  await page.goto(new URL("/customers/new", parsedBaseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
  await page.locator('[name="name"]').fill(customerName);
  await page.locator('[name="email"]').fill(customerEmail);
  await page.getByRole("button", { name: "Create customer" }).click();
  // A regex that accepts /customers/new can falsely pass *before* the server
  // action navigates to the saved Customer. Wait for a real UUID detail route.
  await page.waitForURL((url) => createdCustomerIdFromUrl(url) !== null, { timeout: 60_000 });
  const customerId = createdCustomerIdFromUrl(page.url());
  assertBusiness("created customer resolves an id", Boolean(customerId), `url was ${page.url()}`);

  if (scenario === "s052") {
    assertBusiness(
      "customer creation opens the server-created customer workspace",
      new URL(page.url()).pathname === `/customers/${customerId}`,
      `url was ${page.url()}`,
    );
    await checkpoint("02a", "s052-customer-created", { optional: true });

    const editCustomer = page.locator("details").filter({ hasText: "Edit customer" }).first();
    await editCustomer.locator("summary").click();
    await editCustomer.locator('[name="phone"]').fill("(812) 555-0102");
    await editCustomer.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/customers(?:\?|$)/, { timeout: 60_000 });
    await page.goto(new URL(`/customers/${customerId}`, parsedBaseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
    await page.getByText("(812) 555-0102", { exact: true }).waitFor({ timeout: 60_000 });
    assertBusiness("customer update persists through reload", true);

    const addAddress = page.locator("details").filter({ hasText: "Add service address" }).first();
    await addAddress.locator("summary").click();
    await addAddress.locator("#new-label").fill("Primary jobsite");
    await addAddress.locator("#new-addressLine1").fill("200 Service Lane");
    await addAddress.locator("#new-city").fill("Terre Haute");
    await addAddress.locator("#new-state").fill("IN");
    await addAddress.locator("#new-postalCode").fill("47802");
    await addAddress.getByRole("button", { name: "Save address" }).click();
    await page.getByText("200 Service Lane", { exact: false }).waitFor({ timeout: 60_000 });
    await page.reload({ waitUntil: "networkidle", timeout: 60_000 });
    await page.getByText("200 Service Lane", { exact: false }).waitFor({ timeout: 60_000 });
    assertBusiness("service address persists through customer reload", true);
    await checkpoint("02b", "s052-customer-service-address", { optional: true });

    await page.goto(new URL("/customers/new", parsedBaseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
    await page.locator('[name="name"]').fill(customerName);
    await page.locator('[name="email"]').fill(customerEmail);
    await page.getByRole("button", { name: "Check for existing customers" }).click();
    await page.getByRole("heading", { name: "Possible existing customers" }).waitFor({ timeout: 60_000 });
    const existingCustomerLink = page.getByRole("link", { name: "Use existing customer" }).first();
    assertBusiness(
      "duplicate advice points to the existing customer without silently merging",
      (await existingCustomerLink.getAttribute("href")) === `/customers/${customerId}`,
      `duplicate link was ${await existingCustomerLink.getAttribute("href")}`,
    );

    const customerCreateForm = page.locator("form").filter({ has: page.locator('[name="name"]') }).first();
    await customerCreateForm.evaluate((form) => {
      form.dataset.s052SubmitCount = "0";
      form.addEventListener("submit", () => {
        form.dataset.s052SubmitCount = String(Number(form.dataset.s052SubmitCount ?? "0") + 1);
      });
    });

    await page.locator('[name="name"]').fill("");
    const missingNameValidity = await page.locator('[name="name"]').evaluate((element) => ({
      valueMissing: element.validity.valueMissing,
      valid: element.checkValidity(),
    }));
    await page.getByRole("button", { name: "Create customer" }).click();
    const invalidSubmitCount = Number(await customerCreateForm.getAttribute("data-s052-submit-count") ?? "-1");
    assertBusiness(
      "required customer validation blocks blank name before mutation",
      missingNameValidity.valueMissing &&
        !missingNameValidity.valid &&
        invalidSubmitCount === 0,
      `validity=${JSON.stringify(missingNameValidity)}, submitCount=${invalidSubmitCount}`,
    );
  }

  await page.goto(
    new URL(`/projects/new?customerId=${encodeURIComponent(customerId)}`, parsedBaseUrl).toString(),
    { waitUntil: "networkidle", timeout: 60_000 },
  );
  // The Project form has two legitimate states: a server-resolved Customer
  // context uses a hidden id, and the general create form uses a selected
  // Customer option. Both must contain the exact new Customer id. Never
  // silently select another Customer or rely on visible branding for identity.
  const customerLinkField = page.locator('form [name="customerId"]');
  try {
    await customerLinkField.waitFor({ state: "attached", timeout: 15_000 });
  } catch (error) {
    // Diagnose partial page loads without retaining input values, action
    // payloads, cookies, or query parameters. Keep the original failure.
    try {
      failureDiagnostics = await page.evaluate(() => ({
        phase: "project-customer-link",
        pathname: window.location.pathname,
        readyState: document.readyState,
        formCount: document.forms.length,
        customerFieldCount: document.querySelectorAll('[name="customerId"]').length,
        customerFormFieldCount: document.querySelectorAll('form [name="customerId"]').length,
        fields: Array.from(document.querySelectorAll('input, select, textarea'))
          .filter((element) => ["customerId", "name", "jobType", "siteAddress", "simpleScope"].includes(element.name))
          .slice(0, 20)
          .map((element) => ({ tag: element.tagName, name: element.name, type: element.type, associatedWithForm: Boolean(element.form) })),
      }));
    } catch { /* Page unavailable; retain the original wait failure. */ }
    throw error;
  }
  const customerLinkType = await customerLinkField.evaluate((element) =>
    element.tagName === "SELECT"
      ? "customer-selector"
      : element.tagName === "INPUT" && element.type === "hidden"
        ? "customer-context"
        : "unexpected",
  );
  const linkedCustomerId = await customerLinkField.inputValue({ timeout: 15_000 });
  assertBusiness(
    "project creation carries the exact server-created customer",
    ["customer-context", "customer-selector"].includes(customerLinkType) &&
      linkedCustomerId === customerId,
    `expected customerId=${customerId}; rendered=${linkedCustomerId || "missing"}; form=${customerLinkType}`,
  );
  if (scenario === "s052") {
    // S052 explicitly certifies the Customer context + saved ServiceAddress.
    // A generic selector here would not establish that higher-level contract.
    assertBusiness(
      "S052 uses the resolved customer-context form",
      customerLinkType === "customer-context",
      `form=${customerLinkType}`,
    );
  }
  await page.locator('[name="name"]').fill(projectName);
  await page.locator('[name="jobType"]').fill("Residential condo remodel");

  let expectedProjectSiteAddress = "100 Evidence Way";
  if (scenario === "s052") {
    const savedAddressSelect = page.locator('select[name="siteAddress"]');
    expectedProjectSiteAddress = await savedAddressSelect.inputValue();
    assertBusiness(
      "saved service address is carried into project creation",
      expectedProjectSiteAddress.includes("200 Service Lane"),
      `selected siteAddress=${expectedProjectSiteAddress || "missing"}`,
    );
    await savedAddressSelect.selectOption(expectedProjectSiteAddress);
  } else {
    await page.locator('input[name="siteAddress"]').fill(expectedProjectSiteAddress);
  }

  await page.locator('[name="simpleScope"]').fill(scope);
  await page.getByRole("button", { name: "Create project" }).click();
  // The app redirects straight to the new project detail page after
  // creation; the project list URL is never visited. A regex that accepts
  // /projects/new can falsely pass *before* the server action navigates to
  // the saved Project. Wait for a real UUID detail route instead.
  await page.waitForURL((url) => createdProjectIdFromUrl(url) !== null, { timeout: 60_000 });
  const projectId = createdProjectIdFromUrl(page.url());
  assertBusiness("created project resolves an id", Boolean(projectId), `url was ${page.url()}`);
  await page.waitForLoadState("networkidle");
  assertBusiness("project workspace resolves an id", new URL(page.url()).pathname === `/projects/${projectId}`, `url was ${page.url()}`);

  const readProject = async () => page.evaluate(async (id) => {
    const response = await fetch(`/api/proxy/projects/${id}`, { headers: { Accept: "application/json" } });
    return { status: response.status, body: response.ok ? await response.json() : null };
  }, projectId);
  const beforeReload = await readProject();
  assertBusiness("customer-linked project API is readable", beforeReload.status === 200, `HTTP ${beforeReload.status}`);
  assertBusiness(
    "project persists the selected customer",
    beforeReload.body?.customerId === customerId,
    `customerId=${beforeReload.body?.customerId ?? "missing"}`,
  );
  if (scenario === "s052") {
    assertBusiness("project persists the jobsite address", beforeReload.body?.siteAddress === expectedProjectSiteAddress, `siteAddress=${beforeReload.body?.siteAddress}`);
    assertBusiness("project persists plain-language scope", beforeReload.body?.simpleScope === scope, "simpleScope did not match the submitted scope");
    await page.reload({ waitUntil: "networkidle", timeout: 60_000 });
    const afterReload = await readProject();
    assertBusiness(
      "customer project fields survive workspace reload",
      afterReload.status === 200 &&
        afterReload.body?.customerId === customerId &&
        afterReload.body?.siteAddress === expectedProjectSiteAddress &&
        afterReload.body?.simpleScope === scope,
      `HTTP ${afterReload.status}`,
    );
    await checkpoint("02c", "s052-project-reloaded", { optional: true });
  }

  await checkpoint("02", "project-or-customer");

  // ---- 03 estimate line items -------------------------------------------
  await page.goto(new URL(`/projects/${projectId}?tab=estimate-history`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "Create first estimate", exact: true }).click();
  await page.waitForURL(new RegExp(`/projects/${projectId}/estimates/[^/]+$`), { timeout: 60_000 });
  const estimateId = /\/estimates\/([^/?]+)/.exec(page.url())?.[1];
  assertBusiness("estimate resolves an id", Boolean(estimateId), `url was ${page.url()}`);

  if (scenario === "s053" || scenario === "beta_pdf") {
    await runS053Certification(projectId, estimateId);
    await page.goto(new URL(`/projects/${projectId}/estimates/${estimateId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle", timeout: 60_000,
    });
  }

  // The Items entry is the known readiness-race site: if it fails, capture
  // the discriminating DOM state (never credentials or storage material)
  // into the report before surfacing the error.
  let custom;
  try {
    await navigateEstimateStage("Items");
    custom = await openEstimateCustomEntry(page);
  } catch (error) {
    failureDiagnostics = await captureEstimateEntryDiagnostics();
    try {
      await page.screenshot({ path: path.join(screenshotDir, "estimate-entry-failure.png"), fullPage: false });
    } catch {
      // A failed diagnostic screenshot must not mask the original error.
    }
    throw error;
  }
  await custom.fill("Remove glued-down linoleum");
  await page.locator("#custom-quantity").fill("850");
  await page.locator("#custom-unit-cost").fill("1.25");
  await page.locator("#custom-unit").fill("SF");
  await page.locator("#custom-section").fill("Demolition");
  await page.locator("#custom-cost-type").selectOption("labor");
  await page.getByRole("button", { name: "Add custom" }).click();
  // Scope the line waits to the Items stage list. The builder renders all
  // four stages in the DOM at once (inactive stages hidden), so the Review
  // stage renders every line description a second time, and the materials
  // checklist panel renders material descriptions a third time. A bare
  // getByText(...) wait is therefore a strict-mode race: it resolves only
  // when the poll happens to land between the refetch commits, and throws
  // once the duplicates land (proven by two consecutive orchestrator
  // failures on the "Flooring material allowance" wait). The saved-items
  // list carries exactly one copy of each description. Same hazard class
  // as the Price-step total wait and the "ready" wait below; do not use
  // .first() here — DOM order is fragile.
  const savedItems = page.locator('ul[aria-label="Saved estimate items"]');
  await savedItems.getByText("Remove glued-down linoleum", { exact: true }).waitFor({ timeout: 60_000 });

  await custom.fill("Flooring material allowance");
  await page.locator("#custom-quantity").fill("850");
  await page.locator("#custom-unit-cost").fill("4.75");
  await page.locator("#custom-unit").fill("SF");
  await page.locator("#custom-section").fill("Reconstruction / Finish");
  await page.locator("#custom-cost-type").selectOption("material");
  await page.getByLabel("Taxable", { exact: true }).check();
  await page.getByRole("button", { name: "Add custom" }).click();
  await savedItems.getByText("Flooring material allowance", { exact: true }).waitFor({ timeout: 60_000 });
  const savedAfterAdd = await readEstimateDetail(estimateId);
  const laborLine = savedAfterAdd.lineItems.find((line) => line.description === "Remove glued-down linoleum");
  const materialLine = savedAfterAdd.lineItems.find((line) => line.description === "Flooring material allowance");
  assertBusiness("saved estimate retains both explicit reviewed work items",
    Boolean(laborLine && materialLine), "expected both labor and material lines persisted");
  assertBusiness("saved direct line costs match the authoritative Estimate Engine snapshots",
    Math.abs(Number(laborLine?.lineCost) - 1062.50) < 0.005 &&
      Math.abs(Number(materialLine?.lineCost) - 4037.50) < 0.005 &&
      Math.abs(Number(savedAfterAdd.subtotalCost) - 5100.00) < 0.005,
    "expected labor 1062.50, material 4037.50, saved subtotal 5100.00");
  await checkpoint("03", "estimate-edit");

  // ---- 04 pricing --------------------------------------------------------
  await navigateEstimateStage("Price");
  await page.getByLabel("Overhead %").fill("10");
  await page.getByLabel("Tax %").fill("7");
  await page.getByRole("button", { name: "Save overhead / tax" }).click();
  // Wait for the save to land: poll the authoritative estimate detail for
  // the priced total. A text wait cannot serve as the settle signal here:
  // the Review section renders totalPrice earlier in DOM order than the
  // Athena aside, and it is hidden while Price is active, so a
  // getByText(...).first() visible-wait pins the hidden match and times out
  // even after the save lands. A bare networkidle wait is no better — it
  // can resolve before the mutation POST/refetch starts.
  const pricedEstimate = await waitForEstimateTotal(page, estimateId, 5920.89);
  assertBusiness(
    "overhead / tax save lands the priced total",
    Math.abs(Number(pricedEstimate?.totalPrice) - 5920.89) < 0.005,
    `expected totalPrice 5920.89, got ${pricedEstimate?.totalPrice}`,
  );
  await checkpoint("04", "estimate-pricing");

  // ---- 05 save / reload persistence -------------------------------------
  await page.reload({ waitUntil: "networkidle", timeout: 60_000 });
  await navigateEstimateStage("Items");
  // Scoped to the saved-items list — see the comment at the add waits above.
  const savedItemsAfterReload = page.locator('ul[aria-label="Saved estimate items"]');
  await savedItemsAfterReload.getByText("Remove glued-down linoleum", { exact: true }).waitFor({ timeout: 60_000 });
  await savedItemsAfterReload.getByText("Flooring material allowance", { exact: true }).waitFor({ timeout: 60_000 });
  await navigateEstimateStage("Price");

  const overheadAfterReload = await page.getByLabel("Overhead %").inputValue();
  const taxAfterReload = await page.getByLabel("Tax %").inputValue();
  assertBusiness("overhead persists across reload", overheadAfterReload === "10", `read "${overheadAfterReload}"`);
  assertBusiness("tax rate persists across reload", taxAfterReload === "7", `read "${taxAfterReload}"`);

  // Shipped formula: jobCost 5100 -> +10% overhead = 5610 pre-tax; taxable
  // share is 4037.50/5100, so tax = 5610 * 0.7916667 * 0.07 = 310.89 and the
  // customer-facing total is 5920.89. These are the numbers the estimate engine
  // must produce, not merely numbers that happen to be on screen.
  // The total half stays a rendered-text check, but it must be read on
  // Review: while Price is active the total is only rendered in the Athena
  // aside (visible at lg+ only) and the hidden Review section, so at
  // 390/768px no visible node carries it on the Price stage. Review's
  // Estimate total row renders at every width. The tax half comes from the
  // authoritative API instead, the same pattern this script already uses
  // for line costs above. The figures checked are unchanged.
  const reloadedEstimate = await readEstimateDetail(estimateId);
  assertBusiness(
    "pre-markup tax matches the shipped formula",
    Math.abs(Number(reloadedEstimate.taxAmount) - 310.89) < 0.005,
    `expected API taxAmount 310.89, got ${reloadedEstimate.taxAmount}`,
  );
  await navigateEstimateStage("Review");
  const reviewPricingText = await page.locator("body").innerText();
  assertBusiness(
    "pre-markup total matches the shipped formula",
    reviewPricingText.includes("$5,920.89"),
    "expected the rendered total $5,920.89 after reload",
  );
  await navigateEstimateStage("Price");
  await checkpoint("05", "estimate-reloaded");

  // ---- 06 markup + finalize ---------------------------------------------
  await page.getByRole("button", { name: "Markup %" }).click();
  await page.getByLabel("Percentage").fill("20");
  // exact: the S081 pricing-policy banner adds an "Apply policy vN"
  // button on this stage once a policy is active in the tenant, and a
  // substring name match resolves to both (strict-mode violation,
  // s094 evidence run 51493375441).
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  // Same hidden-match hazard as the settle-wait above: the Review
  // section's total renders before the aside in DOM order and is hidden
  // while Price is active, so a getByText(...).first() visible-wait can
  // never succeed here. Poll the API for the marked-up total instead.
  const markedUpEstimate = await waitForEstimateTotal(page, estimateId, 7105.07);
  assertBusiness(
    "markup apply lands the marked-up total",
    Math.abs(Number(markedUpEstimate?.totalPrice) - 7105.07) < 0.005,
    `expected totalPrice 7105.07, got ${markedUpEstimate?.totalPrice}`,
  );
  // The pre-tax half cannot come from visible text at 390/768px on the
  // builder this run targets: the header Sell price row is hidden below lg
  // and Review renders the total only. It comes from the authoritative API
  // — the same pattern as the step-05 tax half — while the total half
  // stays a rendered-text check on Review, where the Estimate total row
  // renders at every width.
  await navigateEstimateStage("Review");
  // The builder learns about the markup save only via the mutation's
  // onSuccess -> invalidate -> async React Query refetch + re-render, and
  // stage navigation only awaits aria-current, not the refetched data. A
  // bare innerText read here races that refetch and sees the stale
  // pre-markup snapshot ($5,920.89). Settle on the visible rendered text
  // first: innerText excludes hidden elements, and Review is the visible
  // stage at this point, so this cannot pin the hidden-match hazard that
  // the old getByText(...).first() waits hit.
  await page.waitForFunction(
    () => document.body.innerText.includes("$7,105.07"),
    undefined,
    { timeout: 30_000 },
  );
  const markedUpPricingText = await page.locator("body").innerText();
  assertBusiness(
    "post-markup total matches the shipped formula",
    markedUpPricingText.includes("$7,105.07"),
    "expected the rendered total $7,105.07 after markup",
  );
  assertBusiness(
    "post-markup pre-tax matches the shipped formula",
    Math.abs(Number(markedUpEstimate?.preTaxTotalPrice) - 6732.00) < 0.005,
    `expected API preTaxTotalPrice 6732.00, got ${markedUpEstimate?.preTaxTotalPrice}`,
  );

  await navigateEstimateStage("Review");
  // DES-10-F2: Finalize is gated on the Review readiness checklist —
  // the server enforces both persisted attestations in finalize(), so
  // a bare click before checking the boxes cannot succeed (staging
  // orchestrator 45472743863 failed exactly here, last checkpoint
  // 05-estimate-reloaded). Check both boxes through the UI, then settle
  // on the PERSISTED state via the authoritative estimate detail. The
  // "Checklist complete" text is NOT that signal anymore: since the
  // optimistic checklist (issue #1392) it renders from the query cache
  // the instant the second box is tapped, while its PATCH is still in
  // flight, and Finalize is enabled on the same optimistic state.
  // Clicking Finalize in that window races the PATCH and the server
  // correctly refuses 409 "cannot be finalized until price sources has
  // been reviewed" (Beta Evidence run 51283767147 at 768px; 1440/1024
  // passed only because the PATCH won the race there).
  //
  // Use getByRole("checkbox", { name }) with .click() — NOT getByLabel
  // and NOT .check(). Two independent hazards, both verified
  // empirically against Base-UI-faithful fixtures:
  // (1) Base UI's Checkbox renders TWO elements per box: the visible
  // <span role="checkbox" aria-labelledby> and a hidden <input
  // type="checkbox" aria-hidden> carrying the same id, so the <label
  // for> association plus the aria-labelledby reference make
  // getByLabel resolve to 2 elements and trip strict mode (staging
  // orchestrator 45479023041). getByRole only matches elements in the
  // accessibility tree, so the aria-hidden input is excluded and the
  // locator resolves to exactly the visible checkbox.
  // (2) Playwright's .check() verifies the checked state immediately
  // after clicking instead of polling for the async update, throwing
  // "Clicking the checkbox did not change its state" when the flip
  // lags the click (Codex P2 on PR #1083). .click() returns after the
  // click action; the settle signals below are the rendered checklist
  // text plus the persisted-attestation poll.
  await page.getByRole("checkbox", { name: "Exclusions reviewed", exact: true }).click();
  await page.getByRole("checkbox", { name: "Price sources reviewed", exact: true }).click();
  await page.waitForFunction(
    () => document.body.innerText.includes("Checklist complete"),
    undefined,
    { timeout: 30_000 },
  );
  const attestedEstimate = await waitForChecklistAttestations(page, estimateId);
  assertBusiness(
    "readiness checklist attestations persist server-side before finalize",
    attestedEstimate?.exclusionsReviewedAt != null && attestedEstimate?.priceSourcesReviewedAt != null,
    `expected both attestations persisted, got exclusionsReviewedAt=${attestedEstimate?.exclusionsReviewedAt ?? null} priceSourcesReviewedAt=${attestedEstimate?.priceSourcesReviewedAt ?? null}`,
  );
  await page.getByRole("button", { name: "Finalize estimate" }).click();
  // The builder renders the estimate status badge twice (page-header
  // actions row + Review-stage "Internal estimate review" panel), so a
  // bare text wait trips Playwright strict mode. Scope the wait to the
  // Estimate workflow region: it selects the Review-stage badge adjacent
  // to the finalize flow, visible exactly when Review is active. Do not
  // use .first() here — DOM order is fragile, and this script already
  // moved away from .first() waits for the hidden-match hazard.
  //
  // Match the RENDERED label "Ready", not the API status "ready":
  // StatusBadge title-cases the status via formatStatusLabel, and
  // getByText exact matching is case-sensitive (verified empirically:
  // exact "ready" counts 0 against a "Ready" badge). The lowercase
  // wait passed on staging 307b820d only because that build's badge
  // rendered the raw status; PR #1054 (DES-10-F8) added the title-case
  // transform, so the lowercase wait timed out on every run after the
  // 12-A promotion (staging orchestrator 45482601002). The API status
  // is asserted separately below — this wait settles on the rendered
  // finalized state for the checkpoint 06 screenshot.
  await page.getByRole("region", { name: "Estimate workflow" }).getByText("Ready", { exact: true }).waitFor({ timeout: 60_000 });
  const finalizedEstimate = await readEstimateDetail(estimateId);
  assertBusiness("Estimate Engine persists finalized status and customer total",
    finalizedEstimate.status === "ready" &&
      Math.abs(Number(finalizedEstimate.totalPrice) - 7105.07) < 0.005,
    `Expected ready / 7105.07, got ${finalizedEstimate.status} / ${finalizedEstimate.totalPrice}`);
  await checkpoint("06", "estimate-finalized");

  // ---- 07 proposal value transfer ---------------------------------------
  await page.getByRole("link", { name: "Review proposal draft", exact: true }).click();
  await page.waitForURL(new RegExp(`/projects/${projectId}/proposals/new`), { timeout: 60_000 });
  await page.locator("select[name=estimateId]").selectOption(estimateId);
  await page.getByRole("button", { name: "Create proposal" }).click();
  // The create redirect always carries a query (?created=1&key=... on a
  // fresh create, ?replayed=1&key=... on an idempotency replay), so a
  // $-anchored match on the full URL can never fire — staging orchestrator
  // 47383200847 timed out 60 s here even though the draft proposal was
  // created. Match the pathname only, as the customer/project waits do.
  // The send / mark-accepted waits below match the pathname only too:
  // those actions are useActionState server actions with no navigation
  // (proposal-lifecycle-panel.tsx), so the URL keeps the create query.
  // A $-anchored wait there timed out 60 s in staging orchestrator
  // 47395849994 after the 07-proposal checkpoint.
  await page.waitForURL((url) => createdProposalIdFromUrl(url) !== null, { timeout: 60_000 });
  const proposalId = createdProposalIdFromUrl(page.url());
  assertBusiness("proposal resolves an id", Boolean(proposalId), `url was ${page.url()}`);
  const savedProposal = await readProposalDetail(proposalId);
  assertBusiness("proposal snapshots selected finalized Estimate identity and exact fixed total",
    savedProposal.estimateId === estimateId &&
      Math.abs(Number(savedProposal.finalPrice) - Number(finalizedEstimate.totalPrice)) < 0.005,
    "expected proposal Estimate id and fixed price to match persisted finalized Estimate");
  const proposalText = await page.locator("body").innerText();
  assertBusiness(
    "proposal carries the finalized estimate value",
    proposalText.includes("$7,105.07"),
    "expected the finalized total $7,105.07 on the proposal",
  );
  assertBusiness(
    "proposal does not show a placeholder price",
    !/pricing in progress/i.test(proposalText),
    "proposal rendered 'Pricing in progress' despite priced estimate",
  );
  await checkpoint("07", "proposal");

  let contractId = null;
  let invoiceId = null;
  if (scenario === "beta_pdf") {
    const pdfHref = await page.getByRole("link", { name: "Download PDF", exact: true }).getAttribute("href");
    assertBusiness("proposal exposes the saved document download", pdfHref === `/api/documents/proposals/${proposalId}/pdf`);
    const pdf = await verifyProposalPdfDownload({ request: context.request, baseUrl: parsedBaseUrl.origin, proposalId });
    await fs.writeFile(path.join(outDir, viewport.name, "proposal.pdf"), pdf.buffer);
    await fs.writeFile(path.join(outDir, viewport.name, "proposal-pdf.json"), `${JSON.stringify({ runId, proposalId, bytes: pdf.bytes, sha256: pdf.sha256 }, null, 2)}\n`);
    assertBusiness("proposal PDF downloads through authenticated document route", pdf.bytes > 0);
    await page.reload({ waitUntil: "networkidle" });
    const reloadedProposal = await readProposalDetail(proposalId);
    assertBusiness("proposal financial snapshot survives reload",
      reloadedProposal.estimateId === estimateId && Number(reloadedProposal.finalPrice) === Number(savedProposal.finalPrice));
  } else if (scenario === "s055") {
    // Bounded S055 capture: the canonical pass stops at the proposal
    // draft. Contract creation, portal signature, voiding, and PDF truth
    // are proven by s055-contract-evidence.mjs on its own synthetics; no
    // contract, invoice, or payment action belongs to this scenario.
    assertBusiness("S055 proposal remains a draft for the bounded scenario",
      (await readProposalDetail(proposalId)).status === "draft");
  } else if (scenario === "s054") {
    // Bounded S054 capture: the canonical pass stops at the proposal
    // draft. Send, portal review/accept/decline, and contractor refresh
    // are proven by s054-proposal-evidence.mjs on its own synthetics; no
    // contract, invoice, or payment action belongs to this scenario.
    assertBusiness("S054 proposal remains a draft for the bounded scenario",
      (await readProposalDetail(proposalId)).status === "draft");
  } else {
    // ---- 08 downstream: contract + invoice --------------------------------
    await page.getByRole("button", { name: "Send to customer", exact: true }).click();
    // The current draft page only opens a confirmation panel on the first click.
    await page.getByText(customerEmail, { exact: true }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Confirm send", exact: true }).click();
    await page.getByRole("button", { name: "Resend proposal", exact: true }).waitFor({ state: "visible" });
    assertBusiness("proposal send persists", ["sent", "viewed"].includes((await readProposalDetail(proposalId)).status));

    // Staff acceptance requires the synthetic customer's name, ink, and confirmation.
    const acceptance = page.locator("form").filter({ has: page.getByRole("button", { name: "Mark accepted", exact: true }) });
    await acceptance.getByLabel("Customer full name").fill(customerName);
    const canvas = acceptance.locator("canvas");
    await canvas.scrollIntoViewIfNeeded();
    const pad = await canvas.boundingBox();
    assertBusiness("staff acceptance signature pad is available", Boolean(pad));
    await page.mouse.move(pad.x + pad.width * 0.2, pad.y + pad.height * 0.6);
    await page.mouse.down();
    try {
      await page.mouse.move(pad.x + pad.width * 0.4, pad.y + pad.height * 0.3, { steps: 4 });
      await page.mouse.move(pad.x + pad.width * 0.6, pad.y + pad.height * 0.55, { steps: 4 });
    } finally {
      await page.mouse.up();
    }
    await acceptance.getByLabel("The customer provided this name and signature.").check();
    await acceptance.getByRole("button", { name: "Mark accepted", exact: true }).click();

    const createContract = page.getByRole("button", { name: "Create contract", exact: true });
    await createContract.waitFor({ state: "visible" });
    assertBusiness("staff acceptance persists", (await readProposalDetail(proposalId)).status === "accepted");
    await createContract.click();
    await page.waitForURL(new RegExp(`/projects/${projectId}/contracts/[^/]+$`), { timeout: 60_000 });
    contractId = /\/contracts\/([^/?]+)/.exec(page.url())?.[1];
    assertBusiness("contract resolves an id", Boolean(contractId), `url was ${page.url()}`);

    await page.goto(new URL(`/projects/${projectId}/invoices/new`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await page.locator("select[name=estimateId]").selectOption(estimateId);
    await page.getByRole("button", { name: "Save invoice draft" }).click();
    await page.waitForURL(new RegExp(`/projects/${projectId}/invoices/[^/]+$`), { timeout: 60_000 });
    invoiceId = /\/invoices\/([^/?]+)/.exec(page.url())?.[1];
    assertBusiness("invoice resolves an id", Boolean(invoiceId), `url was ${page.url()}`);

    // The invoice must bill the customer-facing sell price, not the direct cost.
    // The invoice page renders no bare "Total" label, and "Invoice total"
    // renders twice (financial-summary metric + totals-block row), so the read
    // must be scoped to the financial summary section to select exactly one.
    const invoiceTotalText = await page.locator('section[aria-label="Invoice financial summary"]').getByText("Invoice total", { exact: true }).locator("..").innerText();
    assertBusiness(
      "invoice bills sell price rather than direct cost",
      invoiceTotalText.includes("$7,105.07") && !invoiceTotalText.includes("$5,100.00"),
      `expected the invoice Total row to show the sell price $7,105.07; rendered row was ${invoiceTotalText}`,
    );
    await checkpoint("08", "downstream-state", { optional: true });

  }

  classifyConsoleErrors();
  assertBusiness("no browser console errors were recorded", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
  assertBusiness("no application network requests failed", failedRequests.length === 0, failedRequests.slice(0, 3).join(" | "));

  await fs.writeFile(
    path.join(outDir, viewport.name, "workflow-records.json"),
    `${JSON.stringify({ runId, viewport: viewport.name, customerId, projectId, estimateId, proposalId, contractId, invoiceId }, null, 2)}\n`,
  );
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  // Snapshot the visible body text while the page still exists, so a
  // business-assertion failure is directly observable in the report
  // instead of inferred from mechanism. Guarded and time-bounded: the
  // page may already be gone for early failures.
  try {
    if (page) failureBodyText = await page.locator("body").innerText({ timeout: 5_000 });
  } catch {
    // Page unavailable; the assertion detail carries the failure.
  }
} finally {
  classifyConsoleErrors();
  if (context) await context.close();
  await browser.close();
  await fs.writeFile(
    path.join(outDir, viewport.name, "capture-report.json"),
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        baseUrl: parsedBaseUrl.origin,
        runId,
        tenantLabel,
        scenario,
        viewport,
        checkpoints,
        assertions,
        consoleErrors,
        failedRequests,
        excludedPreviewRequests,
        excludedPreviewConsoleErrors,
        failureDiagnostics,
        failureBodyText,
        result: failure ? "FAIL" : "PASS",
        error: failure instanceof Error ? failure.message : null,
      },
      null,
      2,
    )}\n`,
  );
}

if (failure) {
  console.error(`::error::[capture-evidence viewport=${viewport.name}] ${failure.message}`);
  const lastCheckpoint = checkpoints.at(-1);
  console.error(
    `::error::last successful checkpoint: ${lastCheckpoint ? `${lastCheckpoint.sequence}-${lastCheckpoint.name}` : "none"}`,
  );
  if (failureDiagnostics) {
    console.error(
      `::error::estimate entry diagnostics: ${JSON.stringify(failureDiagnostics)}`,
    );
  }
  if (failureBodyText) {
    console.error(
      `::error::visible body text at failure: ${failureBodyText.slice(0, 2000)}`,
    );
  }
  process.exit(1);
}
console.log(`Viewport ${viewport.name}px PASS — ${checkpoints.length} checkpoints captured`);
