import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S065 — certify the project planning / quantity-takeoff MVP over the
// shipped contract: a contractor creates a takeoff on a project through
// the panel (entered dimensions only), the server recomputes every
// quantity and formula from those inputs (a client-supplied quantity is
// ignored, invalid dimensions are refused), editing appends a new
// revision and returns the takeoff to draft while the prior revision is
// retained untouched, a draft takeoff cannot be applied, and explicit
// reviewed application adds the mapped line to a draft estimate through
// the Estimate Engine with takeoff provenance (sourceKey) while the
// unmapped line is never written. Reload persistence is proven at
// 1440/1024/768/390, the S056 technician fixture (crm.read without
// crm.write) is refused every takeoff write with 403 and sees a
// read-only panel, a foreign project stays invisible and non-actionable
// (positive-control verified), and a customer-portal session for the
// run customer cannot reach the takeoff. The SF assembly fixture is
// seeded run-scoped through the shipped assembly contract (S064
// pattern); no new secret is invented (S056 technician + foreign
// project/owner fixtures are reused). Amounts are asserted API-side
// numerically. This script never persists storage state and never logs
// credentials or portal tokens.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import { verifyForeignProjectIsolation } from "./lib/foreign-project.mjs";
import {
  bodyText,
  captureSurface,
  createApi,
  denied,
  expectCount,
  innerTextIncludes,
  masked,
  resolveTechnician,
  seedCustomerProject,
  signIn,
  uuidPattern,
} from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
const technicianEmail = process.env.BETA_S056_TECHNICIAN_EMAIL;
const technicianPassword = process.env.BETA_S056_TECHNICIAN_PASSWORD;
const foreignProjectId = process.env.BETA_FOREIGN_PROJECT_ID;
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
  console.error(`::error::[s065-takeoff-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_S056_TECHNICIAN_EMAIL: technicianEmail,
  BETA_S056_TECHNICIAN_PASSWORD: technicianPassword,
  BETA_FOREIGN_PROJECT_ID: foreignProjectId,
  BETA_FOREIGN_OWNER_EMAIL: foreignOwnerEmail,
  BETA_FOREIGN_OWNER_PASSWORD: foreignOwnerPassword,
  BETA_FOREIGN_OWNER_ORG_ID: foreignOwnerOrgId,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S065 takeoff evidence.`);
}
if (!uuidPattern.test(foreignProjectId) || !uuidPattern.test(foreignOwnerOrgId)) {
  fail("BETA_FOREIGN_PROJECT_ID and BETA_FOREIGN_OWNER_ORG_ID must identify the known foreign project fixture before S065 capture.");
}
if (foreignOwnerOrgId.toLowerCase() === String(expectedOrgId).toLowerCase()) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must differ from BETA_SMOKE_ORG_ID; the foreign project must live in a distinct tenant.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S065 takeoff evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S065 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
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
  technicianIdentityVerified: false,
  assemblyFixtureReady: false,
  projectEstimateSeeded: false,
  takeoffCreatedViaUi: false,
  serverRecomputedQuantities: false,
  clientSuppliedQuantityIgnored: false,
  invalidDimensionsRefused: false,
  draftApplyRefused409: false,
  revisionEditCreatesNewRevision: false,
  priorRevisionRetainedImmutable: false,
  reviewedApplyViaUi: false,
  estimateLineProvenance: false,
  unmappedLineNotApplied: false,
  applyIdempotentNoDuplicate: false,
  takeoffSurvivesReload1440: false,
  takeoffSurvivesReload1024: false,
  takeoffSurvivesReload768: false,
  takeoffSurvivesReload390: false,
  technicianWriteForbidden403: false,
  technicianPanelReadOnly: false,
  foreignProjectFixtureVerified: false,
  foreignTakeoffNonActionable: false,
  portalTakeoffDenied: false,
};

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  owner: null,
  technician: null,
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
const takeoffName = `S065 Takeoff ${suffix}`;
const areaLabel = "S065 Kitchen floor";
const linearLabel = "S065 Baseboard run";
// Entered dimensions and the quantities the server must recompute from
// them: 12 x 10 x 2 = 240 SF, edited to 12 x 11 x 2 = 264 SF;
// 18 ft x 3 runs = 54 LF (unmapped, never applied).
const areaFormulaR1 = "12 ft × 10 ft × 2 = 240 SF";
const areaFormulaR2 = "12 ft × 11 ft × 2 = 264 SF";
const linearFormula = "18 ft × 3 runs = 54 LF";

async function waitForText(page, expected, label) {
  try {
    await page.waitForFunction(
      (text) => (document.body?.innerText ?? "").toLowerCase().includes(text.toLowerCase()),
      expected,
      { timeout: 30_000 },
    );
  } catch {
    throw new Error(`${label}: page did not show "${expected}"`);
  }
}

// Issue a customer portal magic link through the shipped staff path and
// redeem it in a fresh browser context exactly as the customer would
// (mirrors s058-invoice-evidence.mjs). The raw token lives only in this
// function's scope: never logged, never reported, never screenshotted.
async function openPortalSession(browser, ownerContext, customerId, contexts) {
  const issued = await api(ownerContext, "POST", "/api/proxy/customer-portal/access-tokens", { customerId });
  if (issued.status !== 201 || typeof issued.body?.token !== "string" || issued.body.token.length < 40) {
    throw new Error(`customer portal access-token issuance failed: HTTP ${issued.status}`);
  }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(context);
  const page = await context.newPage();
  try {
    await page.goto(
      new URL(`/customer-portal/access?token=${encodeURIComponent(issued.body.token)}`, parsedBaseUrl).toString(),
      { waitUntil: "networkidle", timeout: 60_000 },
    );
    await page.getByRole("button", { name: "Continue to customer portal", exact: true }).click();
    await page.waitForURL(
      (url) => url.origin === parsedBaseUrl.origin && url.pathname === "/customer-portal",
      { timeout: 60_000 },
    );
    await page.waitForLoadState("networkidle");
  } catch {
    throw new Error("customer portal access redemption failed; verify the staging portal issuance path.");
  }
  return { context, page };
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

  // Technician fixture: active assignable technician member of the smoke
  // org, signed in with its own session for permission-failure probes.
  const technicianUserId = await resolveTechnician(api, ownerContext, technicianEmail);
  const technicianContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(technicianContext);
  const technicianPage = await technicianContext.newPage();
  await signIn(technicianPage, parsedBaseUrl, technicianEmail, technicianPassword, "S056 technician");
  const technicianSettings = await api(technicianContext, "GET", "/api/proxy/settings");
  check(
    "technicianIdentityVerified",
    technicianSettings.status === 200 &&
      technicianSettings.body?.currentRole === "technician" &&
      technicianSettings.body?.orgId === expectedOrgId &&
      technicianSettings.body?.currentUserId === technicianUserId,
    `technician settings assertion failed: HTTP ${technicianSettings.status}, role=${technicianSettings.body?.currentRole ?? "missing"}`,
  );
  report.technician = { identity: masked(technicianEmail), role: "technician", userId: technicianUserId };

  // Run-scoped SF assembly fixture, seeded through the shipped assembly
  // contract (S064 pattern) so the area line maps SF -> SF and the
  // applied quantity must equal the measured quantity exactly. Catalog
  // state is never assumed; absence of a usable Costbook item fails
  // NOT READY naming the fixture.
  const costItemSearch = await api(ownerContext, "GET", "/api/proxy/cost-database/cost-items/search?q=a");
  const costItem = (Array.isArray(costItemSearch.body) ? costItemSearch.body : []).find(
    (item) => uuidPattern.test(item?.id ?? "") && item?.source !== "knowledge-reference",
  );
  if (!costItem) {
    throw new Error("S065 fixture NOT READY: no organization Costbook item to seed the SF assembly fixture from");
  }
  const assemblyCode = `S065-${suffix}`.slice(0, 80);
  const assemblyName = `S065 Evidence Flooring ${suffix}`;
  const assemblyCreated = await api(ownerContext, "POST", "/api/proxy/assemblies", {
    code: assemblyCode,
    name: assemblyName,
    unitOfMeasure: "SF",
    description: "S065 project takeoff certification fixture",
  });
  if (assemblyCreated.status !== 201 || !uuidPattern.test(assemblyCreated.body?.id ?? "")) {
    throw new Error(`S065 assembly fixture seeding failed: HTTP ${assemblyCreated.status}`);
  }
  const assemblyId = assemblyCreated.body.id;
  const component = await api(ownerContext, "POST", `/api/proxy/assemblies/${assemblyId}/items`, {
    costItemId: costItem.id,
    quantityPerUnit: 1,
    sortOrder: 0,
  });
  if (component.status !== 201 && component.status !== 200) {
    throw new Error(`S065 assembly component seeding failed: HTTP ${component.status}`);
  }
  const assemblyCost = await api(ownerContext, "GET", `/api/proxy/assemblies/${assemblyId}/unit-cost`);
  const assemblyUnitCost = Number(assemblyCost.body?.unitCost);
  check(
    "assemblyFixtureReady",
    assemblyCost.status === 200 && Number.isFinite(assemblyUnitCost) && assemblyUnitCost > 0,
    `seeded SF assembly did not resolve a positive unit cost: HTTP ${assemblyCost.status}`,
  );
  report.fixture.assembly = {
    id: assemblyId, code: assemblyCode, name: assemblyName,
    unitOfMeasure: "SF", unitCost: assemblyUnitCost, seededInScenario: true,
  };

  const { customerId, projectId } = await seedCustomerProject(api, ownerContext, {
    suffix,
    label: "S065",
    addressLine: "650 Quantity Takeoff Way",
    scope: `S065 project takeoff certification scope ${suffix}`,
  });
  const estimate = await api(ownerContext, "POST", "/api/proxy/estimates", { projectId });
  if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
    throw new Error(`S065 estimate creation failed: HTTP ${estimate.status}`);
  }
  const estimateId = estimate.body.id;
  const beforeEstimate = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "projectEstimateSeeded",
    beforeEstimate.status === 200 &&
      beforeEstimate.body?.status === "draft" &&
      (beforeEstimate.body?.lineItems ?? []).length === 0,
    `draft estimate assertion failed: HTTP ${beforeEstimate.status}, status=${beforeEstimate.body?.status ?? "missing"}`,
  );
  report.records = { customerId, projectId, estimateId, assemblyId };
  const projectUrl = `/projects/${projectId}`;
  const takeoffsRoute = `/api/proxy/projects/${projectId}/takeoffs`;

  // Create the takeoff through the panel exactly as a contractor does:
  // name, one mapped area line, one unmapped linear line.
  await ownerPage.goto(new URL(projectUrl, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await waitForText(ownerPage, "Quantity takeoff", "S065 takeoff panel");
  await waitForText(ownerPage, "No takeoff yet for this project.", "S065 empty takeoff state");
  const createForm = ownerPage.locator("form").filter({
    has: ownerPage.getByRole("heading", { name: "New takeoff", exact: true }),
  });
  await expectCount(createForm, 1, "S065 new takeoff form");
  await createForm.getByLabel("Name", { exact: true }).fill(takeoffName);
  const firstLine = createForm.locator("fieldset").nth(0);
  await firstLine.getByLabel("Line label", { exact: true }).fill(areaLabel);
  await firstLine.getByLabel("Length (ft)", { exact: true }).fill("12");
  await firstLine.getByLabel("Width (ft)", { exact: true }).fill("10");
  await firstLine.getByLabel("Count", { exact: true }).fill("2");
  await firstLine
    .getByLabel("Map to installed assembly (required before applying to an estimate)", { exact: true })
    .fill(assemblyCode);
  const assemblyOption = ownerPage.getByRole("button", {
    name: `${assemblyName} · ${assemblyCode} · per SF`,
    exact: true,
  });
  await assemblyOption.waitFor({ state: "visible", timeout: 30_000 });
  await expectCount(assemblyOption, 1, "S065 assembly search option");
  await assemblyOption.click();

  const addLineButton = createForm.getByRole("button", { name: "Add line", exact: true });
  await expectCount(addLineButton, 1, "S065 Add line button");
  await addLineButton.click();
  const secondLine = createForm.locator("fieldset").nth(1);
  await secondLine.getByLabel("Line label", { exact: true }).fill(linearLabel);
  // No exact:true on <select> labels: the panel wraps the select in its
  // <label>, so the label text Playwright matches includes every
  // <option> ("Measurement Area — … Linear — …") and an exact match
  // resolves to zero elements (run 51207739945 selectOption timeout).
  // The substring match is scoped to this fieldset and count-asserted.
  const measurementSelect = secondLine.getByLabel("Measurement");
  await expectCount(measurementSelect, 1, "S065 Measurement select");
  await measurementSelect.selectOption("linear_run");
  await secondLine.getByLabel("Length (ft)", { exact: true }).fill("18");
  await secondLine.getByLabel("Runs", { exact: true }).fill("3");

  const createButton = createForm.getByRole("button", { name: "Create takeoff", exact: true });
  await expectCount(createButton, 1, "S065 Create takeoff button");
  await createButton.click();
  await waitForText(ownerPage, areaFormulaR1, "S065 server-computed area formula");
  await waitForText(ownerPage, linearFormula, "S065 server-computed linear formula");
  const createdText = await bodyText(ownerPage);
  check(
    "takeoffCreatedViaUi",
    innerTextIncludes(createdText, takeoffName) &&
      innerTextIncludes(createdText, "revision 1 · draft") &&
      innerTextIncludes(createdText, "Takeoff created as draft. Review it before applying."),
    "created takeoff did not render as revision 1 draft with the review-first status copy",
  );
  const viewport1440 = evidenceViewports.find((viewport) => viewport.name === "1440");
  await captureSurface({
    page: ownerPage, viewport: viewport1440, sequence: "09za", checkpointName: "s065-takeoff-created",
    expectedTexts: [takeoffName, areaFormulaR1, linearFormula], outDir, report,
  });

  const listed = await api(ownerContext, "GET", takeoffsRoute);
  const takeoff = (Array.isArray(listed.body) ? listed.body : []).find((entry) => entry?.name === takeoffName);
  if (listed.status !== 200 || !takeoff || !uuidPattern.test(takeoff.id ?? "")) {
    throw new Error(`S065 takeoff list assertion failed: HTTP ${listed.status}`);
  }
  const takeoffId = takeoff.id;
  report.records.takeoffId = takeoffId;
  const revision1 = (takeoff.revisions ?? []).find((revision) => revision.revision === 1);
  const areaLineR1 = (revision1?.lines ?? []).find((line) => line.label === areaLabel);
  const linearLineR1 = (revision1?.lines ?? []).find((line) => line.label === linearLabel);
  check(
    "serverRecomputedQuantities",
    takeoff.status === "draft" &&
      takeoff.currentRevision === 1 &&
      (takeoff.revisions ?? []).length === 1 &&
      areaLineR1?.method === "area_rect" &&
      areaLineR1?.quantity === 240 &&
      areaLineR1?.unit === "SF" &&
      areaLineR1?.formula === areaFormulaR1 &&
      areaLineR1?.inputs?.lengthFt === 12 &&
      areaLineR1?.inputs?.widthFt === 10 &&
      areaLineR1?.inputs?.count === 2 &&
      areaLineR1?.assemblyId === assemblyId &&
      linearLineR1?.method === "linear_run" &&
      linearLineR1?.quantity === 54 &&
      linearLineR1?.unit === "LF" &&
      linearLineR1?.formula === linearFormula &&
      linearLineR1?.assemblyId === null,
    `server-recomputed quantities assertion failed: area=${areaLineR1?.quantity} ${areaLineR1?.unit} (${areaLineR1?.formula}), linear=${linearLineR1?.quantity} ${linearLineR1?.unit} (${linearLineR1?.formula})`,
  );
  const areaLineKey = areaLineR1.key;

  // A draft takeoff must never reach an estimate.
  const draftApply = await api(ownerContext, "POST", `${takeoffsRoute}/${takeoffId}/apply`, { estimateId });
  const estimateAfterDraftApply = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "draftApplyRefused409",
    draftApply.status === 409 &&
      (estimateAfterDraftApply.body?.lineItems ?? []).length === 0,
    `draft apply returned HTTP ${draftApply.status}, expected 409 with no estimate write`,
  );

  // Edit through the panel: width 10 -> 11 appends revision 2, returns
  // the takeoff to draft, and retains revision 1 untouched.
  const editButton = ownerPage.getByRole("button", { name: "Edit (new revision)", exact: true });
  await expectCount(editButton, 1, "S065 Edit (new revision) button");
  await editButton.click();
  const editForm = ownerPage.locator("form").filter({
    has: ownerPage.getByRole("heading", { name: "Edit takeoff (saves a new revision)", exact: true }),
  });
  await expectCount(editForm, 1, "S065 edit takeoff form");
  await editForm.locator("fieldset").nth(0).getByLabel("Width (ft)", { exact: true }).fill("11");
  const saveRevisionButton = editForm.getByRole("button", { name: "Save new revision", exact: true });
  await expectCount(saveRevisionButton, 1, "S065 Save new revision button");
  await saveRevisionButton.click();
  await waitForText(ownerPage, areaFormulaR2, "S065 revision 2 formula");
  await waitForText(ownerPage, "Prior revisions retained: r1", "S065 prior revision retention copy");
  const editedText = await bodyText(ownerPage);
  check(
    "revisionEditCreatesNewRevision",
    innerTextIncludes(editedText, "revision 2 · draft") &&
      innerTextIncludes(editedText, "New takeoff revision saved as draft. Review it before applying."),
    "edited takeoff did not render as revision 2 draft",
  );
  const afterEdit = await api(ownerContext, "GET", `${takeoffsRoute}/${takeoffId}`);
  const retainedR1 = (afterEdit.body?.revisions ?? []).find((revision) => revision.revision === 1);
  const currentR2 = (afterEdit.body?.revisions ?? []).find((revision) => revision.revision === 2);
  const areaLineR2 = (currentR2?.lines ?? []).find((line) => line.label === areaLabel);
  check(
    "priorRevisionRetainedImmutable",
    afterEdit.status === 200 &&
      afterEdit.body?.currentRevision === 2 &&
      afterEdit.body?.status === "draft" &&
      (afterEdit.body?.revisions ?? []).length === 2 &&
      retainedR1?.id === revision1.id &&
      JSON.stringify(retainedR1?.lines) === JSON.stringify(revision1.lines) &&
      areaLineR2?.quantity === 264 &&
      areaLineR2?.formula === areaFormulaR2 &&
      areaLineR2?.key === areaLineKey &&
      areaLineR2?.assemblyId === assemblyId,
    "prior revision was not retained byte-identical or revision 2 did not recompute to 264 SF",
  );

  // Explicit review, then explicit apply through the panel.
  const markReviewedButton = ownerPage.getByRole("button", { name: "Mark reviewed", exact: true });
  await expectCount(markReviewedButton, 1, "S065 Mark reviewed button");
  await markReviewedButton.click();
  await waitForText(ownerPage, "revision 2 · reviewed", "S065 reviewed status");
  // Same wrapping-<label> select as Measurement above: exact:true would
  // match zero elements because the label text includes the options.
  const applySelect = ownerPage.getByLabel("Apply reviewed quantities to draft estimate");
  await expectCount(applySelect, 1, "S065 apply estimate select");
  await applySelect.selectOption(estimateId);
  const applyButton = ownerPage.getByRole("button", { name: "Apply to estimate", exact: true });
  await expectCount(applyButton, 1, "S065 Apply to estimate button");
  await ownerPage.waitForFunction(
    () => [...document.querySelectorAll("button")].some(
      (button) => button.textContent?.trim() === "Apply to estimate" && !button.disabled,
    ),
    undefined,
    { timeout: 30_000 },
  );
  await applyButton.click();
  await waitForText(ownerPage, "Reviewed takeoff applied to the estimate.", "S065 applied status copy");
  await waitForText(ownerPage, "Applied: r2", "S065 applied revision copy");
  checks.reviewedApplyViaUi = true;

  const afterApply = await api(ownerContext, "GET", `${takeoffsRoute}/${takeoffId}`);
  const application = (afterApply.body?.applications ?? []).find(
    (entry) => entry.revision === 2 && entry.estimateId === estimateId,
  );
  const estimateAfterApply = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  const estimateLines = estimateAfterApply.body?.lineItems ?? [];
  const expectedSourceKey = `takeoff:${takeoffId}:r2:${areaLineKey}`;
  const appliedLine = estimateLines.find((line) => line.sourceKey === expectedSourceKey);
  check(
    "estimateLineProvenance",
    Boolean(application) &&
      uuidPattern.test(application.id ?? "") &&
      (application.lineResults ?? []).length === 1 &&
      application.lineResults[0]?.lineKey === areaLineKey &&
      application.lineResults[0]?.assemblyId === assemblyId &&
      application.lineResults[0]?.takeoffQuantity === 264 &&
      application.lineResults[0]?.takeoffUnit === "SF" &&
      application.lineResults[0]?.assemblyQuantity === 264 &&
      application.lineResults[0]?.assemblyUnit === "SF" &&
      application.lineResults[0]?.sourceKey === expectedSourceKey &&
      Boolean(appliedLine) &&
      appliedLine.id === application.lineResults[0]?.estimateLineItemId &&
      appliedLine.assemblyId === assemblyId &&
      Number(appliedLine.quantity) === 264 &&
      cents(appliedLine.unitCost) === cents(assemblyUnitCost) &&
      cents(appliedLine.lineCost) === cents(assemblyUnitCost * 264) &&
      cents(estimateAfterApply.body?.totalPrice ?? 0) > 0,
    `estimate provenance assertion failed: application=${application?.id ?? "missing"}, line=${appliedLine ? `quantity=${appliedLine.quantity}, unitCost=${appliedLine.unitCost}, lineCost=${appliedLine.lineCost}` : "missing"}`,
  );
  report.records.applicationId = application.id;
  report.records.estimateLineItemId = appliedLine.id;
  check(
    "unmappedLineNotApplied",
    estimateLines.length === 1 &&
      !estimateLines.some((line) => line.description === linearLabel),
    "unmapped linear line reached the estimate or extra estimate lines were written",
  );

  // Repeat application of the same revision is idempotent: the recorded
  // application returns and no duplicate estimate line is written.
  const reapply = await api(ownerContext, "POST", `${takeoffsRoute}/${takeoffId}/apply`, { estimateId });
  const estimateAfterReapply = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "applyIdempotentNoDuplicate",
    reapply.status === 201 &&
      reapply.body?.id === application.id &&
      (estimateAfterReapply.body?.lineItems ?? []).length === 1,
    `repeat apply returned HTTP ${reapply.status} with ${(estimateAfterReapply.body?.lineItems ?? []).length} estimate lines, expected the recorded application and one line`,
  );

  // Client-supplied quantities are never trusted and invalid dimensions
  // are refused, proven on a second run-scoped project so the panel
  // proofs above stay single-takeoff.
  const probeSeed = await seedCustomerProject(api, ownerContext, {
    suffix: `${suffix}-probe`,
    label: "S065",
    addressLine: "651 Quantity Takeoff Way",
    scope: `S065 takeoff calculation probe scope ${suffix}`,
  });
  const probeTakeoffsRoute = `/api/proxy/projects/${probeSeed.projectId}/takeoffs`;
  const forged = await api(ownerContext, "POST", probeTakeoffsRoute, {
    name: `S065 Forged Quantity Probe ${suffix}`,
    lines: [{
      key: "probe-area",
      label: "S065 Probe area",
      method: "area_rect",
      inputs: { lengthFt: 5, widthFt: 4, quantity: 9999 },
      quantity: 9999,
      formula: "9999 SF (client supplied)",
    }],
  });
  const forgedLine = (forged.body?.revisions?.[0]?.lines ?? [])[0];
  check(
    "clientSuppliedQuantityIgnored",
    forged.status === 201 &&
      forgedLine?.quantity === 20 &&
      forgedLine?.unit === "SF" &&
      forgedLine?.formula === "5 ft × 4 ft = 20 SF",
    `client-supplied quantity probe stored ${forgedLine?.quantity} ${forgedLine?.unit} (${forgedLine?.formula}), expected server-recomputed 20 SF`,
  );
  const invalid = await api(ownerContext, "POST", probeTakeoffsRoute, {
    name: `S065 Invalid Dimensions Probe ${suffix}`,
    lines: [{
      key: "probe-invalid",
      label: "S065 Probe invalid",
      method: "area_rect",
      inputs: { lengthFt: 5 },
    }],
  });
  const probeList = await api(ownerContext, "GET", probeTakeoffsRoute);
  check(
    "invalidDimensionsRefused",
    invalid.status === 400 &&
      (Array.isArray(probeList.body) ? probeList.body : []).length === 1,
    `invalid dimensions returned HTTP ${invalid.status}, expected 400 with no takeoff written`,
  );

  // Reload persistence at every retained width.
  for (const viewport of evidenceViewports) {
    await ownerPage.setViewportSize({ width: viewport.width, height: viewport.height });
    await ownerPage.goto(new URL(projectUrl, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await waitForText(ownerPage, areaFormulaR2, `S065 reloaded formula at ${viewport.name}`);
    await captureSurface({
      page: ownerPage, viewport, sequence: "09zb", checkpointName: "s065-takeoff-reloaded",
      expectedTexts: [takeoffName, "revision 2", areaFormulaR2, "Prior revisions retained: r1", "Applied: r2"],
      outDir, report,
    });
    checks[`takeoffSurvivesReload${viewport.name}`] = true;
  }

  // Technician role-negative: crm.read without crm.write refuses every
  // takeoff write with 403, and the panel renders read-only.
  const technicianCreate = await api(technicianContext, "POST", takeoffsRoute, {
    name: `S065 Technician Probe ${suffix}`,
    lines: [{ key: "tech-area", label: "S065 Technician area", method: "area_rect", inputs: { lengthFt: 2, widthFt: 2 } }],
  });
  const technicianRevision = await api(technicianContext, "POST", `${takeoffsRoute}/${takeoffId}/revisions`, {
    lines: [{ key: areaLineKey, label: areaLabel, method: "area_rect", inputs: { lengthFt: 1, widthFt: 1 } }],
  });
  const technicianStatus = await api(technicianContext, "POST", `${takeoffsRoute}/${takeoffId}/status`, { status: "draft" });
  const technicianApply = await api(technicianContext, "POST", `${takeoffsRoute}/${takeoffId}/apply`, { estimateId });
  check(
    "technicianWriteForbidden403",
    technicianCreate.status === 403 &&
      technicianRevision.status === 403 &&
      technicianStatus.status === 403 &&
      technicianApply.status === 403,
    `technician takeoff writes returned create=${technicianCreate.status}, revision=${technicianRevision.status}, status=${technicianStatus.status}, apply=${technicianApply.status}, expected 403 for all`,
  );
  await technicianPage.goto(new URL(projectUrl, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await waitForText(technicianPage, areaFormulaR2, "S065 technician read-only formula");
  const technicianText = await bodyText(technicianPage);
  const technicianCreateCount = await technicianPage.getByRole("button", { name: "Create takeoff", exact: true }).count();
  const technicianReviewCount = await technicianPage.getByRole("button", { name: "Mark reviewed", exact: true }).count();
  const technicianEditCount = await technicianPage.getByRole("button", { name: "Edit (new revision)", exact: true }).count();
  check(
    "technicianPanelReadOnly",
    innerTextIncludes(technicianText, takeoffName) &&
      technicianCreateCount === 0 &&
      technicianReviewCount === 0 &&
      technicianEditCount === 0,
    `technician panel exposed write controls: create=${technicianCreateCount}, review=${technicianReviewCount}, edit=${technicianEditCount}`,
  );
  const viewport390 = evidenceViewports.find((viewport) => viewport.name === "390");
  await captureSurface({
    page: technicianPage, viewport: viewport390, sequence: "09zc", checkpointName: "s065-technician-readonly",
    expectedTexts: [takeoffName, areaFormulaR2], outDir, report,
  });

  // Customer-portal denial: the run customer's portal session neither
  // renders the takeoff nor reaches the staff takeoff API.
  const portal = await openPortalSession(browser, ownerContext, customerId, contexts);
  const portalText = await bodyText(portal.page);
  const portalTakeoffs = await api(portal.context, "GET", takeoffsRoute);
  check(
    "portalTakeoffDenied",
    !innerTextIncludes(portalText, takeoffName) &&
      !innerTextIncludes(portalText, areaFormulaR2) &&
      [401, 403, 404].includes(portalTakeoffs.status),
    `portal session reached the takeoff: API HTTP ${portalTakeoffs.status}`,
  );

  // Foreign project: positive-control verified, then denied for takeoff
  // read/write in both directions.
  const foreignContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(foreignContext);
  const foreignPage = await foreignContext.newPage();
  await signIn(foreignPage, parsedBaseUrl, foreignOwnerEmail, foreignOwnerPassword, "foreign owner");
  const foreignProof = await verifyForeignProjectIsolation({
    baseUrl: parsedBaseUrl.origin,
    projectId: foreignProjectId,
    expectedOwnerOrgId: foreignOwnerOrgId,
    smokeRequest: ownerContext.request,
    ownerRequest: foreignContext.request,
  });
  report.foreignProjectFixture = foreignProof;
  check(
    "foreignProjectFixtureVerified",
    foreignProof.passed === true && foreignProof.fixtureVerified === true,
    "foreign project fixture existence and distinct tenant ownership were not proven",
  );
  const foreignTakeoffsRoute = `/api/proxy/projects/${foreignProjectId}/takeoffs`;
  const foreignList = await api(ownerContext, "GET", foreignTakeoffsRoute);
  const foreignCreate = await api(ownerContext, "POST", foreignTakeoffsRoute, {
    name: `S065 Foreign Probe ${suffix}`,
    lines: [{ key: "foreign-area", label: "S065 Foreign area", method: "area_rect", inputs: { lengthFt: 2, widthFt: 2 } }],
  });
  const foreignReadSmoke = await api(foreignContext, "GET", `${takeoffsRoute}/${takeoffId}`);
  check(
    "foreignTakeoffNonActionable",
    denied(foreignList.status) && denied(foreignCreate.status) && denied(foreignReadSmoke.status),
    `foreign takeoff probes returned list=${foreignList.status}, create=${foreignCreate.status}, reverse-read=${foreignReadSmoke.status}, expected 403/404`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S065 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s065-takeoff-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s065-takeoff-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S065 takeoff evidence PASS — UI create with server-recomputed quantities, revision immutability, draft-apply refusal, reviewed Estimate Engine apply with provenance, reload, technician/portal/foreign denial verified");
