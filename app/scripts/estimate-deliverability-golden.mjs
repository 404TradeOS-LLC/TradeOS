import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { openEstimateCustomEntry } from "./beta-evidence/lib/estimate-entry.mjs";
import { waitForEstimateTotal } from "./beta-evidence/lib/estimate-total-poll.mjs";
import { waitForChecklistAttestations } from "./beta-evidence/lib/checklist-attestation-poll.mjs";
import { createdCustomerIdFromUrl } from "./beta-evidence/lib/customer-detail-url.mjs";
import { createdProjectIdFromUrl } from "./beta-evidence/lib/project-detail-url.mjs";
import { createdProposalIdFromUrl } from "./beta-evidence/lib/proposal-detail-url.mjs";

// This is intentionally a browser-only test. It uses the normal authenticated UI
// and never calls the TradeOS API directly to seed records. The only API reads
// are the authoritative settle polls the Beta Evidence harness already uses
// (estimate total / checklist attestations), because rendered-text waits pin
// hidden duplicate stages in the current builder.
//
// S048 step-6 repair (2026-12-23): this script had not run since 2026-10-01
// and every stage of the shipped flow had moved under it — URL-object
// navigations, customer/project detail redirects, estimate stage navigation
// with the custom-item disclosure, the Review readiness checklist gating
// finalize, the proposal send-confirmation + staff-acceptance signature
// form, and query-carrying create redirects. The sequence below mirrors the
// proven canonical Beta Evidence capture (capture-evidence.mjs) step for
// step, keeping this script's extra persisted-line edit check.
const baseUrl = process.env.ESTIMATE_BASE_URL;
const storageState = process.env.ESTIMATE_STORAGE_STATE_PATH;
const outDir = process.env.ESTIMATE_EVIDENCE_DIR || "../artifacts/estimate-deliverability";
const runs = Number(process.env.ESTIMATE_RELIABILITY_RUNS || 10);
const targetEnvironment = process.env.RC_TARGET_ENVIRONMENT;
const smokeTenantLabel = process.env.RC_SMOKE_TENANT_LABEL;
const allowMutations = process.env.RC_ALLOW_MUTATIONS === "true";

if (!baseUrl) throw new Error("ESTIMATE_BASE_URL is required.");
if (!storageState) throw new Error("ESTIMATE_STORAGE_STATE_PATH is required.");
if (!Number.isInteger(runs) || runs < 1) throw new Error("ESTIMATE_RELIABILITY_RUNS must be a positive integer.");
if (!["preview", "staging"].includes(targetEnvironment)) {
  throw new Error("RC_TARGET_ENVIRONMENT must be preview or staging for the mutating golden workflow.");
}
if (!smokeTenantLabel) throw new Error("RC_SMOKE_TENANT_LABEL is required for mutating smoke evidence.");
if (!allowMutations) throw new Error("RC_ALLOW_MUTATIONS=true is required for the mutating golden workflow.");

const parsedBaseUrl = new URL(baseUrl);
if (parsedBaseUrl.protocol !== "https:" || parsedBaseUrl.username || parsedBaseUrl.password) {
  throw new Error("ESTIMATE_BASE_URL must be an HTTPS URL without embedded credentials.");
}
if (!/^tradeos-costbook-web-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.vercel\.app$/.test(parsedBaseUrl.hostname)) {
  throw new Error("Mutating golden workflow must target an approved tradeos-costbook-web Vercel Preview host.");
}

await fs.mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];

async function navigateEstimateStage(page, stage) {
  const navigation = page.getByRole("navigation", { name: "Estimate stages" });
  await navigation.waitFor({ state: "visible", timeout: 30_000 });
  const button = navigation.getByRole("button", { name: new RegExp(`\\b${stage}$`) });
  await button.click();
  await page.waitForFunction(
    (label) => Array.from(document.querySelectorAll('nav[aria-label="Estimate stages"] button'))
      .some((control) => control.textContent?.trim().endsWith(label) &&
        control.getAttribute("aria-current") === "step"),
    stage,
    { timeout: 30_000 },
  );
}

async function runWorkflow(page, runNumber) {
  const suffix = `${Date.now()}-${runNumber}`;
  const customerName = `${smokeTenantLabel} Estimate Deliverability Test Customer ${suffix}`;
  const customerEmail = `estimate-${suffix}@example.invalid`;
  const projectName = `${smokeTenantLabel} Condo Remodel Deliverability Test ${suffix}`;
  const scope = "Demolition: remove carpet, glued-down linoleum, damaged bedroom ceiling, bathroom demolition, appliance removal, closet/shelving demolition, debris handling. Reconstruction / Finish: drywall repair/replacement, flooring, painting, trim, miscellaneous carpentry, cleanup.";

  const consoleErrors = [];
  const failedRequests = [];
  page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("requestfailed", (request) => {
    const failure = request.failure();
    // Next.js and the browser cancel stale same-origin navigations or
    // mutation fetches while a newer route transition wins; those are
    // expected cancellations, not failed product requests (the canonical
    // Beta Evidence capture filters exactly this class). Real transport
    // failures stay fail-closed, with their error text recorded.
    if (failure?.errorText === "net::ERR_ABORTED" &&
        new URL(request.url()).origin === parsedBaseUrl.origin) {
      return;
    }
    failedRequests.push(`${request.method()} ${request.url()} (${failure?.errorText ?? "unknown"})`);
  });

  await page.goto(new URL("/customers/new", baseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
  await page.locator('[name="name"]').fill(customerName);
  await page.locator('[name="email"]').fill(customerEmail);
  await page.getByRole("button", { name: "Create customer" }).click();
  // Creation redirects straight to the customer detail route; wait for a
  // real UUID detail URL, never the list or /customers/new.
  await page.waitForURL((url) => createdCustomerIdFromUrl(url) !== null, { timeout: 60_000 });
  const customerId = createdCustomerIdFromUrl(page.url());
  if (!customerId) throw new Error(`Could not resolve customer URL: ${page.url()}`);

  await page.goto(
    new URL(`/projects/new?customerId=${encodeURIComponent(customerId)}`, baseUrl).toString(),
    { waitUntil: "networkidle", timeout: 60_000 },
  );
  const customerLinkField = page.locator('form [name="customerId"]');
  await customerLinkField.waitFor({ state: "attached", timeout: 15_000 });
  if ((await customerLinkField.inputValue()) !== customerId) {
    throw new Error("Project creation does not carry the exact server-created customer.");
  }
  await page.locator('[name="name"]').fill(projectName);
  await page.locator('[name="jobType"]').fill("Residential condo remodel");
  await page.locator('input[name="siteAddress"]').fill("100 Deliverability Way");
  await page.locator('[name="simpleScope"]').fill(scope);
  await page.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL((url) => createdProjectIdFromUrl(url) !== null, { timeout: 60_000 });
  const projectId = createdProjectIdFromUrl(page.url());
  if (!projectId) throw new Error(`Could not resolve project URL: ${page.url()}`);
  await page.waitForLoadState("networkidle");

  await page.goto(new URL(`/projects/${projectId}?tab=estimate-history`, baseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
  await page.getByRole("button", { name: "Create first estimate", exact: true }).click();
  await page.waitForURL(new RegExp(`/projects/${projectId}/estimates/[^/]+$`), { timeout: 60_000 });
  const estimateId = page.url().match(/\/estimates\/([^/?]+)/)?.[1];
  if (!estimateId) throw new Error(`Could not resolve estimate URL: ${page.url()}`);

  await navigateEstimateStage(page, "Items");
  const custom = await openEstimateCustomEntry(page);
  await custom.fill("Remove glued-down linoleum");
  await page.locator("#custom-quantity").fill("850");
  await page.locator("#custom-unit-cost").fill("1.25");
  await page.locator("#custom-unit").fill("SF");
  await page.locator("#custom-section").fill("Demolition");
  await page.locator("#custom-cost-type").selectOption("labor");
  await page.getByRole("button", { name: "Add custom" }).click();
  // Scope line waits to the Items stage list: the builder renders all four
  // stages in the DOM at once, so Review duplicates every line description.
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

  // Edit a persisted line after it has been rendered, then reload and assert it remains.
  // The saved-items list nests each line inside a section <li>, so a
  // hasText filter matches both; the line itself carries its description
  // as aria-label. The Edit click can also be lost to a stage remount, so
  // verify the editor opened and retry, as openEstimateCustomEntry does.
  const editableLine = savedItems.locator('li[aria-label="Remove glued-down linoleum"]');
  const descriptionEditor = editableLine.getByLabel("Description", { exact: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    await editableLine.getByRole("button", { name: "Edit", exact: true }).click();
    try {
      await descriptionEditor.waitFor({ state: "visible", timeout: 5_000 });
      break;
    } catch {
      if (attempt === 2) throw new Error("Line-item editor did not open after Edit.");
    }
  }
  await descriptionEditor.fill("Remove glued-down linoleum (revised)");
  await editableLine.getByRole("button", { name: "Save" }).click();
  await page.reload({ waitUntil: "networkidle", timeout: 60_000 });
  await navigateEstimateStage(page, "Items");
  const savedItemsAfterReload = page.locator('ul[aria-label="Saved estimate items"]');
  await savedItemsAfterReload.getByText("Remove glued-down linoleum (revised)", { exact: true }).waitFor({ timeout: 60_000 });
  await savedItemsAfterReload.getByText("Flooring material allowance", { exact: true }).waitFor({ timeout: 60_000 });

  await navigateEstimateStage(page, "Price");
  await page.getByLabel("Overhead %").fill("10");
  await page.getByLabel("Tax %").fill("7");
  await page.getByRole("button", { name: "Save overhead / tax" }).click();
  // Settle on the authoritative priced total; rendered-text waits pin the
  // hidden Review duplicate while Price is active.
  const pricedEstimate = await waitForEstimateTotal(page, estimateId, 5920.89);
  if (Math.abs(Number(pricedEstimate?.totalPrice) - 5920.89) >= 0.005) {
    throw new Error(`Overhead/tax save did not land total 5920.89; got ${pricedEstimate?.totalPrice}.`);
  }
  await page.reload({ waitUntil: "networkidle", timeout: 60_000 });
  await navigateEstimateStage(page, "Price");
  if (await page.getByLabel("Overhead %").inputValue() !== "10" || await page.getByLabel("Tax %").inputValue() !== "7") {
    throw new Error("Saved overhead/tax settings did not persist after reload.");
  }
  await navigateEstimateStage(page, "Review");
  await page.waitForFunction(
    () => document.body.innerText.includes("$5,920.89"),
    undefined,
    { timeout: 30_000 },
  );
  await navigateEstimateStage(page, "Price");
  await page.getByRole("button", { name: "Markup %" }).click();
  await page.getByLabel("Percentage").fill("20");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const markedUpEstimate = await waitForEstimateTotal(page, estimateId, 7105.07);
  if (Math.abs(Number(markedUpEstimate?.totalPrice) - 7105.07) >= 0.005 ||
      Math.abs(Number(markedUpEstimate?.preTaxTotalPrice) - 6732.00) >= 0.005) {
    throw new Error(
      `Markup apply did not land 6732.00/7105.07; got ${markedUpEstimate?.preTaxTotalPrice}/${markedUpEstimate?.totalPrice}.`,
    );
  }
  await navigateEstimateStage(page, "Review");
  await page.waitForFunction(
    () => document.body.innerText.includes("$7,105.07"),
    undefined,
    { timeout: 30_000 },
  );

  // Finalize is gated on the Review readiness checklist, enforced
  // server-side; check both boxes and settle on persisted attestations
  // before clicking Finalize (the optimistic UI races the PATCH).
  await page.getByRole("checkbox", { name: "Exclusions reviewed", exact: true }).click();
  await page.getByRole("checkbox", { name: "Price sources reviewed", exact: true }).click();
  await page.waitForFunction(
    () => document.body.innerText.includes("Checklist complete"),
    undefined,
    { timeout: 30_000 },
  );
  const attestedEstimate = await waitForChecklistAttestations(page, estimateId);
  if (attestedEstimate?.exclusionsReviewedAt == null || attestedEstimate?.priceSourcesReviewedAt == null) {
    throw new Error("Readiness checklist attestations did not persist before finalize.");
  }
  await page.getByRole("button", { name: "Finalize estimate" }).click();
  await page.getByRole("region", { name: "Estimate workflow" }).getByText("Ready", { exact: true }).waitFor({ timeout: 60_000 });

  await page.getByRole("link", { name: "Review proposal draft", exact: true }).click();
  await page.waitForURL(new RegExp(`/projects/${projectId}/proposals/new`), { timeout: 60_000 });
  await page.locator("select[name=estimateId]").selectOption(estimateId);
  await page.getByRole("button", { name: "Create proposal" }).click();
  // The create redirect carries a query; match the pathname only.
  await page.waitForURL((url) => createdProposalIdFromUrl(url) !== null, { timeout: 60_000 });
  const proposalId = createdProposalIdFromUrl(page.url());
  if (!proposalId) throw new Error(`Could not resolve proposal URL: ${page.url()}`);

  await page.getByRole("button", { name: "Send to customer", exact: true }).click();
  await page.getByText(customerEmail, { exact: true }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Confirm send", exact: true }).click();
  await page.getByRole("button", { name: "Resend proposal", exact: true }).waitFor({ state: "visible", timeout: 60_000 });

  // Staff acceptance requires the synthetic customer's name, ink, and confirmation.
  const acceptance = page.locator("form").filter({ has: page.getByRole("button", { name: "Mark accepted", exact: true }) });
  await acceptance.getByLabel("Customer full name").fill(customerName);
  const canvas = acceptance.locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  const pad = await canvas.boundingBox();
  if (!pad) throw new Error("Staff acceptance signature pad is unavailable.");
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
  await createContract.waitFor({ state: "visible", timeout: 60_000 });
  await createContract.click();
  await page.waitForURL(new RegExp(`/projects/${projectId}/contracts/[^/]+$`), { timeout: 60_000 });
  const contractId = page.url().match(/\/contracts\/([^/?]+)/)?.[1];
  if (!contractId) throw new Error(`Could not resolve contract URL: ${page.url()}`);

  await page.goto(new URL(`/projects/${projectId}/invoices/new`, baseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
  await page.locator("select[name=estimateId]").selectOption(estimateId);
  await page.getByRole("button", { name: "Save invoice draft" }).click();
  // A [^/]+ wait matches /invoices/new itself before the create navigates
  // (run 51477366789 resolved invoiceId "new"); wait for a UUID detail route.
  await page.waitForURL(
    (url) => new RegExp(`^/projects/${projectId}/invoices/[0-9a-f-]{36}$`).test(url.pathname),
    { timeout: 60_000 },
  );
  const invoiceId = page.url().match(/\/invoices\/([^/?]+)/)?.[1];
  if (!invoiceId) throw new Error(`Could not resolve invoice URL: ${page.url()}`);
  // The invoice workspace renders "Open PDF" twice (mobile top actions,
  // hidden at xl, plus the desktop action); wait for the visible copy and
  // pin its document-route href.
  const pdfLink = page.locator(`a[href="/api/documents/invoices/${invoiceId}/pdf"]:visible`).first();
  await pdfLink.waitFor({ state: "visible", timeout: 60_000 });

  return { runNumber, customerId, projectId, estimateId, proposalId, contractId, invoiceId, consoleErrors, failedRequests, passed: consoleErrors.length === 0 && failedRequests.length === 0 };
}

let workflowError = null;
let context;
try {
  context = await browser.newContext({ storageState, viewport: { width: 1440, height: 1000 } });
  for (let runNumber = 1; runNumber <= runs; runNumber += 1) {
    const page = await context.newPage();
    try {
      const result = await runWorkflow(page, runNumber);
      results.push(result);
      if (!result.passed) throw new Error(`Run ${runNumber} recorded browser errors or failed requests.`);
    } finally {
      await page.close();
    }
  }
} catch (error) {
  workflowError = error;
} finally {
  if (context) await context.close();
  await browser.close();
  await fs.writeFile(path.join(outDir, "report.json"), JSON.stringify({ generatedAt: new Date().toISOString(), baseUrl, targetEnvironment, smokeTenantLabel, runs, results, error: workflowError instanceof Error ? workflowError.message : workflowError }, null, 2));
}

if (workflowError) throw workflowError;
console.log(JSON.stringify({ runs, passed: results.length === runs && results.every((result) => result.passed), results }, null, 2));
