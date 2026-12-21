import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S064 — certify the embedded assembly picker in the estimate Items
// stage over the already-shipped contract: search finds an installed
// assembly without leaving the estimate, the cost preview resolves
// current Costbook cost and components, quantity is explicit, nothing
// is written before the explicit Add (review-first), the added line
// carries assembly provenance with refreshed totals and survives
// reload, a setup-required starter assembly is guided to mapping and
// never silently priced or added, and a foreign estimate stays
// invisible and non-actionable (positive-control verified). The
// installed-assembly fixture is verified in-scenario and seeded through
// the shipped assembly contract when the TEST Org has none usable; no
// new secret is invented (foreign estimate/owner fixtures are reused).
// Amounts are asserted API-side numerically; rendered currency uses the
// builder's cent-exact Intl formatter. This script never persists
// storage state and never logs credentials.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import { verifyForeignEstimateIsolation } from "./lib/foreign-estimate.mjs";
import {
  bodyText,
  captureSurface,
  createApi,
  denied,
  expectCount,
  formatUsdCentExact,
  innerTextIncludes,
  masked,
  seedCustomerProject,
  signIn,
  uuidPattern,
} from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
const foreignEstimateId = process.env.BETA_FOREIGN_ESTIMATE_ID;
const foreignOwnerEmail = process.env.BETA_FOREIGN_OWNER_EMAIL;
const foreignOwnerPassword = process.env.BETA_FOREIGN_OWNER_PASSWORD;
const foreignOwnerOrgId = process.env.BETA_FOREIGN_OWNER_ORG_ID;
const expectedOrg = process.env.BETA_SMOKE_ORG_LABEL;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const requiredViewportNames = ["1440", "1024", "768", "390"];
const evidenceViewports = VIEWPORTS.filter((viewport) => requiredViewportNames.includes(viewport.name));
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s064-assembly-picker-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_FOREIGN_ESTIMATE_ID: foreignEstimateId,
  BETA_FOREIGN_OWNER_EMAIL: foreignOwnerEmail,
  BETA_FOREIGN_OWNER_PASSWORD: foreignOwnerPassword,
  BETA_FOREIGN_OWNER_ORG_ID: foreignOwnerOrgId,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S064 assembly picker evidence.`);
}
if (!uuidPattern.test(foreignEstimateId) || !uuidPattern.test(foreignOwnerOrgId)) {
  fail("BETA_FOREIGN_ESTIMATE_ID and BETA_FOREIGN_OWNER_ORG_ID must identify the known foreign estimate fixture before S064 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S064 assembly picker evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S064 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
}

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}

await fs.mkdir(outDir, { recursive: true });

const checks = {
  ownerIdentityVerified: false,
  installedAssemblyFixtureReady: false,
  starterFixtureReady: false,
  draftEstimateSeeded: false,
  pickerSearchFindsInstalled: false,
  previewResolvesCostAndComponents: false,
  reviewFirstNoWriteBeforeAdd: false,
  explicitAddPersistsLineProvenance: false,
  totalsRefreshAfterAdd: false,
  lineSurvivesReload1440: false,
  lineSurvivesReload1024: false,
  lineSurvivesReload768: false,
  lineSurvivesReload390: false,
  provenanceVisiblePriceStage: false,
  starterSetupGuidedNotPriced: false,
  starterAddRefusedNoWrite: false,
  foreignEstimateFixtureVerified: false,
  foreignEstimateNonActionable: false,
};

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  owner: null,
  records: {},
  fixture: {},
  screenshots: [],
  checks,
  result: "FAIL",
};

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

const api = createApi(parsedBaseUrl);
const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-");
const cents = (value) => Math.round(Number(value) * 100);
const quantity = 3;

async function probeAssembly(ownerContext, assembly) {
  const [cost, items] = await Promise.all([
    api(ownerContext, "GET", `/api/proxy/assemblies/${assembly.id}/unit-cost`),
    api(ownerContext, "GET", `/api/proxy/assemblies/${assembly.id}/items?limit=6&sort=sortOrder&order=asc`),
  ]);
  if (cost.status !== 200 || items.status !== 200) return null;
  const unitCost = Number(cost.body?.unitCost);
  const componentCount = Number(cost.body?.componentCount);
  if (!Number.isFinite(unitCost) || unitCost <= 0 || !Number.isFinite(componentCount) || componentCount < 1) return null;
  if (!Array.isArray(items.body?.items) || items.body.items.length < 1) return null;
  return { ...assembly, unitCost, componentCount };
}

let browser;
try {
  browser = await chromium.launch(betaBrowserLaunchOptions());
} catch (error) {
  fail(`Could not launch Chromium: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
}

let failure = null;
const contexts = [];
try {
  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(ownerContext);
  const ownerPage = await ownerContext.newPage();
  await signIn(ownerPage, parsedBaseUrl, ownerEmail, ownerPassword, "smoke owner");

  const ownerSettings = await api(ownerContext, "GET", "/api/proxy/settings");
  check(
    "ownerIdentityVerified",
    ownerSettings.status === 200 &&
      ownerSettings.body?.currentRole === "owner" &&
      ownerSettings.body?.orgId === expectedOrgId,
    `smoke owner settings assertion failed: HTTP ${ownerSettings.status}, role=${ownerSettings.body?.currentRole ?? "missing"}`,
  );
  report.owner = { identity: masked(ownerEmail), role: ownerSettings.body.currentRole };

  // Installed-assembly fixture: verify a usable one exists (priced,
  // with resolved components); seed one through the shipped contract
  // only when the org has none. Never assume catalog state.
  const assemblyList = await api(ownerContext, "GET", "/api/proxy/assemblies?limit=50&sort=name&order=asc&active=true");
  const listed = Array.isArray(assemblyList.body?.items)
    ? assemblyList.body.items
    : Array.isArray(assemblyList.body)
      ? assemblyList.body
      : [];
  const installedCandidates = listed.filter(
    (assembly) =>
      uuidPattern.test(assembly?.id ?? "") &&
      assembly?.source !== "knowledge-reference" &&
      assembly?.isActive !== false,
  );
  let installed = null;
  for (const candidate of installedCandidates.slice(0, 12)) {
    installed = await probeAssembly(ownerContext, candidate);
    if (installed) break;
  }
  let seededFixture = false;
  if (!installed) {
    const costItemSearch = await api(
      ownerContext,
      "GET",
      "/api/proxy/cost-database/cost-items/search?q=a",
    );
    const costItem = (Array.isArray(costItemSearch.body) ? costItemSearch.body : []).find(
      (item) => uuidPattern.test(item?.id ?? "") && item?.source !== "knowledge-reference",
    );
    if (!costItem) {
      throw new Error("S064 fixture NOT READY: no priced installed assembly and no organization Costbook item to seed one from");
    }
    const created = await api(ownerContext, "POST", "/api/proxy/assemblies", {
      code: `S064-${suffix}`.slice(0, 80),
      name: `S064 Evidence Assembly ${suffix}`,
      unitOfMeasure: "EA",
      description: "S064 embedded assembly picker certification fixture",
    });
    if (created.status !== 201 || !uuidPattern.test(created.body?.id ?? "")) {
      throw new Error(`S064 assembly fixture seeding failed: HTTP ${created.status}`);
    }
    const component = await api(ownerContext, "POST", `/api/proxy/assemblies/${created.body.id}/items`, {
      costItemId: costItem.id,
      quantityPerUnit: 2,
      sortOrder: 0,
    });
    if (component.status !== 201 && component.status !== 200) {
      throw new Error(`S064 assembly component seeding failed: HTTP ${component.status}`);
    }
    installed = await probeAssembly(ownerContext, created.body);
    seededFixture = true;
    if (!installed) {
      throw new Error("S064 fixture NOT READY: seeded assembly did not resolve a positive unit cost with components");
    }
  }
  check(
    "installedAssemblyFixtureReady",
    Boolean(installed) && uuidPattern.test(installed.id),
    "installed assembly fixture is not ready",
  );
  report.fixture.installedAssembly = {
    id: installed.id, code: installed.code, name: installed.name,
    unitOfMeasure: installed.unitOfMeasure, unitCost: installed.unitCost,
    componentCount: installed.componentCount, seededInScenario: seededFixture,
  };

  // Setup-required starter fixture: a starter template whose code is
  // not installed, so the picker surfaces it as starterAssembly.
  const starterCatalog = await api(ownerContext, "GET", "/api/proxy/assemblies/starter-catalog");
  const templates = Array.isArray(starterCatalog.body?.items) ? starterCatalog.body.items : [];
  let starter = null;
  for (const template of templates.slice(0, 40)) {
    if (!template?.id || !template?.code || !template?.name) continue;
    const search = await api(
      ownerContext,
      "GET",
      `/api/proxy/assemblies/search?q=${encodeURIComponent(template.code)}`,
    );
    const rows = Array.isArray(search.body) ? search.body : [];
    const codeInstalled = rows.some(
      (row) => row?.source !== "knowledge-reference" &&
        String(row?.code ?? "").toLowerCase() === String(template.code).toLowerCase(),
    );
    if (!codeInstalled) {
      starter = template;
      break;
    }
  }
  check(
    "starterFixtureReady",
    Boolean(starter),
    "no setup-required starter assembly template is available in the picker catalog",
  );
  report.fixture.starterAssembly = { id: starter.id, code: starter.code, name: starter.name };

  const { customerId, projectId } = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S064",
    addressLine: "640 Assembly Picker Way",
    scope: `S064 embedded assembly picker certification scope ${suffix}`,
  });
  const estimate = await api(ownerContext, "POST", "/api/proxy/estimates", { projectId });
  if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
    throw new Error(`S064 estimate creation failed: HTTP ${estimate.status}`);
  }
  const estimateId = estimate.body.id;
  const beforeEstimate = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "draftEstimateSeeded",
    beforeEstimate.status === 200 &&
      beforeEstimate.body?.status === "draft" &&
      (beforeEstimate.body?.lineItems ?? []).length === 0,
    `draft estimate assertion failed: HTTP ${beforeEstimate.status}, status=${beforeEstimate.body?.status ?? "missing"}`,
  );
  report.records = { customerId, projectId, estimateId };
  const totalBeforeCents = cents(beforeEstimate.body?.totalPrice ?? 0);
  const builderUrl = `/projects/${projectId}/estimates/${estimateId}`;

  async function openItemsStage(page) {
    const stageNav = page.getByRole("navigation", { name: "Estimate stages" });
    const itemsButton = stageNav.getByRole("button", { name: /Items/ });
    await expectCount(itemsButton, 1, "S064 Items stage button");
    await itemsButton.click();
    await page.waitForFunction(
      () => [...document.querySelectorAll("button")].some(
        (button) => button.getAttribute("aria-current") === "step" && /Items/.test(button.textContent ?? ""),
      ),
      undefined,
      { timeout: 30_000 },
    );
  }

  async function openAssemblyPicker(page, query) {
    const addAssembly = page.getByRole("button", { name: "Add assembly", exact: true });
    await expectCount(addAssembly, 1, "S064 Add assembly button");
    if ((await addAssembly.getAttribute("aria-expanded")) !== "true") {
      await addAssembly.click();
    }
    const search = page.getByLabel("Search assemblies", { exact: true });
    await expectCount(search, 1, "S064 assembly search input");
    await search.fill(query);
  }

  // Picker search + preview at desktop width.
  await ownerPage.goto(new URL(builderUrl, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await openItemsStage(ownerPage);
  await openAssemblyPicker(ownerPage, installed.code);
  const installedOption = ownerPage.locator(`[id="item-search-option-assembly-${installed.id}"]`);
  await installedOption.waitFor({ state: "visible", timeout: 30_000 });
  await expectCount(installedOption, 1, "S064 installed assembly search option");
  checks.pickerSearchFindsInstalled = true;
  await installedOption.click();

  const previewText = formatUsdCentExact(installed.unitCost);
  await ownerPage.waitForFunction(
    (expected) => (document.body?.innerText ?? "").toLowerCase().includes(expected.toLowerCase()),
    "Installed assembly",
    { timeout: 30_000 },
  );
  await ownerPage.locator("#quantity").fill(String(quantity));
  await ownerPage.waitForFunction(
    (expected) => (document.body?.innerText ?? "").includes(expected),
    formatUsdCentExact(installed.unitCost * quantity),
    { timeout: 30_000 },
  );
  const pickerText = await bodyText(ownerPage);
  check(
    "previewResolvesCostAndComponents",
    innerTextIncludes(pickerText, "ASSEMBLY PREVIEW") &&
      pickerText.includes(previewText) &&
      innerTextIncludes(pickerText, `${installed.componentCount} resolved component`) &&
      innerTextIncludes(pickerText, "Estimate Engine captures the pricing snapshot and assembly source when you explicitly add it."),
    "assembly preview did not resolve cost, components, and provenance copy",
  );
  const viewport1440 = evidenceViewports.find((viewport) => viewport.name === "1440");
  await captureSurface({
    page: ownerPage, viewport: viewport1440, sequence: "09n", checkpointName: "s064-assembly-preview",
    expectedTexts: ["Installed assembly", installed.name, previewText], outDir, report,
  });

  // Review-first: search + preview + quantity wrote nothing.
  const beforeAdd = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "reviewFirstNoWriteBeforeAdd",
    beforeAdd.status === 200 && (beforeAdd.body?.lineItems ?? []).length === 0,
    "picker search/preview wrote an estimate line before the explicit Add",
  );

  // Explicit add; the persisted line carries assembly provenance and
  // cent-exact API amounts.
  const addButton = ownerPage.getByRole("button", { name: "Add to estimate", exact: true });
  await expectCount(addButton, 1, "S064 Add to estimate button");
  await ownerPage.waitForFunction(
    () => [...document.querySelectorAll("button")].some(
      (button) => button.textContent?.trim() === "Add to estimate" && !button.disabled,
    ),
    undefined,
    { timeout: 30_000 },
  );
  await addButton.click();
  let addedLine = null;
  let afterEstimate = null;
  for (let attempt = 0; attempt < 30 && !addedLine; attempt += 1) {
    afterEstimate = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
    addedLine = (afterEstimate.body?.lineItems ?? []).find((line) => line.assemblyId === installed.id) ?? null;
    if (!addedLine) await ownerPage.waitForTimeout(1000);
  }
  check(
    "explicitAddPersistsLineProvenance",
    Boolean(addedLine) &&
      uuidPattern.test(addedLine.id ?? "") &&
      Number(addedLine.quantity) === quantity &&
      cents(addedLine.unitCost) === cents(installed.unitCost) &&
      cents(addedLine.lineCost) === cents(installed.unitCost * quantity),
    `added line assertion failed: ${addedLine ? `quantity=${addedLine.quantity}, unitCost=${addedLine.unitCost}, lineCost=${addedLine.lineCost}` : "no assembly line persisted"}`,
  );
  report.records.lineItemId = addedLine.id;
  check(
    "totalsRefreshAfterAdd",
    cents(afterEstimate.body?.totalPrice ?? 0) > totalBeforeCents,
    `estimate total did not refresh after add: before=${totalBeforeCents}c, after=${cents(afterEstimate.body?.totalPrice ?? 0)}c`,
  );

  // Reload persistence at every retained width; the saved line and its
  // assembly identity render in Items without leaving the estimate.
  for (const viewport of evidenceViewports) {
    await ownerPage.setViewportSize({ width: viewport.width, height: viewport.height });
    await ownerPage.goto(new URL(builderUrl, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await openItemsStage(ownerPage);
    await captureSurface({
      page: ownerPage, viewport, sequence: "09o", checkpointName: "s064-line-reloaded",
      expectedTexts: [addedLine.description, "1 saved lines"], outDir, report,
    });
    checks[`lineSurvivesReload${viewport.name}`] = true;
  }

  // Provenance disclosure on the Price stage counts the assembly line.
  await ownerPage.setViewportSize({ width: 1440, height: 1000 });
  const priceButton = ownerPage.getByRole("navigation", { name: "Estimate stages" })
    .getByRole("button", { name: /Price/ });
  await expectCount(priceButton, 1, "S064 Price stage button");
  await priceButton.click();
  await ownerPage.waitForFunction(
    () => (document.body?.innerText ?? "").toLowerCase().includes("pricing provenance"),
    undefined,
    { timeout: 30_000 },
  );
  const priceText = await bodyText(ownerPage);
  check(
    "provenanceVisiblePriceStage",
    innerTextIncludes(priceText, "Pricing provenance") && /1 assembly/.test(priceText),
    "Price stage provenance disclosure did not count the assembly line",
  );

  // Setup-required starter: guided to mapping, add refused, no write,
  // and no invented price presented as addable.
  await openItemsStage(ownerPage);
  await openAssemblyPicker(ownerPage, starter.code);
  const starterOption = ownerPage.locator(`[id="item-search-option-starterAssembly-${starter.id}"]`);
  await starterOption.waitFor({ state: "visible", timeout: 30_000 });
  await expectCount(starterOption, 1, "S064 starter assembly search option");
  await starterOption.click();
  await ownerPage.waitForFunction(
    () => (document.body?.innerText ?? "").toLowerCase().includes("resolve required assembly mapping"),
    undefined,
    { timeout: 30_000 },
  );
  const starterText = await bodyText(ownerPage);
  const setupButton = ownerPage.getByRole("button", { name: "Setup required", exact: true });
  const setupButtonCount = await setupButton.count();
  const setupDisabled = setupButtonCount === 1 ? await setupButton.isDisabled() : false;
  check(
    "starterSetupGuidedNotPriced",
    innerTextIncludes(starterText, "Starter assembly") &&
      innerTextIncludes(starterText, "Setup required before this assembly can be priced or added.") &&
      innerTextIncludes(starterText, "TradeOS will not invent those mappings or a price.") &&
      setupButtonCount === 1 &&
      setupDisabled,
    `starter setup assertion failed: button count=${setupButtonCount}, disabled=${setupDisabled}`,
  );
  const viewport390 = evidenceViewports.find((viewport) => viewport.name === "390");
  await captureSurface({
    page: ownerPage, viewport: viewport390, sequence: "09p", checkpointName: "s064-starter-setup",
    expectedTexts: ["Starter assembly", "Resolve required assembly mapping"], outDir, report,
  });
  const afterStarter = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "starterAddRefusedNoWrite",
    afterStarter.status === 200 &&
      (afterStarter.body?.lineItems ?? []).length === 1 &&
      (afterStarter.body?.lineItems ?? [])[0]?.id === addedLine.id,
    "starter selection wrote or altered estimate lines",
  );

  // Foreign estimate: positive-control verified, then denied for read
  // and for an assembly line write.
  const foreignContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(foreignContext);
  const foreignPage = await foreignContext.newPage();
  await signIn(foreignPage, parsedBaseUrl, foreignOwnerEmail, foreignOwnerPassword, "foreign owner");
  const foreignProof = await verifyForeignEstimateIsolation({
    baseUrl: parsedBaseUrl.origin,
    estimateId: foreignEstimateId,
    expectedOwnerOrgId: foreignOwnerOrgId,
    smokeRequest: ownerContext.request,
    ownerRequest: foreignContext.request,
  });
  report.foreignEstimateFixture = foreignProof;
  check(
    "foreignEstimateFixtureVerified",
    foreignProof.passed === true && foreignProof.fixtureVerified === true,
    "foreign estimate fixture existence and distinct tenant ownership were not proven",
  );
  const foreignLineWrite = await api(ownerContext, "POST", `/api/proxy/estimates/${foreignEstimateId}/line-items`, {
    assemblyId: installed.id,
    quantity: 1,
    section: "Demolition",
  });
  check(
    "foreignEstimateNonActionable",
    denied(foreignLineWrite.status),
    `foreign estimate line write returned HTTP ${foreignLineWrite.status}, expected 403/404`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S064 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s064-assembly-picker-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s064-assembly-picker-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S064 assembly picker evidence PASS — search, preview, review-first explicit add, provenance, totals, reload, starter setup guidance, and foreign-estimate denial verified");
