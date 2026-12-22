import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S055 — certify the accepted-proposal -> contract -> customer signature
// -> rendered signed-evidence contract over the already-shipped surfaces,
// reusing the TEST Org smoke owner, the S056 technician fixture
// (crm.read/billing.read without documents.manage), and the foreign-owner
// fixture. Scope interpretation (backlog readiness contract): there is no
// customer decline route/status/UI and no contract expiry field on main,
// so this scenario certifies sign (portal + staff refusal matrix) and
// staff void as the terminal-refusal path, signature-replay refusal, and
// portal session-scope denial on the contract surface; decline/expiry are
// not claimed and portal magic-link replay/session expiry remain S059's
// certified baseline. ADR-007 bounds every claim: in-app signature
// evidence only, client-reported IP/UA asserted for presence/provenance,
// never attestability, and rendered copy is checked for legal overclaims.
// A contract cannot be created from an unaccepted proposal or twice for
// the same proposal; amount/scope/terms freeze cent-exact at the API and
// contract pages render cents (formatInvoiceCurrency — unlike whole-
// dollar portal proposal totals, $7,105.07 IS the rendered string); the
// customer reviews the same truth in the portal at 1440/1024/768/390 and
// signs through the portal UI with a typed name and drawn pad; replay,
// void-after-sign, sign-after-void, and repeated void refuse 409 with
// exactly one terminal event; concurrent sign-vs-void has exactly one
// winner; audit history is complete and ordered; staff views refresh to
// signed and voided; signed/voided PDFs render truthfully from staff and
// portal routes; technician writes are forbidden; an other-customer
// portal session and a run-created foreign-tenant contract (positive-
// control verified, no new fixture secret) stay invisible and
// non-actionable; signing creates no downstream invoice. Synthetic
// records only; no real contract or customer action. This script never
// persists storage state, never logs credentials or portal tokens, and
// never records the signature image in the report. Missing fixtures fail
// closed; no identity is ever substituted.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import { verifyForeignContractIsolation } from "./lib/foreign-contract.mjs";
import { pdfProseIncludes, verifyContractPdfDownload } from "./lib/contract-pdf.mjs";
import {
  bodyText,
  captureSurface,
  createApi,
  denied,
  masked,
  resolveTechnician,
  signIn,
  uuidPattern,
} from "./lib/scenario-session.mjs";

const baseUrlInput = process.env.BETA_RC_BASE_URL_RESOLVED;
const ownerEmail = process.env.BETA_SMOKE_EMAIL;
const ownerPassword = process.env.BETA_SMOKE_PASSWORD;
// The S056 synthetic technician fixture is reused unchanged for S055
// permission-failure proof; the secret names stay the S056 names so no
// new fixture secret is invented. Technician carries crm.read/billing.read,
// not documents.manage (app/domain/contracts.ts rolePermissions).
const technicianEmail = process.env.BETA_S056_TECHNICIAN_EMAIL;
const technicianPassword = process.env.BETA_S056_TECHNICIAN_PASSWORD;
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
  console.error(`::error::[s055-contract-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S055 contract evidence.`);
}
if (!uuidPattern.test(foreignOwnerOrgId)) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must identify the foreign fixture tenant before S055 capture.");
}
if (foreignOwnerOrgId.toLowerCase() === String(expectedOrgId).toLowerCase()) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must differ from BETA_SMOKE_ORG_ID; the foreign contract must live in a distinct tenant.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S055 contract evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S055 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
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
  estimateFinalizedCentExact: false,
  proposalsAcceptedCentExact: false,
  contractFromUnacceptedProposalRefused409: false,
  contractCreatedFromAcceptedProposalCentExact: false,
  secondContractForProposalRefused409: false,
  technicianContractWriteForbidden403: false,
  malformedContractIdRefused400: false,
  portalAccessIssuedAndRedeemed: false,
  portalSessionScopedToCustomer: false,
  portalContractReview1440: false,
  portalContractReview1024: false,
  portalContractReview768: false,
  portalContractReview390: false,
  portalContractApiSameAmountsScope: false,
  customerSignSucceeds: false,
  portalSignedSameTruth: false,
  signedStatePersisted: false,
  signatureAttributionRecorded: false,
  signReplayRefused409: false,
  voidAfterSignRefused409: false,
  voidPendingContractSucceeds: false,
  signAfterVoidRefused409: false,
  repeatedVoidRefused409: false,
  voidAttributionRecorded: false,
  concurrentSignVoidExactlyOneWins: false,
  auditHistoryCompleteOrdered: false,
  contractorViewRefreshesToSigned: false,
  contractorViewRefreshesToVoided: false,
  portalVoidedTruthfulCopy: false,
  signedContractPdfRenders: false,
  voidedContractPdfRenders: false,
  foreignContractFixtureVerified: false,
  foreignContractInvisibleNonActionable: false,
  portalForeignContractDenied: false,
  noDownstreamInvoiceCreated: false,
  noLegalOverclaimCopy: false,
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
  amountsCents: {},
  screenshots: [],
  checks,
  result: "FAIL",
};

function check(name, condition, message) {
  if (!condition) throw new Error(message);
  checks[name] = true;
}

const cents = (value) => Math.round(Number(value) * 100);
// createApi sends the same-origin Origin header on mutations (S059
// lesson: the shipped proxy rejects missing/foreign Origin).
const api = createApi(parsedBaseUrl);

const suffix = String(runId).replace(/[^a-zA-Z0-9-]/g, "-");
const customerName = `S055 Contract Customer ${suffix}`;
const customerEmail = `s055-${suffix}@example.invalid`;
const projectName = `S055 Contract Project ${suffix}`;
const scope = `S055 certification scope ${suffix}: remove glued-down linoleum and install the flooring material allowance.`;
const termsText = `S055 certification terms ${suffix}: work proceeds as scoped; changes are documented and priced via a separate change order.`;
// The canonical fixed-price estimate (capture-evidence.mjs / S054): labor
// 850 x 1.25 + taxable material 850 x 4.75 = 510000c subtotal cost;
// +10% overhead, 20% markup, 7% tax on the taxable share = 710507c.
const expectedTotalCents = 710507;
// Contract pages (staff AND portal) render via formatInvoiceCurrency
// (two decimals), so the cent-exact string IS the rendered truth — the
// inverse of the S054 portal-proposal whole-dollar trap. Complete-amount
// match: "$7,105.070" or "$7,105.071" must not satisfy the check.
const expectedTotalText = "$7,105.07";
const expectedTotalPattern = /\$7,105\.07(?![0-9])/;
// A valid 1x1 PNG for refusal probes: controllers parse the signature
// before the tenant/status boundary, so probe bodies must be well-formed
// for a 403/404/409 to prove the boundary, not the parser.
const probeSignatureDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const signProbeBody = (signerName) => ({
  signerName,
  signerEmail: customerEmail,
  signatureDataUrl: probeSignatureDataUrl,
});
const eventsOf = (contract, eventType) =>
  (contract?.events ?? []).filter((entry) => entry.eventType === eventType);
// ADR-007 boundary: rendered staff/portal/PDF text must never claim
// certificate-backed, identity-verified, notarized, or standalone
// e-signature status.
const legalOverclaimPattern =
  /certificate-backed|identity[- ]verified|notariz|legally binding e-?signature|qualified electronic signature/i;

// Issue a customer portal magic link through the shipped staff path and
// redeem it in a fresh browser context exactly as the customer would
// (mirrors s054/s058). The raw token lives only in this function's
// scope: never logged, never reported, never screenshotted.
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

// Seed customer -> project -> canonical priced estimate -> finalized,
// through the shipped API contracts, in whichever tenant the context
// belongs to (smoke owner or foreign owner). Returns the record ids and
// the finalized estimate read.
async function seedFinalizedEstimate(context, label, names) {
  const customer = await api(context, "POST", "/api/proxy/customers", {
    name: names.customerName,
    email: names.customerEmail,
  });
  if (customer.status !== 201 || !uuidPattern.test(customer.body?.id ?? "")) {
    throw new Error(`S055 ${label} customer creation failed: HTTP ${customer.status}`);
  }
  const project = await api(context, "POST", "/api/proxy/projects", {
    customerId: customer.body.id,
    name: names.projectName,
    jobType: "S055 certification",
    siteAddress: names.siteAddress,
    simpleScope: scope,
  });
  if (project.status !== 201 || !uuidPattern.test(project.body?.id ?? "") || project.body?.customerId !== customer.body.id) {
    throw new Error(`S055 ${label} project creation failed: HTTP ${project.status}`);
  }
  const estimate = await api(context, "POST", "/api/proxy/estimates", { projectId: project.body.id });
  if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
    throw new Error(`S055 ${label} estimate creation failed: HTTP ${estimate.status}`);
  }
  const estimateId = estimate.body.id;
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
    const added = await api(context, "POST", `/api/proxy/estimates/${estimateId}/line-items`, line);
    if (added.status !== 201 || !uuidPattern.test(added.body?.id ?? "")) {
      throw new Error(`S055 ${label} estimate line "${line.description}" failed: HTTP ${added.status}`);
    }
  }
  const overheadTax = await api(context, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    overheadPct: 10,
    taxPct: 7,
  });
  if (overheadTax.status !== 200) {
    throw new Error(`S055 ${label} overhead/tax save failed: HTTP ${overheadTax.status}`);
  }
  const markup = await api(context, "POST", `/api/proxy/estimates/${estimateId}/pricing-mode`, {
    mode: "markup",
    markupPct: 20,
  });
  if (markup.status !== 200) {
    throw new Error(`S055 ${label} markup save failed: HTTP ${markup.status}`);
  }
  const checklist = await api(context, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    exclusionsReviewed: true,
    priceSourcesReviewed: true,
  });
  if (checklist.status !== 200) {
    throw new Error(`S055 ${label} readiness checklist save failed: HTTP ${checklist.status}`);
  }
  const finalized = await api(context, "POST", `/api/proxy/estimates/${estimateId}/finalize`, {});
  const finalizedEstimate = await api(context, "GET", `/api/proxy/estimates/${estimateId}`);
  if (
    finalized.status !== 200 ||
    finalizedEstimate.status !== 200 ||
    finalizedEstimate.body?.status !== "ready" ||
    cents(finalizedEstimate.body?.totalPrice) !== expectedTotalCents
  ) {
    throw new Error(
      `S055 ${label} estimate finalization failed: finalize HTTP ${finalized.status}, status=${finalizedEstimate.body?.status ?? "missing"}, totalCents=${cents(finalizedEstimate.body?.totalPrice)}`,
    );
  }
  return {
    customerId: customer.body.id,
    projectId: project.body.id,
    estimateId,
    finalizedEstimate: finalizedEstimate.body,
  };
}

async function createSentProposal(context, estimateId, label) {
  const created = await api(context, "POST", "/api/proxy/proposals", {
    estimateId,
    scopeOfWork: scope,
  });
  if (created.status !== 201 || !uuidPattern.test(created.body?.id ?? "")) {
    throw new Error(`S055 ${label} proposal creation failed: HTTP ${created.status}`);
  }
  const sent = await api(context, "POST", `/api/proxy/proposals/${created.body.id}/send`, {});
  if (sent.status !== 200 || sent.body?.status !== "sent" || cents(sent.body?.finalPrice) !== expectedTotalCents) {
    throw new Error(`S055 ${label} proposal send failed: HTTP ${sent.status}, status=${sent.body?.status ?? "missing"}`);
  }
  return created.body.id;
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
      ownerSettings.body?.orgId === expectedOrgId &&
      uuidPattern.test(ownerSettings.body?.currentUserId ?? ""),
    `smoke owner settings assertion failed: HTTP ${ownerSettings.status}, role=${ownerSettings.body?.currentRole ?? "missing"}`,
  );
  const ownerUserId = ownerSettings.body.currentUserId;
  report.owner = { identity: masked(ownerEmail), role: ownerSettings.body.currentRole, userId: ownerUserId };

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

  const seeded = await seedFinalizedEstimate(ownerContext, "smoke", {
    customerName,
    customerEmail,
    projectName,
    siteAddress: "550 Contract Evidence Way",
  });
  const { customerId, projectId, estimateId } = seeded;
  report.records = { customerId, projectId, estimateId };
  check(
    "estimateFinalizedCentExact",
    cents(seeded.finalizedEstimate.subtotalCost) === 510000 &&
      cents(seeded.finalizedEstimate.preTaxTotalPrice) === 673200 &&
      cents(seeded.finalizedEstimate.taxAmount) === 37307 &&
      cents(seeded.finalizedEstimate.totalPrice) === expectedTotalCents,
    `finalized estimate amounts drifted: totalCents=${cents(seeded.finalizedEstimate.totalPrice)}`,
  );
  report.amountsCents = { totalPrice: cents(seeded.finalizedEstimate.totalPrice) };

  // Four proposals from the same finalized estimate: A sign path, B void
  // path, C concurrency race, D sent-but-unaccepted refusal probe.
  // Upstream acceptance goes through the portal API (S054 certified the
  // portal acceptance UI; S055 certifies what follows it).
  const proposalA = await createSentProposal(ownerContext, estimateId, "sign-path");
  const proposalB = await createSentProposal(ownerContext, estimateId, "void-path");
  const proposalC = await createSentProposal(ownerContext, estimateId, "race-path");
  const proposalD = await createSentProposal(ownerContext, estimateId, "unaccepted-probe");
  report.records = { ...report.records, proposalA, proposalB, proposalC, proposalD };

  const portal = await openPortalSession(browser, ownerContext, customerId, contexts);
  const portalProjects = await api(portal.context, "GET", "/api/customer-portal/projects");
  check(
    "portalAccessIssuedAndRedeemed",
    portalProjects.status === 200 &&
      (Array.isArray(portalProjects.body) ? portalProjects.body : []).some((entry) => entry.id === projectId),
    `portal session project assertion failed: HTTP ${portalProjects.status}`,
  );

  const accepted = [];
  for (const [label, proposalId] of [["sign-path", proposalA], ["void-path", proposalB], ["race-path", proposalC]]) {
    const result = await api(portal.context, "POST", `/api/customer-portal/proposals/${proposalId}/accept`, {
      signerName: customerName,
      signatureDataUrl: probeSignatureDataUrl,
    });
    accepted.push(result);
    if (result.status !== 200 || result.body?.status !== "accepted") {
      throw new Error(`S055 ${label} portal proposal acceptance failed: HTTP ${result.status}, status=${result.body?.status ?? "missing"}`);
    }
  }
  check(
    "proposalsAcceptedCentExact",
    accepted.every((result) => cents(result.body?.finalPrice) === expectedTotalCents),
    "accepted proposal final price did not stay cent-exact",
  );

  // Creation refusals: unaccepted proposal (no contract exists for D, so
  // the accepted gate is what refuses), then the three contracts.
  const unacceptedContract = await api(ownerContext, "POST", "/api/proxy/contracts", {
    proposalId: proposalD,
    termsText,
  });
  check(
    "contractFromUnacceptedProposalRefused409",
    unacceptedContract.status === 409,
    `contract from unaccepted proposal returned HTTP ${unacceptedContract.status}, expected 409`,
  );

  async function createContract(proposalId, label) {
    const created = await api(ownerContext, "POST", "/api/proxy/contracts", { proposalId, termsText });
    if (created.status !== 201 || !uuidPattern.test(created.body?.id ?? "")) {
      throw new Error(`S055 ${label} contract creation failed: HTTP ${created.status}`);
    }
    return created.body;
  }
  const contractA = await createContract(proposalA, "sign-path");
  const contractB = await createContract(proposalB, "void-path");
  const contractC = await createContract(proposalC, "race-path");
  const contractAId = contractA.id;
  const contractBId = contractB.id;
  const contractCId = contractC.id;
  report.records = { ...report.records, contractAId, contractBId, contractCId };

  const frozenOk = (contract, proposalId) =>
    contract.projectId === projectId &&
    contract.proposalId === proposalId &&
    contract.status === "sent" &&
    cents(contract.contractAmount) === expectedTotalCents &&
    contract.termsText === termsText &&
    contract.snapshot?.proposalId === proposalId &&
    contract.snapshot?.projectId === projectId &&
    cents(contract.snapshot?.contractAmount) === expectedTotalCents &&
    contract.snapshot?.scopeOfWork === scope &&
    contract.snapshot?.termsText === termsText &&
    contract.signerName === null &&
    contract.signedAt === null &&
    eventsOf(contract, "contract.created").length === 1 &&
    eventsOf(contract, "contract.created")[0].actorUserId === ownerUserId;
  check(
    "contractCreatedFromAcceptedProposalCentExact",
    frozenOk(contractA, proposalA) && frozenOk(contractB, proposalB) && frozenOk(contractC, proposalC),
    "contract amount/scope/terms did not freeze cent-exact from the accepted proposal",
  );
  report.amountsCents.contractAmount = cents(contractA.contractAmount);

  const secondContract = await api(ownerContext, "POST", "/api/proxy/contracts", {
    proposalId: proposalA,
    termsText,
  });
  const byProject = await api(ownerContext, "GET", `/api/proxy/contracts/by-project/${projectId}`);
  check(
    "secondContractForProposalRefused409",
    secondContract.status === 409 &&
      byProject.status === 200 &&
      Array.isArray(byProject.body) &&
      byProject.body.filter((entry) => entry.proposalId === proposalA).length === 1,
    `second contract for proposal returned HTTP ${secondContract.status}, expected 409 with one contract retained`,
  );

  // Permission failures: the technician lacks documents.manage, so every
  // contract write is forbidden. Probe bodies are well-formed; the create
  // probe targets the unaccepted proposal D (no contract exists, and the
  // permission gate runs before the accepted gate).
  const technicianCreate = await api(technicianContext, "POST", "/api/proxy/contracts", {
    proposalId: proposalD,
    termsText,
  });
  const technicianSign = await api(technicianContext, "POST", `/api/proxy/contracts/${contractAId}/sign`, signProbeBody(customerName));
  const technicianVoid = await api(technicianContext, "POST", `/api/proxy/contracts/${contractBId}/void`, {});
  check(
    "technicianContractWriteForbidden403",
    technicianCreate.status === 403 && technicianSign.status === 403 && technicianVoid.status === 403,
    `technician contract boundary assertion failed: create HTTP ${technicianCreate.status}, sign HTTP ${technicianSign.status}, void HTTP ${technicianVoid.status}`,
  );

  const malformed = await api(ownerContext, "GET", "/api/proxy/contracts/not-a-uuid");
  check(
    "malformedContractIdRefused400",
    malformed.status === 400,
    `malformed contract id returned HTTP ${malformed.status}, expected 400`,
  );

  // Session scope: a portal session for a different synthetic customer in
  // the same org can neither read nor sign contract A, and no event is
  // recorded by the attempt.
  const otherCustomer = await api(ownerContext, "POST", "/api/proxy/customers", {
    name: `S055 Other Customer ${suffix}`,
    email: `s055-other-${suffix}@example.invalid`,
  });
  if (otherCustomer.status !== 201 || !uuidPattern.test(otherCustomer.body?.id ?? "")) {
    throw new Error(`S055 other-customer creation failed: HTTP ${otherCustomer.status}`);
  }
  const otherPortal = await openPortalSession(browser, ownerContext, otherCustomer.body.id, contexts);
  const otherRead = await api(otherPortal.context, "GET", `/api/customer-portal/contracts/${contractAId}`);
  const otherSign = await api(otherPortal.context, "POST", `/api/customer-portal/contracts/${contractAId}/sign`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const afterOther = await api(ownerContext, "GET", `/api/proxy/contracts/${contractAId}`);
  check(
    "portalSessionScopedToCustomer",
    denied(otherRead.status) &&
      denied(otherSign.status) &&
      afterOther.body?.status === "sent" &&
      eventsOf(afterOther.body, "contract.signed").length === 0,
    `other-customer portal session reached contract A: read HTTP ${otherRead.status}, sign HTTP ${otherSign.status}`,
  );

  // Portal review: the same amount/scope/terms the API froze, at every
  // retained width. Eyebrow labels are CSS-uppercased in innerText
  // (AGREED AMOUNT / PROJECT / SCOPE / TERMS), so assertions use
  // sentence-case body copy and the cent-exact amount pattern only.
  const portalContract = await api(portal.context, "GET", `/api/customer-portal/contracts/${contractAId}`);
  check(
    "portalContractApiSameAmountsScope",
    portalContract.status === 200 &&
      portalContract.body?.id === contractAId &&
      portalContract.body?.status === "sent" &&
      cents(portalContract.body?.contractAmount) === expectedTotalCents &&
      portalContract.body?.termsText === termsText &&
      portalContract.body?.snapshot?.scopeOfWork === scope,
    `portal contract API assertion failed: HTTP ${portalContract.status}, status=${portalContract.body?.status ?? "missing"}`,
  );

  const reviewTexts = ["Contract review", "Agreement summary", projectName, scope, termsText, expectedTotalPattern, "Sign contract"];
  for (const viewport of evidenceViewports) {
    await portal.page.goto(new URL(`/customer-portal/contracts/${contractAId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: portal.page,
      viewport,
      sequence: "09v",
      checkpointName: "s055-portal-review",
      expectedTexts: reviewTexts,
      outDir,
      report,
    });
    checks[`portalContractReview${viewport.name}`] = true;
  }

  // Customer signature through the shipped portal UI at 390px: typed
  // signer name (exact label — "Signer email" is a substring collision)
  // plus a drawn canvas stroke; wait for the hidden signatureDataUrl
  // input to populate before submitting (the pad sets it on pointermove).
  const viewport390 = evidenceViewports.find((viewport) => viewport.name === "390");
  const viewport768 = evidenceViewports.find((viewport) => viewport.name === "768");
  const viewport1440 = evidenceViewports.find((viewport) => viewport.name === "1440");
  await portal.page.setViewportSize({ width: viewport390.width, height: viewport390.height });
  await portal.page.goto(new URL(`/customer-portal/contracts/${contractAId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await portal.page.getByLabel("Signer name", { exact: true }).fill(customerName);
  const canvas = portal.page.locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  const pad = await canvas.boundingBox();
  if (!pad) throw new Error("portal contract signature pad is not available at 390px");
  await portal.page.mouse.move(pad.x + pad.width * 0.2, pad.y + pad.height * 0.6);
  await portal.page.mouse.down();
  try {
    await portal.page.mouse.move(pad.x + pad.width * 0.4, pad.y + pad.height * 0.3, { steps: 4 });
    await portal.page.mouse.move(pad.x + pad.width * 0.6, pad.y + pad.height * 0.55, { steps: 4 });
  } finally {
    await portal.page.mouse.up();
  }
  await portal.page.waitForFunction(
    () => (document.querySelector('input[name="signatureDataUrl"]')?.value ?? "").startsWith("data:image/"),
    undefined,
    { timeout: 30_000 },
  );
  await portal.page.getByRole("button", { name: "Sign contract", exact: true }).click();
  await portal.page.waitForFunction(
    () => document.body.innerText.includes("Signed on") && !document.body.innerText.includes("Signed on Not recorded"),
    undefined,
    { timeout: 60_000 },
  );
  await portal.page.waitForLoadState("networkidle");
  check("customerSignSucceeds", true, "portal contract sign did not render the recorded signature");

  for (const viewport of [viewport390, viewport768]) {
    await portal.page.goto(new URL(`/customer-portal/contracts/${contractAId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: portal.page,
      viewport,
      sequence: "09w",
      checkpointName: "s055-portal-signed",
      expectedTexts: ["Contract review", scope, expectedTotalPattern, "Signed on"],
      outDir,
      report,
    });
    const signedText = await bodyText(portal.page);
    if (signedText.includes("Sign contract")) {
      throw new Error(`signed portal contract still offers signing at ${viewport.name}px`);
    }
  }
  checks.portalSignedSameTruth = true;

  const signedRead = await api(ownerContext, "GET", `/api/proxy/contracts/${contractAId}`);
  check(
    "signedStatePersisted",
    signedRead.status === 200 &&
      signedRead.body?.status === "signed" &&
      signedRead.body?.signerName === customerName &&
      signedRead.body?.signerEmail === customerEmail &&
      typeof signedRead.body?.signedAt === "string" &&
      typeof signedRead.body?.signatureDataUrl === "string" &&
      signedRead.body.signatureDataUrl.startsWith("data:image/") &&
      cents(signedRead.body?.contractAmount) === expectedTotalCents,
    `signed contract assertion failed: HTTP ${signedRead.status}, status=${signedRead.body?.status ?? "missing"}`,
  );

  // Attribution: exactly one contract.signed event, portal actor type,
  // customer + portal session ids, no staff actor, and client-reported
  // IP/UA present (provenance only — never attestability).
  const signedEvents = eventsOf(signedRead.body, "contract.signed");
  check(
    "signatureAttributionRecorded",
    signedEvents.length === 1 &&
      signedEvents[0].actorUserId === null &&
      signedEvents[0].recipientEmail === customerEmail &&
      signedEvents[0].metadata?.actorType === "customer_portal" &&
      signedEvents[0].metadata?.customerId === customerId &&
      uuidPattern.test(signedEvents[0].metadata?.portalSessionId ?? "") &&
      signedEvents[0].metadata?.signerName === customerName &&
      signedEvents[0].metadata?.newStatus === "signed" &&
      typeof signedEvents[0].metadata?.signatureIpReported === "string" &&
      signedEvents[0].metadata.signatureIpReported.length > 0 &&
      typeof signedEvents[0].metadata?.signatureUserAgentReported === "string" &&
      signedEvents[0].metadata.signatureUserAgentReported.length > 0,
    "contract.signed event did not attribute the portal signature distinctly",
  );

  // Replay: a second sign from either surface refuses 409 and records no
  // duplicate event; the signed state and timestamp stand.
  const portalReplay = await api(portal.context, "POST", `/api/customer-portal/contracts/${contractAId}/sign`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const staffReplay = await api(ownerContext, "POST", `/api/proxy/contracts/${contractAId}/sign`, signProbeBody(customerName));
  const afterReplay = await api(ownerContext, "GET", `/api/proxy/contracts/${contractAId}`);
  check(
    "signReplayRefused409",
    portalReplay.status === 409 &&
      staffReplay.status === 409 &&
      afterReplay.body?.status === "signed" &&
      afterReplay.body?.signedAt === signedRead.body.signedAt &&
      eventsOf(afterReplay.body, "contract.signed").length === 1,
    `sign replay returned portal HTTP ${portalReplay.status}, staff HTTP ${staffReplay.status}, expected 409/409`,
  );

  const voidSigned = await api(ownerContext, "POST", `/api/proxy/contracts/${contractAId}/void`, {});
  const afterVoidSigned = await api(ownerContext, "GET", `/api/proxy/contracts/${contractAId}`);
  check(
    "voidAfterSignRefused409",
    voidSigned.status === 409 &&
      afterVoidSigned.body?.status === "signed" &&
      eventsOf(afterVoidSigned.body, "contract.voided").length === 0,
    `void after sign returned HTTP ${voidSigned.status}, expected 409`,
  );

  // Void path (contract B): staff void succeeds once; sign after void
  // from either surface and repeated void refuse 409.
  const voided = await api(ownerContext, "POST", `/api/proxy/contracts/${contractBId}/void`, {});
  check(
    "voidPendingContractSucceeds",
    voided.status === 200 && voided.body?.status === "voided" && voided.body?.signedAt === null,
    `void pending contract returned HTTP ${voided.status}, status=${voided.body?.status ?? "missing"}`,
  );

  const portalSignVoided = await api(portal.context, "POST", `/api/customer-portal/contracts/${contractBId}/sign`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const staffSignVoided = await api(ownerContext, "POST", `/api/proxy/contracts/${contractBId}/sign`, signProbeBody(customerName));
  const afterSignVoided = await api(ownerContext, "GET", `/api/proxy/contracts/${contractBId}`);
  check(
    "signAfterVoidRefused409",
    portalSignVoided.status === 409 &&
      staffSignVoided.status === 409 &&
      afterSignVoided.body?.status === "voided" &&
      eventsOf(afterSignVoided.body, "contract.signed").length === 0,
    `sign after void returned portal HTTP ${portalSignVoided.status}, staff HTTP ${staffSignVoided.status}, expected 409/409`,
  );

  const repeatedVoid = await api(ownerContext, "POST", `/api/proxy/contracts/${contractBId}/void`, {});
  const afterRepeatedVoid = await api(ownerContext, "GET", `/api/proxy/contracts/${contractBId}`);
  check(
    "repeatedVoidRefused409",
    repeatedVoid.status === 409 &&
      afterRepeatedVoid.body?.status === "voided" &&
      eventsOf(afterRepeatedVoid.body, "contract.voided").length === 1,
    `repeated void returned HTTP ${repeatedVoid.status}, expected 409 with one voided event`,
  );

  const voidedEvents = eventsOf(afterRepeatedVoid.body, "contract.voided");
  check(
    "voidAttributionRecorded",
    voidedEvents.length === 1 &&
      voidedEvents[0].actorUserId === ownerUserId &&
      voidedEvents[0].metadata?.newStatus === "voided" &&
      voidedEvents[0].metadata?.proposalId === proposalB,
    "contract.voided event did not attribute the staff actor",
  );

  // Concurrency (contract C): parallel portal sign vs staff void —
  // exactly one wins (200), the other refuses 409, the final status
  // matches the winner, and exactly one terminal event exists. Which
  // side wins is not asserted; both-200 or both-409 is a product defect.
  const [raceSign, raceVoid] = await Promise.all([
    api(portal.context, "POST", `/api/customer-portal/contracts/${contractCId}/sign`, {
      signerName: customerName,
      signatureDataUrl: probeSignatureDataUrl,
    }),
    api(ownerContext, "POST", `/api/proxy/contracts/${contractCId}/void`, {}),
  ]);
  const raceAfter = await api(ownerContext, "GET", `/api/proxy/contracts/${contractCId}`);
  const raceStatuses = [raceSign.status, raceVoid.status].sort((a, b) => a - b);
  const raceWinnerStatus = raceSign.status === 200 ? "signed" : "voided";
  const raceTerminalEvents =
    eventsOf(raceAfter.body, "contract.signed").length + eventsOf(raceAfter.body, "contract.voided").length;
  check(
    "concurrentSignVoidExactlyOneWins",
    raceStatuses[0] === 200 &&
      raceStatuses[1] === 409 &&
      raceAfter.body?.status === raceWinnerStatus &&
      raceTerminalEvents === 1,
    `concurrent sign/void returned sign HTTP ${raceSign.status}, void HTTP ${raceVoid.status}, final status=${raceAfter.body?.status ?? "missing"}, terminal events=${raceTerminalEvents}`,
  );
  report.records.raceWinner = raceWinnerStatus;

  // Audit history: created -> terminal, complete and ordered by
  // occurredAt, with distinct actors (DTO events arrive newest-first).
  const orderedTypes = (contract) =>
    [...(contract?.events ?? [])]
      .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
      .map((entry) => entry.eventType);
  check(
    "auditHistoryCompleteOrdered",
    JSON.stringify(orderedTypes(afterVoidSigned.body)) === JSON.stringify(["contract.created", "contract.signed"]) &&
      JSON.stringify(orderedTypes(afterRepeatedVoid.body)) === JSON.stringify(["contract.created", "contract.voided"]) &&
      eventsOf(afterVoidSigned.body, "contract.created")[0].actorUserId === ownerUserId &&
      eventsOf(afterRepeatedVoid.body, "contract.created")[0].actorUserId === ownerUserId,
    "contract audit history was incomplete or out of order",
  );

  // Contractor view refreshes to each terminal truth. Completion copy is
  // sentence-case body text; eyebrow labels are CSS-uppercased.
  for (const viewport of [viewport1440, viewport390]) {
    await ownerPage.goto(new URL(`/projects/${projectId}/contracts/${contractAId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: ownerPage,
      viewport,
      sequence: "09x",
      checkpointName: "s055-staff-signed",
      expectedTexts: ["Contract overview", "Signed and ready for invoicing", "Signature audit", customerName, expectedTotalText],
      outDir,
      report,
    });
  }
  checks.contractorViewRefreshesToSigned = true;
  const staffSignedText = await bodyText(ownerPage);

  for (const viewport of [viewport1440, viewport390]) {
    await ownerPage.goto(new URL(`/projects/${projectId}/contracts/${contractBId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: ownerPage,
      viewport,
      sequence: "09y",
      checkpointName: "s055-staff-voided",
      expectedTexts: ["Contract overview", "Voided", expectedTotalText],
      outDir,
      report,
    });
    const staffVoidedText = await bodyText(ownerPage);
    if (staffVoidedText.includes("Awaiting customer signature") || staffVoidedText.includes("Sign contract")) {
      throw new Error(`voided staff contract still presents as awaiting signature at ${viewport.name}px`);
    }
  }
  checks.contractorViewRefreshesToVoided = true;

  // Portal voided truth: voided copy, never "Signed on Not recorded",
  // and no signing offer.
  for (const viewport of [viewport768, viewport390]) {
    await portal.page.goto(new URL(`/customer-portal/contracts/${contractBId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: portal.page,
      viewport,
      sequence: "09z",
      checkpointName: "s055-portal-voided",
      expectedTexts: ["Contract review", scope, expectedTotalPattern, "voided"],
      outDir,
      report,
    });
    const portalVoidedText = await bodyText(portal.page);
    if (portalVoidedText.includes("Signed on") || portalVoidedText.includes("Sign contract")) {
      throw new Error(`voided portal contract presents a signature claim or signing offer at ${viewport.name}px`);
    }
  }
  checks.portalVoidedTruthfulCopy = true;
  const portalVoidedText = await bodyText(portal.page);

  // Rendered signed/voided evidence: staff + portal PDFs carry the same
  // project/scope/amount truth; signed names the signer, voided makes no
  // signature claim.
  const staffSignedPdf = await verifyContractPdfDownload({
    request: ownerContext.request,
    baseUrl: parsedBaseUrl.origin,
    contractId: contractAId,
  });
  const portalSignedPdf = await verifyContractPdfDownload({
    request: portal.context.request,
    baseUrl: parsedBaseUrl.origin,
    contractId: contractAId,
    portal: true,
  });
  const signedPdfOk = (pdf) =>
    pdfProseIncludes(pdf.text, projectName) &&
    pdfProseIncludes(pdf.text, scope) &&
    pdfProseIncludes(pdf.text, expectedTotalText) &&
    pdfProseIncludes(pdf.text, `Signed by: ${customerName}`) &&
    pdfProseIncludes(pdf.text, "Signed — no further action required");
  check(
    "signedContractPdfRenders",
    signedPdfOk(staffSignedPdf) && signedPdfOk(portalSignedPdf),
    "signed contract PDF did not render project/scope/amount/signer truth from both routes",
  );
  report.records.signedPdfSha256 = staffSignedPdf.sha256;

  const staffVoidedPdf = await verifyContractPdfDownload({
    request: ownerContext.request,
    baseUrl: parsedBaseUrl.origin,
    contractId: contractBId,
  });
  const portalVoidedPdf = await verifyContractPdfDownload({
    request: portal.context.request,
    baseUrl: parsedBaseUrl.origin,
    contractId: contractBId,
    portal: true,
  });
  const voidedPdfOk = (pdf) =>
    pdfProseIncludes(pdf.text, projectName) &&
    pdfProseIncludes(pdf.text, expectedTotalText) &&
    pdfProseIncludes(pdf.text, "This contract has been voided. No signature is required.") &&
    !pdfProseIncludes(pdf.text, "Signed by:");
  check(
    "voidedContractPdfRenders",
    voidedPdfOk(staffVoidedPdf) && voidedPdfOk(portalVoidedPdf),
    "voided contract PDF did not render voided truth without a signature claim from both routes",
  );
  report.records.voidedPdfSha256 = staffVoidedPdf.sha256;

  // Cross-tenant: a run-created synthetic contract in the foreign tenant
  // (no BETA_RC_FOREIGN_CONTRACT_ID secret exists or is required; the
  // foreign owner runs the full upstream chain in its own tenant) is
  // proven to exist by positive control, then must stay invisible and
  // non-actionable for the smoke owner and the portal customer. The
  // foreign owner voids the synthetic after the probes.
  const foreignContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(foreignContext);
  const foreignPage = await foreignContext.newPage();
  await signIn(foreignPage, parsedBaseUrl, foreignOwnerEmail, foreignOwnerPassword, "foreign owner");
  const foreignSeeded = await seedFinalizedEstimate(foreignContext, "foreign", {
    customerName: `S055 Foreign Customer ${suffix}`,
    customerEmail: `s055-foreign-${suffix}@example.invalid`,
    projectName: `S055 Foreign Project ${suffix}`,
    siteAddress: "550 Foreign Evidence Way",
  });
  const foreignProposalId = await createSentProposal(foreignContext, foreignSeeded.estimateId, "foreign");
  const foreignAccepted = await api(foreignContext, "POST", `/api/proxy/proposals/${foreignProposalId}/accept`, {
    signerName: `S055 Foreign Customer ${suffix}`,
    signatureDataUrl: probeSignatureDataUrl,
  });
  if (foreignAccepted.status !== 200 || foreignAccepted.body?.status !== "accepted") {
    throw new Error(`S055 foreign proposal acceptance failed: HTTP ${foreignAccepted.status}`);
  }
  const foreignContract = await api(foreignContext, "POST", "/api/proxy/contracts", {
    proposalId: foreignProposalId,
    termsText,
  });
  if (foreignContract.status !== 201 || !uuidPattern.test(foreignContract.body?.id ?? "")) {
    throw new Error(`S055 foreign contract creation failed: HTTP ${foreignContract.status}`);
  }
  const foreignContractId = foreignContract.body.id;
  report.records.foreignContractId = foreignContractId;

  const foreignProof = await verifyForeignContractIsolation({
    baseUrl: parsedBaseUrl.origin,
    contractId: foreignContractId,
    expectedOwnerOrgId: foreignOwnerOrgId,
    smokeRequest: ownerContext.request,
    ownerRequest: foreignContext.request,
  });
  report.foreignContractFixture = foreignProof;
  check(
    "foreignContractFixtureVerified",
    foreignProof.passed === true &&
      foreignProof.fixtureVerified === true &&
      foreignProof.contractId === foreignContractId &&
      foreignProof.ownerOrgId.toLowerCase() === foreignOwnerOrgId.toLowerCase() &&
      foreignProof.smokeOrgId.toLowerCase() === expectedOrgId.toLowerCase() &&
      denied(foreignProof.apiStatus),
    "foreign contract fixture existence and distinct tenant ownership were not proven",
  );

  const foreignSign = await api(ownerContext, "POST", `/api/proxy/contracts/${foreignContractId}/sign`, signProbeBody(customerName));
  const foreignVoid = await api(ownerContext, "POST", `/api/proxy/contracts/${foreignContractId}/void`, {});
  const foreignPdf = await ownerContext.request.get(
    new URL(`/api/documents/contracts/${foreignContractId}/pdf`, parsedBaseUrl).toString(),
    { maxRedirects: 0, timeout: 60_000 },
  );
  const foreignAfter = await api(foreignContext, "GET", `/api/proxy/contracts/${foreignContractId}`);
  check(
    "foreignContractInvisibleNonActionable",
    denied(foreignProof.apiStatus) &&
      denied(foreignSign.status) &&
      denied(foreignVoid.status) &&
      denied(foreignPdf.status()) &&
      foreignAfter.status === 200 &&
      foreignAfter.body?.status === "sent" &&
      eventsOf(foreignAfter.body, "contract.signed").length === 0 &&
      eventsOf(foreignAfter.body, "contract.voided").length === 0,
    `foreign contract was reachable: read HTTP ${foreignProof.apiStatus}, sign HTTP ${foreignSign.status}, void HTTP ${foreignVoid.status}, pdf HTTP ${foreignPdf.status()}`,
  );

  const portalForeignRead = await api(portal.context, "GET", `/api/customer-portal/contracts/${foreignContractId}`);
  const portalForeignSign = await api(portal.context, "POST", `/api/customer-portal/contracts/${foreignContractId}/sign`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  const portalForeignPdf = await portal.context.request.get(
    new URL(`/api/customer-portal/contracts/${foreignContractId}/pdf`, parsedBaseUrl).toString(),
    { maxRedirects: 0, timeout: 60_000 },
  );
  await portal.page.goto(new URL(`/customer-portal/contracts/${foreignContractId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const portalForeignText = await bodyText(portal.page);
  check(
    "portalForeignContractDenied",
    denied(portalForeignRead.status) &&
      denied(portalForeignSign.status) &&
      denied(portalForeignPdf.status()) &&
      portalForeignText.includes("Portal access required") &&
      !portalForeignText.includes(expectedTotalText),
    `portal foreign contract was reachable: read HTTP ${portalForeignRead.status}, sign HTTP ${portalForeignSign.status}, pdf HTTP ${portalForeignPdf.status()}`,
  );

  // Clean up the foreign synthetic through its own tenant owner.
  const foreignCleanup = await api(foreignContext, "POST", `/api/proxy/contracts/${foreignContractId}/void`, {});
  if (foreignCleanup.status !== 200 || foreignCleanup.body?.status !== "voided") {
    throw new Error(`S055 foreign contract cleanup void failed: HTTP ${foreignCleanup.status}`);
  }

  // Bounded scope: signing created no downstream invoice/payment record
  // on the synthetic project (S058 owns that vertical).
  const projectRead = await api(ownerContext, "GET", `/api/proxy/projects/${projectId}`);
  check(
    "noDownstreamInvoiceCreated",
    projectRead.status === 200 &&
      Array.isArray(projectRead.body?.invoices) &&
      projectRead.body.invoices.length === 0,
    `downstream invoices appeared on the S055 project: invoices=${projectRead.body?.invoices?.length ?? "missing"}`,
  );

  // ADR-007 boundary across every rendered surface captured above.
  check(
    "noLegalOverclaimCopy",
    !legalOverclaimPattern.test(staffSignedText) &&
      !legalOverclaimPattern.test(portalVoidedText) &&
      !legalOverclaimPattern.test(staffSignedPdf.text) &&
      !legalOverclaimPattern.test(staffVoidedPdf.text),
    "rendered contract copy claims stronger legal status than ADR-007 permits",
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S055 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s055-contract-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s055-contract-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S055 contract evidence PASS — accepted-proposal contract creation, cent-exact freeze, portal review/signature with attribution, terminal-refusal and concurrency fail-closed, audit history, staff refresh, signed/voided PDF truth, permission and cross-tenant denial verified");
