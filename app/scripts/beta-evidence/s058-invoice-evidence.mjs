import { betaBrowserLaunchOptions, safeEvidenceError } from "./lib/browser-runtime.mjs";
// S058 — certify the invoice readiness -> creation -> issue -> partial/full
// payment -> derived overdue -> voiding -> zero-balance reconciliation
// contract over the already-shipped surfaces, reusing the TEST Org smoke
// owner, the S056 technician fixture (billing.read without billing.write),
// and the foreign-owner fixture: an invoice cannot price from a draft
// estimate or an unaccepted proposal and cannot be created without a
// pricing source; the accepted proposal's sell price and tax transfer
// cent-exact into the invoice (API-asserted; rendered text is asserted
// whole-dollar only); staff send records the issue state; the customer
// portal presents the same amounts and marks the invoice viewed; a partial
// payment leaves a cent-safe remaining balance and blocks voiding; a past-
// due unpaid invoice derives overdue (never persisted) and can be voided
// while unpaid, with repeated void refused; the final payment reconciles
// to zero balance and a paid invoice cannot void; technician billing
// writes are forbidden; a run-created foreign-tenant invoice (positive-
// control verified, no new fixture secret) stays invisible and
// non-actionable for staff and portal; and terminal payment safety fails
// closed: concurrent final payments record exactly one payment, an
// overpayment is refused, and payments after paid/voided are refused.
// Synthetic records only; no real invoice, payment, or customer-money
// action. This script never persists storage state and never logs
// credentials or portal tokens. Missing fixtures fail closed; no identity
// is ever substituted.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { assertApprovedRcUrl } from "./lib/rc-target.mjs";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";
import { verifyForeignInvoiceIsolation } from "./lib/foreign-invoice.mjs";
import {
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
// The S056 synthetic technician fixture is reused unchanged for S058
// permission-failure proof; the secret names stay the S056 names so no new
// fixture secret is invented. Technician carries billing.read, not
// billing.write (app/domain/contracts.ts rolePermissions).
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
  console.error(`::error::[s058-invoice-evidence] ${message}`);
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
  if (!value) fail(`${name} is required for S058 invoice evidence.`);
}
if (!uuidPattern.test(foreignOwnerOrgId)) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must identify the foreign fixture tenant before S058 capture.");
}
if (foreignOwnerOrgId.toLowerCase() === String(expectedOrgId).toLowerCase()) {
  fail("BETA_FOREIGN_OWNER_ORG_ID must differ from BETA_SMOKE_ORG_ID; the foreign invoice must live in a distinct tenant.");
}
if (!allowMutations) fail("BETA_ALLOW_MUTATIONS=true is required for S058 invoice evidence.");
if (evidenceViewports.length !== requiredViewportNames.length) {
  fail("Required S058 evidence viewports 1440/1024/768/390 are not available in the canonical viewport set.");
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
  invoiceFromDraftEstimateRefused409: false,
  invoiceFromUnacceptedProposalRefused409: false,
  invoiceWithoutPricingSourceRefused400: false,
  estimateFinalizedCentExact: false,
  proposalAcceptedCentExact: false,
  invoiceCreatedFromAcceptedProposalCentExact: false,
  paymentOnDraftInvoiceRefused409: false,
  invoiceSendIssueState: false,
  repeatedSendRefused409: false,
  portalInvoiceApiSameAmounts: false,
  portalViewMarksViewed: false,
  portalInvoiceReview1440: false,
  portalInvoiceReview1024: false,
  portalInvoiceReview768: false,
  portalInvoiceReview390: false,
  partialPaymentCentSafeRemaining: false,
  partiallyPaidVoidRefused409: false,
  staffPartiallyPaidView1440: false,
  staffPartiallyPaidView390: false,
  technicianBillingWriteForbidden403: false,
  overdueDerivedPastDueBalance: false,
  staffOverdueView1440: false,
  staffOverdueView390: false,
  voidUnpaidInvoiceSucceeds: false,
  repeatedVoidRefused409: false,
  fullPaymentZeroBalanceReconciliation: false,
  paidInvoiceVoidRefused409: false,
  staffPaidView1440: false,
  staffPaidView390: false,
  portalPaidSameTruth768: false,
  portalPaidSameTruth390: false,
  invoiceAuditDeliveriesAttributed: false,
  foreignInvoiceFixtureVerified: false,
  foreignInvoiceInvisibleNonActionable: false,
  portalForeignInvoiceDenied: false,
  concurrentFinalPaymentFailsClosed: false,
  overpaymentRefused409: false,
  paymentAfterPaidRefused409: false,
  paymentOnVoidedRefused409: false,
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
const customerName = `S058 Invoice Customer ${suffix}`;
const customerEmail = `s058-${suffix}@example.invalid`;
const projectName = `S058 Invoice Project ${suffix}`;
const scope = `S058 certification scope ${suffix}: remove glued-down linoleum and install the flooring material allowance.`;
// The canonical fixed-price estimate (capture-evidence.mjs / S054): labor
// 850 x 1.25 + taxable material 850 x 4.75 = 510000c subtotal cost;
// +10% overhead, 20% markup, 7% tax on the taxable share = 710507c sell
// total, 37307c tax, 673200c pre-tax.
const expectedTotalCents = 710507;
const expectedTaxCents = 37307;
const expectedSubtotalCents = 673200;
// Rendered UI is asserted whole-dollar only (Billy's Dec 21 portal-totals
// decision); cent-exactness stays API-asserted.
const expectedTotalText = "$7,105";
const partialCents = 200001;
const remainingCents = expectedTotalCents - partialCents;
const expectedRemainingText = "$5,105";
const probeSignatureDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const deliveriesOf = (invoice, eventType) =>
  (invoice?.deliveries ?? []).filter((entry) => entry.eventType === eventType);
const futureDueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
const pastDueDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

function paymentBody(amountCents, label) {
  return {
    amount: amountCents / 100,
    paymentDate: new Date().toISOString(),
    method: "S058 synthetic check",
    reference: `s058-${label}-${suffix}`,
  };
}

// Issue a customer portal magic link through the shipped staff path and
// redeem it in a fresh browser context exactly as the customer would
// (mirrors s054-proposal-evidence.mjs). The raw token lives only in this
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

async function queueItem(ownerContext, query, invoiceId) {
  const queue = await api(ownerContext, "GET", `/api/proxy/invoices?${query}&limit=50`);
  if (queue.status !== 200 || !Array.isArray(queue.body?.items)) {
    throw new Error(`invoice queue assertion failed: HTTP ${queue.status} for ${query}`);
  }
  return queue.body.items.find((entry) => entry.id === invoiceId) ?? null;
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

  // Customer + project + priced draft estimate through the shipped API
  // proxy contracts, mirroring the canonical fixed-price flow (S054).
  const customer = await api(ownerContext, "POST", "/api/proxy/customers", {
    name: customerName,
    email: customerEmail,
  });
  if (customer.status !== 201 || !uuidPattern.test(customer.body?.id ?? "")) {
    throw new Error(`S058 customer creation failed: HTTP ${customer.status}`);
  }
  const customerId = customer.body.id;

  const project = await api(ownerContext, "POST", "/api/proxy/projects", {
    customerId,
    name: projectName,
    jobType: "S058 certification",
    siteAddress: "580 Invoice Evidence Way",
    simpleScope: scope,
  });
  if (project.status !== 201 || !uuidPattern.test(project.body?.id ?? "") || project.body?.customerId !== customerId) {
    throw new Error(`S058 project creation failed: HTTP ${project.status}`);
  }
  const projectId = project.body.id;

  const estimate = await api(ownerContext, "POST", "/api/proxy/estimates", { projectId });
  if (estimate.status !== 201 || !uuidPattern.test(estimate.body?.id ?? "")) {
    throw new Error(`S058 estimate creation failed: HTTP ${estimate.status}`);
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
      throw new Error(`S058 estimate line "${line.description}" failed: HTTP ${added.status}`);
    }
  }
  const overheadTax = await api(ownerContext, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    overheadPct: 10,
    taxPct: 7,
  });
  if (overheadTax.status !== 200) {
    throw new Error(`S058 overhead/tax save failed: HTTP ${overheadTax.status}`);
  }
  const markup = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/pricing-mode`, {
    mode: "markup",
    markupPct: 20,
  });
  if (markup.status !== 200) {
    throw new Error(`S058 markup save failed: HTTP ${markup.status}`);
  }

  // Readiness: an invoice cannot price from a draft estimate
  // (InvoicesService.resolveLineItems: draft estimate -> 409).
  const draftEstimateInvoice = await api(ownerContext, "POST", "/api/proxy/invoices", {
    projectId,
    estimateId,
  });
  check(
    "invoiceFromDraftEstimateRefused409",
    draftEstimateInvoice.status === 409,
    `invoice from draft estimate returned HTTP ${draftEstimateInvoice.status}, expected 409`,
  );

  const checklist = await api(ownerContext, "PATCH", `/api/proxy/estimates/${estimateId}`, {
    exclusionsReviewed: true,
    priceSourcesReviewed: true,
  });
  if (checklist.status !== 200) {
    throw new Error(`S058 readiness checklist save failed: HTTP ${checklist.status}`);
  }
  const finalized = await api(ownerContext, "POST", `/api/proxy/estimates/${estimateId}/finalize`, {});
  const finalizedEstimate = await api(ownerContext, "GET", `/api/proxy/estimates/${estimateId}`);
  check(
    "estimateFinalizedCentExact",
    finalized.status === 200 &&
      finalizedEstimate.status === 200 &&
      finalizedEstimate.body?.status === "ready" &&
      cents(finalizedEstimate.body?.subtotalCost) === 510000 &&
      cents(finalizedEstimate.body?.preTaxTotalPrice) === expectedSubtotalCents &&
      cents(finalizedEstimate.body?.taxAmount) === expectedTaxCents &&
      cents(finalizedEstimate.body?.totalPrice) === expectedTotalCents,
    `estimate finalization assertion failed: finalize HTTP ${finalized.status}, status=${finalizedEstimate.body?.status ?? "missing"}, totalCents=${cents(finalizedEstimate.body?.totalPrice)}`,
  );

  // Proposal from the finalized estimate; an invoice cannot price from it
  // until it is accepted (resolvePricingProposal: non-accepted -> 409),
  // and a project-only invoice with no pricing source is refused 400.
  const proposal = await api(ownerContext, "POST", "/api/proxy/proposals", {
    estimateId,
    scopeOfWork: scope,
  });
  if (proposal.status !== 201 || !uuidPattern.test(proposal.body?.id ?? "")) {
    throw new Error(`S058 proposal creation failed: HTTP ${proposal.status}`);
  }
  const proposalId = proposal.body.id;
  report.records.proposalId = proposalId;

  const unacceptedInvoice = await api(ownerContext, "POST", "/api/proxy/invoices", {
    projectId,
    proposalId,
  });
  check(
    "invoiceFromUnacceptedProposalRefused409",
    unacceptedInvoice.status === 409,
    `invoice from unaccepted proposal returned HTTP ${unacceptedInvoice.status}, expected 409`,
  );

  const sourcelessInvoice = await api(ownerContext, "POST", "/api/proxy/invoices", { projectId });
  check(
    "invoiceWithoutPricingSourceRefused400",
    sourcelessInvoice.status === 400,
    `invoice without pricing source returned HTTP ${sourcelessInvoice.status}, expected 400`,
  );

  const sentProposal = await api(ownerContext, "POST", `/api/proxy/proposals/${proposalId}/send`, {});
  if (sentProposal.status !== 200) {
    throw new Error(`S058 proposal send failed: HTTP ${sentProposal.status}`);
  }
  const acceptedProposal = await api(ownerContext, "POST", `/api/proxy/proposals/${proposalId}/accept`, {
    signerName: customerName,
    signatureDataUrl: probeSignatureDataUrl,
  });
  check(
    "proposalAcceptedCentExact",
    acceptedProposal.status === 200 &&
      acceptedProposal.body?.status === "accepted" &&
      cents(acceptedProposal.body?.finalPrice) === expectedTotalCents,
    `proposal acceptance assertion failed: HTTP ${acceptedProposal.status}, status=${acceptedProposal.body?.status ?? "missing"}`,
  );

  // Main invoice priced from the accepted proposal alone: the estimate is
  // derived from the proposal link, the sell total and tax transfer
  // cent-exact, and allocated lines reconcile to the pre-tax subtotal.
  const created = await api(ownerContext, "POST", "/api/proxy/invoices", {
    projectId,
    proposalId,
    dueDate: futureDueDate,
  });
  if (created.status !== 201 || !uuidPattern.test(created.body?.id ?? "")) {
    throw new Error(`S058 invoice creation failed: HTTP ${created.status}`);
  }
  const invoiceId = created.body.id;
  report.records.invoiceId = invoiceId;
  const lineTotalCents = (created.body.lineItems ?? []).reduce((sum, line) => sum + cents(line.lineTotal), 0);
  check(
    "invoiceCreatedFromAcceptedProposalCentExact",
    created.body.projectId === projectId &&
      created.body.estimateId === estimateId &&
      created.body.proposalId === proposalId &&
      created.body.status === "draft" &&
      cents(created.body.amount) === expectedTotalCents &&
      cents(created.body.subtotal) === expectedSubtotalCents &&
      Number(created.body.taxPct) === 7 &&
      cents(created.body.taxAmount) === expectedTaxCents &&
      cents(created.body.paidAmount) === 0 &&
      cents(created.body.balanceDue) === expectedTotalCents &&
      (created.body.lineItems ?? []).length === 2 &&
      lineTotalCents === expectedSubtotalCents &&
      deliveriesOf(created.body, "invoice.created").length === 1 &&
      deliveriesOf(created.body, "invoice.created")[0].actorUserId === ownerUserId,
    `invoice creation fidelity assertion failed: status=${created.body.status}, amountCents=${cents(created.body.amount)}, taxCents=${cents(created.body.taxAmount)}, lineTotalCents=${lineTotalCents}`,
  );
  report.amountsCents = {
    amount: cents(created.body.amount),
    subtotal: cents(created.body.subtotal),
    taxAmount: cents(created.body.taxAmount),
    partial: partialCents,
    remaining: remainingCents,
  };

  // A payment cannot be recorded against a draft invoice
  // (CrmService.createPayment: draft -> 409, before any payment row).
  const draftPayment = await api(
    ownerContext,
    "POST",
    `/api/proxy/invoices/${invoiceId}/payments`,
    paymentBody(partialCents, "draft-probe"),
  );
  const afterDraftPayment = await api(ownerContext, "GET", `/api/proxy/invoices/${invoiceId}`);
  check(
    "paymentOnDraftInvoiceRefused409",
    draftPayment.status === 409 &&
      afterDraftPayment.body?.status === "draft" &&
      cents(afterDraftPayment.body?.paidAmount) === 0 &&
      (afterDraftPayment.body?.payments ?? []).length === 0,
    `payment on draft invoice returned HTTP ${draftPayment.status}, expected 409 with no recorded payment`,
  );

  // Issue (send): draft -> sent with sentAt and a staff-attributed
  // invoice.sent delivery; a repeated send is refused 409.
  const sent = await api(ownerContext, "POST", `/api/proxy/invoices/${invoiceId}/send`, {});
  check(
    "invoiceSendIssueState",
    sent.status === 200 &&
      sent.body?.status === "sent" &&
      typeof sent.body?.sentAt === "string" &&
      cents(sent.body?.balanceDue) === expectedTotalCents &&
      deliveriesOf(sent.body, "invoice.sent").length === 1 &&
      deliveriesOf(sent.body, "invoice.sent")[0].actorUserId === ownerUserId &&
      deliveriesOf(sent.body, "invoice.sent")[0].recipientEmail === customerEmail &&
      deliveriesOf(sent.body, "invoice.sent")[0].metadata?.previousStatus === "draft" &&
      deliveriesOf(sent.body, "invoice.sent")[0].metadata?.newStatus === "sent",
    `invoice send assertion failed: HTTP ${sent.status}, status=${sent.body?.status ?? "missing"}`,
  );

  const repeatedSend = await api(ownerContext, "POST", `/api/proxy/invoices/${invoiceId}/send`, {});
  const afterRepeatedSend = await api(ownerContext, "GET", `/api/proxy/invoices/${invoiceId}`);
  check(
    "repeatedSendRefused409",
    repeatedSend.status === 409 &&
      afterRepeatedSend.body?.status === "sent" &&
      deliveriesOf(afterRepeatedSend.body, "invoice.sent").length === 1,
    `repeated invoice send returned HTTP ${repeatedSend.status}, expected 409 with one sent delivery`,
  );

  // Customer presentation: the portal invoice API carries the same
  // cent-exact truth and the portal view marks the invoice viewed.
  const portal = await openPortalSession(browser, ownerContext, customerId, contexts);
  const portalInvoice = await api(portal.context, "GET", `/api/customer-portal/invoices/${invoiceId}`);
  check(
    "portalInvoiceApiSameAmounts",
    portalInvoice.status === 200 &&
      portalInvoice.body?.id === invoiceId &&
      cents(portalInvoice.body?.amount) === expectedTotalCents &&
      cents(portalInvoice.body?.subtotal) === expectedSubtotalCents &&
      cents(portalInvoice.body?.taxAmount) === expectedTaxCents &&
      cents(portalInvoice.body?.paidAmount) === 0 &&
      cents(portalInvoice.body?.balanceDue) === expectedTotalCents,
    `portal invoice API assertion failed: HTTP ${portalInvoice.status}, status=${portalInvoice.body?.status ?? "missing"}`,
  );
  check(
    "portalViewMarksViewed",
    portalInvoice.body?.status === "viewed" && typeof portalInvoice.body?.viewedAt === "string",
    `portal view did not mark the invoice viewed: status=${portalInvoice.body?.status ?? "missing"}`,
  );

  const portalReviewTexts = [
    `Invoice #${created.body.invoiceNumber}`,
    "Invoice summary",
    projectName,
    "Balance due",
    expectedTotalText,
    "Payment history",
    "No recorded payments yet.",
  ];
  for (const viewport of evidenceViewports) {
    await portal.page.goto(new URL(`/customer-portal/invoices/${invoiceId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: portal.page,
      viewport,
      sequence: "09q",
      checkpointName: "s058-portal-invoice",
      expectedTexts: portalReviewTexts,
      outDir,
      report,
    });
    checks[`portalInvoiceReview${viewport.name}`] = true;
  }

  // Partial payment: cent-safe remaining balance; the persisted status
  // stays viewed while the queue's partiallyPaid predicate and the staff
  // display derive the partial state from recorded payments.
  const partial = await api(
    ownerContext,
    "POST",
    `/api/proxy/invoices/${invoiceId}/payments`,
    paymentBody(partialCents, "partial"),
  );
  const afterPartial = await api(ownerContext, "GET", `/api/proxy/invoices/${invoiceId}`);
  const partialQueueItem = await queueItem(ownerContext, "partiallyPaid=true", invoiceId);
  const partialPayments = await api(ownerContext, "GET", `/api/proxy/invoices/${invoiceId}/payments`);
  check(
    "partialPaymentCentSafeRemaining",
    partial.status === 201 &&
      cents(partial.body?.amount) === partialCents &&
      afterPartial.body?.status === "viewed" &&
      cents(afterPartial.body?.paidAmount) === partialCents &&
      cents(afterPartial.body?.balanceDue) === remainingCents &&
      (afterPartial.body?.payments ?? []).length === 1 &&
      Array.isArray(partialPayments.body) &&
      partialPayments.body.length === 1 &&
      cents(partialPayments.body[0]?.amount) === partialCents &&
      partialQueueItem !== null &&
      cents(partialQueueItem.paidAmount) === partialCents &&
      cents(partialQueueItem.balanceDue) === remainingCents,
    `partial payment assertion failed: HTTP ${partial.status}, status=${afterPartial.body?.status ?? "missing"}, paidCents=${cents(afterPartial.body?.paidAmount)}, balanceCents=${cents(afterPartial.body?.balanceDue)}`,
  );

  // A partially-paid invoice cannot be voided (recorded payment exists).
  const partialVoid = await api(ownerContext, "POST", `/api/proxy/invoices/${invoiceId}/void`, {});
  const afterPartialVoid = await api(ownerContext, "GET", `/api/proxy/invoices/${invoiceId}`);
  check(
    "partiallyPaidVoidRefused409",
    partialVoid.status === 409 &&
      afterPartialVoid.body?.status === "viewed" &&
      cents(afterPartialVoid.body?.balanceDue) === remainingCents &&
      deliveriesOf(afterPartialVoid.body, "invoice.voided").length === 0,
    `void of partially-paid invoice returned HTTP ${partialVoid.status}, expected 409 with balance unchanged`,
  );

  const viewport1440 = evidenceViewports.find((viewport) => viewport.name === "1440");
  const viewport768 = evidenceViewports.find((viewport) => viewport.name === "768");
  const viewport390 = evidenceViewports.find((viewport) => viewport.name === "390");
  for (const viewport of [viewport1440, viewport390]) {
    await ownerPage.goto(new URL(`/projects/${projectId}/invoices/${invoiceId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: ownerPage,
      viewport,
      sequence: "09r",
      checkpointName: "s058-staff-partially-paid",
      expectedTexts: [
        `Invoice #${created.body.invoiceNumber}`,
        "Partially Paid",
        "Invoice total",
        expectedTotalText,
        "Balance due",
        expectedRemainingText,
        "1 recorded payment",
      ],
      outDir,
      report,
    });
    checks[`staffPartiallyPaidView${viewport.name}`] = true;
  }

  // Overdue + void path on a second estimate-derived invoice with a past
  // due date: draft is not overdue; once sent with balance > 0 the API
  // derives overdue, the queue overdue predicate selects it, and the
  // portal presents the same derived state.
  const overdueCreated = await api(ownerContext, "POST", "/api/proxy/invoices", {
    projectId,
    estimateId,
    dueDate: pastDueDate,
  });
  if (overdueCreated.status !== 201 || !uuidPattern.test(overdueCreated.body?.id ?? "")) {
    throw new Error(`S058 overdue invoice creation failed: HTTP ${overdueCreated.status}`);
  }
  const overdueInvoiceId = overdueCreated.body.id;
  report.records.overdueInvoiceId = overdueInvoiceId;

  // Permission failures: the technician (billing.read, no billing.write)
  // can read the invoice but every billing write is forbidden 403 —
  // create, send (the still-draft overdue invoice), payment, and void.
  const technicianRead = await api(technicianContext, "GET", `/api/proxy/invoices/${invoiceId}`);
  const technicianCreate = await api(technicianContext, "POST", "/api/proxy/invoices", {
    projectId,
    lineItems: [{ description: "S058 technician probe", quantity: 1, unitOfMeasure: "job", unitPrice: 1 }],
  });
  const technicianSend = await api(technicianContext, "POST", `/api/proxy/invoices/${overdueInvoiceId}/send`, {});
  const technicianPayment = await api(
    technicianContext,
    "POST",
    `/api/proxy/invoices/${invoiceId}/payments`,
    paymentBody(100, "technician-probe"),
  );
  const technicianVoid = await api(technicianContext, "POST", `/api/proxy/invoices/${invoiceId}/void`, {});
  check(
    "technicianBillingWriteForbidden403",
    technicianRead.status === 200 &&
      technicianCreate.status === 403 &&
      technicianSend.status === 403 &&
      technicianPayment.status === 403 &&
      technicianVoid.status === 403,
    `technician billing boundary assertion failed: read HTTP ${technicianRead.status}, create HTTP ${technicianCreate.status}, send HTTP ${technicianSend.status}, payment HTTP ${technicianPayment.status}, void HTTP ${technicianVoid.status}`,
  );

  const overdueSent = await api(ownerContext, "POST", `/api/proxy/invoices/${overdueInvoiceId}/send`, {});
  const overdueQueueItem = await queueItem(ownerContext, "overdue=true", overdueInvoiceId);
  const portalOverdue = await api(portal.context, "GET", `/api/customer-portal/invoices/${overdueInvoiceId}`);
  check(
    "overdueDerivedPastDueBalance",
    overdueCreated.body.status === "draft" &&
      overdueSent.status === 200 &&
      overdueSent.body?.status === "overdue" &&
      cents(overdueSent.body?.balanceDue) === expectedTotalCents &&
      overdueQueueItem !== null &&
      overdueQueueItem.status === "overdue" &&
      cents(overdueQueueItem.balanceDue) === expectedTotalCents &&
      portalOverdue.status === 200 &&
      portalOverdue.body?.status === "overdue" &&
      cents(portalOverdue.body?.balanceDue) === expectedTotalCents,
    `derived overdue assertion failed: send HTTP ${overdueSent.status}, status=${overdueSent.body?.status ?? "missing"}, portal status=${portalOverdue.body?.status ?? "missing"}`,
  );

  for (const viewport of [viewport1440, viewport390]) {
    await ownerPage.goto(
      new URL(`/projects/${projectId}/invoices/${overdueInvoiceId}`, parsedBaseUrl).toString(),
      { waitUntil: "networkidle", timeout: 60_000 },
    );
    await captureSurface({
      page: ownerPage,
      viewport,
      sequence: "09s",
      checkpointName: "s058-staff-overdue",
      expectedTexts: [
        `Invoice #${overdueCreated.body.invoiceNumber}`,
        "Overdue",
        "Invoice total",
        expectedTotalText,
        "Balance due",
      ],
      outDir,
      report,
    });
    checks[`staffOverdueView${viewport.name}`] = true;
  }

  // Voiding an unpaid invoice succeeds and removes it from the overdue
  // queue; a repeated void is refused 409.
  const voided = await api(ownerContext, "POST", `/api/proxy/invoices/${overdueInvoiceId}/void`, {});
  const overdueQueueAfterVoid = await queueItem(ownerContext, "overdue=true", overdueInvoiceId);
  check(
    "voidUnpaidInvoiceSucceeds",
    voided.status === 200 &&
      voided.body?.status === "voided" &&
      deliveriesOf(voided.body, "invoice.voided").length === 1 &&
      deliveriesOf(voided.body, "invoice.voided")[0].actorUserId === ownerUserId &&
      overdueQueueAfterVoid === null,
    `void assertion failed: HTTP ${voided.status}, status=${voided.body?.status ?? "missing"}`,
  );

  const repeatedVoid = await api(ownerContext, "POST", `/api/proxy/invoices/${overdueInvoiceId}/void`, {});
  const afterRepeatedVoid = await api(ownerContext, "GET", `/api/proxy/invoices/${overdueInvoiceId}`);
  check(
    "repeatedVoidRefused409",
    repeatedVoid.status === 409 &&
      afterRepeatedVoid.body?.status === "voided" &&
      deliveriesOf(afterRepeatedVoid.body, "invoice.voided").length === 1,
    `repeated void returned HTTP ${repeatedVoid.status}, expected 409 with one voided delivery`,
  );

  // Full payment reconciles the main invoice to zero balance: paid
  // status, paidAt, both recorded payments summing cent-exact to the
  // sell total, and exactly one invoice.paid delivery.
  const finalPayment = await api(
    ownerContext,
    "POST",
    `/api/proxy/invoices/${invoiceId}/payments`,
    paymentBody(remainingCents, "final"),
  );
  const afterFinal = await api(ownerContext, "GET", `/api/proxy/invoices/${invoiceId}`);
  const paidQueueItem = await queueItem(ownerContext, "status=paid", invoiceId);
  const recordedTotalCents = (afterFinal.body?.payments ?? []).reduce(
    (sum, payment) => sum + cents(payment.amount),
    0,
  );
  check(
    "fullPaymentZeroBalanceReconciliation",
    finalPayment.status === 201 &&
      cents(finalPayment.body?.amount) === remainingCents &&
      afterFinal.body?.status === "paid" &&
      typeof afterFinal.body?.paidAt === "string" &&
      cents(afterFinal.body?.paidAmount) === expectedTotalCents &&
      cents(afterFinal.body?.balanceDue) === 0 &&
      (afterFinal.body?.payments ?? []).length === 2 &&
      recordedTotalCents === expectedTotalCents &&
      deliveriesOf(afterFinal.body, "invoice.paid").length === 1 &&
      paidQueueItem !== null &&
      paidQueueItem.status === "paid" &&
      cents(paidQueueItem.balanceDue) === 0,
    `full payment reconciliation assertion failed: HTTP ${finalPayment.status}, status=${afterFinal.body?.status ?? "missing"}, paidCents=${cents(afterFinal.body?.paidAmount)}, balanceCents=${cents(afterFinal.body?.balanceDue)}`,
  );

  // A paid invoice cannot be voided.
  const paidVoid = await api(ownerContext, "POST", `/api/proxy/invoices/${invoiceId}/void`, {});
  const afterPaidVoid = await api(ownerContext, "GET", `/api/proxy/invoices/${invoiceId}`);
  check(
    "paidInvoiceVoidRefused409",
    paidVoid.status === 409 &&
      afterPaidVoid.body?.status === "paid" &&
      cents(afterPaidVoid.body?.balanceDue) === 0 &&
      deliveriesOf(afterPaidVoid.body, "invoice.voided").length === 0,
    `void of paid invoice returned HTTP ${paidVoid.status}, expected 409 with paid state unchanged`,
  );

  for (const viewport of [viewport1440, viewport390]) {
    await ownerPage.goto(new URL(`/projects/${projectId}/invoices/${invoiceId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: ownerPage,
      viewport,
      sequence: "09t",
      checkpointName: "s058-staff-paid",
      expectedTexts: [
        `Invoice #${created.body.invoiceNumber}`,
        "Paid",
        "Invoice total",
        expectedTotalText,
        "Balance due",
        "2 recorded payments",
      ],
      outDir,
      report,
    });
    checks[`staffPaidView${viewport.name}`] = true;
  }

  const portalPaid = await api(portal.context, "GET", `/api/customer-portal/invoices/${invoiceId}`);
  if (
    portalPaid.status !== 200 ||
    portalPaid.body?.status !== "paid" ||
    cents(portalPaid.body?.paidAmount) !== expectedTotalCents ||
    cents(portalPaid.body?.balanceDue) !== 0 ||
    (portalPaid.body?.payments ?? []).length !== 2
  ) {
    throw new Error(
      `portal paid assertion failed: HTTP ${portalPaid.status}, status=${portalPaid.body?.status ?? "missing"}, balanceCents=${cents(portalPaid.body?.balanceDue)}`,
    );
  }
  for (const viewport of [viewport768, viewport390]) {
    await portal.page.goto(new URL(`/customer-portal/invoices/${invoiceId}`, parsedBaseUrl).toString(), {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await captureSurface({
      page: portal.page,
      viewport,
      sequence: "09u",
      checkpointName: "s058-portal-paid",
      expectedTexts: [
        `Invoice #${created.body.invoiceNumber}`,
        "Paid",
        "Invoice summary",
        projectName,
        "Paid to date",
        expectedTotalText,
        "Balance due",
        "Payment history",
        "Recorded",
      ],
      outDir,
      report,
    });
    checks[`portalPaidSameTruth${viewport.name}`] = true;
  }

  // Audit attribution: created/sent/paid deliveries on the main invoice
  // and the voided delivery on the overdue invoice are each recorded
  // exactly once and attributed to the smoke owner.
  const mainAudit = await api(ownerContext, "GET", `/api/proxy/invoices/${invoiceId}`);
  const auditOk = (invoice, eventType) => {
    const events = deliveriesOf(invoice, eventType);
    return events.length === 1 && events[0].actorUserId === ownerUserId;
  };
  check(
    "invoiceAuditDeliveriesAttributed",
    auditOk(mainAudit.body, "invoice.created") &&
      auditOk(mainAudit.body, "invoice.sent") &&
      auditOk(mainAudit.body, "invoice.paid") &&
      deliveriesOf(mainAudit.body, "invoice.paid")[0].metadata?.newStatus === "paid" &&
      auditOk(afterRepeatedVoid.body, "invoice.voided"),
    "invoice audit deliveries were not recorded exactly once with staff attribution",
  );

  // Cross-tenant: a run-created synthetic invoice in the foreign tenant
  // (no BETA_RC_FOREIGN_INVOICE_ID secret exists; the foreign-owner
  // fixture is reused) is proven to exist by positive control, then must
  // stay invisible and non-actionable for the smoke owner and the portal
  // customer. The foreign owner voids the synthetic after the probes.
  const foreignContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(foreignContext);
  const foreignPage = await foreignContext.newPage();
  await signIn(foreignPage, parsedBaseUrl, foreignOwnerEmail, foreignOwnerPassword, "foreign owner");
  const foreignCustomer = await api(foreignContext, "POST", "/api/proxy/customers", {
    name: `S058 Foreign Customer ${suffix}`,
    email: `s058-foreign-${suffix}@example.invalid`,
  });
  if (foreignCustomer.status !== 201 || !uuidPattern.test(foreignCustomer.body?.id ?? "")) {
    throw new Error(`S058 foreign customer creation failed: HTTP ${foreignCustomer.status}`);
  }
  const foreignProject = await api(foreignContext, "POST", "/api/proxy/projects", {
    customerId: foreignCustomer.body.id,
    name: `S058 Foreign Project ${suffix}`,
    jobType: "S058 certification",
    siteAddress: "580 Foreign Evidence Way",
    simpleScope: scope,
  });
  if (foreignProject.status !== 201 || !uuidPattern.test(foreignProject.body?.id ?? "")) {
    throw new Error(`S058 foreign project creation failed: HTTP ${foreignProject.status}`);
  }
  const foreignInvoice = await api(foreignContext, "POST", "/api/proxy/invoices", {
    projectId: foreignProject.body.id,
    dueDate: futureDueDate,
    lineItems: [
      { description: `S058 foreign synthetic ${suffix}`, quantity: 1, unitOfMeasure: "job", unitPrice: 123.45 },
    ],
  });
  if (foreignInvoice.status !== 201 || !uuidPattern.test(foreignInvoice.body?.id ?? "")) {
    throw new Error(`S058 foreign invoice creation failed: HTTP ${foreignInvoice.status}`);
  }
  const foreignInvoiceId = foreignInvoice.body.id;
  report.records.foreignInvoiceId = foreignInvoiceId;
  const foreignSent = await api(foreignContext, "POST", `/api/proxy/invoices/${foreignInvoiceId}/send`, {});
  if (foreignSent.status !== 200 || foreignSent.body?.status !== "sent") {
    throw new Error(`S058 foreign invoice send failed: HTTP ${foreignSent.status}`);
  }

  const foreignProof = await verifyForeignInvoiceIsolation({
    baseUrl: parsedBaseUrl.origin,
    invoiceId: foreignInvoiceId,
    expectedOwnerOrgId: foreignOwnerOrgId,
    smokeRequest: ownerContext.request,
    ownerRequest: foreignContext.request,
  });
  report.foreignInvoiceFixture = foreignProof;
  check(
    "foreignInvoiceFixtureVerified",
    foreignProof.passed === true &&
      foreignProof.fixtureVerified === true &&
      foreignProof.invoiceId === foreignInvoiceId &&
      foreignProof.ownerOrgId.toLowerCase() === foreignOwnerOrgId.toLowerCase() &&
      foreignProof.smokeOrgId.toLowerCase() === expectedOrgId.toLowerCase() &&
      denied(foreignProof.apiStatus),
    "foreign invoice fixture existence and distinct tenant ownership were not proven",
  );

  const foreignSend = await api(ownerContext, "POST", `/api/proxy/invoices/${foreignInvoiceId}/send`, {});
  const foreignVoid = await api(ownerContext, "POST", `/api/proxy/invoices/${foreignInvoiceId}/void`, {});
  const foreignMarkPaid = await api(ownerContext, "POST", `/api/proxy/invoices/${foreignInvoiceId}/mark-paid`, {});
  const foreignPayment = await api(
    ownerContext,
    "POST",
    `/api/proxy/invoices/${foreignInvoiceId}/payments`,
    paymentBody(12345, "foreign-probe"),
  );
  const foreignAfter = await api(foreignContext, "GET", `/api/proxy/invoices/${foreignInvoiceId}`);
  check(
    "foreignInvoiceInvisibleNonActionable",
    denied(foreignProof.apiStatus) &&
      denied(foreignSend.status) &&
      denied(foreignVoid.status) &&
      denied(foreignMarkPaid.status) &&
      denied(foreignPayment.status) &&
      foreignAfter.status === 200 &&
      foreignAfter.body?.status === "sent" &&
      cents(foreignAfter.body?.paidAmount) === 0 &&
      cents(foreignAfter.body?.balanceDue) === 12345 &&
      (foreignAfter.body?.payments ?? []).length === 0,
    `foreign invoice was reachable: read HTTP ${foreignProof.apiStatus}, send HTTP ${foreignSend.status}, void HTTP ${foreignVoid.status}, mark-paid HTTP ${foreignMarkPaid.status}, payment HTTP ${foreignPayment.status}`,
  );

  const portalForeign = await api(portal.context, "GET", `/api/customer-portal/invoices/${foreignInvoiceId}`);
  await portal.page.goto(new URL(`/customer-portal/invoices/${foreignInvoiceId}`, parsedBaseUrl).toString(), {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  const portalForeignText = (await portal.page.locator("body").innerText()).trim();
  check(
    "portalForeignInvoiceDenied",
    denied(portalForeign.status) && portalForeignText.includes("Portal access required"),
    `portal foreign invoice was reachable: API HTTP ${portalForeign.status}`,
  );

  // Clean up the foreign synthetic through its own tenant owner.
  const foreignCleanup = await api(foreignContext, "POST", `/api/proxy/invoices/${foreignInvoiceId}/void`, {});
  if (foreignCleanup.status !== 200 || foreignCleanup.body?.status !== "voided") {
    throw new Error(`S058 foreign invoice cleanup void failed: HTTP ${foreignCleanup.status}`);
  }

  // Terminal payment safety (plan contract, asserted last so every other
  // proof is retained even if this gate fails): two concurrent final
  // payments against the same remaining balance record exactly one
  // payment; the second is refused and the balance reconciles to zero
  // with no overpayment.
  const concurrentCreated = await api(ownerContext, "POST", "/api/proxy/invoices", {
    projectId,
    dueDate: futureDueDate,
    lineItems: [
      { description: `S058 concurrent synthetic ${suffix}`, quantity: 1, unitOfMeasure: "job", unitPrice: 100.01 },
    ],
  });
  if (concurrentCreated.status !== 201 || !uuidPattern.test(concurrentCreated.body?.id ?? "")) {
    throw new Error(`S058 concurrent invoice creation failed: HTTP ${concurrentCreated.status}`);
  }
  const concurrentInvoiceId = concurrentCreated.body.id;
  report.records.concurrentInvoiceId = concurrentInvoiceId;
  const concurrentSent = await api(ownerContext, "POST", `/api/proxy/invoices/${concurrentInvoiceId}/send`, {});
  if (concurrentSent.status !== 200 || concurrentSent.body?.status !== "sent") {
    throw new Error(`S058 concurrent invoice send failed: HTTP ${concurrentSent.status}`);
  }
  const secondOwnerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(secondOwnerContext);
  const secondOwnerPage = await secondOwnerContext.newPage();
  await signIn(secondOwnerPage, parsedBaseUrl, ownerEmail, ownerPassword, "second smoke owner session");
  const concurrentResults = await Promise.all([
    api(ownerContext, "POST", `/api/proxy/invoices/${concurrentInvoiceId}/payments`, paymentBody(10001, "concurrent-a")),
    api(secondOwnerContext, "POST", `/api/proxy/invoices/${concurrentInvoiceId}/payments`, paymentBody(10001, "concurrent-b")),
  ]);
  const concurrentAfter = await api(ownerContext, "GET", `/api/proxy/invoices/${concurrentInvoiceId}`);
  const concurrentStatuses = concurrentResults.map((result) => result.status).sort((a, b) => a - b);
  check(
    "concurrentFinalPaymentFailsClosed",
    concurrentStatuses[0] === 201 &&
      concurrentStatuses[1] === 409 &&
      concurrentAfter.body?.status === "paid" &&
      cents(concurrentAfter.body?.paidAmount) === 10001 &&
      cents(concurrentAfter.body?.balanceDue) === 0 &&
      (concurrentAfter.body?.payments ?? []).length === 1,
    `concurrent final payments returned HTTP ${concurrentStatuses.join("/")}, expected one 201 and one 409; paidCents=${cents(concurrentAfter.body?.paidAmount)}, payments=${(concurrentAfter.body?.payments ?? []).length}`,
  );

  // A single payment exceeding the remaining balance is refused with no
  // payment recorded (no overpayment).
  const overpayCreated = await api(ownerContext, "POST", "/api/proxy/invoices", {
    projectId,
    dueDate: futureDueDate,
    lineItems: [
      { description: `S058 overpayment synthetic ${suffix}`, quantity: 1, unitOfMeasure: "job", unitPrice: 50 },
    ],
  });
  if (overpayCreated.status !== 201 || !uuidPattern.test(overpayCreated.body?.id ?? "")) {
    throw new Error(`S058 overpayment invoice creation failed: HTTP ${overpayCreated.status}`);
  }
  const overpayInvoiceId = overpayCreated.body.id;
  report.records.overpaymentInvoiceId = overpayInvoiceId;
  const overpaySent = await api(ownerContext, "POST", `/api/proxy/invoices/${overpayInvoiceId}/send`, {});
  if (overpaySent.status !== 200 || overpaySent.body?.status !== "sent") {
    throw new Error(`S058 overpayment invoice send failed: HTTP ${overpaySent.status}`);
  }
  const overpayment = await api(
    ownerContext,
    "POST",
    `/api/proxy/invoices/${overpayInvoiceId}/payments`,
    paymentBody(5001, "overpayment-probe"),
  );
  const overpayAfter = await api(ownerContext, "GET", `/api/proxy/invoices/${overpayInvoiceId}`);
  check(
    "overpaymentRefused409",
    overpayment.status === 409 &&
      overpayAfter.body?.status === "sent" &&
      cents(overpayAfter.body?.paidAmount) === 0 &&
      cents(overpayAfter.body?.balanceDue) === 5000 &&
      (overpayAfter.body?.payments ?? []).length === 0,
    `overpayment returned HTTP ${overpayment.status}, expected 409 with no recorded payment; paidCents=${cents(overpayAfter.body?.paidAmount)}`,
  );
  const overpayCleanup = await api(ownerContext, "POST", `/api/proxy/invoices/${overpayInvoiceId}/void`, {});
  if (overpayCleanup.status !== 200 || overpayCleanup.body?.status !== "voided") {
    throw new Error(`S058 overpayment invoice cleanup void failed: HTTP ${overpayCleanup.status}`);
  }

  // Terminal exclusions: no further payment may land on a paid or a
  // voided invoice.
  const afterPaidPayment = await api(
    ownerContext,
    "POST",
    `/api/proxy/invoices/${invoiceId}/payments`,
    paymentBody(1, "after-paid-probe"),
  );
  const afterPaidRead = await api(ownerContext, "GET", `/api/proxy/invoices/${invoiceId}`);
  check(
    "paymentAfterPaidRefused409",
    afterPaidPayment.status === 409 &&
      afterPaidRead.body?.status === "paid" &&
      cents(afterPaidRead.body?.paidAmount) === expectedTotalCents &&
      cents(afterPaidRead.body?.balanceDue) === 0 &&
      (afterPaidRead.body?.payments ?? []).length === 2,
    `payment after paid returned HTTP ${afterPaidPayment.status}, expected 409 with reconciliation unchanged; paidCents=${cents(afterPaidRead.body?.paidAmount)}`,
  );

  const voidedPayment = await api(
    ownerContext,
    "POST",
    `/api/proxy/invoices/${overdueInvoiceId}/payments`,
    paymentBody(100, "voided-probe"),
  );
  const voidedRead = await api(ownerContext, "GET", `/api/proxy/invoices/${overdueInvoiceId}`);
  check(
    "paymentOnVoidedRefused409",
    voidedPayment.status === 409 &&
      voidedRead.body?.status === "voided" &&
      cents(voidedRead.body?.paidAmount) === 0 &&
      (voidedRead.body?.payments ?? []).length === 0,
    `payment on voided invoice returned HTTP ${voidedPayment.status}, expected 409 with no recorded payment; paidCents=${cents(voidedRead.body?.paidAmount)}`,
  );

  const missing = Object.entries(checks).filter(([, passed]) => passed !== true).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`S058 checks did not all pass: ${missing.join(", ")}`);
  }
  report.result = "PASS";
} catch (error) {
  failure = new Error(safeEvidenceError(error));
  report.error = safeEvidenceError(error);
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await fs.writeFile(path.join(outDir, "s058-invoice-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) {
  console.error(`::error::[s058-invoice-evidence] ${failure.message}`);
  process.exit(1);
}
console.log("S058 invoice evidence PASS — readiness refusals, cent-exact sell-price/tax transfer, issue state, portal same-truth, partial/full payment reconciliation, derived overdue, voiding exclusions, permission failures, cross-tenant denial, and terminal payment safety verified");
