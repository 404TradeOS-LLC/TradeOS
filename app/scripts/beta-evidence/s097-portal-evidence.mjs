import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S097 — retained end-to-end customer portal beta evidence in ONE
// isolated run on the synthetic TEST Org (staging only): staff
// issuance of a portal access link (exact contract, 7-day expiry),
// browser redemption exactly as the customer would, session scope,
// portal proposal review + accept decision (and decline on a second
// proposal), contract creation + portal signature, invoice issue +
// portal view/payment handoff (viewed marking, balance truth, PDF,
// rendered page at 1440/390; no self-pay exists until S103), replay
// of the redeemed link denied, revoke-before-redemption denied,
// revoke-after-redemption killing the live session, technician and
// unauthenticated denial, and cross-tenant denial against a
// run-seeded foreign proposal/contract/invoice proven by positive
// control in its own tenant.
//
// Honesty boundary: legs no HTTP caller can observe in one run —
// S074 outbox delivery dispatch, 7-day access-token expiry passage,
// 12-hour session expiry passage — are recorded verbatim as gap
// records (lib/s097-portal.mjs), never asserted around. The raw
// access token lives only in this process's memory: never logged,
// never reported, never screenshotted (the access page is never
// captured; captures start on clean portal URLs). Every record is
// synthetic (example.invalid); no real customer, invoice, payment,
// or signature. No storage state is persisted.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import { assertApprovedRcUrl, deriveEnvironmentFromUrl } from "./lib/rc-target.mjs";
import {
  assessGapRecords,
  assessIssuance,
  assessPortalAmounts,
  assessSession,
  boundaryDenied,
  cents,
  gapRecord,
} from "./lib/s097-portal.mjs";
import {
  bodyText,
  captureSurface,
  createApi,
  masked,
  resolveTechnician,
  signIn,
  uuidPattern,
} from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
const technicianEmail = process.env.BETA_S056_TECHNICIAN_EMAIL;
const technicianPassword = process.env.BETA_S056_TECHNICIAN_PASSWORD;
const foreignOwnerEmail = process.env.BETA_FOREIGN_OWNER_EMAIL;
const foreignOwnerPassword = process.env.BETA_FOREIGN_OWNER_PASSWORD;
const foreignOwnerOrgId = process.env.BETA_FOREIGN_OWNER_ORG_ID;
const expectedOrg = process.env.BETA_SMOKE_ORG_LABEL;
const expectedOrgId = process.env.BETA_SMOKE_ORG_ID;
const runId = process.env.BETA_RUN_ID;
const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fail(message) {
  console.error(`::error::[s097-portal-evidence] ${message}`);
  process.exit(1);
}

for (const [name, value] of Object.entries({
  BETA_RC_BASE_URL_RESOLVED: baseUrlInput,
  BETA_SMOKE_EMAIL: ownerEmail,
  BETA_SMOKE_PASSWORD: ownerPassword,
  BETA_S056_TECHNICIAN_EMAIL: technicianEmail,
  BETA_S056_TECHNICIAN_PASSWORD: technicianPassword,
  BETA_FOREIGN_OWNER_EMAIL: foreignOwnerEmail,
  BETA_FOREIGN_OWNER_PASSWORD: foreignOwnerPassword,
  BETA_FOREIGN_OWNER_ORG_ID: foreignOwnerOrgId,
  BETA_SMOKE_ORG_LABEL: expectedOrg,
  BETA_SMOKE_ORG_ID: expectedOrgId,
  BETA_RUN_ID: runId,
})) {
  if (!value) fail(`${name} is required for S097 customer portal evidence.`);
}
if (!uuidPattern.test(expectedOrgId)) {
  fail("BETA_SMOKE_ORG_ID must pin the synthetic TEST Org UUID before S097 capture.");
}
if (!uuidPattern.test(foreignOwnerOrgId) || foreignOwnerOrgId.toLowerCase() === expectedOrgId.toLowerCase()) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must identify a distinct foreign fixture tenant before S097 capture.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S097 customer portal evidence.");

let parsedBaseUrl;
try {
  parsedBaseUrl = assertApprovedRcUrl(baseUrlInput);
} catch (error) {
  fail(error.message);
}
if (deriveEnvironmentFromUrl(parsedBaseUrl.origin) !== "staging") {
  fail("S097 customer portal evidence is staging-only: it issues portal links and records a synthetic signature, and must never run against a preview or production target.");
}

await fs.mkdir(outDir, { recursive: true });

const checks = {
  stagingTargetVerified: false,
  ownerIdentityVerified: false,
  technicianIdentityVerified: false,
  foreignOwnerIdentityVerified: false,
  estimateFinalizedCentExact: false,
  proposalsSentCentExact: false,
  portalIssuanceContract: false,
  portalRedemptionAndSessionScope: false,
  portalProposalReviewSameAmounts: false,
  portalProposalAcceptDecision: false,
  portalProposalDeclineDecision: false,
  contractCreatedCentExact: false,
  portalContractSignature: false,
  signReplayRefused409: false,
  invoiceIssuedCentExact: false,
  portalInvoiceViewPaymentHandoff: false,
  portalInvoicePage1440: false,
  portalInvoicePage390: false,
  replayRedemptionDenied: false,
  revokeBeforeRedemptionDenied: false,
  technicianPortalWriteForbidden403: false,
  unauthenticatedDenied401: false,
  foreignPortalRecordsDenied: false,
  revokeAfterRedemptionKillsSession: false,
  observabilityGapsRecorded: false,
};

const legs = {
  deliveryDispatch: false,
  accessTokenExpiry: false,
  sessionExpiry: false,
};
const gaps = [
  gapRecord("delivery-dispatch-not-api-observable"),
  gapRecord("access-token-expiry-not-waitable"),
  gapRecord("session-expiry-not-waitable"),
];

const report = {
  generatedAt: new Date().toISOString(),
  runId,
  baseUrl: parsedBaseUrl.origin,
  expectedOrganization: expectedOrg,
  expectedOrganizationId: expectedOrgId,
  owner: null,
  technician: null,
  records: {},
  amountsCents: {},
  issuance: null,
  denialProbes: [],
  legs,
  gaps,
  screenshots: [],
  checks,
  result: "FAIL",
};

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

const api = createApi(parsedBaseUrl);
const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-").toLowerCase();
const customerName = `S097 Portal Customer ${suffix}`;
const customerEmail = `s097-${suffix}@example.invalid`;
const projectName = `S097 Portal Project ${suffix}`;
const scope = `S097 certification scope ${suffix}: remove glued-down linoleum and install the flooring material allowance.`;
const termsText = `S097 certification terms ${suffix}: work proceeds as scoped; changes are documented and priced via a separate change order.`;
// Canonical fixed-price estimate (S054/S055/S058): 710507c total.
const expectedTotalCents = 710507;
const expectedTotalText = "$7,105.07";
const probeSignatureDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const futureDueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
const eventsOf = (record, eventType) =>
  (record?.events ?? []).filter((entry) => entry.eventType === eventType);

// Seed customer -> project -> canonical priced estimate -> finalized,
// in whichever tenant the context belongs to (mirrors S055).
async function seedFinalizedEstimate(context, label, names) {
  const customer = await api(context, "POST", "/api/proxy/customers", {
    name: names.customerName,
    email: names.customerEmail,
  });
  if (customer.status !== 201 || !uuidPattern.test(customer.body?.id ?? "")) {
    throw new Error(`S097 ${label} customer creation failed: HTTP ${customer.status}`);
  }
  const project = await api(context, "POST", "/api/proxy/projects", {
    customerId: customer.body.id,
    name: names.projectName,
    jobType: "S097 certification",
    siteAddress: names.siteAddress,
    simpleScope: scope,
  });
  if (project.status !== 201 || !uuidPattern.test(project.body?.id ?? "") || project.body?.customerId !== customer.body.id) {
    throw new Error(`S097 ${label} project creation failed: HTTP ${project.status}`);
  }
  const estimate = await api(context, "POST", "/api/proxy/estimates", { projectId: project.body.id });
  if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
    throw new Error(`S097 ${label} estimate creation failed: HTTP ${estimate.status}`);
  }
  const estimateId = estimate.body.id;
  for (const line of [
    { description: "Remove glued-down linoleum", quantity: 850, unitCost: 1.25, unitOfMeasure: "SF", section: "Demolition", costType: "labor" },
    { description: "Flooring material allowance", quantity: 850, unitCost: 4.75, unitOfMeasure: "SF", section: "Reconstruction / Finish", costType: "material", taxable: true },
  ]) {
    const added = await api(context, "POST", `/api/proxy/estimates/${estimateId}/line-items`, line);
    if (added.status !== 201 || !uuidPattern.test(added.body?.id ?? "")) {
      throw new Error(`S097 ${label} estimate line "${line.description}" failed: HTTP ${added.status}`);
    }
  }
  for (const [method, route, data, what] of [
    ["PATCH", `/api/proxy/estimates/${estimateId}`, { overheadPct: 10, taxPct: 7 }, "overhead/tax"],
    ["POST", `/api/proxy/estimates/${estimateId}/pricing-mode`, { mode: "markup", markupPct: 20 }, "markup"],
    ["PATCH", `/api/proxy/estimates/${estimateId}`, { exclusionsReviewed: true, priceSourcesReviewed: true }, "readiness checklist"],
    ["POST", `/api/proxy/estimates/${estimateId}/finalize`, {}, "finalize"],
  ]) {
    const result = await api(context, method, route, data);
    if (result.status !== 200) throw new Error(`S097 ${label} estimate ${what} failed: HTTP ${result.status}`);
  }
  const finalized = await api(context, "GET", `/api/proxy/estimates/${estimateId}`);
  if (finalized.status !== 200 || finalized.body?.status !== "ready" || cents(finalized.body?.totalPrice) !== expectedTotalCents) {
    throw new Error(
      `S097 ${label} estimate finalization failed: status=${finalized.body?.status ?? "missing"}, totalCents=${cents(finalized.body?.totalPrice)}`,
    );
  }
  return { customerId: customer.body.id, projectId: project.body.id, estimateId, finalizedEstimate: finalized.body };
}

async function createSentProposal(context, estimateId, label) {
  const created = await api(context, "POST", "/api/proxy/proposals", { estimateId, scopeOfWork: scope });
  if (created.status !== 201 || !uuidPattern.test(created.body?.id ?? "")) {
    throw new Error(`S097 ${label} proposal creation failed: HTTP ${created.status}`);
  }
  const sent = await api(context, "POST", `/api/proxy/proposals/${created.body.id}/send`, {});
  if (sent.status !== 200 || sent.body?.status !== "sent" || cents(sent.body?.finalPrice) !== expectedTotalCents) {
    throw new Error(`S097 ${label} proposal send failed: HTTP ${sent.status}, status=${sent.body?.status ?? "missing"}`);
  }
  return created.body.id;
}

// Issue a portal link through the shipped staff path. The raw token is
// returned to the caller for in-memory redemption only; it must never
// reach the report, a log line, or a screenshot.
async function issuePortalLink(ownerContext, customerId) {
  const issuedAtMs = Date.now();
  const issued = await api(ownerContext, "POST", "/api/proxy/customer-portal/access-tokens", { customerId });
  const problems = assessIssuance(issued.body, { customerId, nowMs: issuedAtMs });
  if (issued.status !== 201 || problems.length > 0) {
    throw new Error(`S097 portal issuance failed: HTTP ${issued.status}, problems=${problems.join("; ")}`);
  }
  return { tokenId: issued.body.id, rawToken: issued.body.token, expiresAt: issued.body.expiresAt };
}

// Redeem a raw link in a fresh browser context exactly as the customer
// would. Returns the landed pathname so denial legs can assert the
// access-error landing without capturing the token-bearing URL.
async function redeemPortalLink(browser, rawToken, contexts) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  contexts.push(context);
  const page = await context.newPage();
  let landedPath = null;
  try {
    await page.goto(
      new URL(`/customer-portal/access?token=${encodeURIComponent(rawToken)}`, parsedBaseUrl).toString(),
      { waitUntil: "networkidle", timeout: 60_000 },
    );
    await page.getByRole("button", { name: "Continue to customer portal", exact: true }).click();
    await page.waitForURL(
      (url) => url.origin === parsedBaseUrl.origin &&
        (url.pathname === "/customer-portal" || url.pathname === "/customer-portal/access-error"),
      { timeout: 60_000 },
    );
    await page.waitForLoadState("networkidle");
    landedPath = new URL(page.url()).pathname;
  } catch {
    throw new Error("customer portal access redemption did not reach a clean portal landing; verify the staging portal issuance path.");
  }
  return { context, page, landedPath };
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
  check(
    "stagingTargetVerified",
    deriveEnvironmentFromUrl(parsedBaseUrl.origin) === "staging",
    "resolved RC target is not the canonical staging web alias",
  );

  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(ownerContext);
  const ownerPage = await ownerContext.newPage();
  await signIn(ownerPage, parsedBaseUrl, ownerEmail, ownerPassword, "smoke owner");
  const ownerSettings = await api(ownerContext, "GET", "/api/proxy/settings");
  check(
    "ownerIdentityVerified",
    ownerSettings.status === 200 &&
      ownerSettings.body?.currentRole === "owner" &&
      ownerSettings.body?.orgId === expectedOrgId &&
      uuidPattern.test(ownerSettings.body?.currentUserId ?? ""),
    `smoke owner settings assertion failed: HTTP ${ownerSettings.status}, role=${ownerSettings.body?.currentRole ?? "missing"}`,
  );
  report.owner = { identity: masked(ownerEmail), role: ownerSettings.body.currentRole, userId: ownerSettings.body.currentUserId };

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

  const seeded = await seedFinalizedEstimate(ownerContext, "smoke", {
    customerName, customerEmail, projectName, siteAddress: "970 Portal Evidence Way",
  });
  const { customerId, projectId, estimateId } = seeded;
  report.records = { customerId, projectId, estimateId };
  check(
    "estimateFinalizedCentExact",
    cents(seeded.finalizedEstimate.totalPrice) === expectedTotalCents,
    `finalized estimate total drifted: totalCents=${cents(seeded.finalizedEstimate.totalPrice)}`,
  );
  report.amountsCents = { totalPrice: expectedTotalCents };

  const acceptProposalId = await createSentProposal(ownerContext, estimateId, "accept-path");
  const declineProposalId = await createSentProposal(ownerContext, estimateId, "decline-path");
  report.records = { ...report.records, acceptProposalId, declineProposalId };
  check("proposalsSentCentExact", true, "unreachable");

  // Issuance: exact contract + 7-day expiry; delivery dispatch is the
  // recorded gap (outbox state is not API-observable).
  const link = await issuePortalLink(ownerContext, customerId);
  report.records.portalAccessTokenId = link.tokenId;
  report.issuance = { tokenId: link.tokenId, customerId, expiresAt: link.expiresAt };
  check("portalIssuanceContract", true, "unreachable");

  const portal = await redeemPortalLink(browser, link.rawToken, contexts);
  const session = await api(portal.context, "GET", "/api/customer-portal/session");
  const sessionProblems = assessSession(session.body, { customerId, orgId: expectedOrgId });
  const portalProjects = await api(portal.context, "GET", "/api/customer-portal/projects");
  check(
    "portalRedemptionAndSessionScope",
    portal.landedPath === "/customer-portal" &&
      session.status === 200 && sessionProblems.length === 0 &&
      portalProjects.status === 200 &&
      (Array.isArray(portalProjects.body) ? portalProjects.body : []).some((entry) => entry.id === projectId),
    `portal redemption/session assertion failed: landed=${portal.landedPath}, session HTTP ${session.status}, problems=${sessionProblems.join("; ")}, projects HTTP ${portalProjects.status}`,
  );
  report.records.portalSessionId = session.body.sessionId;

  // Proposal review + decisions through the portal session.
  const portalProposal = await api(portal.context, "GET", `/api/customer-portal/proposals/${acceptProposalId}`);
  const proposalProblems = assessPortalAmounts(portalProposal.body, {
    id: acceptProposalId, status: "sent", amountsCents: { finalPrice: expectedTotalCents },
  });
  check(
    "portalProposalReviewSameAmounts",
    portalProposal.status === 200 && proposalProblems.length === 0,
    `portal proposal review failed: HTTP ${portalProposal.status}, problems=${proposalProblems.join("; ")}`,
  );

  const accepted = await api(portal.context, "POST", `/api/customer-portal/proposals/${acceptProposalId}/accept`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const staffAccepted = await api(ownerContext, "GET", `/api/proxy/proposals/${acceptProposalId}`);
  const secondDecision = await api(portal.context, "POST", `/api/customer-portal/proposals/${acceptProposalId}/decline`, {
    reason: "S097 second-decision probe",
  });
  check(
    "portalProposalAcceptDecision",
    accepted.status === 200 && accepted.body?.status === "accepted" &&
      cents(accepted.body?.finalPrice) === expectedTotalCents &&
      staffAccepted.status === 200 && staffAccepted.body?.status === "accepted" &&
      secondDecision.status === 409,
    `portal accept decision failed: accept HTTP ${accepted.status}, staff status=${staffAccepted.body?.status ?? "missing"}, second decision HTTP ${secondDecision.status}`,
  );

  const declined = await api(portal.context, "POST", `/api/customer-portal/proposals/${declineProposalId}/decline`, {
    reason: "S097 synthetic decline",
  });
  const staffDeclined = await api(ownerContext, "GET", `/api/proxy/proposals/${declineProposalId}`);
  check(
    "portalProposalDeclineDecision",
    declined.status === 200 && declined.body?.status === "declined" &&
      staffDeclined.status === 200 && staffDeclined.body?.status === "declined",
    `portal decline decision failed: decline HTTP ${declined.status}, staff status=${staffDeclined.body?.status ?? "missing"}`,
  );

  // Contract from the accepted proposal, signed through the portal.
  const contractCreated = await api(ownerContext, "POST", "/api/proxy/contracts", {
    proposalId: acceptProposalId, termsText,
  });
  if (contractCreated.status !== 201 || !uuidPattern.test(contractCreated.body?.id ?? "")) {
    throw new Error(`S097 contract creation failed: HTTP ${contractCreated.status}`);
  }
  const contractId = contractCreated.body.id;
  report.records.contractId = contractId;
  check(
    "contractCreatedCentExact",
    contractCreated.body.projectId === projectId &&
      contractCreated.body.proposalId === acceptProposalId &&
      contractCreated.body.status === "sent" &&
      cents(contractCreated.body.contractAmount) === expectedTotalCents &&
      contractCreated.body.termsText === termsText,
    `contract freeze assertion failed: status=${contractCreated.body.status}, amountCents=${cents(contractCreated.body.contractAmount)}`,
  );

  const portalContract = await api(portal.context, "GET", `/api/customer-portal/contracts/${contractId}`);
  const signed = await api(portal.context, "POST", `/api/customer-portal/contracts/${contractId}/sign`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const staffSigned = await api(ownerContext, "GET", `/api/proxy/contracts/${contractId}`);
  check(
    "portalContractSignature",
    portalContract.status === 200 &&
      assessPortalAmounts(portalContract.body, {
        id: contractId, status: "sent", amountsCents: { contractAmount: expectedTotalCents },
      }).length === 0 &&
      signed.status === 200 && signed.body?.status === "signed" &&
      staffSigned.status === 200 && staffSigned.body?.status === "signed" &&
      typeof staffSigned.body?.signedAt === "string" &&
      eventsOf(staffSigned.body, "contract.signed").length === 1,
    `portal contract signature failed: read HTTP ${portalContract.status}, sign HTTP ${signed.status}, staff status=${staffSigned.body?.status ?? "missing"}`,
  );

  const signReplay = await api(portal.context, "POST", `/api/customer-portal/contracts/${contractId}/sign`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const afterSignReplay = await api(ownerContext, "GET", `/api/proxy/contracts/${contractId}`);
  check(
    "signReplayRefused409",
    signReplay.status === 409 &&
      afterSignReplay.body?.status === "signed" &&
      afterSignReplay.body?.signedAt === staffSigned.body.signedAt &&
      eventsOf(afterSignReplay.body, "contract.signed").length === 1,
    `sign replay returned HTTP ${signReplay.status}, expected 409 with one signed event`,
  );

  // Invoice from the accepted proposal, issued, then portal
  // view/payment handoff: viewed marking, balance truth, PDF, and the
  // rendered page. No portal self-pay exists until S103; the handoff
  // is presentation + PDF + recorded-payment history.
  const invoiceCreated = await api(ownerContext, "POST", "/api/proxy/invoices", {
    projectId, proposalId: acceptProposalId, dueDate: futureDueDate,
  });
  if (invoiceCreated.status !== 201 || !uuidPattern.test(invoiceCreated.body?.id ?? "")) {
    throw new Error(`S097 invoice creation failed: HTTP ${invoiceCreated.status}`);
  }
  const invoiceId = invoiceCreated.body.id;
  report.records.invoiceId = invoiceId;
  const invoiceSent = await api(ownerContext, "POST", `/api/proxy/invoices/${invoiceId}/send`, {});
  check(
    "invoiceIssuedCentExact",
    invoiceCreated.body.status === "draft" &&
      cents(invoiceCreated.body.amount) === expectedTotalCents &&
      invoiceSent.status === 200 && invoiceSent.body?.status === "sent" &&
      cents(invoiceSent.body?.balanceDue) === expectedTotalCents,
    `invoice issue assertion failed: create status=${invoiceCreated.body.status}, send HTTP ${invoiceSent.status}, send status=${invoiceSent.body?.status ?? "missing"}`,
  );

  const portalInvoice = await api(portal.context, "GET", `/api/customer-portal/invoices/${invoiceId}`);
  const invoiceProblems = assessPortalAmounts(portalInvoice.body, {
    id: invoiceId, status: "viewed",
    amountsCents: { amount: expectedTotalCents, paidAmount: 0, balanceDue: expectedTotalCents },
  });
  const portalInvoicePdf = await portal.context.request.get(
    new URL(`/api/customer-portal/invoices/${invoiceId}/pdf`, parsedBaseUrl).toString(),
    { maxRedirects: 0, timeout: 60_000 },
  );
  check(
    "portalInvoiceViewPaymentHandoff",
    portalInvoice.status === 200 && invoiceProblems.length === 0 &&
      typeof portalInvoice.body?.viewedAt === "string" &&
      portalInvoicePdf.status() === 200 &&
      (portalInvoicePdf.headers()["content-type"] ?? "").includes("application/pdf"),
    `portal invoice handoff failed: read HTTP ${portalInvoice.status}, problems=${invoiceProblems.join("; ")}, pdf HTTP ${portalInvoicePdf.status()}`,
  );

  for (const viewport of VIEWPORTS.filter((entry) => ["1440", "390"].includes(entry.name))) {
    await portal.page.goto(new URL(`/customer-portal/invoices/${invoiceId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle", timeout: 60_000,
    });
    await captureSurface({
      page: portal.page,
      viewport,
      sequence: "09zd",
      checkpointName: "s097-portal-invoice",
      expectedTexts: [
        `Invoice #${invoiceCreated.body.invoiceNumber}`,
        "Invoice summary",
        projectName,
        "Balance due",
        expectedTotalText,
        "Payment history",
        "No recorded payments yet.",
      ],
      outDir,
      report,
    });
    checks[viewport.name === "1440" ? "portalInvoicePage1440" : "portalInvoicePage390"] = true;
  }

  // Replay: the already-redeemed link must not mint a second session.
  const replay = await redeemPortalLink(browser, link.rawToken, contexts);
  const replaySession = await api(replay.context, "GET", "/api/customer-portal/session");
  report.denialProbes.push({ actor: "replay", route: "redeem redeemed link", status: replaySession.status, landedPath: replay.landedPath });
  check(
    "replayRedemptionDenied",
    replay.landedPath === "/customer-portal/access-error" && replaySession.status === 401,
    `replay redemption was not denied: landed=${replay.landedPath}, session HTTP ${replaySession.status}`,
  );

  // Revoke before redemption: a fresh link revoked by staff must not
  // redeem, and the revocation itself is the shipped 204 contract.
  const revokedLink = await issuePortalLink(ownerContext, customerId);
  const revokeBefore = await api(
    ownerContext, "POST", `/api/proxy/customer-portal/access-tokens/${revokedLink.tokenId}/revoke`, {},
  );
  const revokedAttempt = await redeemPortalLink(browser, revokedLink.rawToken, contexts);
  const revokedSession = await api(revokedAttempt.context, "GET", "/api/customer-portal/session");
  report.denialProbes.push({ actor: "revoked-link", route: "redeem revoked link", status: revokedSession.status, landedPath: revokedAttempt.landedPath });
  check(
    "revokeBeforeRedemptionDenied",
    revokeBefore.status === 204 &&
      revokedAttempt.landedPath === "/customer-portal/access-error" &&
      revokedSession.status === 401,
    `revoke-before-redemption failed: revoke HTTP ${revokeBefore.status}, landed=${revokedAttempt.landedPath}, session HTTP ${revokedSession.status}`,
  );

  // Technician lacks documents.manage: issuance and revocation forbidden.
  const technicianIssue = await api(technicianContext, "POST", "/api/proxy/customer-portal/access-tokens", { customerId });
  const technicianRevoke = await api(
    technicianContext, "POST", `/api/proxy/customer-portal/access-tokens/${link.tokenId}/revoke`, {},
  );
  report.denialProbes.push(
    { actor: "technician", route: "POST access-tokens", status: technicianIssue.status },
    { actor: "technician", route: "POST access-tokens/:id/revoke", status: technicianRevoke.status },
  );
  check(
    "technicianPortalWriteForbidden403",
    technicianIssue.status === 403 && technicianRevoke.status === 403,
    `technician portal boundary failed: issue HTTP ${technicianIssue.status}, revoke HTTP ${technicianRevoke.status}, expected 403/403`,
  );

  // Unauthenticated: no staff issuance, no portal session.
  const anonContext = await browser.newContext();
  contexts.push(anonContext);
  const anonIssue = await api(anonContext, "POST", "/api/proxy/customer-portal/access-tokens", { customerId });
  const anonSession = await api(anonContext, "GET", "/api/customer-portal/session");
  const anonInvoice = await api(anonContext, "GET", `/api/customer-portal/invoices/${invoiceId}`);
  report.denialProbes.push(
    { actor: "unauthenticated", route: "POST access-tokens", status: anonIssue.status },
    { actor: "unauthenticated", route: "GET portal session", status: anonSession.status },
    { actor: "unauthenticated", route: "GET portal invoice", status: anonInvoice.status },
  );
  check(
    "unauthenticatedDenied401",
    anonIssue.status === 401 && anonSession.status === 401 && anonInvoice.status === 401,
    `unauthenticated probes returned ${anonIssue.status}/${anonSession.status}/${anonInvoice.status}, expected 401 for all`,
  );

  // Cross-tenant: run-seeded foreign proposal/contract/invoice, proven
  // by positive control in the foreign tenant, invisible and
  // non-actionable from this portal session and the smoke owner.
  const foreignContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(foreignContext);
  const foreignPage = await foreignContext.newPage();
  await signIn(foreignPage, parsedBaseUrl, foreignOwnerEmail, foreignOwnerPassword, "foreign owner");
  const foreignSettings = await api(foreignContext, "GET", "/api/proxy/settings");
  check(
    "foreignOwnerIdentityVerified",
    foreignSettings.status === 200 &&
      ["owner", "admin"].includes(foreignSettings.body?.currentRole) &&
      foreignSettings.body?.orgId === foreignOwnerOrgId,
    `foreign owner settings assertion failed: HTTP ${foreignSettings.status}, role=${foreignSettings.body?.currentRole ?? "missing"}`,
  );
  const foreignSeeded = await seedFinalizedEstimate(foreignContext, "foreign", {
    customerName: `S097 Foreign Customer ${suffix}`,
    customerEmail: `s097-foreign-${suffix}@example.invalid`,
    projectName: `S097 Foreign Project ${suffix}`,
    siteAddress: "970 Foreign Evidence Way",
  });
  const foreignProposalId = await createSentProposal(foreignContext, foreignSeeded.estimateId, "foreign");
  const foreignAccepted = await api(foreignContext, "POST", `/api/proxy/proposals/${foreignProposalId}/accept`, {
    signerName: `S097 Foreign Customer ${suffix}`,
    signatureDataUrl: probeSignatureDataUrl,
  });
  if (foreignAccepted.status !== 200 || foreignAccepted.body?.status !== "accepted") {
    throw new Error(`S097 foreign proposal acceptance failed: HTTP ${foreignAccepted.status}`);
  }
  const foreignContract = await api(foreignContext, "POST", "/api/proxy/contracts", {
    proposalId: foreignProposalId, termsText,
  });
  const foreignInvoiceCreated = await api(foreignContext, "POST", "/api/proxy/invoices", {
    projectId: foreignSeeded.projectId, proposalId: foreignProposalId, dueDate: futureDueDate,
  });
  if (foreignContract.status !== 201 || foreignInvoiceCreated.status !== 201) {
    throw new Error(`S097 foreign contract/invoice creation failed: contract HTTP ${foreignContract.status}, invoice HTTP ${foreignInvoiceCreated.status}`);
  }
  const foreignContractId = foreignContract.body.id;
  const foreignInvoiceId = foreignInvoiceCreated.body.id;
  const foreignInvoiceSent = await api(foreignContext, "POST", `/api/proxy/invoices/${foreignInvoiceId}/send`, {});
  if (foreignInvoiceSent.status !== 200 || foreignInvoiceSent.body?.status !== "sent") {
    throw new Error(`S097 foreign invoice send failed: HTTP ${foreignInvoiceSent.status}`);
  }
  report.records = { ...report.records, foreignProposalId, foreignContractId, foreignInvoiceId };

  const portalForeignProposal = await api(portal.context, "GET", `/api/customer-portal/proposals/${foreignProposalId}`);
  const portalForeignContract = await api(portal.context, "GET", `/api/customer-portal/contracts/${foreignContractId}`);
  const portalForeignSign = await api(portal.context, "POST", `/api/customer-portal/contracts/${foreignContractId}/sign`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const portalForeignInvoice = await api(portal.context, "GET", `/api/customer-portal/invoices/${foreignInvoiceId}`);
  report.denialProbes.push(
    { actor: "portal", route: "GET foreign proposal", status: portalForeignProposal.status },
    { actor: "portal", route: "GET foreign contract", status: portalForeignContract.status },
    { actor: "portal", route: "POST sign foreign contract", status: portalForeignSign.status },
    { actor: "portal", route: "GET foreign invoice", status: portalForeignInvoice.status },
  );
  const foreignContractAfter = await api(foreignContext, "GET", `/api/proxy/contracts/${foreignContractId}`);
  const foreignInvoiceAfter = await api(foreignContext, "GET", `/api/proxy/invoices/${foreignInvoiceId}`);
  await portal.page.goto(new URL(`/customer-portal/invoices/${foreignInvoiceId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle", timeout: 60_000,
  });
  const portalForeignText = await bodyText(portal.page);
  check(
    "foreignPortalRecordsDenied",
    boundaryDenied(portalForeignProposal.status) &&
      boundaryDenied(portalForeignContract.status) &&
      boundaryDenied(portalForeignSign.status) &&
      boundaryDenied(portalForeignInvoice.status) &&
      foreignContractAfter.status === 200 && foreignContractAfter.body?.status === "sent" &&
      eventsOf(foreignContractAfter.body, "contract.signed").length === 0 &&
      foreignInvoiceAfter.status === 200 && foreignInvoiceAfter.body?.status === "sent" &&
      portalForeignText.includes("Portal access required") &&
      !portalForeignText.includes(expectedTotalText),
    `foreign portal records were reachable: proposal HTTP ${portalForeignProposal.status}, contract HTTP ${portalForeignContract.status}, sign HTTP ${portalForeignSign.status}, invoice HTTP ${portalForeignInvoice.status}`,
  );

  // The foreign owner cannot revoke the smoke tenant's portal link:
  // revocation is org-scoped, so the id is invisible across tenants.
  const foreignRevoke = await api(
    foreignContext, "POST", `/api/proxy/customer-portal/access-tokens/${link.tokenId}/revoke`, {},
  );
  report.denialProbes.push({ actor: "foreign-owner", route: "POST revoke smoke link", status: foreignRevoke.status });
  if (!boundaryDenied(foreignRevoke.status)) {
    throw new Error(`foreign owner revoked the smoke portal link: HTTP ${foreignRevoke.status}`);
  }
  const sessionAfterForeignRevoke = await api(portal.context, "GET", "/api/customer-portal/session");
  if (sessionAfterForeignRevoke.status !== 200) {
    throw new Error(`portal session died after foreign revoke probe: HTTP ${sessionAfterForeignRevoke.status}`);
  }

  // Clean up the foreign synthetics through their own tenant owner.
  const foreignContractCleanup = await api(foreignContext, "POST", `/api/proxy/contracts/${foreignContractId}/void`, {});
  const foreignInvoiceCleanup = await api(foreignContext, "POST", `/api/proxy/invoices/${foreignInvoiceId}/void`, {});
  if (foreignContractCleanup.status !== 200 || foreignInvoiceCleanup.status !== 200) {
    throw new Error(`S097 foreign cleanup failed: contract void HTTP ${foreignContractCleanup.status}, invoice void HTTP ${foreignInvoiceCleanup.status}`);
  }

  // Revoke after redemption kills the live session (last: it ends the
  // main portal session). The smoke owner revoking its own customer's
  // link is the shipped path; the session must then read 401.
  const revokeAfter = await api(
    ownerContext, "POST", `/api/proxy/customer-portal/access-tokens/${link.tokenId}/revoke`, {},
  );
  const sessionAfterRevoke = await api(portal.context, "GET", "/api/customer-portal/session");
  const projectsAfterRevoke = await api(portal.context, "GET", "/api/customer-portal/projects");
  report.denialProbes.push(
    { actor: "portal", route: "GET session after revoke", status: sessionAfterRevoke.status },
    { actor: "portal", route: "GET projects after revoke", status: projectsAfterRevoke.status },
  );
  check(
    "revokeAfterRedemptionKillsSession",
    revokeAfter.status === 204 && sessionAfterRevoke.status === 401 && projectsAfterRevoke.status === 401,
    `revoke-after-redemption failed: revoke HTTP ${revokeAfter.status}, session HTTP ${sessionAfterRevoke.status}, projects HTTP ${projectsAfterRevoke.status}`,
  );

  const gapProblems = assessGapRecords(gaps, legs);
  check(
    "observabilityGapsRecorded",
    gapProblems.length === 0,
    `gap record problems: ${gapProblems.join("; ")}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S097 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s097-portal-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s097-portal-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S097 customer portal evidence PASS — issuance, redemption, proposal decisions, contract signature, invoice handoff, replay/revocation denial, and cross-tenant denial verified in one isolated run; unobservable legs recorded as exact gaps");
