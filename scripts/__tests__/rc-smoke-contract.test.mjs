import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = process.cwd();
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");
const workflow = read(".github/workflows/rc-smoke.yml");
const stagingAuthRepair = read(".github/workflows/repair-staging-supabase-auth.yml");
const routeSmoke = read("app/scripts/authenticated-route-smoke.mjs");
const authSmoke = read("app/scripts/authenticated-auth-smoke.mjs");
const golden = read("app/scripts/estimate-deliverability-golden.mjs");
const business = read("app/scripts/rc-business-flow-smoke.mjs");

test("RC workflow uses real routes and runs every S047 smoke surface", () => {
  assert.match(workflow, /default: \/dashboard,\/customers,\/projects,\/dispatch,\/field,\/costbook/);
  assert.match(workflow, /node scripts\/authenticated-auth-smoke\.mjs/);
  assert.match(workflow, /node scripts\/beta-evidence\/auth-setup\.mjs/);
  assert.match(workflow, /node scripts\/authenticated-route-smoke\.mjs/);
  assert.match(workflow, /node scripts\/estimate-deliverability-golden\.mjs/);
  assert.match(workflow, /node scripts\/rc-business-flow-smoke\.mjs/);
  assert.doesNotMatch(workflow, /RC_E2E_LIFECYCLE_AUTH_EMAIL/);
  assert.match(workflow, /BETA_RC_S056_TECHNICIAN_PASSWORD/);
  assert.match(workflow, /RC_E2E_LIFECYCLE_AUTH_REJECTED_PASSWORD/);
  assert.match(workflow, /RC_FIELD_PASSWORD/);
  assert.match(workflow, /BETA_RC_SMOKE_EMAIL/);
  assert.match(workflow, /BETA_RC_SMOKE_PASSWORD/);
  assert.match(workflow, /BETA_STORAGE_STATE_PATH/);
  assert.doesNotMatch(workflow, /RC_E2E_STORAGE_STATE_B64/);
  assert.doesNotMatch(workflow, /RC_E2E_FIELD_STORAGE_STATE_B64/);
  assert.doesNotMatch(workflow, /base64 --decode/);
  assert.match(workflow, /name: Remove runtime storage state/);
  assert.match(workflow, /rm -f "\$\{BETA_STORAGE_STATE_PATH:-\}"/);

  const authLifecycleIndex = workflow.indexOf("node scripts/authenticated-auth-smoke.mjs");
  const runtimeBootstrapIndex = workflow.indexOf("node scripts/beta-evidence/auth-setup.mjs");
  const routeSmokeIndex = workflow.indexOf("node scripts/authenticated-route-smoke.mjs");
  assert.ok(authLifecycleIndex < runtimeBootstrapIndex, "logout lifecycle must run before owner state is generated");
  assert.ok(runtimeBootstrapIndex < routeSmokeIndex, "owner state must exist before authenticated route smoke");
  assert.match(workflow, /url\.protocol === "https:"/);
  assert.match(workflow, /tradeos-costbook-web-\[a-z0-9\]/);
  assert.doesNotMatch(workflow, /options:\n(?:.|\n)*- production/);
});

test("route smoke fails closed before capturing production or unsanitized screenshots", () => {
  assert.match(routeSmoke, /RC_TARGET_ENVIRONMENT is required/);
  assert.match(routeSmoke, /captureScreenshots && targetEnvironment === "production"/);
  assert.match(routeSmoke, /captureScreenshots && !sanitizedTenant/);
  assert.match(routeSmoke, /screenshot = null/);
  assert.match(routeSmoke, /RC_ROUTES must contain same-origin absolute paths/);
  assert.match(routeSmoke, /\/dispatch,\/field/);
  assert.match(routeSmoke, /approvedHost/);
  assert.match(routeSmoke, /stayedOnApprovedOrigin/);
});

test("auth smoke covers rejection, login, refresh, logout, and protected-route denial", () => {
  for (const marker of [
    "rejected credentials stay on login with an error",
    "successful login reaches the authenticated workspace",
    "authenticated session survives a page refresh",
    "logout clears the authenticated session",
    "expired or logged-out session redirects from a protected route",
  ]) assert.match(authSmoke, new RegExp(marker));
  assert.match(authSmoke, /RC_AUTH_REJECTED_PASSWORD/);
  assert.match(authSmoke, /RC smoke owner login returned an alert before reaching the authenticated workspace/);
  assert.match(authSmoke, /openLoginPage/);
  assert.match(authSmoke, /finalUrl\.origin !== parsedBaseUrl\.origin/);
  assert.doesNotMatch(authSmoke, /console\.log\([^)]*password/i);
});

test("staging auth repair is explicit, branch-scoped, and never targets Production", () => {
  assert.match(stagingAuthRepair, /REPAIR_STAGING_AUTH/);
  assert.match(stagingAuthRepair, /environment: staging/);
  assert.match(stagingAuthRepair, /if: github\.ref == 'refs\/heads\/main'/);
  assert.doesNotMatch(stagingAuthRepair, /--token=/);
  assert.doesNotMatch(stagingAuthRepair, /    env:\n      VERCEL_TOKEN:/);
  assert.equal((stagingAuthRepair.match(/VERCEL_TOKEN: \$\{\{ secrets\.VERCEL_TOKEN \}\}/g) ?? []).length, 4);
  assert.match(stagingAuthRepair, /STAGING_BRANCH: staging/);
  assert.match(stagingAuthRepair, /STAGING_SUPABASE_URL: https:\/\/qfbgdkbamfaasmtjfyru\.supabase\.co/);
  assert.match(stagingAuthRepair, /vercel env (?:update|add) SUPABASE_URL preview/);
  assert.match(stagingAuthRepair, /vercel env update SUPABASE_URL preview "\$STAGING_BRANCH" --value "\$STAGING_SUPABASE_URL" --yes/);
  assert.match(stagingAuthRepair, /git ls-remote https:\/\/github\.com\/404TradeOS-LLC\/TradeOS\.git refs\/heads\/staging/);
  assert.match(stagingAuthRepair, /STAGING_EXPECTED_SHA=\$staging_sha/);
  assert.match(stagingAuthRepair, /node scripts\/staging-repair\.mjs/);
  assert.match(stagingAuthRepair, /artifacts\/staging-repair/);
  assert.doesNotMatch(stagingAuthRepair, /grep -m 1 -Eo|STAGING_BACKEND_ALIAS/);
  assert.doesNotMatch(stagingAuthRepair, /STAGING_BACKEND_DEPLOYMENT:/);
  assert.doesNotMatch(stagingAuthRepair, /vercel redeploy[^\n]*--yes/);
  assert.doesNotMatch(stagingAuthRepair, /\bproduction\b/i);
  assert.doesNotMatch(stagingAuthRepair, /kssaceuetdjwfqnbzhly/);
});


test("staging migration workflow rejects historical invoice schema/ledger collision before deployment", () => {
  const migrationWorkflow = read(".github/workflows/deploy-staging-migrations.yml");
  assert.match(migrationWorkflow, /environment: staging/);
  assert.match(migrationWorkflow, /refs\/heads\/main/);
  assert.match(migrationWorkflow, /Refuse conflicting invoice expand schema and Prisma ledger/);
  assert.match(migrationWorkflow, /20260902193000_rename_invoice_line_price_columns/);
  assert.match(migrationWorkflow, /untracked_existing_expand/);
  assert.match(migrationWorkflow, /ledger_schema_mismatch/);
  assert.match(migrationWorkflow, /no migrations were applied/);
  assert.ok(migrationWorkflow.indexOf("Refuse conflicting invoice expand schema and Prisma ledger") <
    migrationWorkflow.indexOf("Deploy tracked Prisma migrations and provision app role"));
});

test("golden workflow is explicitly limited to a dedicated non-production tenant", () => {
  assert.match(golden, /RC_ALLOW_MUTATIONS=true is required/);
  assert.match(golden, /RC_SMOKE_TENANT_LABEL is required/);
  assert.match(golden, /\["preview", "staging"\]/);
  assert.match(golden, /protocol !== "https:"/);
  assert.match(golden, /approved tradeos-costbook-web Vercel Preview host/);
  for (const marker of ["Send to customer", "Mark accepted", "Create contract", "Save invoice draft"]) {
    assert.match(golden, new RegExp(marker));
  }
  assert.match(golden, /contractId/);
  assert.match(golden, /invoiceId/);
});

test("golden estimate line waits are scoped to the saved-items list (strict-mode safe)", () => {
  // Same defect class as the capture-evidence fix: the builder renders all
  // four stages in the DOM at once, so Review duplicates every line
  // description and the materials checklist duplicates material descriptions.
  // A bare page.getByText(...) wait trips Playwright strict mode once the
  // duplicates land.
  assert.match(golden, /const savedItems = page\.locator\('ul\[aria-label="Saved estimate items"\]'\)/);
  assert.match(golden, /savedItems\.getByText\("Remove glued-down linoleum", \{ exact: true \}\)\.waitFor\(/);
  assert.match(golden, /savedItems\.getByText\("Flooring material allowance", \{ exact: true \}\)\.waitFor\(/);
  assert.match(golden, /savedItemsAfterReload\.getByText\("Remove glued-down linoleum \(revised\)", \{ exact: true \}\)\.waitFor\(/);
  assert.doesNotMatch(golden, /page\.getByText\("Remove glued-down linoleum/);
  assert.doesNotMatch(golden, /page\.getByText\("Flooring material allowance"/);
  // The status badge renders twice (header actions row + Review panel).
  assert.match(golden, /getByRole\("region", \{ name: "Estimate workflow" \}\)\.getByText\("Ready", \{ exact: true \}\)\.waitFor\(/);
  assert.doesNotMatch(golden, /getByText\("ready", \{ exact: true \}\)\.waitFor\(\)/);
});

test("business-flow smoke selects the matching smoke technician and executes payment through field completion", () => {
  for (const route of [
    "`/projects/${run.projectId}/contracts/${run.contractId}`",
    "`/projects/${run.projectId}/invoices/${run.invoiceId}`",
    "`/portal/projects/${run.projectId}`",
    "`/portal/proposals/${run.proposalId}`",
    "`/portal/contracts/${run.contractId}`",
    "`/portal/invoices/${run.invoiceId}`",
    '"/dispatch"',
  ]) assert.ok(business.includes(route), `missing business route ${route}`);

  assert.match(business, /RC_FIELD_PASSWORD is required for the dedicated field technician login/);
  assert.match(business, /FIELD_FIXTURES_BY_ORG/);
  assert.match(business, /980756cd-1c45-4cdb-a516-26be5e2455ad/);
  assert.match(business, /tradeos-rc-owner-a90d5dad@mailinator\.com/);
  assert.match(business, /0858f7e5-4df3-46ec-9023-f7961d791c6b/);
  assert.match(business, /9814bd72-626a-42f4-8871-cd755cb9d685/);
  assert.match(business, /rc-field-tech@tradeos\.invalid/);
  assert.match(business, /08d28981-52e8-4459-bcbb-1ef996baea92/);
  assert.match(business, /d86d0874-6ba3-4b06-94b6-bd0ae99fe532/);
  assert.match(business, /staytrue201\+staging-technician@gmail\.com/);
  assert.match(business, /resolveFieldFixture/);
  assert.match(business, /proxyJson\(page, "\/settings"\)/);
  assert.match(business, /settings\?\.orgId !== fieldFixture\.orgId/);
  assert.match(business, /settings\?\.currentRole !== "technician"/);
  assert.match(business, /Send invoice/);
  assert.match(business, /Record payment/);
  assert.match(business, /Create job and open Dispatch/);
  assert.match(business, /assignmentRole: "technician"/);
  assert.match(business, /`\/jobs\/\$\{job\.id\}\/schedule`/);
  assert.match(business, /method: "PUT"/);
  assert.match(business, /`\/jobs\/\$\{job\.id\}\/dispatch`/);
  assert.match(business, /Start travel/);
  assert.match(business, /"Arrived", "on_site"/);
  assert.match(business, /Complete job/);
  assert.match(business, /expectedStatus.*completed/);
  assert.match(business, /finalOwnerJob\?\.status === "completed"/);
  assert.match(business, /finalInvoice\?\.status === "paid"/);
  assert.match(business, /balanceDue/);
  assert.match(business, /waitForResource/);
  assert.match(business, /finalOrigin\.origin === parsedBaseUrl\.origin/);
  assert.match(business, /golden workflow report is missing/);
  assert.doesNotMatch(business, /console\.log\([^)]*fieldPassword/i);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /artifacts\/estimate-deliverability/);
});
