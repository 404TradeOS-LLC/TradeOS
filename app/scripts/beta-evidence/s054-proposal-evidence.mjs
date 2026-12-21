import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S054 — certify the estimate-finalization -> proposal -> customer
// review/accept/decline -> contractor-refresh contract over the
// already-shipped surfaces, reusing the TEST Org smoke owner and the
// foreign-tenant fixtures: a proposal cannot be created from a draft
// estimate and an estimate cannot finalize before its Review readiness
// checklist; the finalized estimate's value and scope transfer cent-exact
// into two proposals; staff send records the delivery state and the frozen
// verified snapshot; the customer reviews the same amounts/scope in the
// portal (magic-link session issued through the staff access-token path)
// at 1440/1024/768/390, accepts one proposal with a drawn signature and
// declines the other with a reason; a second terminal action — a stale
// portal decline racing the accept, and staff accept/reject after either
// decision — is refused fail-closed; audit deliveries attribute staff and
// customer actions distinctly; the contractor proposal view refreshes to
// each decision; and the foreign proposal/estimate fixtures stay invisible
// and non-actionable for both the smoke owner and the portal customer.
// The foreign estimate fixture is proven to exist in its distinct tenant
// by a foreign-owner positive control bracketing its denial probes, so a
// deleted or mistyped estimate UUID cannot pass as isolation proof.
// No invoice, contract, or payment is created. This script never persists
// storage state, never logs credentials or portal tokens, and never
// records the signature image. Missing fixtures fail closed; no identity
// is ever substituted.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import { verifyForeignEstimateIsolation } from "./lib/foreign-estimate.mjs";
import {
  VIEWPORTS,
  assessResponsiveQuality,
  assessScreenshotTruth,
  screenshotFileName,
} from "./lib/evidence-artifacts.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
const foreignProposalId = process.env.BETA_FOREIGN_PROPOSAL_ID;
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
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function fail(message) {
  console.error(`::error::[s054-proposal-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_FOREIGN_PROPOSAL_ID: foreignProposalId,
  BETA_FOREIGN_ESTIMATE_ID: foreignEstimateId,
  BETA_FOREIGN_OWNER_EMAIL: foreignOwnerEmail,
  BETA_FOREIGN_OWNER_PASSWORD: foreignOwnerPassword,
  BETA_FOREIGN_OWNER_ORG_ID: foreignOwnerOrgId,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S054 proposal evidence.`);
}
if (!uuidPattern.test(foreignProposalId)) {
  fail("BETA_FOREIGN_PROPOSAL_ID must identify a known foreign proposal fixture before S054 capture.");
}
if (!uuidPattern.test(foreignEstimateId)) {
  fail("BETA_FOREIGN_ESTIMATE_ID must identify a known foreign estimate fixture before S054 capture.");
}
if (!uuidPattern.test(foreignOwnerOrgId)) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must identify the foreign fixture tenant before S054 capture.");
}
if (foreignOwnerOrgId.toLowerCase() === String(expectedOrgId).toLowerCase()) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must differ from BETA_SMOKE_ORG_ID; the foreign fixtures must live in a distinct tenant.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S054 proposal evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S054 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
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
  proposalFromDraftEstimateRefused409: false,
  finalizeWithoutChecklistRefused409: false,
  estimateFinalizedCentExact: false,
  proposalValueScopeTransferCentExact: false,
  proposalSendDeliveryState: false,
  repeatedSendRefused409: false,
  portalAccessIssuedAndRedeemed: false,
  portalReviewSameAmountsScope1440: false,
  portalReviewSameAmountsScope1024: false,
  portalReviewSameAmountsScope768: false,
  portalReviewSameAmountsScope390: false,
  portalProposalApiSameAmountsScope: false,
  customerAcceptSucceeds: false,
  acceptedStatePersisted: false,
  concurrentDeclineAfterAcceptRefused: false,
  secondTerminalAfterAcceptRefused409: false,
  customerDeclineSucceeds: false,
  declinedStatePersisted: false,
  secondTerminalAfterDeclineRefused409: false,
  auditAttributionCustomerAndStaff: false,
  contractorViewRefreshesToAcceptance: false,
  contractorViewRefreshesToDecline: false,
  foreignEstimateFixtureVerified: false,
  foreignProposalInvisibleNonActionable: false,
  portalForeignProposalDenied: false,
  noDownstreamInvoiceContractCreated: false,
};

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  owner: null,
  records: {},
  amountsCents: {},
  screenshots: [],
  checks,
  result: "FAIL",
};

function masked(email) {
  return String(email).replace(/^(.).*(@.*)$/, "$1***$2");
}

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

const cents = (value) => Math.round(Number(value) * 100);

// The shipped proxy rejects mutations with a missing or foreign Origin
// (S059 lesson); Playwright API requests carry no Origin by default, so
// every mutation sends the same-origin value explicitly.
const sameOriginHeaders = { origin: parsedBaseUrl.origin };

async function api(context, method, route, data) {
  const response = await context.request.fetch(new URL(route, parsedBaseUrl).toString(), {
    method,
    ...(data !== undefined ? { data } : {}),
    ...(method === "GET" ? {} : { headers: sameOriginHeaders }),
    timeout: 60_000,
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status(), body };
}

async function signIn(page, email, password, label) {
  try {
    // Watch the login-film intro from the start of navigation (same
    // readiness handling as auth-setup.mjs): the default-motion film holds
    // .entry-content inert for four seconds, and filling during that
    // interval does not populate React credential state.
    await page.addInitScript(() => {
      const noteIntroState = () => {
        const entry = document.querySelector(".entry-content");
        if (!entry) return;
        if (entry.hasAttribute("inert")) {
          window.__tradeosLoginFilmSeen = true;
        } else if (window.__tradeosLoginFilmSeen === true) {
          window.__tradeosLoginFilmFinished = true;
        }
      };
      new MutationObserver(noteIntroState).observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["inert"],
      });
      noteIntroState();
    });
    await page.goto(new URL("/login", parsedBaseUrl).toString(), { waitUntil: "networkidle", timeout: 60_000 });
    await page.waitForFunction(
      () => {
        const el = document.querySelector(".entry-content");
        if (!el || el.hasAttribute("inert")) return false;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
        return window.__tradeosLoginFilmFinished === true;
      },
      undefined,
      { timeout: 30_000 },
    );
    await page.locator('[name="email"]').fill(email);
    await page.locator('[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/(dashboard|finish-setup)(?:\?|$)/, { timeout: 60_000 });
  } catch {
    // Playwright locator errors can include fill arguments. Never publish a
    // login failure that could contain the fixture password.
    throw new Error(`${label} sign-in failed; verify the dedicated nonproduction identity.`);
  }
  if (new URL(page.url()).pathname !== "/dashboard") {
    throw new Error(`${label} identity did not reach dashboard; landed on ${new URL(page.url()).pathname}`);
  }
}

async function captureSurface(page, viewport, sequence, checkpointName, expectedTexts) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.waitForLoadState("networkidle");
  const bodyText = (await page.locator("body").innerText()).trim();
  for (const expectedText of expectedTexts) {
    const found = expectedText instanceof RegExp ? expectedText.test(bodyText) : bodyText.includes(expectedText);
    if (!found) {
      throw new Error(`${checkpointName} at ${viewport.name}px does not contain "${expectedText}"`);
    }
  }
  const truth = assessScreenshotTruth({
    pathname: new URL(page.url()).pathname,
    title: await page.title(),
    bodyText,
    checkpoint: checkpointName,
  });
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  const quality = assessResponsiveQuality({ viewport: viewport.name, ...dimensions });
  if (!truth.ok) throw new Error(`${checkpointName} screenshot truth failed: ${truth.problems.join("; ")}`);
  if (!quality.ok) throw new Error(`${checkpointName} responsive gate failed: ${quality.problems.join("; ")}`);
  const screenshotDir = path.join(outDir, viewport.name, "screenshots");
  await fs.mkdir(screenshotDir, { recursive: true });
  const file = screenshotFileName(viewport.name, sequence, checkpointName);
  // Full-page capture: the portal approval form and the contractor
  // acceptance card sit below the fold at 390/768, and the retained image
  // must itself contain the decision context the check claims.
  await page.screenshot({ path: path.join(screenshotDir, file), fullPage: true });
  report.screenshots.push({ viewport: viewport.name, checkpoint: checkpointName, file });
}

// Issue a customer portal magic link through the shipped staff path
// (POST /api/proxy/customer-portal/access-tokens, the same endpoint the
// customer page's "Create portal link" action calls) and redeem it in a
// fresh browser context exactly as the customer would: access link ->
// confirm page -> one-time redemption -> portal session cookie. The raw
// token lives only in this function's scope: it is never logged, never
// written to the report, and no screenshot is taken while it is in a URL.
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
    // Playwright navigation errors can embed the access URL. Never publish
    // a redemption failure that could contain the one-time token.
    throw new Error("customer portal access redemption failed; verify the staging portal issuance path.");
  }
  return { context, page };
}

const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-");
const customerName = `S054 Proposal Customer ${suffix}`;
const customerEmail = `s054-${suffix}@example.invalid`;
const projectName = `S054 Proposal Project ${suffix}`;
const scope = `S054 certification scope ${suffix}: remove glued-down linoleum and install the flooring material allowance.`;
const declineReason = `S054 decline reason ${suffix}: timing does not work this season.`;
// The canonical fixed-price estimate (capture-evidence.mjs): labor
// 850 x $1.25 + taxable material 850 x $4.75 = $5,100.00 subtotal;
// +10% overhead, 20% markup, 7% tax on the taxable share = $7,105.07.
const expectedTotalCents = 710507;
// Portal rendered text is whole-dollar: ProposalInvestment formats via
// formatCurrency (maximumFractionDigits: 0), so $7,105.07 renders "$7,105"
// (run 50719239151 failed asserting the cent-exact string in the portal UI).
// Cent-exactness stays API-asserted via expectedTotalCents above. The staff
// proposal page's Final metric uses formatInvoiceCurrency (two decimals),
// so contractor captures keep the cent-exact expectation.
const expectedTotalText = "$7,105";
// Complete-amount match: "$7,105,000" must not satisfy the portal check.
const expectedTotalPattern = /\$7,105(?![0-9,.])/;
const expectedStaffTotalText = "$7,105.07";
// A valid 1x1 PNG for staff-accept refusal probes: the controller parses
// the signature before the tenant/status boundary, so the probe body must
// be well-formed for the refusal to prove the boundary, not the parser.
const probeSignatureDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const denied = (status) => status === 403 || status === 404;
const deliveriesOf = (proposal, eventType) =>
  (proposal?.deliveries ?? []).filter((entry) => entry.eventType === eventType);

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
  await signIn(ownerPage, ownerEmail, ownerPassword, "smoke owner");

  const ownerSettings = await api(ownerContext, "GET", "/api/proxy/settings");
  check(
    "ownerIdentityVerified",
    ownerSettings.status === 200 &&
      ownerSettings.body?.currentRole === "owner" &&
      ownerSettings.body?.orgId === expectedOrgId &&
      uuidPattern.test(ownerSettings.body?.currentUserId ?? ""),
    `smoke owner settings assertion failed: HTTP ${ownerSettings.status}, role=${ownerSettings.body?.currentRole ?? "missing"}`,
  );
  const ownerUserId = ownerSettings.body.currentUserId;
  report.owner = { identity: masked(ownerEmail), role: ownerSettings.body.currentRole, userId: ownerUserId };

  // Customer + project + priced draft estimate through the shipped API
  // proxy contracts, mirroring the canonical fixed-price flow.
  const customer = await api(ownerContext, "POST", "/api/proxy/customers", {
    name: customerName,
    email: customerEmail,
  });
  if (customer.status !== 201 || !uuidPattern.test(customer.body?.id ?? "")) {
    throw new Error(`S054 customer creation failed: HTTP ${customer.status}`);
  }
  const customerId = customer.body.id;

  const project = await api(ownerContext, "POST", "/api/proxy/projects", {
    customerId,
    name: projectName,
    jobType: "S054 certification",
    siteAddress: "540 Proposal Evidence Way",
    simpleScope: scope,
  });
  if (project.status !== 201 || !uuidPattern.test(project.body?.id ?? "") || project.body?.customerId !== customerId) {
    throw new Error(`S054 project creation failed: HTTP ${project.status}`);
  }
  const projectId = project.body.id;

  const estimate = await api(ownerContext, "POST", "/api/proxy/estimates", { projectId });
  if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
    throw new Error(`S054 estimate creation failed: HTTP ${estimate.status}`);
  }
  const estimateId = estimate.body.id;
  report.records = { customerId, projectId, estimateId };

  for (const line of [
    {
      description: "Remove glued-down linoleum",
      quantity: 850,
      unitCost: 1.25,
      unitOfMeasure: "SF",
      section: "Demolition",
      costType: "labor",
    },
    {
      description: "Flooring material allowance",
      quantity: 850,
      unitCost: 4.75,
      unitOfMeasure: "SF",
      section: "Reconstruction / Finish",
      costType: "material",
      taxable: true,
    },
  ]) {
    const added = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/line-items`, line);
    if (added.status !== 201 || !uuidPattern.test(added.body?.id ?? "")) {
      throw new Error(`S054 estimate line "${line.description}" failed: HTTP ${added.status}`);
    }
  }
  const overheadTax = await api(ownerContext, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    overheadPct: 10,
    taxPct: 7,
  });
  if (overheadTax.status !== 200) {
    throw new Error(`S054 overhead/tax save failed: HTTP ${overheadTax.status}`);
  }
  const markup = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/pricing-mode`, {
    mode: "markup",
    markupPct: 20,
  });
  if (markup.status !== 200) {
    throw new Error(`S054 markup save failed: HTTP ${markup.status}`);
  }

  const draftEstimate = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  if (
    draftEstimate.status !== 200 ||
    draftEstimate.body?.status !== "draft" ||
    cents(draftEstimate.body?.totalPrice) !== expectedTotalCents
  ) {
    throw new Error(
      `S054 priced draft assertion failed: HTTP ${draftEstimate.status}, status=${draftEstimate.body?.status ?? "missing"}, totalCents=${cents(draftEstimate.body?.totalPrice)}`,
    );
  }

  // A proposal cannot be created from a draft estimate, and the estimate
  // cannot finalize before the Review readiness checklist is attested.
  const draftProposal = await api(ownerContext, "POST", "/api/proxy/proposals", {
    estimateId,
    scopeOfWork: scope,
  });
  check(
    "proposalFromDraftEstimateRefused409",
    draftProposal.status === 409,
    `proposal from draft estimate returned HTTP ${draftProposal.status}, expected 409`,
  );

  const earlyFinalize = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/finalize`, {});
  const stillDraft = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "finalizeWithoutChecklistRefused409",
    earlyFinalize.status === 409 && stillDraft.body?.status === "draft",
    `finalize without checklist returned HTTP ${earlyFinalize.status}, expected 409 with status draft`,
  );

  const checklist = await api(ownerContext, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    exclusionsReviewed: true,
    priceSourcesReviewed: true,
  });
  if (checklist.status !== 200) {
    throw new Error(`S054 readiness checklist save failed: HTTP ${checklist.status}`);
  }
  const finalized = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/finalize`, {});
  const finalizedEstimate = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "estimateFinalizedCentExact",
    finalized.status === 200 &&
      finalizedEstimate.status === 200 &&
      finalizedEstimate.body?.status === "ready" &&
      cents(finalizedEstimate.body?.subtotalCost) === 510000 &&
      cents(finalizedEstimate.body?.preTaxTotalPrice) === 673200 &&
      cents(finalizedEstimate.body?.taxAmount) === 37307 &&
      cents(finalizedEstimate.body?.totalPrice) === expectedTotalCents &&
      typeof finalizedEstimate.body?.exclusionsReviewedAt === "string" &&
      typeof finalizedEstimate.body?.priceSourcesReviewedAt === "string",
    `estimate finalization assertion failed: finalize HTTP ${finalized.status}, status=${finalizedEstimate.body?.status ?? "missing"}, totalCents=${cents(finalizedEstimate.body?.totalPrice)}`,
  );
  report.amountsCents = {
    subtotalCost: cents(finalizedEstimate.body.subtotalCost),
    preTaxTotalPrice: cents(finalizedEstimate.body.preTaxTotalPrice),
    taxAmount: cents(finalizedEstimate.body.taxAmount),
    totalPrice: cents(finalizedEstimate.body.totalPrice),
  };

  // Two proposals from the same finalized estimate: one for the accept
  // path, one for the decline path. Neither carries an explicit price, so
  // the stored final price is the estimate transfer itself.
  async function createProposal(label) {
    const created = await api(ownerContext, "POST", "/api/proxy/proposals", {
      estimateId,
      scopeOfWork: scope,
    });
    if (created.status !== 201 || !uuidPattern.test(created.body?.id ?? "")) {
      throw new Error(`S054 ${label} proposal creation failed: HTTP ${created.status}`);
    }
    return created.body;
  }
  const acceptProposal = await createProposal("accept-path");
  const declineProposal = await createProposal("decline-path");
  const acceptProposalId = acceptProposal.id;
  const declineProposalId = declineProposal.id;
  report.records.acceptProposalId = acceptProposalId;
  report.records.declineProposalId = declineProposalId;

  const transferOk = (proposal) =>
    proposal.estimateId === estimateId &&
    proposal.projectId === projectId &&
    proposal.status === "draft" &&
    proposal.scopeOfWork === scope &&
    proposal.priceLow === null &&
    proposal.priceHigh === null &&
    cents(proposal.finalPrice) === expectedTotalCents &&
    cents(proposal.finalPrice) === cents(finalizedEstimate.body.totalPrice);
  check(
    "proposalValueScopeTransferCentExact",
    acceptProposalId !== declineProposalId && transferOk(acceptProposal) && transferOk(declineProposal),
    "proposal value/scope did not transfer cent-exact from the finalized estimate",
  );

  // Staff send: delivery state, recipient, staff attribution, and the
  // frozen verified snapshot the customer will read.
  async function sendProposal(proposalId, label) {
    const sent = await api(ownerContext, "POST", `/api/proxy/proposals/${proposalId}/send`, {});
    if (sent.status !== 200) {
      throw new Error(`S054 ${label} proposal send failed: HTTP ${sent.status}`);
    }
    return sent.body;
  }
  const sentAccept = await sendProposal(acceptProposalId, "accept-path");
  const sentDecline = await sendProposal(declineProposalId, "decline-path");

  const deliveryOk = (proposal) => {
    const sentEvents = deliveriesOf(proposal, "proposal.sent");
    const snapshot = sentEvents[0]?.metadata?.verifiedSnapshot;
    const snapshotLines = new Map((snapshot?.lines ?? []).map((line) => [line.description, line]));
    return (
      proposal.status === "sent" &&
      typeof proposal.sentAt === "string" &&
      cents(proposal.finalPrice) === expectedTotalCents &&
      sentEvents.length === 1 &&
      sentEvents[0].actorUserId === ownerUserId &&
      sentEvents[0].recipientEmail === customerEmail &&
      sentEvents[0].metadata?.previousStatus === "draft" &&
      sentEvents[0].metadata?.newStatus === "sent" &&
      snapshot?.estimateId === estimateId &&
      cents(snapshot?.total) === expectedTotalCents &&
      cents(snapshot?.finalPrice) === expectedTotalCents &&
      cents(snapshotLines.get("Remove glued-down linoleum")?.lineCost) === 106250 &&
      cents(snapshotLines.get("Flooring material allowance")?.lineCost) === 403750 &&
      cents(proposal.sendSnapshot?.total) === expectedTotalCents
    );
  };
  check(
    "proposalSendDeliveryState",
    deliveryOk(sentAccept) && deliveryOk(sentDecline),
    "proposal send delivery state or frozen verified snapshot assertion failed",
  );

  const repeatedSend = await api(ownerContext, "POST", `/api/proxy/proposals/${acceptProposalId}/send`, {});
  const afterRepeatedSend = await api(ownerContext, "GET", `/api/proxy/proposals/${acceptProposalId}`);
  check(
    "repeatedSendRefused409",
    repeatedSend.status === 409 &&
      afterRepeatedSend.body?.status === "sent" &&
      deliveriesOf(afterRepeatedSend.body, "proposal.sent").length === 1,
    `repeated send returned HTTP ${repeatedSend.status}, expected 409 with one sent delivery`,
  );

  // Customer portal: issue + redeem a magic link, then review the same
  // amounts and scope the contractor sent, at every retained width.
  const portal = await openPortalSession(browser, ownerContext, customerId, contexts);
  const portalProjects = await api(portal.context, "GET", "/api/customer-portal/projects");
  check(
    "portalAccessIssuedAndRedeemed",
    portalProjects.status === 200 &&
      (Array.isArray(portalProjects.body) ? portalProjects.body : []).some((entry) => entry.id === projectId),
    `portal session project assertion failed: HTTP ${portalProjects.status}`,
  );

  const portalProposal = await api(portal.context, "GET", `/api/customer-portal/proposals/${acceptProposalId}`);
  check(
    "portalProposalApiSameAmountsScope",
    portalProposal.status === 200 &&
      portalProposal.body?.id === acceptProposalId &&
      portalProposal.body?.status === "sent" &&
      portalProposal.body?.scopeOfWork === scope &&
      cents(portalProposal.body?.finalPrice) === expectedTotalCents &&
      cents(portalProposal.body?.sendSnapshot?.total) === expectedTotalCents,
    `portal proposal API assertion failed: HTTP ${portalProposal.status}, status=${portalProposal.body?.status ?? "missing"}`,
  );

  const reviewTexts = ["Proposal review", projectName, scope, expectedTotalPattern, "Accept proposal", "Decline proposal"];
  for (const viewport of evidenceViewports) {
    await portal.page.goto(new URL(`/customer-portal/proposals/${acceptProposalId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface(portal.page, viewport, "09e", "s054-portal-review", reviewTexts);
    checks[`portalReviewSameAmountsScope${viewport.name}`] = true;
  }

  // A second portal session loads the same proposal before the decision,
  // so its decline form carries the pre-accept revision: the concurrent
  // terminal action that must fail closed after the accept lands.
  const racingPortal = await openPortalSession(browser, ownerContext, customerId, contexts);
  await racingPortal.page.goto(
    new URL(`/customer-portal/proposals/${acceptProposalId}`, parsedBaseUrl).toString(),
    { waitUntil: "networkidle", timeout: 60_000 },
  );
  await racingPortal.page.getByRole("button", { name: "Decline proposal", exact: true }).waitFor({
    state: "visible",
    timeout: 60_000,
  });

  // Accept path through the shipped portal UI at 390px: review
  // confirmation, printed name, and a drawn signature are all required
  // before the submit enables.
  const viewport390 = evidenceViewports.find((viewport) => viewport.name === "390");
  const viewport768 = evidenceViewports.find((viewport) => viewport.name === "768");
  const viewport1440 = evidenceViewports.find((viewport) => viewport.name === "1440");
  await portal.page.setViewportSize({ width: viewport390.width, height: viewport390.height });
  await portal.page.goto(new URL(`/customer-portal/proposals/${acceptProposalId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await portal.page.getByRole("checkbox", { name: "I have reviewed the scope, allowances, and terms." }).click();
  await portal.page.getByLabel("Full name", { exact: true }).fill(customerName);
  const canvas = portal.page.locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  const pad = await canvas.boundingBox();
  if (!pad) throw new Error("portal signature pad is not available at 390px");
  await portal.page.mouse.move(pad.x + pad.width * 0.2, pad.y + pad.height * 0.6);
  await portal.page.mouse.down();
  try {
    await portal.page.mouse.move(pad.x + pad.width * 0.4, pad.y + pad.height * 0.3, { steps: 4 });
    await portal.page.mouse.move(pad.x + pad.width * 0.6, pad.y + pad.height * 0.55, { steps: 4 });
  } finally {
    await portal.page.mouse.up();
  }
  const acceptButton = portal.page.getByRole("button", { name: "Accept proposal", exact: true });
  await portal.page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll("button")).some(
        (button) => button.textContent?.trim() === "Accept proposal" && !button.disabled,
      ),
    undefined,
    { timeout: 30_000 },
  );
  await acceptButton.click();
  await portal.page.waitForFunction(
    (name) => document.body.innerText.includes(`Accepted by ${name}`),
    customerName,
    { timeout: 60_000 },
  );
  await portal.page.waitForLoadState("networkidle");
  check("customerAcceptSucceeds", true, "portal accept did not render the recorded acceptance");

  for (const viewport of [viewport390, viewport768]) {
    await portal.page.goto(new URL(`/customer-portal/proposals/${acceptProposalId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface(portal.page, viewport, "09f", "s054-portal-accepted", [
      "Proposal review",
      scope,
      expectedTotalPattern,
      `Accepted by ${customerName}`,
    ]);
  }

  const acceptedRead = await api(ownerContext, "GET", `/api/proxy/proposals/${acceptProposalId}`);
  check(
    "acceptedStatePersisted",
    acceptedRead.status === 200 &&
      acceptedRead.body?.status === "accepted" &&
      acceptedRead.body?.signerName === customerName &&
      acceptedRead.body?.signerEmail === customerEmail &&
      typeof acceptedRead.body?.signedAt === "string" &&
      typeof acceptedRead.body?.respondedAt === "string" &&
      typeof acceptedRead.body?.signatureDataUrl === "string" &&
      acceptedRead.body.signatureDataUrl.startsWith("data:image/") &&
      cents(acceptedRead.body?.finalPrice) === expectedTotalCents,
    `accepted proposal assertion failed: HTTP ${acceptedRead.status}, status=${acceptedRead.body?.status ?? "missing"}`,
  );

  // The racing session now submits its stale decline: the server refuses
  // it visibly and the accepted state stands with no declined delivery.
  await racingPortal.page.getByLabel("Decline reason (optional)", { exact: true }).fill(declineReason);
  await racingPortal.page.getByRole("button", { name: "Decline proposal", exact: true }).click();
  await racingPortal.page.waitForFunction(
    () => /cannot be declined from status accepted|changed before it could be declined/i.test(document.body.innerText),
    undefined,
    { timeout: 60_000 },
  );
  const afterRacingDecline = await api(ownerContext, "GET", `/api/proxy/proposals/${acceptProposalId}`);
  check(
    "concurrentDeclineAfterAcceptRefused",
    afterRacingDecline.body?.status === "accepted" &&
      deliveriesOf(afterRacingDecline.body, "proposal.declined").length === 0 &&
      deliveriesOf(afterRacingDecline.body, "proposal.accepted").length === 1,
    "stale portal decline after accept was not refused fail-closed",
  );

  // Staff second terminal actions on the accepted proposal refuse 409.
  const staffRejectAccepted = await api(ownerContext, "POST", `/api/proxy/proposals/${acceptProposalId}/reject`, {});
  const staffAcceptAccepted = await api(ownerContext, "POST", `/api/proxy/proposals/${acceptProposalId}/accept`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const afterStaffTerminal = await api(ownerContext, "GET", `/api/proxy/proposals/${acceptProposalId}`);
  check(
    "secondTerminalAfterAcceptRefused409",
    staffRejectAccepted.status === 409 &&
      staffAcceptAccepted.status === 409 &&
      afterStaffTerminal.body?.status === "accepted" &&
      afterStaffTerminal.body?.respondedAt === acceptedRead.body.respondedAt,
    `staff terminal actions after accept returned reject HTTP ${staffRejectAccepted.status}, accept HTTP ${staffAcceptAccepted.status}, expected 409/409`,
  );

  // Decline path through the shipped portal UI at 768px, with a reason.
  await portal.page.setViewportSize({ width: viewport768.width, height: viewport768.height });
  await portal.page.goto(new URL(`/customer-portal/proposals/${declineProposalId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const declineReviewText = (await portal.page.locator("body").innerText()).trim();
  if (!declineReviewText.includes(scope) || !expectedTotalPattern.test(declineReviewText)) {
    throw new Error("decline-path portal review does not show the same scope and amount");
  }
  await portal.page.getByLabel("Decline reason (optional)", { exact: true }).fill(declineReason);
  await portal.page.getByRole("button", { name: "Decline proposal", exact: true }).click();
  await portal.page.waitForFunction(
    (reason) => document.body.innerText.includes("Declined") && document.body.innerText.includes(reason),
    declineReason,
    { timeout: 60_000 },
  );
  await portal.page.waitForLoadState("networkidle");
  check("customerDeclineSucceeds", true, "portal decline did not render the recorded decline");

  for (const viewport of [viewport768, viewport390]) {
    await portal.page.goto(new URL(`/customer-portal/proposals/${declineProposalId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface(portal.page, viewport, "09h", "s054-portal-declined", [
      "Proposal review",
      scope,
      expectedTotalPattern,
      declineReason,
    ]);
    const declinedText = (await portal.page.locator("body").innerText()).trim();
    if (declinedText.includes("Accept proposal")) {
      throw new Error(`declined proposal still offers acceptance at ${viewport.name}px`);
    }
  }

  const declinedRead = await api(ownerContext, "GET", `/api/proxy/proposals/${declineProposalId}`);
  check(
    "declinedStatePersisted",
    declinedRead.status === 200 &&
      declinedRead.body?.status === "declined" &&
      declinedRead.body?.declinedReason === declineReason &&
      typeof declinedRead.body?.respondedAt === "string" &&
      cents(declinedRead.body?.finalPrice) === expectedTotalCents,
    `declined proposal assertion failed: HTTP ${declinedRead.status}, status=${declinedRead.body?.status ?? "missing"}`,
  );

  const staffAcceptDeclined = await api(ownerContext, "POST", `/api/proxy/proposals/${declineProposalId}/accept`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const staffRejectDeclined = await api(ownerContext, "POST", `/api/proxy/proposals/${declineProposalId}/reject`, {});
  const afterDeclineTerminal = await api(ownerContext, "GET", `/api/proxy/proposals/${declineProposalId}`);
  check(
    "secondTerminalAfterDeclineRefused409",
    staffAcceptDeclined.status === 409 &&
      staffRejectDeclined.status === 409 &&
      afterDeclineTerminal.body?.status === "declined" &&
      afterDeclineTerminal.body?.respondedAt === declinedRead.body.respondedAt,
    `staff terminal actions after decline returned accept HTTP ${staffAcceptDeclined.status}, reject HTTP ${staffRejectDeclined.status}, expected 409/409`,
  );

  // Audit attribution: exactly one customer-attributed terminal delivery
  // per proposal (portal actor type, customer id, portal session id, no
  // staff actor), alongside the staff-attributed sent delivery.
  const acceptedEvents = deliveriesOf(afterStaffTerminal.body, "proposal.accepted");
  const declinedEvents = deliveriesOf(afterDeclineTerminal.body, "proposal.declined");
  const customerEventOk = (event, newStatus) =>
    event?.actorUserId === null &&
    event?.deliveryChannel === "portal" &&
    event?.metadata?.actorType === "customer_portal" &&
    event?.metadata?.customerId === customerId &&
    uuidPattern.test(event?.metadata?.portalSessionId ?? "") &&
    event?.metadata?.newStatus === newStatus;
  check(
    "auditAttributionCustomerAndStaff",
    acceptedEvents.length === 1 &&
      customerEventOk(acceptedEvents[0], "accepted") &&
      acceptedEvents[0].metadata?.signerName === customerName &&
      declinedEvents.length === 1 &&
      customerEventOk(declinedEvents[0], "declined") &&
      declinedEvents[0].metadata?.declinedReason === declineReason &&
      deliveriesOf(afterStaffTerminal.body, "proposal.sent")[0]?.actorUserId === ownerUserId &&
      deliveriesOf(afterDeclineTerminal.body, "proposal.sent")[0]?.actorUserId === ownerUserId,
    "audit deliveries did not attribute customer and staff actions distinctly",
  );

  // Contractor view refreshes to each customer decision.
  for (const viewport of [viewport1440, viewport390]) {
    await ownerPage.goto(
      new URL(`/projects/${projectId}/proposals/${acceptProposalId}`, parsedBaseUrl).toString(),
      { waitUntil: "networkidle", timeout: 60_000 },
    );
    await captureSurface(ownerPage, viewport, "09g", "s054-contractor-accepted", [
      "Proposal Review",
      "Accepted",
      customerName,
      expectedStaffTotalText,
      "Create the contract and hand off to a field job",
    ]);
  }
  checks.contractorViewRefreshesToAcceptance = true;

  for (const viewport of [viewport1440, viewport390]) {
    await ownerPage.goto(
      new URL(`/projects/${projectId}/proposals/${declineProposalId}`, parsedBaseUrl).toString(),
      { waitUntil: "networkidle", timeout: 60_000 },
    );
    await captureSurface(ownerPage, viewport, "09i", "s054-contractor-declined", [
      "Proposal Review",
      "Declined",
      expectedStaffTotalText,
      "Revise and resend a stronger draft",
    ]);
  }
  checks.contractorViewRefreshesToDecline = true;

  // Cross-tenant: the foreign proposal and estimate fixtures are invisible
  // and non-actionable for the smoke owner. The proposal fixture's
  // existence in a distinct tenant is proven by the tenant-isolation
  // positive control; the estimate fixture is proven here, adjacent to
  // its own denial probes, because a deleted or wrong estimate UUID
  // would otherwise deny exactly like a real cross-tenant estimate.
  const foreignContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(foreignContext);
  const foreignPage = await foreignContext.newPage();
  await signIn(foreignPage, foreignOwnerEmail, foreignOwnerPassword, "foreign owner");
  // Positive control: verifies the foreign owner/admin session belongs to
  // the expected distinct tenant, reads the exact estimate fixture with
  // that session, denies the smoke owner's read, then re-reads the
  // fixture so a disappearing estimate cannot pass as isolation proof.
  const foreignEstimateProof = await verifyForeignEstimateIsolation({
    baseUrl: parsedBaseUrl.origin,
    estimateId: foreignEstimateId,
    expectedOwnerOrgId: foreignOwnerOrgId,
    smokeRequest: ownerContext.request,
    ownerRequest: foreignContext.request,
  });
  report.foreignEstimateFixture = foreignEstimateProof;
  check(
    "foreignEstimateFixtureVerified",
    foreignEstimateProof.passed === true &&
      foreignEstimateProof.fixtureVerified === true &&
      foreignEstimateProof.estimateId === foreignEstimateId &&
      foreignEstimateProof.ownerOrgId.toLowerCase() === foreignOwnerOrgId.toLowerCase() &&
      foreignEstimateProof.smokeOrgId.toLowerCase() === expectedOrgId.toLowerCase() &&
      denied(foreignEstimateProof.apiStatus),
    "foreign estimate fixture existence and distinct tenant ownership were not proven",
  );
  const foreignRead = await api(ownerContext, "GET", `/api/proxy/proposals/${foreignProposalId}`);
  const foreignSend = await api(ownerContext, "POST", `/api/proxy/proposals/${foreignProposalId}/send`, {});
  const foreignReject = await api(ownerContext, "POST", `/api/proxy/proposals/${foreignProposalId}/reject`, {});
  const foreignProposalCreate = await api(ownerContext, "POST", "/api/proxy/proposals", {
    estimateId: foreignEstimateId,
    scopeOfWork: scope,
  });
  // Re-verify the fixture immediately after the proposal-create denial so
  // that denial is bracketed by foreign-owner reads as well.
  const foreignEstimateAfter = await api(foreignContext, "GET", `/api/proxy/estimates/${foreignEstimateId}`);
  check(
    "foreignProposalInvisibleNonActionable",
    denied(foreignRead.status) &&
      denied(foreignSend.status) &&
      denied(foreignReject.status) &&
      denied(foreignEstimateProof.apiStatus) &&
      denied(foreignProposalCreate.status) &&
      foreignEstimateAfter.status === 200 &&
      foreignEstimateAfter.body?.id?.toLowerCase() === foreignEstimateId.toLowerCase(),
    `foreign fixtures were reachable: proposal read HTTP ${foreignRead.status}, send HTTP ${foreignSend.status}, reject HTTP ${foreignReject.status}, estimate read HTTP ${foreignEstimateProof.apiStatus}, proposal create HTTP ${foreignProposalCreate.status}, foreign estimate re-read HTTP ${foreignEstimateAfter.status}`,
  );

  // The portal customer session is scoped to its own customer record: the
  // foreign proposal is denied at the portal API and renders no amounts.
  const portalForeign = await api(portal.context, "GET", `/api/customer-portal/proposals/${foreignProposalId}`);
  await portal.page.goto(new URL(`/customer-portal/proposals/${foreignProposalId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const portalForeignText = (await portal.page.locator("body").innerText()).trim();
  check(
    "portalForeignProposalDenied",
    denied(portalForeign.status) &&
      portalForeignText.includes("Portal access required") &&
      !portalForeignText.includes(expectedTotalText),
    `portal foreign proposal was reachable: API HTTP ${portalForeign.status}`,
  );

  // Bounded scope: acceptance created no contract, invoice, or payment
  // downstream record on the synthetic project.
  const projectRead = await api(ownerContext, "GET", `/api/proxy/projects/${projectId}`);
  check(
    "noDownstreamInvoiceContractCreated",
    projectRead.status === 200 &&
      Array.isArray(projectRead.body?.invoices) &&
      projectRead.body.invoices.length === 0 &&
      (!Array.isArray(projectRead.body?.contracts) || projectRead.body.contracts.length === 0),
    `downstream records appeared on the S054 project: invoices=${projectRead.body?.invoices?.length ?? "missing"}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S054 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s054-proposal-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s054-proposal-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S054 proposal evidence PASS — estimate finalization, cent-exact proposal transfer, delivery, portal review/accept/decline, terminal-action refusal, audit attribution, contractor refresh, and cross-tenant denial verified");
