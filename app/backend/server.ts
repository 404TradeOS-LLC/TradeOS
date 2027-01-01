import "dotenv/config";
import { evaluateStagingAuth } from "../domain";
import { logError, logWarn } from "./logging";
import cors from "cors";
import express, { Request, Response } from "express";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { requireAuth } from "./middleware/auth";
import { databaseSession } from "./middleware/databaseSession";
import {
  assignRequestId,
  buildCorsOriginHandler,
  parseTrustProxy,
  trustProxyConfigRejected,
  requestLogger,
  securityHeaders,
} from "./middleware/productionHardening";
import { buildHealthPayload, checkReadiness } from "./health";
import { buildStagingAttestation } from "./stagingAttestation";
import { adminUiRouter } from "./routes/adminUi.routes";
import { davisBaconSyncCronRouter } from "./routes/davisBaconSyncCron.routes";
import { athenaObservabilityAlertsCronRouter } from "./routes/athenaObservabilityAlertsCron.routes";
import { emailOutboxCronRouter } from "./routes/emailOutboxCron.routes";
import { paymentTermsCronRouter } from "./routes/paymentTermsCron.routes";
import { costbookCodesIngestionRouter, costbookCostItemSearchRouter, costbookRouter, costbookStoredCatalogRouter, costbookSupplierEvidenceImportRouter } from "./routes/costbook.routes";
import { costDatabaseSearchRouter } from "./routes/costDatabase.routes";
import { assembliesDatabaseRouter } from "./routes/assembliesDatabase.routes";
import { estimateEngineRouter } from "./routes/estimateEngine.routes";
import { aiEstimateAssistRouter } from "./routes/aiEstimateAssist.routes";
import { proposalGeneratorRouter } from "./routes/proposalGenerator.routes";
import { proposalsRouter } from "./routes/proposals.routes";
import { paymentTermsRouter } from "./routes/paymentTerms.routes";
import { invoicesRouter, recoverableInvoiceCreateRouter } from "./routes/invoices.routes";
import { contractsRouter } from "./routes/contracts.routes";
import { adminDashboardRouter } from "./routes/adminDashboard.routes";
import { projectCustomerScopeRouter } from "./routes/projectCustomerScope.routes";
import { projectsRouter } from "./routes/projects.routes";
import { projectTakeoffRouter } from "./routes/projectTakeoff.routes";
import { changeOrdersRouter } from "./routes/changeOrders.routes";
import { closeoutRouter } from "./routes/closeout.routes";
import { crewGroupsRouter } from "./routes/crewGroups.routes";
import { onboardingRouter } from "./routes/onboarding.routes";
import { toursRouter } from "./routes/tours.routes";
import { supplierIntegrationRouter, abcOAuthCallbackRouter } from "./routes/supplierIntegration.routes";
import { supplierPriceSyncCronRouter } from "./routes/supplierPriceSyncCron.routes";
import { organizationProvisioningRouter } from "./routes/organizationProvisioning.routes";
import { authRouter } from "./routes/auth.routes";
import { accountRouter, totpRouter } from "./routes/account.routes";
import { projectIntakeRouter } from "./routes/projectIntake.routes";
import { knowledgeRuntimeRouter } from "./routes/knowledgeRuntime.routes";
import { settingsRouter } from "./routes/settings.routes";
import { brandStudioRouter } from "./routes/brandStudio.routes";
import { intelligenceRouter } from "./routes/intelligence.routes";
import { companyRouter, customerImportRouter, customersRouter as crmCustomersRouter, invoicePaymentsRouter, notesRouter } from "./routes/crm.routes";
import { jobsRouter, scheduleRouter } from "./routes/jobs.routes";
import { fieldSyncRouter } from "./routes/fieldSync.routes";
import { todayRouter } from "./routes/today.routes";
import { expensesRouter, projectJobExpensesRouter } from "./routes/expenses.routes";
import { moneyRouter } from "./routes/money.routes";
import { betaLifecycleRouter } from "./routes/betaLifecycle.routes";
import { supportFeedbackRouter } from "./routes/supportFeedback.routes";
import { paymentsRouter } from "./routes/payments.routes";
import { athenaCapabilitiesRouter, athenaChatRouter, athenaMaterialIntakeRouter, athenaRouter, athenaTalkthroughRouter, athenaWebResearchRouter } from "./routes/athena.routes";
import { athenaObservabilityRouter } from "./routes/athenaObservability.routes";
import { operationsRouter } from "./routes/operations.routes";
import { customerPortalRouter } from "./routes/customerPortal.routes";
import { billingRouter } from "./routes/billing.routes";
import { stripeWebhookRouter } from "./routes/stripeWebhook.routes";
import { portalPaymentsRouter, stripeConnectWebhookRouter } from "./routes/portalPayments.routes";
import { resendWebhookRouter } from "./routes/resendWebhook.routes";

export function createServer() {
  const app = express();
  const bypass = evaluateStagingAuth(process.env, "api");
  if (bypass.blocked) logError("auth.bypass_blocked", { reasonCode: bypass.reason });

  if (trustProxyConfigRejected(process.env.TRUST_PROXY)) {
    // Fail-closed: an unbounded/malformed TRUST_PROXY (e.g. "true") is
    // ignored rather than trusted. Name the fix, never the value.
    logWarn("trust_proxy.config_rejected", {
      hint: 'set TRUST_PROXY="1" for the Vercel single-hop topology, or leave it unset',
    });
  }
  app.set("trust proxy", parseTrustProxy(process.env.TRUST_PROXY));
  app.disable("x-powered-by");
  app.use(assignRequestId);
  app.use(requestLogger);
  app.use(securityHeaders);
  app.use(cors({ origin: buildCorsOriginHandler() }));
  // Stripe signature verification requires the exact request bytes. Mount the
  // webhook before JSON/urlencoded parsing and before authenticated /api/v1
  // middleware. The handler resolves TradeOS tenant metadata from Stripe and
  // establishes its own tenant-scoped database session before writing.
  app.use("/api/v1/webhooks/stripe", express.raw({ type: "application/json" }), stripeWebhookRouter);
  // S103 Connect webhook: separate endpoint + signing secret from S090
  // billing; fail-closed unless the sandbox fence is configured.
  app.use("/api/v1/webhooks/stripe-connect", express.raw({ type: "application/json" }), stripeConnectWebhookRouter);
  // Resend also signs the exact raw bytes. Fail closed without a dedicated signing secret.
  // The route verifies first, commits its durable journal transaction, then acknowledges.
  app.use("/api/v1/webhooks/resend", express.raw({ type: "application/json", limit: "64kb" }), resendWebhookRouter);

  // The bounded regional-supplier import carries its own 48 MB parser
  // behind requireAuth + costbook.manage (audit SEC-3, see
  // costbookSupplierEvidenceImportRouter); the global parser skips that
  // path so unauthenticated traffic can never make the server buffer a
  // large request body. Every other route keeps the normal limit.
  const jsonBodyParser = express.json({ limit: process.env.API_JSON_BODY_LIMIT ?? "2mb" });
  app.use((req, res, next) => {
    if (req.path.replace(/\/+$/, "") === "/api/v1/costbook/supplier-evidence/import") {
      next();
      return;
    }
    jsonBodyParser(req, res, next);
  });
  app.use(express.urlencoded({ extended: false }));

  app.get("/health", (_req: Request, res: Response) => {
    res.json(buildHealthPayload());
  });

  app.get("/ready", async (_req: Request, res: Response) => {
    const readiness = await checkReadiness();
    res.status(readiness.status === "ready" ? 200 : 503).json(readiness);
  });

  // Staging-only attestation (OPS-2): serving revision, DB readiness,
  // redacted flag verdicts. Fail-closed 404 outside staging/production.
  app.get("/staging-attestation", async (_req: Request, res: Response) => {
    const attestation = buildStagingAttestation(process.env, await checkReadiness());
    res
      .status(attestation.status)
      .set("Cache-Control", "private, no-store")
      .json(attestation.body);
  });

  // Vercel Cron uses a server-only bearer secret and does not enter the user-authenticated /api/v1 middleware.
  // The handler itself re-enters the existing tenant-scoped background-session boundary for every configured job.
  app.use("/api/cron", supplierPriceSyncCronRouter);
  app.use("/api/cron", davisBaconSyncCronRouter);
  app.use("/api/cron", athenaObservabilityAlertsCronRouter);
  app.use("/api/cron", emailOutboxCronRouter);
  // Dark: flag-gated fixed-date milestone sweep, no vercel.json cron entry yet.
  app.use("/api/cron", paymentTermsCronRouter);

  app.use("/admin", adminUiRouter);
  app.use("/api/v1/platform", organizationProvisioningRouter);
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/customer-portal", customerPortalRouter);
  // The ABC OAuth callback is a browser redirect from the provider and carries
  // no JWT, so it must not enter the user-authenticated /api/v1 middleware.
  // The single-use state token is the credential; the handler re-enters the
  // tenant-scoped background-session boundary before persisting anything.
  app.use("/api/v1/supplier-integrations", abcOAuthCallbackRouter);
  app.use("/api/v1", requireAuth);
  app.use("/api/v1/invoices", recoverableInvoiceCreateRouter);
  // Governed Codes & Permits ingestion (issue #946, TODO 3): the ingest
  // fetch must complete before any database transaction opens and without
  // holding a pooled connection, so this route is mounted after requireAuth
  // but before databaseSession. The store opens its own transaction for the
  // persist phase; the request-scoped session is not needed here.
  app.use("/api/v1/costbook", costbookCodesIngestionRouter);
  // Supplier-evidence import: 48 MB parser behind requireAuth +
  // costbook.manage, before databaseSession (audit SEC-3).
  app.use("/api/v1/costbook", costbookSupplierEvidenceImportRouter);
  // Fluid PR-4 (Lever 3, transaction split): the Athena chat route awaits the
  // Gemini provider, so it must not hold the request-scoped RLS transaction
  // (and its pool connection) across that wait. Mounted after requireAuth but
  // before databaseSession, like the codes-ingestion route above; the chat
  // controller establishes the validated session actor and each Athena persist
  // opens its own short RLS session from it. All other Athena routes stay
  // behind databaseSession.
  app.use("/api/v1/athena", athenaChatRouter);
  // S094: capabilities is configuration-only (no database read), so it
  // mounts before databaseSession like chat; see athena.routes.ts.
  app.use("/api/v1/athena", athenaCapabilitiesRouter);
  // Athena Q2 material intake: storage download + Gemini wait, mounted
  // before databaseSession like chat; see athena.routes.ts. Dark behind
  // ATHENA_PHOTO_INTAKE_ENABLED (404 while off).
  app.use("/api/v1/athena", athenaMaterialIntakeRouter);
  // Talk-through estimate replay: no database access, mounts before
  // databaseSession like /capabilities. Dark (404) while
  // ATHENA_TALKTHROUGH_ESTIMATE_ENABLED is off.
  app.use("/api/v1/athena", athenaTalkthroughRouter);
  app.use("/api/v1/athena", athenaWebResearchRouter);
  // Stored-catalog reads (issue #735): the Layerbase wait must not hold
  // the request-scoped RLS transaction (and its pool connection) across a
  // cold wake. Mounted after requireAuth but before databaseSession, like
  // the Athena chat route above; the controller establishes the validated
  // session actor and the pricing store opens its own short RLS sessions
  // for eligibility and enrichment.
  app.use("/api/v1/costbook", costbookStoredCatalogRouter);
  // Cost-item search (S094, costbook-search-concurrent): the reference-
  // search CPU and response serialization must not hold the request-scoped
  // RLS transaction (and its pool connection) while concurrent searches
  // queue on connection_limit=1. Mounted after requireAuth but before
  // databaseSession, like the stored-catalog reads above; the controller
  // establishes the validated session actor and runs the one org-scoped
  // query in a short RLS transaction, merging shared reference rows after
  // it commits. Both namespace aliases of the same handler split together.
  app.use("/api/v1/costbook", costbookCostItemSearchRouter);
  app.use("/api/v1/cost-database", costDatabaseSearchRouter);
  // S077 operator controls: email dispatch-now and supplier re-run open
  // their own claim/background sessions, so they must not hold the
  // request-scoped RLS transaction (and its pool connection) across those
  // waits. Mounted after requireAuth but before databaseSession, like the
  // Athena chat route; the controller establishes the validated session
  // actor and tenant reads/writes open short RLS sessions from it.
  app.use("/api/v1/operations", operationsRouter);
  // TOTP account routes: after requireAuth, before databaseSession (see
  // account.routes.ts — failure counters must survive error responses).
  app.use("/api/v1/account", totpRouter);
  // S103 staff portal-payments: refund/onboarding provider calls must
  // not hold the request transaction — reservations commit in short
  // staff transactions inside the service first (sandbox fence there).
  app.use("/api/v1/portal-payments", portalPaymentsRouter);
  app.use("/api/v1", databaseSession);
  app.use("/api/v1/account", accountRouter);
  app.use("/api/v1/billing", billingRouter);
  app.use("/api/v1/costbook", costbookRouter);
  app.use("/api/v1/assemblies", assembliesDatabaseRouter);
  app.use("/api/v1/estimates", estimateEngineRouter);
  app.use("/api/v1/estimates", aiEstimateAssistRouter);
  app.use("/api/v1/proposals", proposalGeneratorRouter);
  app.use("/api/v1/proposals", proposalsRouter);
  app.use("/api/v1", paymentTermsRouter);
  app.use("/api/v1/invoices", invoicesRouter);
  app.use("/api/v1/invoices", invoicePaymentsRouter);
  app.use("/api/v1/payments", paymentsRouter);
  app.use("/api/v1/contracts", contractsRouter);
  app.use("/api/v1/admin", adminDashboardRouter);
  app.use("/api/v1/customers", crmCustomersRouter);
  app.use("/api/v1/projects", projectCustomerScopeRouter);
  app.use("/api/v1/projects", projectTakeoffRouter);
  app.use("/api/v1/projects", projectJobExpensesRouter);
  app.use("/api/v1/projects", projectsRouter);
  app.use("/api/v1/jobs", jobsRouter);
  // Field offline photo receipt + office review: dark, 404 while off.
  app.use("/api/v1/field-sync", fieldSyncRouter);
  app.use("/api/v1/jobs/:jobId/expenses", expensesRouter);
  // Money residue (reports / receipt OCR intake / bank sync): dark,
  // each surface flag-OFF by default and 404 while OFF.
  app.use("/api/v1/money", moneyRouter);
  // S092/S093 beta operations: dark, flag-OFF by default, 404 while OFF.
  app.use("/api/v1/beta-lifecycle", betaLifecycleRouter);
  app.use("/api/v1/support-feedback", supportFeedbackRouter);
  app.use("/api/v1/schedule", scheduleRouter);
  app.use("/api/v1/today", todayRouter);
  app.use("/api/v1/notes", notesRouter);
  app.use("/api/v1/change-orders", changeOrdersRouter);
  app.use("/api/v1/closeout", closeoutRouter);
  app.use("/api/v1", crewGroupsRouter);
  app.use("/api/v1/onboarding", onboardingRouter);
  app.use("/api/v1/tours", toursRouter);
  app.use("/api/v1/supplier-integrations", supplierIntegrationRouter);
  app.use("/api/v1/project-intake", projectIntakeRouter);
  app.use("/api/v1/knowledge", knowledgeRuntimeRouter);
  app.use("/api/v1/settings", settingsRouter);
  app.use("/api/v1/company", companyRouter);
  app.use("/api/v1/import/customers", customerImportRouter);
  app.use("/api/v1/brand-studio", brandStudioRouter);
  app.use("/api/v1/intelligence", intelligenceRouter);
  app.use("/api/v1/athena", athenaRouter);
  app.use("/api/v1/athena/observability", athenaObservabilityRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
