import "../../app/scripts/beta-evidence/lib/browser-runtime.test.mjs";
import "../../app/scripts/beta-evidence/lib/proposal-detail-url.test.mjs";
import "../../app/scripts/beta-evidence/lib/staging-runtime-correlation.test.mjs";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import {
  StorageStatePathError,
  assertStorageStatePathOutsideRepo,
} from "../../app/scripts/beta-evidence/lib/storage-state-path.mjs";

import {
  countOccurrences,
  firstJobParam,
  formatUsdCentExact,
  formatUsdWholeDollar,
  innerTextIncludes,
  orgDateKey,
  taskDueDateIso,
} from "../../app/scripts/beta-evidence/lib/scenario-session.mjs";

import {
  PRODUCTION_SUPABASE_REF,
  RcTargetError,
  assertApprovedRcUrl,
  assertDeploymentSha,
  assertEnvironmentIdentity,
  assertNonProductionDataPlane,
  deriveEnvironmentFromUrl,
  resolveRcBaseUrl,
} from "../../app/scripts/beta-evidence/lib/rc-target.mjs";

import {
  CHECKPOINTS,
  VIEWPORTS,
  assessResponsiveQuality,
  assessScreenshotTruth,
  expectedScreenshots,
  readPngDimensions,
  screenshotFileName,
  selectViewports,
  validateEvidenceSet,
} from "../../app/scripts/beta-evidence/lib/evidence-artifacts.mjs";

import { assertAuthenticatedSmokeTenant } from "../../app/scripts/beta-evidence/lib/tenant-identity.mjs";
import "../../app/scripts/beta-evidence/lib/test-org-fixture.test.mjs";
import "../../app/scripts/beta-evidence/lib/s060-today.test.mjs";
import { createdCustomerIdFromUrl } from "../../app/scripts/beta-evidence/lib/customer-detail-url.mjs";
import { createdProjectIdFromUrl } from "../../app/scripts/beta-evidence/lib/project-detail-url.mjs";
import { createdProposalIdFromUrl } from "../../app/scripts/beta-evidence/lib/proposal-detail-url.mjs";
import { matchesReviewedSavedLine, renderedVerifiedRowMatches, reloadEstimateAndRead } from "../../app/scripts/beta-evidence/lib/saved-line-verification.mjs";

const root = process.cwd();
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

test("TEST fixture uses bounded secret references and cannot fall back on missing selected credentials", () => {
  const workflow = read(".github/workflows/beta-evidence.yml");
  assert.doesNotMatch(workflow, /secrets\[/);
  for (const kind of ["EMAIL", "PASSWORD"]) {
    const expression = workflow.match(new RegExp(`BETA_SMOKE_${kind}: \\$\\{\\{ (.+) \\}\\}`))?.[1];
    assert.ok(expression);
    for (const useTest of [true, false]) {
      for (const selected of ["", "selected-value"]) {
        const secrets = {
          [`TEST_STAGING_${kind}`]: useTest ? selected : "other-account-value",
          [`BETA_RC_SMOKE_${kind}`]: useTest ? "other-account-value" : selected,
        };
        assert.equal(vm.runInNewContext(expression, { inputs: { use_test_org: useTest }, secrets }), selected);
      }
    }
  }
  assert.match(workflow, /node scripts\/beta-evidence\/lib\/test-org-fixture\.mjs/);
  assert.match(read(".github/workflows/staging-orchestrator.yml"), /use_test_org: true\n\s+smoke_tenant_label: TEST Org — Delete Me/);
});

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof RcTargetError, `expected RcTargetError, got ${error}`);
    return error.code;
  }
  throw new assert.AssertionError({ message: "expected the call to throw" });
}

test("production and production-tracking hosts are refused as RC targets", () => {
  assert.equal(codeOf(() => assertApprovedRcUrl("https://app.404tradeos.com")), "RC_URL_IS_PRODUCTION");
  assert.equal(codeOf(() => assertApprovedRcUrl("https://api.404tradeos.com")), "RC_URL_IS_PRODUCTION");
  assert.equal(
    codeOf(() => assertApprovedRcUrl("https://tradeos-costbook-web.vercel.app")),
    "RC_URL_IS_PRODUCTION_ALIAS",
  );
  assert.equal(
    codeOf(() => assertApprovedRcUrl("https://tradeos-costbook-web-git-main-billykshowalters.vercel.app")),
    "RC_URL_TRACKS_MAIN",
  );
  assert.equal(codeOf(() => assertApprovedRcUrl("https://example.com")), "RC_URL_NOT_APPROVED");
});

test("RC target URLs must be bare HTTPS origins without credentials", () => {
  assert.equal(codeOf(() => assertApprovedRcUrl("")), "RC_URL_MISSING");
  assert.equal(codeOf(() => assertApprovedRcUrl("not-a-url")), "RC_URL_MALFORMED");
  assert.equal(
    codeOf(() => assertApprovedRcUrl("http://tradeos-costbook-web-abc123.vercel.app")),
    "RC_URL_NOT_HTTPS",
  );
  assert.equal(
    codeOf(() => assertApprovedRcUrl("https://user:pw@tradeos-costbook-web-abc123.vercel.app")),
    "RC_URL_HAS_CREDENTIALS",
  );
  assert.equal(
    codeOf(() => assertApprovedRcUrl("https://tradeos-costbook-web-abc123.vercel.app?token=x")),
    "RC_URL_NOT_ORIGIN",
  );
  // Only the origin is carried forward, so a path would be silently dropped.
  assert.equal(
    codeOf(() => assertApprovedRcUrl("https://tradeos-costbook-web-abc123.vercel.app/path")),
    "RC_URL_NOT_ORIGIN",
  );
});

test("a malformed RC URL is never echoed back, because it may carry credentials", () => {
  const secret = "https://user:hunter2@[";
  try {
    assertApprovedRcUrl(secret);
    assert.fail("expected a throw");
  } catch (error) {
    assert.equal(error.code, "RC_URL_MALFORMED");
    assert.doesNotMatch(error.message, /hunter2/);
    assert.doesNotMatch(error.message, /user:/);
  }
});

test("an approved preview host is accepted", () => {
  const legacySlug = "https://tradeos-costbook-web-git-fix-contracts-09eca2-billykshowalters.vercel.app";
  const currentSlug = "https://tradeos-costbook-ot04eq22u-billykshowalters.vercel.app";
  assert.equal(assertApprovedRcUrl(legacySlug).origin, legacySlug);
  assert.equal(assertApprovedRcUrl(currentSlug).origin, currentSlug);
});

test("environment identity must be explicit, supported, and self-consistent", () => {
  assert.equal(codeOf(() => assertEnvironmentIdentity(undefined, "preview")), "ENV_EXPECTED_MISSING");
  assert.equal(codeOf(() => assertEnvironmentIdentity("preview", undefined)), "ENV_ACTUAL_MISSING");
  assert.equal(codeOf(() => assertEnvironmentIdentity("production", "production")), "ENV_UNSUPPORTED");
  assert.equal(codeOf(() => assertEnvironmentIdentity("preview", "staging")), "ENV_MISMATCH");
  assert.equal(assertEnvironmentIdentity("Preview", "preview"), "preview");
});

test("mutating runs refuse an unproven or production data plane", () => {
  assert.equal(codeOf(() => assertNonProductionDataPlane(undefined)), "DATA_PLANE_UNPROVEN");
  assert.equal(codeOf(() => assertNonProductionDataPlane("too-short")), "DATA_PLANE_MALFORMED");
  assert.equal(codeOf(() => assertNonProductionDataPlane(PRODUCTION_SUPABASE_REF)), "DATA_PLANE_IS_PRODUCTION");
  assert.equal(assertNonProductionDataPlane("abcdefghijklmnopqrst"), "abcdefghijklmnopqrst");
});

test("URL resolution is deterministic and refuses ambiguity", () => {
  assert.equal(codeOf(() => resolveRcBaseUrl([])), "RC_URL_UNRESOLVED");
  assert.equal(
    codeOf(() =>
      resolveRcBaseUrl([
        { source: "workflow_input", value: "https://a.vercel.app" },
        { source: "repository_variable", value: "https://b.vercel.app" },
      ]),
    ),
    "RC_URL_AMBIGUOUS",
  );

  // Ambiguity is reported before the candidates are validated, so the values
  // may still carry userinfo and must not reach the message.
  try {
    resolveRcBaseUrl([
      { source: "workflow_input", value: "https://user:hunter2@a.vercel.app" },
      { source: "repository_variable", value: "https://b.vercel.app" },
    ]);
    assert.fail("expected ambiguity to throw");
  } catch (error) {
    assert.equal(error.code, "RC_URL_AMBIGUOUS");
    assert.doesNotMatch(error.message, /hunter2/);
    assert.doesNotMatch(error.message, /user:/);
    // The sources are still named, so the operator can tell which to fix.
    assert.match(error.message, /workflow_input/);
    assert.match(error.message, /repository_variable/);
  }
  const resolved = resolveRcBaseUrl([
    { source: "workflow_input", value: "https://a.vercel.app/" },
    { source: "repository_variable", value: "https://a.vercel.app" },
  ]);
  assert.deepEqual(resolved, { url: "https://a.vercel.app", source: "workflow_input" });
});

test("deployment SHA correlation is asserted, never assumed", () => {
  assert.equal(codeOf(() => assertDeploymentSha("2828f67", undefined)), "SHA_ACTUAL_MISSING");
  assert.equal(codeOf(() => assertDeploymentSha(undefined, "2828f67")), "SHA_EXPECTED_MISSING");
  assert.equal(codeOf(() => assertDeploymentSha("2828f67", "deadbee")), "SHA_MISMATCH");
  assert.equal(assertDeploymentSha("2828f67a3546238cf49487860ec3b588943b3cb1", "2828f67"), "2828f67");
});

// Runs resolve-rc-target.mjs as a subprocess with its network stubbed, so
// the staging SHA decision is proven end-to-end instead of by source text.
// The stub answers the three public identity surfaces the live correlation
// reads (web /api/staging-runtime-identity, API /health, API /ready) with
// STUB_LIVE_SHA and logs every fetch, proving whether the pre-check or the
// live correlation decided the run.
const RESOLVE_FETCH_STUB = `
import fs from "node:fs";
const liveSha = process.env.STUB_LIVE_SHA;
const logPath = process.env.STUB_FETCH_LOG;
function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}
globalThis.fetch = async (url) => {
  fs.appendFileSync(logPath, String(url) + "\\n");
  const target = String(url);
  if (target.includes("/api/staging-runtime-identity")) {
    return jsonResponse({
      status: "configured",
      commitSha: liveSha,
      branch: "staging",
      environment: "preview",
      supabaseProjectRef: "qfbgdkbamfaasmtjfyru",
      backendOrigin: "https://tradeos-costbook-git-staging-billykshowalters.vercel.app",
      scope: "public_configuration_only",
    });
  }
  if (target.endsWith("/health")) {
    return jsonResponse({ status: "ok", commitSha: liveSha, environment: "preview" });
  }
  if (target.endsWith("/ready")) {
    return jsonResponse({ status: "ready", checks: { database: { status: "ok", projectRef: "qfbgdkbamfaasmtjfyru" } } });
  }
  throw new Error("unexpected fetch: " + target);
};
`;

function runResolveRcTarget({ expectedSha, reportedSha, liveSha, requireShaCorrelation }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "beta-evidence-resolve-"));
  const stub = path.join(dir, "fetch-stub.mjs");
  const log = path.join(dir, "fetch-log.txt");
  const artifacts = path.join(dir, "artifacts");
  fs.writeFileSync(stub, RESOLVE_FETCH_STUB);
  fs.writeFileSync(log, "");
  const env = { ...process.env };
  for (const name of ["BETA_RC_BASE_URL_VARIABLE", "BETA_RC_DEPLOYMENT_URL", "BETA_ACTUAL_ENVIRONMENT", "BETA_ALLOW_MUTATIONS"]) {
    delete env[name];
  }
  Object.assign(env, {
    BETA_EVIDENCE_DIR: artifacts,
    BETA_RC_BASE_URL: "https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app",
    BETA_EXPECTED_ENVIRONMENT: "staging",
    BETA_EXPECTED_SHA: expectedSha,
    BETA_RC_DEPLOYMENT_SHA: reportedSha,
    BETA_RC_SUPABASE_PROJECT_REF: "qfbgdkbamfaasmtjfyru",
    BETA_REQUIRE_SHA_CORRELATION: requireShaCorrelation ? "true" : "false",
    STUB_LIVE_SHA: liveSha,
    STUB_FETCH_LOG: log,
  });
  const result = spawnSync(
    process.execPath,
    ["--import", stub, "app/scripts/beta-evidence/resolve-rc-target.mjs"],
    { cwd: root, env, encoding: "utf8" },
  );
  const targetPath = path.join(artifacts, "rc-target.json");
  const target = fs.existsSync(targetPath) ? JSON.parse(fs.readFileSync(targetPath, "utf8")) : null;
  const fetchCalls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { ...result, target, fetchCalls };
}

test("a stale BETA_RC_DEPLOYMENT_SHA no longer fails a staging run", () => {
  const expectedSha = "ab".repeat(20);
  const staleSha = "cd".repeat(20);
  const run = runResolveRcTarget({
    expectedSha,
    reportedSha: staleSha,
    liveSha: expectedSha,
    requireShaCorrelation: false,
  });
  assert.equal(run.status, 0, `resolver failed on a stale variable: ${run.stderr}`);
  assert.equal(run.target?.deploymentCommitSha, expectedSha);
  assert.equal(run.target?.shaCorrelationSource, "live-staging-web-api");
  assert.ok(run.fetchCalls.length > 0, "the live correlation must have run");
});

test("a live SHA mismatch still fails a staging run closed", () => {
  const expectedSha = "ab".repeat(20);
  const staleSha = "cd".repeat(20);
  const run = runResolveRcTarget({
    expectedSha,
    reportedSha: staleSha,
    liveSha: "ef".repeat(20),
    requireShaCorrelation: false,
  });
  assert.notEqual(run.status, 0, "a live mismatch must fail the run");
  assert.match(run.stderr, /failure-code=STAGING_RUNTIME_MISMATCH/);
  assert.equal(run.target, null, "no rc-target.json may be written for a failed correlation");
});

test("require_sha_correlation still asserts the configured variable first", () => {
  const expectedSha = "ab".repeat(20);
  const staleSha = "cd".repeat(20);
  const run = runResolveRcTarget({
    expectedSha,
    reportedSha: staleSha,
    liveSha: expectedSha,
    requireShaCorrelation: true,
  });
  assert.notEqual(run.status, 0, "s052/s053/s056/beta_pdf must still refuse a stale configured SHA");
  assert.match(run.stderr, /failure-code=SHA_MISMATCH/);
  assert.equal(run.fetchCalls.length, 0, "the pre-check must fire before any live fetch");
});

test("the viewport matrix is exactly the beta contract", () => {
  assert.deepEqual(
    VIEWPORTS.map((viewport) => [viewport.width, viewport.height]),
    [
      [1440, 1000],
      [1024, 900],
      [768, 1024],
      [390, 844],
    ],
  );
});

test("screenshot names follow <workflow>-<viewport>-<sequence>-<checkpoint>.png", () => {
  assert.equal(screenshotFileName("390", "05", "estimate-reloaded"), "beta-390-05-estimate-reloaded.png");
  const required = expectedScreenshots();
  assert.equal(required.length, VIEWPORTS.length * CHECKPOINTS.filter((c) => c.required).length);
  assert.ok(required.every((entry) => entry.file.startsWith("beta-")));
});

test("PNG dimensions are read from the IHDR chunk", () => {
  const png = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
  png.write("IHDR", 12, "ascii");
  png.writeUInt32BE(390, 16);
  png.writeUInt32BE(844, 20);
  assert.deepEqual(readPngDimensions(png), { width: 390, height: 844 });
  assert.equal(readPngDimensions(Buffer.from("not a png")), null);
});

test("artifact validation rejects missing, empty, and wrong-width screenshots", () => {
  const complete = expectedScreenshots().map((entry) => ({
    file: entry.file,
    bytes: 2048,
    width: entry.expectedWidth,
    height: 800,
  }));
  assert.equal(validateEvidenceSet(complete).ok, true);

  const missingOne = complete.slice(1);
  const missingResult = validateEvidenceSet(missingOne);
  assert.equal(missingResult.ok, false);
  assert.ok(missingResult.failures.some((failure) => failure.code === "MISSING"));

  const zeroByte = complete.map((entry, index) => (index === 0 ? { ...entry, bytes: 0 } : entry));
  assert.ok(validateEvidenceSet(zeroByte).failures.some((failure) => failure.code === "EMPTY"));

  // A desktop screenshot renamed to look like a mobile one must be rejected.
  const resized = complete.map((entry) =>
    entry.file.startsWith("beta-390-") ? { ...entry, width: 1440 } : entry,
  );
  const resizedResult = validateEvidenceSet(resized);
  assert.equal(resizedResult.ok, false);
  assert.ok(resizedResult.failures.some((failure) => failure.code === "WRONG_WIDTH"));
});

test("artifact validation reports a viewport that produced nothing", () => {
  const withoutMobile = expectedScreenshots()
    .filter((entry) => entry.viewport !== "390")
    .map((entry) => ({ file: entry.file, bytes: 100, width: entry.expectedWidth, height: 800 }));
  const result = validateEvidenceSet(withoutMobile);
  assert.ok(result.failures.some((failure) => failure.code === "VIEWPORT_UNREPRESENTED" && failure.file === "390"));
});

test("screenshot truth check rejects login, error, 404, empty, and stuck-loading pages", () => {
  assert.equal(assessScreenshotTruth({ pathname: "/dashboard", bodyText: "Dashboard", checkpoint: "01" }).ok, true);
  assert.equal(assessScreenshotTruth({ pathname: "/login", bodyText: "Sign in", checkpoint: "01" }).ok, false);
  assert.equal(assessScreenshotTruth({ pathname: "/dashboard", bodyText: "", checkpoint: "01" }).ok, false);
  assert.equal(
    assessScreenshotTruth({ pathname: "/x", bodyText: "404: This page could not be found.", checkpoint: "02" }).ok,
    false,
  );
  assert.equal(
    assessScreenshotTruth({ pathname: "/x", bodyText: "Internal Server Error", checkpoint: "02" }).ok,
    false,
  );
  assert.equal(assessScreenshotTruth({ pathname: "/x", bodyText: "Loading TradeOS…", checkpoint: "02" }).ok, false);
});

test("responsive gate flags horizontal overflow with the same tolerance as S027", () => {
  assert.equal(assessResponsiveQuality({ viewport: "390", scrollWidth: 392, clientWidth: 390 }).ok, true);
  const overflow = assessResponsiveQuality({ viewport: "390", scrollWidth: 520, clientWidth: 390 });
  assert.equal(overflow.ok, false);
  assert.match(overflow.problems[0], /horizontal overflow/);
  assert.equal(
    assessResponsiveQuality({ viewport: "768", scrollWidth: 768, clientWidth: 768, obscuredControls: ["Finalize estimate"] }).ok,
    false,
  );
});

test("the environment is derived from the deployment host, not from the operator's claim", () => {
  assert.equal(
    deriveEnvironmentFromUrl("https://tradeos-costbook-web-git-fix-abc123-billykshowalters.vercel.app"),
    "preview",
  );
  assert.equal(
    deriveEnvironmentFromUrl("https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app"),
    "staging",
  );
  assert.equal(deriveEnvironmentFromUrl("https://app.404tradeos.com"), "production");
  assert.equal(deriveEnvironmentFromUrl("https://tradeos-costbook-web.vercel.app"), "production");
  assert.equal(codeOf(() => deriveEnvironmentFromUrl("https://example.com")), "ENV_UNDERIVABLE");

  // A preview deployment declared as staging must be rejected; before the
  // actual side was derived, this comparison could never fail.
  assert.equal(
    codeOf(() =>
      assertEnvironmentIdentity(
        "staging",
        deriveEnvironmentFromUrl("https://tradeos-costbook-web-git-fix-abc123-billykshowalters.vercel.app"),
      ),
    ),
    "ENV_MISMATCH",
  );
});

test("validation can be scoped to a viewport subset without demanding the full matrix", () => {
  const mobileOnly = selectViewports(["390"]);
  assert.equal(mobileOnly.length, 1);
  assert.equal(selectViewports([]).length, VIEWPORTS.length);
  assert.throws(() => selectViewports(["999"]));

  const captured = expectedScreenshots({ viewports: mobileOnly }).map((entry) => ({
    file: entry.file,
    bytes: 512,
    width: entry.expectedWidth,
    height: 844,
  }));
  // Scoped to 390 this is complete; against the full matrix it is not.
  assert.equal(validateEvidenceSet(captured, { viewports: mobileOnly }).ok, true);
  assert.equal(validateEvidenceSet(captured).ok, false);
});

test("storage state may not be written inside the repository, even through a symlink", async () => {
  const repoRoot = process.cwd();
  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), "beta-evidence-symlink-"));

  try {
    // A genuinely external path is fine.
    const external = path.join(scratch, "state.json");
    assert.equal(typeof (await assertStorageStatePathOutsideRepo(external, repoRoot)), "string");

    // A directly-inside path is refused.
    await assert.rejects(
      () => assertStorageStatePathOutsideRepo(path.join(repoRoot, "app", "state.json"), repoRoot),
      (error) => error instanceof StorageStatePathError,
    );

    // path.resolve is lexical, so a symlinked directory pointing back into the
    // repository looks external but writes into the working tree. It must be
    // refused on the real location, not the lexical one.
    const link = path.join(scratch, "into-repo");
    await fsp.symlink(path.join(repoRoot, "app"), link, "dir");
    const throughSymlink = path.join(link, "leaked-state.json");

    // Confirm the naive lexical check would have allowed it, so this test keeps
    // testing the thing it is named after.
    const lexical = path.resolve(throughSymlink);
    assert.ok(!lexical.startsWith(`${repoRoot}${path.sep}`), "expected the lexical path to look external");

    await assert.rejects(
      () => assertStorageStatePathOutsideRepo(throughSymlink, repoRoot),
      (error) => {
        assert.ok(error instanceof StorageStatePathError);
        assert.match(error.message, /symbolic link into the repository/);
        return true;
      },
    );
  } finally {
    await fsp.rm(scratch, { recursive: true, force: true });
  }
});

test("a storage state path whose parent does not exist yet is still checked", async () => {
  const repoRoot = process.cwd();
  // Nothing along this path exists; the nearest existing ancestor is what
  // decides, and it is outside the repository.
  const resolved = await assertStorageStatePathOutsideRepo(
    path.join(os.tmpdir(), "beta-evidence-missing", "deeper", "state.json"),
    repoRoot,
  );
  assert.ok(!resolved.startsWith(`${repoRoot}${path.sep}`));
});

// ---------------------------------------------------------------------------
// Workflow and script contract — these keep the guarantees from silently
// regressing the way rc-smoke-contract.test.mjs does for the RC smoke lane.
// ---------------------------------------------------------------------------

const workflow = read(".github/workflows/beta-evidence.yml");
const stagingOrchestrator = read(".github/workflows/staging-orchestrator.yml");
const capture = read("app/scripts/beta-evidence/capture-evidence.mjs");
const runner = read("app/scripts/beta-evidence/run.mjs");
const validator = read("app/scripts/beta-evidence/validate-artifacts.mjs");
const authSetup = read("app/scripts/beta-evidence/auth-setup.mjs");
const isolation = read("app/scripts/beta-evidence/tenant-isolation.mjs");
const s052Role = read("app/scripts/beta-evidence/s052-role-evidence.mjs");
const s056Dispatch = read("app/scripts/beta-evidence/s056-dispatch-evidence.mjs");
const s057Field = read("app/scripts/beta-evidence/s057-field-evidence.mjs");
const s058Invoice = read("app/scripts/beta-evidence/s058-invoice-evidence.mjs");
const s055Contract = read("app/scripts/beta-evidence/s055-contract-evidence.mjs");
const s054Proposal = read("app/scripts/beta-evidence/s054-proposal-evidence.mjs");
const s060Today = read("app/scripts/beta-evidence/s060-today-evidence.mjs");
const s061Today = read("app/scripts/beta-evidence/s061-today-evidence.mjs");
const s062UniversalCreate = read("app/scripts/beta-evidence/s062-universal-create-evidence.mjs");
const s063Crm = read("app/scripts/beta-evidence/s063-crm-evidence.mjs");
const s064Assembly = read("app/scripts/beta-evidence/s064-assembly-picker-evidence.mjs");
const s065Takeoff = read("app/scripts/beta-evidence/s065-takeoff-evidence.mjs");
const s066FieldWorkspace = read("app/scripts/beta-evidence/s066-field-workspace-evidence.mjs");
const s067ScheduleVisit = read("app/scripts/beta-evidence/s067-schedule-visit-evidence.mjs");
const s076Slo = read("app/scripts/beta-evidence/s076-slo-evidence.mjs");
const s076SloLib = read("app/scripts/beta-evidence/lib/s076-slo.mjs");
const s077Operator = read("app/scripts/beta-evidence/s077-operator-evidence.mjs");
const s077OperatorLib = read("app/scripts/beta-evidence/lib/s077-operations.mjs");
const s081PricingPolicy = read("app/scripts/beta-evidence/s081-pricing-policy-evidence.mjs");
const s081PricingPolicyLib = read("app/scripts/beta-evidence/lib/s081-pricing-policy.mjs");
const s094Performance = read("app/scripts/beta-evidence/s094-performance-evidence.mjs");
const s094PerformanceLib = read("app/scripts/beta-evidence/lib/s094-performance.mjs");
const s097Portal = read("app/scripts/beta-evidence/s097-portal-evidence.mjs");
const s097PortalLib = read("app/scripts/beta-evidence/lib/s097-portal.mjs");
const s102PaymentTerms = read("app/scripts/beta-evidence/s102-payment-terms-evidence.mjs");
const s102PaymentTermsLib = read("app/scripts/beta-evidence/lib/s102-payment-terms.mjs");
const s098MultiRole = read("app/scripts/beta-evidence/s098-multi-role-evidence.mjs");
const s098MultiRoleLib = read("app/scripts/beta-evidence/lib/s098-multi-role.mjs");
const scenarioSession = read("app/scripts/beta-evidence/lib/scenario-session.mjs");
const seedGuard = read("app/db/seed/productionGuard.ts");
const seed = read("app/db/seed/seed.ts");

test("S052 evidence is opt-in, fixture-gated, and cannot pass without explicit role proof", () => {
  assert.match(workflow, /scenario:\s*[\s\S]*default: canonical[\s\S]*- canonical[\s\S]*- s052[\s\S]*- s053/);
  assert.match(workflow, /BETA_S052_ADMIN_EMAIL: \$\{\{ secrets\.BETA_RC_S052_ADMIN_EMAIL \}\}/);
  assert.match(workflow, /BETA_S052_ADMIN_PASSWORD: \$\{\{ secrets\.BETA_RC_S052_ADMIN_PASSWORD \}\}/);
  assert.match(workflow, /BETA_S052_INACTIVE_EMAIL: \$\{\{ secrets\.BETA_RC_S052_INACTIVE_EMAIL \}\}/);
  assert.match(workflow, /BETA_S052_INACTIVE_PASSWORD: \$\{\{ secrets\.BETA_RC_S052_INACTIVE_PASSWORD \}\}/);
  assert.match(workflow, /BETA_RC_S052_ADMIN_EMAIL and BETA_RC_S052_ADMIN_PASSWORD are required for the s052 admin happy-path evidence/);
  assert.match(workflow, /BETA_RC_S052_INACTIVE_EMAIL and BETA_RC_S052_INACTIVE_PASSWORD are required for the s052 inactive-membership denial/);
  assert.match(workflow, /BETA_RC_FOREIGN_CUSTOMER_ID and BETA_RC_FOREIGN_PROJECT_ID are both required for the s052 cross-tenant evidence/);
  assert.match(workflow, /node scripts\/beta-evidence\/s052-role-evidence\.mjs/);
  assert.equal((workflow.match(/HAS_S052_ADMIN_EMAIL:/g) ?? []).length, 1);
  assert.equal((workflow.match(/BETA_SCENARIO" = "s052"/g) ?? []).length, 2);
  assert.match(runner, /--scenario=<canonical\|s052\|s053\|s054\|s055\|s056\|s057\|s058\|s060\|s061\|s062\|s063\|s064\|s065\|s066\|s067\|s076\|s077\|s081\|s094\|s097|s098\|s102\|beta_pdf>/);
  assert.match(runner, /\["s052", "s053", "s054", "s055", "s056", "s057", "s058", "s060", "s061", "s062", "s063", "s064", "s065", "s066", "s067", "s076", "s077", "s081", "s094", "s097", "s098", "s102", "beta_pdf"\]\.includes\(scenario\) \? "true"/);
  assert.match(runner, /S052 admin and inactive-membership evidence/);
  assert.match(capture, /\["canonical", "s052", "s053", "s054", "s055", "s056", "s057", "s058", "s060", "s061", "s062", "s063", "s064", "s065", "s066", "s067", "s076", "s077", "s081", "s094", "s097", "s098", "s102", "beta_pdf"\]\.includes\(scenario\)/);
  assert.match(capture, /S052 smoke identity is the owner role/);
  // Markup Apply must be exact: an active S081 pricing policy adds an
  // "Apply policy vN" button that a substring match also resolves to.
  assert.match(capture, /getByRole\("button", \{ name: "Apply", exact: true \}\)/);
  assert.doesNotMatch(capture, /getByRole\("button", \{ name: "Apply" \}\)/);
  assert.match(capture, /s052-customer-created/);
  assert.match(capture, /s052-customer-service-address/);
  assert.match(capture, /s052-project-reloaded/);
  assert.match(capture, /duplicate advice points to the existing customer without silently merging/);
  assert.match(capture, /customer project fields survive workspace reload/);
  assert.ok(capture.includes('`/projects/new?customerId=${encodeURIComponent(customerId)}`'));
  assert.ok(capture.includes('page.locator(\'form [name="customerId"]\')'));
  assert.match(capture, /customerLinkType === "customer-context"/);
  assert.match(capture, /element\.tagName === "SELECT"[\s\S]*\? "customer-selector"/);
  assert.match(capture, /linkedCustomerId === customerId/);
  assert.match(capture, /project creation carries the exact server-created customer/);
  assert.match(capture, /S052 uses the resolved customer-context form/);
  assert.match(capture, /project persists the selected customer/);
  assert.match(capture, /beforeReload\.body\?\.customerId === customerId/);
  assert.doesNotMatch(capture, /selectOption\(customerId\)/);
  assert.match(capture, /saved service address is carried into project creation/);
  assert.ok(capture.includes('select[name="siteAddress"]'));
  assert.ok(capture.includes('input[name="siteAddress"]'));
  assert.match(capture, /beforeReload\.body\?\.siteAddress === expectedProjectSiteAddress/);
  assert.match(capture, /afterReload\.body\?\.siteAddress === expectedProjectSiteAddress/);
  assert.match(capture, /data-s052-submit-count/);
  assert.match(capture, /invalidSubmitCount === 0/);
  assert.doesNotMatch(capture, /waitForTimeout\(150\)/);
  assert.match(s052Role, /requiredRoleViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.doesNotMatch(s052Role, /BETA_S052_ROLE_VIEWPORTS/);
  assert.match(s052Role, /browser\.close\(\)\.catch\(\(\) => \{\}\)/);
  assert.match(s052Role, /isAcceptedS052AdminRole\(settings\?\.currentRole\)/);
  assert.match(s052Role, /s052-admin/);
  assert.match(s052Role, /waitForURL\(\(url\) => createdCustomerIdFromUrl\(url\) !== null/);
  assert.match(s052Role, /const customerId = createdCustomerIdFromUrl\(page\.url\(\)\)/);
  assert.match(s052Role, /Authenticated user is not provisioned in this organization/);
  assert.match(s052Role, /User exists but has no active organization membership/);
  assert.match(s052Role, /getByRole\("alert"\)\.filter/);
  assert.match(s052Role, /getByLabel\("Select settings section"\)\.selectOption\("general"\)/);
  assert.match(s052Role, /getByLabel\("Company name", \{ exact: true \}\)\.inputValue/);
  assert.match(s052Role, /bootstrapDenied: true/);
  assert.match(validator, /scenario === "s052"/);
  assert.match(validator, /s052-role-report\.json/);
  assert.match(validator, /S052 role report is stale or belongs to another run/);
  assert.match(validator, /S052 certification requires exact SHA correlation/);
  assert.match(validator, /foreign customer/);
  assert.match(validator, /foreign project/);
  assert.match(validator, /S052 smoke identity is the owner role/);
  assert.match(validator, /inactive-membership bootstrap denial was not proven/);
  assert.match(validator, /s052-customer-created/);
  assert.match(validator, /s052-customer-service-address/);
  assert.match(validator, /s052-project-reloaded/);
  assert.match(validator, /s052-admin/);
});

test("S056 evidence is opt-in, fixture-gated, and cannot pass without explicit dispatch proof", () => {
  assert.match(workflow, /scenario:\s*[\s\S]*default: canonical[\s\S]*- canonical[\s\S]*- s052[\s\S]*- s053[\s\S]*- s054[\s\S]*- s055[\s\S]*- s056[\s\S]*- s057[\s\S]*- s058[\s\S]*- s060[\s\S]*- s061[\s\S]*- s062[\s\S]*- s063[\s\S]*- s064[\s\S]*- s065[\s\S]*- s066[\s\S]*- s067[\s\S]*- s076[\s\S]*- s077[\s\S]*- s081[\s\S]*- s094[\s\S]*- s098[\s\S]*- s102[\s\S]*- beta_pdf/);
  assert.match(workflow, /BETA_S056_TECHNICIAN_EMAIL: \$\{\{ secrets\.BETA_RC_S056_TECHNICIAN_EMAIL \}\}/);
  assert.match(workflow, /BETA_S056_TECHNICIAN_PASSWORD: \$\{\{ secrets\.BETA_RC_S056_TECHNICIAN_PASSWORD \}\}/);
  assert.match(workflow, /BETA_FOREIGN_JOB_ID: \$\{\{ secrets\.BETA_RC_FOREIGN_JOB_ID \}\}/);
  assert.match(workflow, /BETA_RC_S056_TECHNICIAN_EMAIL and BETA_RC_S056_TECHNICIAN_PASSWORD are required for the s056\/s057\/s060\/s066\/s067 technician evidence/);
  assert.match(workflow, /BETA_RC_FOREIGN_JOB_ID is required for the s056\/s057\/s060\/s066\/s067 cross-tenant job evidence/);
  assert.match(workflow, /node scripts\/beta-evidence\/s056-dispatch-evidence\.mjs/);
  assert.equal((workflow.match(/HAS_S056_TECHNICIAN_EMAIL:/g) ?? []).length, 1);
  assert.equal((workflow.match(/BETA_SCENARIO" = "s056"/g) ?? []).length, 2);
  assert.match(runner, /S056 scheduling and dispatch evidence/);
  assert.match(runner, /S056\/S057\/S060\/S066\/S067 only: BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s056Dispatch, /requiredViewportNames = \["1440", "768", "390"\]/);
  assert.match(s056Dispatch, /assertApprovedRcUrl\(baseUrlInput\)/);
  assert.match(s056Dispatch, /BETA_S056_TECHNICIAN_EMAIL is required|\$\{name\} is required for S056 dispatch evidence/);
  assert.match(s056Dispatch, /sameOriginHeaders = \{ origin: parsedBaseUrl\.origin \}/);
  assert.match(s056Dispatch, /\/api\/proxy\/crew-groups\/assignable-members/);
  assert.match(s056Dispatch, /\/api\/proxy\/schedule\/conflicts\?technicianId=/);
  assert.match(s056Dispatch, /conflictingScheduleRefused409/);
  assert.match(s056Dispatch, /technicianScheduleMutationForbidden403/);
  assert.match(s056Dispatch, /technicianUnassignedJobHidden/);
  assert.match(s056Dispatch, /assignmentAccepted/);
  assert.match(s056Dispatch, /assignmentDeclined/);
  assert.match(s056Dispatch, /reschedulePersisted/);
  assert.match(s056Dispatch, /s056-dispatch/);
  assert.match(s056Dispatch, /s056-field/);
  assert.match(s056Dispatch, /s056-dispatch-report\.json/);
  assert.match(s056Dispatch, /browser\.close\(\)\.catch\(\(\) => \{\}\)/);
  assert.doesNotMatch(s056Dispatch, /storageState/);
  assert.match(isolation, /needsForeignJobFixture = scenario === "s056" \|\| scenario === "s057" \|\| scenario === "s060" \|\| scenario === "s066" \|\| scenario === "s067"/);
  assert.match(isolation, /foreign job positive control/);
  assert.match(workflow, /HAS_SMOKE_ORG_ID/);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s056\/s057\/s060\/s066\/s067/);
  assert.match(validator, /foreign job positive control/);
  assert.match(validator, /foreign job fixture existence and distinct tenant ownership were not proven/);
  assert.match(isolation, /foreign job schedule/);
  assert.match(isolation, /foreign job assignment/);
  assert.match(isolation, /headers: \{ origin: parsedBaseUrl\.origin \}/);
  assert.match(validator, /scenario === "s056"/);
  assert.match(validator, /s056-dispatch-report\.json/);
  assert.match(validator, /S056 dispatch report is stale or belongs to another run/);
  assert.match(validator, /S056 certification requires exact SHA correlation/);
  assert.match(validator, /foreign job schedule/);
  assert.match(validator, /foreign job assignment/);
  assert.match(validator, /s056-dispatch/);
  assert.match(validator, /s056-field/);
});

test("S057 evidence is opt-in, fixture-gated, and cannot pass without explicit field proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s057-field-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's057'/);
  assert.equal((workflow.match(/BETA_SCENARIO" = "s057"/g) ?? []).length, 2);
  assert.match(runner, /S057 mobile field execution evidence/);
  assert.match(s057Field, /requiredViewportNames = \["1440", "768", "390"\]/);
  assert.match(s057Field, /assertApprovedRcUrl\(baseUrlInput\)/);
  assert.match(s057Field, /\$\{name\} is required for S057 field evidence/);
  assert.match(s057Field, /sameOriginHeaders = \{ origin: parsedBaseUrl\.origin \}/);
  // Reuses the S056 technician fixture secret names; no new secret invented.
  assert.match(s057Field, /process\.env\.BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s057Field, /process\.env\.BETA_S056_TECHNICIAN_PASSWORD/);
  assert.doesNotMatch(s057Field, /BETA_S057_/);
  assert.doesNotMatch(s057Field, /storageState/);
  for (const checkName of [
    "technicianSeesOnlyAssignedWork",
    "unassignedFieldWorkspaceHidden",
    "fieldContextReadable390",
    "fieldContextReadable768",
    "ineligibleActionsRefusedFromDispatched",
    "startTravelSucceeds",
    "repeatedStartTravelRefused409",
    "staleRevisionRefused409",
    "arriveSucceeds",
    "pauseWithoutReasonRefused400",
    "fieldNotePersistsAttributable",
    "pauseSucceeds",
    "completeFromPausedRefused409",
    "resumeSucceeds",
    "completeSucceeds",
    "repeatedCompleteRefused409",
    "auditEventsRecordedPerTransition",
    "unassignedJobNonActionable",
    "foreignJobInvisibleNonActionable",
    "technicianManagerActionsForbidden403",
    "ownerSeesAllWorkAndNote",
    "fieldCompletedContext390",
    "fieldCompletedContext768",
    "fieldUiLifecycle390",
    "fieldUiLifecycle768",
    "fieldUiRefusedActionVisible",
  ]) {
    assert.match(s057Field, new RegExp(checkName), `s057 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S057 check ${checkName}`);
  }
  for (const route of ["start-travel", "arrive", "pause", "complete", "notes"]) {
    assert.ok(s057Field.includes(`/api/proxy/jobs/\${jobId}/${route}`), `s057 script missing route ${route}`);
  }
  // Permitted transitions are driven through the Field UI at 390/768, with
  // a visible refused action; login waits out the entry film like auth-setup.
  for (const button of ["Start travel", "Arrived", "Pause work", "Resume work", "Complete job", "Add note"]) {
    assert.ok(s057Field.includes(`"${button}"`), `s057 script missing Field UI action ${button}`);
  }
  // The pause-refusal alert must be scoped by its exact product copy:
  // Next.js renders an empty route-announcer alert that a bare
  // [role="alert"]:visible .first() matches first (run 50679405560).
  assert.match(
    s057Field,
    /getByRole\("alert"\)\.filter\(\{\s*hasText: \/\^Add a reason before pausing the job\\\.\$\/,\s*\}\)/,
  );
  assert.doesNotMatch(s057Field, /locator\('\[role="alert"\]:visible'\)/);
  // `note` is the notes-list entry; note.body is its text string, so
  // note.body.id is always undefined (run 50682046113 ownerSeesAllWorkAndNote).
  assert.doesNotMatch(s057Field, /note\.body\.id/);
  assert.match(s057Field, /entry\.id === note\.id && entry\.authorUserId === technicianUserId/);
  // The completed-context capture must not expect the CSS-uppercased
  // eyebrow label in innerText (run 50684433017); it asserts the
  // sentence-case completion line from the same section.
  assert.doesNotMatch(s057Field, /"Field complete"/);
  assert.match(s057Field, /"Field work is complete\."/);
  assert.match(s057Field, /__tradeosLoginFilmFinished/);
  assert.match(s057Field, /fullPage: true/);
  assert.match(s057Field, /s057-field-assigned/);
  assert.match(s057Field, /s057-field-completed/);
  assert.match(s057Field, /s057-field-report\.json/);
  assert.match(s057Field, /browser\.close\(\)\.catch\(\(\) => \{\}\)/);
  assert.match(isolation, /foreign job field action/);
  assert.match(isolation, /foreign job note/);
  assert.match(validator, /scenario === "s057"/);
  assert.match(validator, /s057-field-report\.json/);
  assert.match(validator, /S057 field report is stale or belongs to another run/);
  assert.match(validator, /S057 certification requires exact SHA correlation/);
  assert.match(validator, /s057-field-assigned/);
  assert.match(validator, /s057-field-completed/);
});

test("S054 evidence is opt-in, fixture-gated, and cannot pass without explicit proposal proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s054-proposal-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's054'/);
  // Preflight generic-gate exemption, preflight s054 block, full-run s054 block.
  assert.equal((workflow.match(/BETA_SCENARIO" = "s054"/g) ?? []).length, 3);
  assert.match(workflow, /BETA_RC_FOREIGN_PROPOSAL_ID is required for the s054 cross-tenant proposal evidence/);
  assert.match(workflow, /BETA_RC_FOREIGN_ESTIMATE_ID is required for the s054 scenario/);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s054/);
  assert.match(runner, /S054 proposal and customer acceptance evidence/);
  assert.match(runner, /S054 only: BETA_FOREIGN_PROPOSAL_ID, BETA_FOREIGN_ESTIMATE_ID, BETA_SMOKE_ORG_ID/);
  assert.match(capture, /S054 proposal remains a draft for the bounded scenario/);
  assert.match(s054Proposal, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.match(s054Proposal, /assertApprovedRcUrl\(baseUrlInput\)/);
  assert.match(s054Proposal, /\$\{name\} is required for S054 proposal evidence/);
  assert.match(s054Proposal, /sameOriginHeaders = \{ origin: parsedBaseUrl\.origin \}/);
  // Reuses the existing foreign proposal/estimate fixture secret names and
  // the smoke owner; no new fixture secret is invented and no session or
  // portal token is persisted.
  assert.match(s054Proposal, /process\.env\.BETA_FOREIGN_PROPOSAL_ID/);
  assert.match(s054Proposal, /process\.env\.BETA_FOREIGN_ESTIMATE_ID/);
  // The estimate denial is accepted only after a verified foreign-owner
  // session proves the exact fixture exists in the distinct tenant,
  // bracketing the denial probes (deleted/wrong UUID fails closed).
  assert.match(s054Proposal, /process\.env\.BETA_FOREIGN_OWNER_EMAIL/);
  assert.match(s054Proposal, /process\.env\.BETA_FOREIGN_OWNER_PASSWORD/);
  assert.match(s054Proposal, /process\.env\.BETA_FOREIGN_OWNER_ORG_ID/);
  assert.match(s054Proposal, /verifyForeignEstimateIsolation/);
  assert.match(s054Proposal, /BETA_FOREIGN_OWNER_ORG_ID must differ from BETA_SMOKE_ORG_ID/);
  assert.match(s054Proposal, /foreignEstimateAfter\.body\?\.id/);
  assert.doesNotMatch(s054Proposal, /BETA_S054_/);
  assert.doesNotMatch(s054Proposal, /storageState/);
  for (const checkName of [
    "proposalFromDraftEstimateRefused409",
    "finalizeWithoutChecklistRefused409",
    "estimateFinalizedCentExact",
    "proposalValueScopeTransferCentExact",
    "proposalSendDeliveryState",
    "repeatedSendRefused409",
    "portalAccessIssuedAndRedeemed",
    "portalReviewSameAmountsScope1440",
    "portalReviewSameAmountsScope1024",
    "portalReviewSameAmountsScope768",
    "portalReviewSameAmountsScope390",
    "portalProposalApiSameAmountsScope",
    "customerAcceptSucceeds",
    "acceptedStatePersisted",
    "concurrentDeclineAfterAcceptRefused",
    "secondTerminalAfterAcceptRefused409",
    "customerDeclineSucceeds",
    "declinedStatePersisted",
    "secondTerminalAfterDeclineRefused409",
    "auditAttributionCustomerAndStaff",
    "contractorViewRefreshesToAcceptance",
    "contractorViewRefreshesToDecline",
    "foreignEstimateFixtureVerified",
    "foreignProposalInvisibleNonActionable",
    "portalForeignProposalDenied",
    "noDownstreamInvoiceContractCreated",
  ]) {
    assert.match(s054Proposal, new RegExp(checkName), `s054 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S054 check ${checkName}`);
  }
  // Shipped routes only: estimate finalize, proposal send/accept/reject,
  // staff portal-token issuance, and the customer portal review surface.
  for (const route of [
    "/api/proxy/estimates/${estimateId}/finalize",
    "/api/proxy/proposals/${acceptProposalId}/send",
    "/api/proxy/proposals/${acceptProposalId}/reject",
    "/api/proxy/proposals/${declineProposalId}/accept",
    "/api/proxy/customer-portal/access-tokens",
    "/api/customer-portal/proposals/${acceptProposalId}",
    "/customer-portal/proposals/${acceptProposalId}",
    "/customer-portal/proposals/${declineProposalId}",
    "/projects/${projectId}/proposals/${acceptProposalId}",
    "/projects/${projectId}/proposals/${declineProposalId}",
  ]) {
    assert.ok(s054Proposal.includes(route), `s054 script missing route ${route}`);
  }
  for (const button of ["Continue to customer portal", "Accept proposal", "Decline proposal"]) {
    assert.ok(s054Proposal.includes(`"${button}"`), `s054 script missing portal UI action ${button}`);
  }
  // Bounded scope: no invoice/payment/contract creation in the scenario.
  assert.doesNotMatch(s054Proposal, /\/api\/proxy\/invoices|\/api\/proxy\/contracts|\/api\/proxy\/payments/);
  assert.match(s054Proposal, /__tradeosLoginFilmFinished/);
  assert.match(s054Proposal, /fullPage: true/);
  assert.match(s054Proposal, /s054-portal-review/);
  assert.match(s054Proposal, /s054-portal-accepted/);
  assert.match(s054Proposal, /s054-contractor-accepted/);
  assert.match(s054Proposal, /s054-portal-declined/);
  assert.match(s054Proposal, /s054-contractor-declined/);
  assert.match(s054Proposal, /s054-proposal-report\.json/);
  // Rendered totals are whole-dollar (formatCurrency maximumFractionDigits: 0);
  // cent-exactness is API-asserted in cents, never as UI text (run 50719239151).
  assert.match(s054Proposal, /expectedTotalCents = 710507/);
  assert.match(s054Proposal, /expectedTotalText = "\$7,105"/);
  assert.doesNotMatch(s054Proposal, /expectedTotalText = "\$7,105\.07"/);
  // Staff Final metric is cent-exact (formatInvoiceCurrency); portal amount
  // match is complete-amount, not a substring of a larger figure.
  assert.match(s054Proposal, /expectedStaffTotalText = "\$7,105\.07"/);
  assert.match(s054Proposal, /expectedTotalPattern = \/\\\$7,105\(\?!\[0-9,\.\]\)\//);
  assert.match(s054Proposal, /browser\.close\(\)\.catch\(\(\) => \{\}\)/);
  assert.match(isolation, /foreign proposal send/);
  assert.match(isolation, /foreign proposal reject/);
  assert.match(isolation, /foreign proposal create/);
  assert.match(validator, /scenario === "s054"/);
  assert.match(validator, /s054-proposal-report\.json/);
  assert.match(validator, /S054 proposal report is stale or belongs to another run/);
  assert.match(validator, /S054 certification requires exact SHA correlation/);
  assert.match(validator, /foreign proposal fixture existence and distinct tenant ownership were not proven/);
  assert.match(validator, /foreign estimate fixture existence and distinct tenant ownership were not proven/);
  // S054's documented fixtures are foreign proposal + estimate + owner:
  // the s054 validator block must not demand a foreign customer/project
  // probe, while scenarios that require one keep theirs.
  const s054Validator = validator.slice(
    validator.indexOf('if (scenario === "s054")'),
    validator.indexOf("const boundedScenarioGates"),
  );
  assert.ok(s054Validator.length > 0, "validator s054 block not found");
  assert.doesNotMatch(s054Validator, /"foreign customer"|"foreign project"/);
  assert.match(s054Validator, /\["foreign estimate", "foreign proposal PDF", "foreign proposal", "foreign proposal send", "foreign proposal reject", "foreign proposal create"\]/);
  assert.match(validator, /\["foreign customer", "foreign project", "foreign estimate", "foreign proposal PDF"\]/);
  // Workflow preflight/full gates likewise exempt s054 (and s053) from
  // the generic foreign customer/project requirement; their required
  // foreign estimate fixture satisfies the gate.
  assert.match(workflow, /BETA_SCENARIO" = "s053" \] \|\| \[ "\$BETA_SCENARIO" = "s054" \] \|\| \[ "\$BETA_SCENARIO" = "s064" \]/);
  assert.match(workflow, /BETA_SCENARIO" != "s053" \] && \[ "\$BETA_SCENARIO" != "s054" \] && \[ "\$BETA_SCENARIO" != "s064" \]/);
  assert.match(workflow, /use s053\/s054\/s064 with BETA_RC_FOREIGN_ESTIMATE_ID/);
  assert.match(validator, /s054-portal-review/);
  assert.match(validator, /s054-portal-accepted/);
  assert.match(validator, /s054-contractor-accepted/);
  assert.match(validator, /s054-portal-declined/);
  assert.match(validator, /s054-contractor-declined/);
});

test("estimate line waits are scoped to the saved-items list (strict-mode safe)", () => {
  // The builder renders all four stages in the DOM at once, so Review
  // duplicates every line description and the materials checklist duplicates
  // material descriptions. A bare page.getByText(...) wait is a strict-mode
  // race: it resolves only when the poll lands between the refetch commits
  // and throws once the duplicates land (two consecutive orchestrator
  // failures on the "Flooring material allowance" wait, 2026-11-24).
  assert.match(capture, /const savedItems = page\.locator\('ul\[aria-label="Saved estimate items"\]'\)/);
  assert.match(capture, /savedItems\.getByText\("Remove glued-down linoleum", \{ exact: true \}\)\.waitFor/);
  assert.match(capture, /savedItems\.getByText\("Flooring material allowance", \{ exact: true \}\)\.waitFor/);
  assert.doesNotMatch(capture, /page\.getByText\("Remove glued-down linoleum"/);
  assert.doesNotMatch(capture, /page\.getByText\("Flooring material allowance"/);
});

test("estimate finalize completes the Review readiness checklist first (DES-10-F2)", () => {
  // DES-10-F2 gates Finalize on two persisted attestations, so a bare
  // Finalize click before checking the boxes cannot succeed (staging
  // orchestrator 45472743863, last checkpoint 05-estimate-reloaded).
  // The script must check both boxes through the UI and settle on the
  // PERSISTED attestations before clicking Finalize: since the
  // optimistic checklist (issue #1392) the "Checklist complete" text
  // and the enabled Finalize button render from the query cache while
  // the second PATCH is still in flight, and clicking Finalize in
  // that window races the PATCH into a server 409 (Beta Evidence run
  // 51283767147 at 768px). The clicks must be .click(), not .check():
  // Playwright's .check() verifies the checked state immediately after
  // clicking instead of polling, throwing "Clicking the checkbox did
  // not change its state" when the flip lags (Codex P2 on PR #1083).
  // The locator must be getByRole("checkbox", { name }), not getByLabel:
  // Base UI's Checkbox renders a visible <span role="checkbox"
  // aria-labelledby> AND a hidden <input type="checkbox" aria-hidden>
  // with the same id, so getByLabel resolves to 2 elements and trips
  // strict mode (staging orchestrator 45479023041). getByRole excludes
  // the aria-hidden input.
  const finalizeClick = 'getByRole("button", { name: "Finalize estimate" }).click()';
  assert.match(capture, /getByRole\("checkbox", \{ name: "Exclusions reviewed", exact: true \}\)\.click\(\)/);
  assert.match(capture, /getByRole\("checkbox", \{ name: "Price sources reviewed", exact: true \}\)\.click\(\)/);
  assert.doesNotMatch(capture, /getByLabel\("Exclusions reviewed"/);
  assert.doesNotMatch(capture, /getByLabel\("Price sources reviewed"/);
  assert.doesNotMatch(capture, /getByLabel\("Exclusions reviewed", \{ exact: true \}\)\.check\(\)/);
  assert.doesNotMatch(capture, /getByLabel\("Price sources reviewed", \{ exact: true \}\)\.check\(\)/);
  assert.match(capture, /Checklist complete/);
  assert.ok(capture.indexOf('getByRole("checkbox", { name: "Exclusions reviewed"') < capture.indexOf(finalizeClick));
  assert.ok(capture.indexOf('getByRole("checkbox", { name: "Price sources reviewed"') < capture.indexOf(finalizeClick));
  // The persisted-attestation settle must sit between the checkbox
  // clicks and the Finalize click, and its assertion must name both
  // server timestamps — the optimistic "Checklist complete" text alone
  // is not proof the finalize gate will pass (run 51283767147).
  const attestationPoll = capture.indexOf("waitForChecklistAttestations(page, estimateId)");
  assert.ok(attestationPoll !== -1, "expected the persisted-attestation poll in the capture script");
  assert.ok(capture.indexOf('getByRole("checkbox", { name: "Price sources reviewed"') < attestationPoll);
  assert.ok(attestationPoll < capture.indexOf(finalizeClick));
  assert.match(capture, /readiness checklist attestations persist server-side before finalize/);
  assert.match(capture, /attestedEstimate\?\.exclusionsReviewedAt != null && attestedEstimate\?\.priceSourcesReviewedAt != null/);
  // The finalized-state wait must match the RENDERED badge label
  // "Ready": StatusBadge title-cases the API status via
  // formatStatusLabel, and exact text matching is case-sensitive, so
  // the lowercase wait timed out on every run after PR #1054 added the
  // title-case transform (staging orchestrator 45482601002; it had
  // passed on staging 307b820d only because that build's badge rendered
  // the raw status).
  assert.match(capture, /getByText\("Ready", \{ exact: true \}\)\.waitFor/);
  assert.doesNotMatch(capture, /getByText\("ready", \{ exact: true \}\)\.waitFor/);
});

test("canonical evidence navigates focused estimate stages at 390/768 and checks active step", () => {
  assert.match(capture, /async function navigateEstimateStage\(stage\)/);
  assert.match(capture, /getByRole\("navigation", \{ name: "Estimate stages" \}\)/);
  assert.match(capture, /viewport\.width >= 1024/);
  assert.match(capture, /getAttribute\("aria-current"\)\) === "step"/);
  assert.match(capture, /navigateEstimateStage\("Items"\)/);
  assert.match(capture, /navigateEstimateStage\("Price"\)/);
  assert.match(capture, /navigateEstimateStage\("Review"\)/);
  assert.match(capture, /getByRole\("link", \{ name: "Review proposal draft", exact: true \}\)/);
  assert.doesNotMatch(capture, /Create proposal\|Review proposal draft/);
  assert.match(capture, /runS053Certification\(projectId, estimateId\);[\s\S]*page\.goto/);
});

test("canonical beta evidence verifies persisted Costbook-independent line costs and proposal total", () => {
  assert.match(capture, /saved estimate retains both explicit reviewed work items/);
  assert.match(capture, /saved direct line costs match the authoritative Estimate Engine snapshots/);
  assert.match(capture, /savedAfterAdd\.subtotalCost/);
  assert.match(capture, /Estimate Engine persists finalized status and customer total/);
  assert.match(capture, /finalizedEstimate\.status === "ready"/);
  assert.match(capture, /async function readProposalDetail\(proposalId\)/);
  assert.match(capture, /\/api\/proxy\/proposals\//);
  assert.match(capture, /proposal snapshots selected finalized Estimate identity and exact fixed total/);
  assert.match(capture, /savedProposal\.estimateId === estimateId/);
  assert.match(capture, /savedProposal\.finalPrice/);
  // The evidence runner must continue refusing production and unproven tenants.
  assert.match(capture, /assertApprovedRcUrl\(baseUrlInput\)/);
  assert.match(capture, /BETA_ALLOW_MUTATIONS=true is required/);
});

test("post-markup rendered total settles on Review before it is asserted", () => {
  // Regression guard for the run-41289571105 failure: the markup save is
  // learned by the builder only via mutation onSuccess -> invalidate ->
  // async React Query refetch, and stage navigation awaits aria-current,
  // not the refetched data. A bare innerText read after navigating to
  // Review races that refetch and sees the stale pre-markup snapshot.
  // The rendered-text check must therefore wait for the marked-up total
  // to appear in visible text before the assertion reads it.
  const markupBlock = capture.slice(capture.indexOf('"markup apply lands the marked-up total"'));
  const reviewNav = markupBlock.indexOf('navigateEstimateStage("Review")');
  const totalAssert = markupBlock.indexOf('"post-markup total matches the shipped formula"');
  const settle = markupBlock.indexOf("waitForFunction", reviewNav);
  assert.ok(reviewNav !== -1 && settle !== -1 && totalAssert !== -1, "expected the markup Review navigation, settle wait, and total assertion");
  assert.ok(reviewNav < settle && settle < totalAssert, "expected the settle wait between the markup Review navigation and the post-markup total assertion");
  assert.match(markupBlock.slice(settle, totalAssert), /\$7,105\.07/);
  assert.doesNotMatch(markupBlock.slice(reviewNav, settle), /innerText\(\)/);
  // The ordering check alone would still pass if the wait lost its
  // `await` (the following read would then race the refetch again), so
  // pin the awaited call itself.
  assert.match(
    markupBlock.slice(reviewNav, settle + "waitForFunction".length),
    /await\s+page\.waitForFunction/,
    "expected the settle wait to be awaited",
  );
});

test("finalize ready wait is scoped to the Estimate workflow region", () => {
  // Regression guard for the run-41359082129 failure: the builder renders
  // the estimate status badge twice (page-header actions row + Review-stage
  // "Internal estimate review" panel), so a bare text wait after Finalize
  // estimate trips Playwright strict mode. The wait must be scoped to the
  // Estimate workflow region, which selects the Review-stage badge
  // adjacent to the finalize flow — and it must match the RENDERED label
  // "Ready": StatusBadge title-cases the API status via formatStatusLabel
  // and exact text matching is case-sensitive, so the lowercase wait
  // timed out on every run after PR #1054 (staging orchestrator
  // 45482601002).
  const finalizeBlock = capture.slice(capture.indexOf('getByRole("button", { name: "Finalize estimate" })'));
  const checkpoint06 = finalizeBlock.indexOf('await checkpoint("06"');
  assert.ok(checkpoint06 !== -1, "expected the finalize step to end at checkpoint 06");
  const regionWait = finalizeBlock.indexOf('getByRole("region", { name: "Estimate workflow" })');
  assert.ok(regionWait !== -1 && regionWait < checkpoint06, "expected a region-scoped wait in the finalize step");
  assert.match(
    finalizeBlock.slice(regionWait, checkpoint06),
    /^getByRole\("region", \{ name: "Estimate workflow" \}\)\s*\.getByText\("Ready", \{ exact: true \}\)\.waitFor/,
    "expected the finalize ready wait to be scoped to the Estimate workflow region",
  );
  assert.doesNotMatch(
    finalizeBlock.slice(0, checkpoint06),
    /await page\.getByText\("ready"/,
    "expected no bare ready wait in the finalize step",
  );
  assert.doesNotMatch(
    finalizeBlock.slice(0, checkpoint06),
    /\.getByText\("ready", \{ exact: true \}\)\.waitFor/,
    "expected no lowercase ready wait in the finalize step",
  );
});

test("invoice total read is scoped to the Invoice financial summary section", () => {
  // Regression guard for the run-41377520305 failure: the invoice page
  // renders no bare "Total" label, and "Invoice total" renders twice
  // (financial-summary metric + totals-block row), so a bare
  // getByText("Total") read can never resolve and a bare
  // getByText("Invoice total") read would trip Playwright strict mode.
  // The read must be scoped to the Invoice financial summary section,
  // whose MoneyMetric parent div carries the value alongside the label.
  const invoiceBlock = capture.slice(capture.indexOf('invoice resolves an id'));
  const checkpoint08 = invoiceBlock.indexOf('await checkpoint("08"');
  assert.ok(checkpoint08 !== -1, "expected the invoice step to end at checkpoint 08");
  const sectionRead = invoiceBlock.indexOf('page.locator(\'section[aria-label="Invoice financial summary"]\')');
  assert.ok(sectionRead !== -1 && sectionRead < checkpoint08, "expected a section-scoped read in the invoice step");
  assert.match(
    invoiceBlock.slice(sectionRead, checkpoint08),
    /^page\.locator\('section\[aria-label="Invoice financial summary"\]'\)\.getByText\("Invoice total", \{ exact: true \}\)\.locator\("\.\."\)\.innerText/,
    "expected the invoice total read to be scoped to the Invoice financial summary section",
  );
  assert.doesNotMatch(
    invoiceBlock.slice(0, checkpoint08),
    /await page\.getByText\("Total"/,
    "expected no bare Total read in the invoice step",
  );
});

test("beta capture waits for the persisted Customer UUID rather than matching /customers/new", () => {
  const uuid = "1643d999-509c-4742-8d68-46c6a9129d55";
  const origin = "https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app";
  assert.equal(createdCustomerIdFromUrl(`${origin}/customers/new`), null);
  assert.equal(createdCustomerIdFromUrl(`${origin}/customers`), null);
  assert.equal(createdCustomerIdFromUrl(`${origin}/customers/not-a-uuid`), null);
  assert.equal(createdCustomerIdFromUrl(`${origin}/customers/${uuid}/edit`), null);
  assert.equal(createdCustomerIdFromUrl("not a URL"), null);
  assert.equal(createdCustomerIdFromUrl(`${origin}/customers/${uuid}`), uuid);
  assert.equal(createdCustomerIdFromUrl(`${origin}/customers/${uuid}?tab=projects`), uuid);
  assert.match(capture, /waitForURL\(\(url\) => createdCustomerIdFromUrl\(url\) !== null/);
  assert.match(capture, /const customerId = createdCustomerIdFromUrl\(page\.url\(\)\)/);
});

test("beta capture waits for the persisted Project UUID rather than the project list", () => {
  // Regression guard for the run-42597262414 failure: after "Create project"
  // the app redirects straight to /projects/<uuid>, so waiting for the
  // project list URL (/projects(?:\?|$)/) times out after 60 s even though
  // the Project was created and its detail page rendered.
  const uuid = "4a83bbd6-c562-47f3-8655-f08790b41371";
  const origin = "https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app";
  assert.equal(createdProjectIdFromUrl(`${origin}/projects/new`), null);
  assert.equal(createdProjectIdFromUrl(`${origin}/projects`), null);
  assert.equal(createdProjectIdFromUrl(`${origin}/projects/not-a-uuid`), null);
  assert.equal(createdProjectIdFromUrl(`${origin}/projects/${uuid}/estimates/${uuid}`), null);
  assert.equal(createdProjectIdFromUrl("not a URL"), null);
  assert.equal(createdProjectIdFromUrl(`${origin}/projects/${uuid}`), uuid);
  assert.equal(createdProjectIdFromUrl(`${origin}/projects/${uuid}?tab=estimate-history`), uuid);
  assert.match(capture, /waitForURL\(\(url\) => createdProjectIdFromUrl\(url\) !== null/);
  assert.match(capture, /const projectId = createdProjectIdFromUrl\(page\.url\(\)\)/);
  assert.match(s052Role, /waitForURL\(\(url\) => createdProjectIdFromUrl\(url\) !== null/);
  assert.match(s052Role, /const projectId = createdProjectIdFromUrl\(page\.url\(\)\)/);
  assert.doesNotMatch(s052Role, /const projectLink =/);
  assert.doesNotMatch(capture, /await page\.waitForURL\(\/\\\/projects\(\?:\\\?\|\\\$\)\//);
});

test("beta capture waits for the persisted Proposal UUID despite the create query", () => {
  // Regression guard for staging orchestrator 47383200847: the create
  // redirect always carries ?created=1&key=... (or ?replayed=1&key=...
  // on an idempotency replay), so the old $-anchored wait on the full
  // URL timed out 60 s after "Create proposal" even though the draft
  // proposal was created and rendered. The wait must match the
  // pathname only, as the customer/project waits do.
  const projectId = "4a83bbd6-c562-47f3-8655-f08790b41371";
  const uuid = "1643d999-509c-4742-8d68-46c6a9129d55";
  const key = "9b2f1a4c-1111-4222-8333-444455556666";
  const origin = "https://tradeos-costbook-web-git-staging-billykshowalters.vercel.app";
  const detail = `${origin}/projects/${projectId}/proposals/${uuid}`;
  assert.equal(createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals/new`), null);
  assert.equal(createdProposalIdFromUrl(`${origin}/projects/${projectId}/proposals`), null);
  assert.equal(createdProposalIdFromUrl(`${detail}/edit`), null);
  assert.equal(createdProposalIdFromUrl("not a URL"), null);
  assert.equal(createdProposalIdFromUrl(detail), uuid);
  assert.equal(createdProposalIdFromUrl(`${detail}?created=1&key=${key}`), uuid);
  assert.equal(createdProposalIdFromUrl(`${detail}?replayed=1&key=${key}`), uuid);
  assert.match(capture, /waitForURL\(\(url\) => createdProposalIdFromUrl\(url\) !== null/);
  assert.match(capture, /const proposalId = createdProposalIdFromUrl\(page\.url\(\)\)/);
  assert.doesNotMatch(capture, /proposals\/\(\?!new/);
});

test("canonical proposal evidence completes send confirmation and signed staff acceptance", () => {
  const downstream = capture.slice(capture.indexOf("// ---- 08 downstream:"), capture.indexOf("contractId = /"));
  const steps = [
    '"Send to customer"', 'getByText(customerEmail', '"Confirm send"', '"Resend proposal"',
    '"proposal send persists"', '"Customer full name"', 'page.mouse.down()', 'page.mouse.up()',
    'getByLabel("The customer provided this name and signature.").check()',
    'acceptance.getByRole("button", { name: "Mark accepted", exact: true }).click()',
    '"Create contract"', '"staff acceptance persists"', 'await createContract.click()',
  ];
  let offset = 0;
  for (const step of steps) {
    const index = downstream.indexOf(step, offset);
    assert.ok(index >= offset, `Missing or out of order: ${step}`);
    offset = index + step.length;
  }
  assert.doesNotMatch(downstream, /waitForURL.*createdProposalIdFromUrl/);
});

test("S053 evidence is opt-in and defaults do not change the canonical beta flow", () => {
  assert.match(workflow, /scenario:\s*[\s\S]*default: canonical[\s\S]*- canonical[\s\S]*- s052[\s\S]*- s053/);
  assert.match(workflow, /BETA_SCENARIO: \$\{\{ inputs\.scenario \}\}/);
  assert.match(workflow, /BETA_RC_FOREIGN_ESTIMATE_ID is required for the s053 scenario/);
  assert.match(workflow, /BETA_REQUIRE_SHA_CORRELATION: \$\{\{ inputs\.scenario == 's052' \|\| inputs\.scenario == 's053' \|\| inputs\.scenario == 's054' \|\| inputs\.scenario == 's055' \|\| inputs\.scenario == 's056' \|\| inputs\.scenario == 's057' \|\| inputs\.scenario == 's058' \|\| inputs\.scenario == 's060' \|\| inputs\.scenario == 's061' \|\| inputs\.scenario == 's062' \|\| inputs\.scenario == 's063' \|\| inputs\.scenario == 's064' \|\| inputs\.scenario == 's065' \|\| inputs\.scenario == 's066' \|\| inputs\.scenario == 's067' \|\| inputs\.scenario == 's076' \|\| inputs\.scenario == 's077' \|\| inputs\.scenario == 's081' \|\| inputs\.scenario == 's094' \|\| inputs\.scenario == 's097' \|\| inputs\.scenario == 's098' \|\| inputs\.scenario == 's102' \|\| inputs\.scenario == 'beta_pdf' \|\| inputs\.require_sha_correlation \}\}/);
  assert.match(runner, /--scenario=<canonical\|s052\|s053\|s054\|s055\|s056\|s057\|s058\|s060\|s061\|s062\|s063\|s064\|s065\|s066\|s067\|s076\|s077\|s081\|s094\|s097|s098\|s102\|beta_pdf>/);
  assert.match(runner, /const scenario = flagValue\("scenario"\) \|\| process\.env\.BETA_SCENARIO \|\| "canonical"/);
  assert.match(runner, /BETA_REQUIRE_SHA_CORRELATION: \["s052", "s053", "s054", "s055", "s056", "s057", "s058", "s060", "s061", "s062", "s063", "s064", "s065", "s066", "s067", "s076", "s077", "s081", "s094", "s097", "s098", "s102", "beta_pdf"\]\.includes\(scenario\) \? "true"/);
  assert.match(capture, /const scenario = process\.env\.BETA_SCENARIO \|\| "canonical"/);
  assert.match(capture, /if \(scenario === "s053" \|\| scenario === "beta_pdf"\)/);
});

test("S053 browser evidence cleans run-created lines even when post-apply assertions fail", () => {
  assert.match(capture, /try \{[\s\S]*page\.waitForResponse\([\s\S]*applyButton\.click\(\)[\s\S]*\} finally \{/);
  assert.match(capture, /filter\(\(item\) => !baselineIds\.has\(item\.id\)\)/);
  assert.match(capture, /deleteEvidenceLineItems\(estimateId, leftoverIds\)\.catch\(\(\) => \{\}\)/);
});

test("S053 browser evidence proves review-first behavior before an explicit apply", () => {
  assert.match(capture, /s053-setup-required/);
  assert.match(capture, /s053-athena-review/);
  assert.match(capture, /s053-athena-applied/);
  assert.match(capture, /unmapped Athena scope fails safe as setup required/);
  assert.match(capture, /setup-required Athena draft does not write estimate lines/);
  assert.match(capture, /setup-required Athena draft cannot be applied/);
  assert.match(isolation, /foreign S053 Athena draft/);
  assert.match(isolation, /foreign S053 Athena apply/);
  assert.match(isolation, /ai-estimator\/draft/);
  assert.match(isolation, /ai-estimator\/apply/);
  assert.match(capture, /Athena generation and local acceptance do not silently write estimate lines/);
  assert.match(capture, /explicit Athena apply persists at least one reviewed estimate line/);
  assert.match(capture, /pricing refreshes after the reviewed Athena apply/);
  assert.match(capture, /reviewed Athena saved-line IDs survive an authenticated hard reload/);
  assert.match(capture, /Documented source\|Unverified pricing\|Placeholder pricing/);
});

test("S053 scenario validation requires its Athena checkpoints and passing assertions", () => {
  assert.match(validator, /scenario === "s053"/);
  assert.match(validator, /s053-setup-required/);
  assert.match(validator, /s053-athena-review/);
  assert.match(validator, /s053-athena-applied/);
  assert.match(validator, /scenarioFailures/);
  assert.match(validator, /S053 certification requires exact SHA correlation/);
  assert.match(validator, /foreign S053 Athena draft/);
  assert.match(validator, /foreign S053 Athena apply/);
  assert.match(validator, /scenario screenshot/);
  assert.match(validator, /Scenario evidence/);
});

test("the workflow runs every evidence stage at all four viewports", () => {
  for (const viewport of ["1440", "1024", "768", "390"]) {
    assert.match(workflow, new RegExp(`Capture evidence at ${viewport}px`));
  }
  assert.match(workflow, /node scripts\/beta-evidence\/resolve-rc-target\.mjs/);
  assert.match(workflow, /node scripts\/beta-evidence\/auth-setup\.mjs/);
  assert.match(workflow, /node scripts\/beta-evidence\/tenant-isolation\.mjs/);
  assert.match(workflow, /node scripts\/beta-evidence\/validate-artifacts\.mjs/);
});

test("the workflow is least privilege, serialized, and never continues on error", () => {
  assert.match(workflow, /permissions:\n {2}contents: read/);
  assert.match(workflow, /group: tradeos-beta-evidence/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.doesNotMatch(workflow, /continue-on-error/);
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.doesNotMatch(workflow, /set -x/);
});

test("the evidence job is bounded so a hung Playwright run cannot hold the group for 6h", () => {
  // beta-evidence.yml has a single job; its timeout must be the 30-minute
  // bound, not GitHub's 6 h default.
  assert.match(workflow, /jobs:\n  evidence:\n    name: Beta evidence[\s\S]*?timeout-minutes: 30/);
});

test("a failed run still clears session state, so cleanup is not truncated", () => {
  const run = read("app/scripts/beta-evidence/run.mjs");
  // process.exit() terminates before an awaited finally completes, which would
  // leave an authenticated session on disk after a failed run.
  assert.doesNotMatch(run, /process\.exit\(1\)/);
  assert.match(run, /process\.exitCode = 1/);
  assert.match(run, /rm\(storageStatePath, \{ force: true \}\)/);
});

test("a capture report without a run id is not trusted", () => {
  const validator = read("app/scripts/beta-evidence/validate-artifacts.mjs");
  // Requiring equality (rather than `report.runId && ...`) means a missing id
  // is stale too, instead of bypassing the check.
  assert.match(validator, /expectedRunId && report\.runId !== expectedRunId/);
  assert.doesNotMatch(validator, /report\.runId && report\.runId !== expectedRunId/);
});

test("the documented secret names map to the runtime names the scripts read", () => {
  const doc = read("docs/testing/BETA_EVIDENCE.md");
  const isolation = read("app/scripts/beta-evidence/tenant-isolation.mjs");
  const workflow = read(".github/workflows/beta-evidence.yml");

  // The scripts read the unprefixed names; the workflow maps the secrets onto
  // them. The doc must show both so neither side is set by mistake.
  assert.match(isolation, /process\.env\.BETA_FOREIGN_PROJECT_ID/);
  assert.match(workflow, /BETA_FOREIGN_PROJECT_ID: \$\{\{ secrets\.BETA_RC_FOREIGN_PROJECT_ID \}\}/);
  assert.match(doc, /\| GitHub secret \/ variable \| Runtime variable \|/);
  assert.match(doc, /`BETA_RC_FOREIGN_PROJECT_ID` \| `BETA_FOREIGN_PROJECT_ID`/);

  // The repository variable reaches the resolver under a different name than
  // the workflow input, and they must not be conflated.
  assert.match(workflow, /BETA_RC_BASE_URL_VARIABLE: \$\{\{ vars\.BETA_RC_BASE_URL \}\}/);
  assert.match(doc, /BETA_RC_BASE_URL_VARIABLE/);

  // Every row must sit inside the table and carry the header's column count.
  // Inserting prose mid-table orphans the rows that follow: a renderer then
  // shows them as literal pipe text rather than table rows.
  const lines = doc.slice(doc.indexOf("| GitHub secret / variable")).split("\n");
  const rows = [];
  for (const line of lines) {
    if (!line.startsWith("|")) break;
    rows.push(line);
  }
  const widths = new Set(rows.map((row) => row.split("|").length));
  assert.equal(widths.size, 1, `secrets table rows have inconsistent column counts: ${[...widths].join(", ")}`);

  // Every documented name must be inside that contiguous block, not stranded
  // after a paragraph further down.
  for (const name of [
    "BETA_RC_SMOKE_EMAIL",
    "BETA_RC_FOREIGN_ESTIMATE_ID",
    "BETA_RC_BASE_URL_VARIABLE",
    "BETA_RC_DEPLOYMENT_URL",
    "BETA_RC_DEPLOYMENT_SHA",
  ]) {
    assert.ok(
      rows.some((row) => row.includes(name)),
      `${name} is documented outside the secrets table, so it will not render as a table row`,
    );
  }
});

test("smoke tenant verification requires canonical authenticated Settings identity", () => {
  const orgId = "9814bd72-626a-42f4-8871-cd755cb9d685";
  const otherId = "00000000-0000-4000-8000-000000000001";
  const good = { orgId, settings: { companyName: "TradeOS Beta Smoke" } };
  assert.equal(assertAuthenticatedSmokeTenant(good, "TradeOS Beta Smoke"), orgId);
  assert.equal(assertAuthenticatedSmokeTenant(
    { orgId, settings: { companyName: "Custom brand" } },
    "TradeOS Beta Smoke", orgId,
  ), orgId);
  assert.throws(() => assertAuthenticatedSmokeTenant(
    { orgId: otherId, settings: { companyName: "TradeOS Beta Smoke" } },
    "TradeOS Beta Smoke", orgId,
  ), /organization ID does not match/);
  assert.throws(() => assertAuthenticatedSmokeTenant(
    { orgId: otherId, settings: { companyName: "Other Organization" } },
    "TradeOS Beta Smoke",
  ), /organization name does not match/);
  assert.throws(() => assertAuthenticatedSmokeTenant(
    { settings: { companyName: "TradeOS Beta Smoke" } }, "TradeOS Beta Smoke",
  ), /valid organization identity/);
  assert.throws(() => assertAuthenticatedSmokeTenant(
    { orgId, settings: { companyName: "Other Organization" } }, "",
  ), /label is required/);
  assert.match(authSetup, /assertAuthenticatedSmokeTenant\(await response\.json\(\), expectedOrg, expectedOrgId\)/);
  assert.doesNotMatch(authSetup, /settingsText\.includes\(expectedOrg\)/);
});

test("staging beta evidence pins the verified selected TEST UUID and forwards it to the authenticator", () => {
  assert.match(stagingOrchestrator, /smoke_org_id:\s+d86d0874-6ba3-4b06-94b6-bd0ae99fe532/);
  assert.match(workflow, /smoke_org_id:\s+[\s\S]*?type: string/);
  assert.match(workflow, /BETA_SMOKE_ORG_ID: \$\{\{ inputs\.smoke_org_id \}\}/);
  assert.match(authSetup, /expectedOrgId = process\.env\.BETA_SMOKE_ORG_ID/);
});

test("the orchestrator wait job cannot hang on a stalled alias or API response", () => {
  // A stalled connection (accepted but never completed) must return and let
  // the attempt counter advance; without a per-request limit the helper's
  // 10-attempt bound never engages and the job holds until its 55-minute
  // timeout (CodeRabbit Minor on PR #1143).
  assert.match(stagingOrchestrator, /curl -s --connect-timeout 10 --max-time 20 "\$\{bypass_args\[@\]\}" "\$alias_url\$identity_path"/);
  assert.match(stagingOrchestrator, /curl -s --max-time 30 -w "\\n%\{http_code\}"/);
  assert.match(stagingOrchestrator, /curl -s --connect-timeout 10 --max-time 20 "\$\{bypass_args\[@\]\}" "\$web_url\/api\/staging-runtime-identity"/);
});

test("login credentials are filled only after the login film dismisses", () => {
  // Playwright waitForFunction(pageFunction, arg, options) requires its
  // timeout as the third argument. Observe the film before navigation,
  // or a completed film may never be observed.
  const waitMatch = authSetup.match(
    /page\.waitForFunction\(\s*(\(\) => \{[\s\S]*?\})\s*,\s*undefined,\s*\{\s*timeout:\s*30_000\s*\},?\s*\)/,
  );
  assert.ok(waitMatch, "bounded film wait not found");
  const observer = authSetup.indexOf("await page.addInitScript(");
  const navigation = authSetup.indexOf('await page.goto(new URL("/login"');
  const wait = authSetup.indexOf(waitMatch[0]);
  const fill = authSetup.indexOf("await page.locator('[name=\"email\"]')");
  assert.ok(observer >= 0 && observer < navigation, "film observation must begin before navigation");
  assert.ok(navigation < wait && wait < fill, "film readiness must precede credential filling");
});

test("login film readiness tracks pre-navigation inert transitions, late polling, and reduced motion", () => {
  const bootstrap = authSetup.match(
    /await page\.addInitScript\(\s*(\(\) => \{[\s\S]*?noteIntroState\(\);\s*\})\s*\);/,
  );
  const wait = authSetup.match(
    /page\.waitForFunction\(\s*(\(\) => \{[\s\S]*?\})\s*,\s*undefined,\s*\{\s*timeout:\s*30_000\s*\},?\s*\)/,
  );
  assert.ok(bootstrap && wait, "pre-navigation observer and bounded readiness predicate are required");
  const install = new Function("document", "window", "MutationObserver", `return (${bootstrap[1]})();`);
  const ready = new Function("document", "window", `return (${wait[1]})();`);

  let present = false;
  let inert = false;
  let onMutation;
  const document = {
    querySelector: (selector) => {
      assert.equal(selector, ".entry-content");
      return present ? { hasAttribute: (name) => name === "inert" && inert } : null;
    },
  };
  const window = { matchMedia: () => ({ matches: false }) };
  class FakeMutationObserver {
    constructor(callback) { onMutation = callback; }
    observe(target, options) {
      assert.equal(target, document);
      assert.equal(options.subtree, true);
      assert.equal(options.childList, true);
      assert.equal(options.attributes, true);
      assert.deepEqual(options.attributeFilter, ["inert"]);
    }
  }

  install(document, window, FakeMutationObserver);
  assert.equal(ready(document, window), false, "missing form must not count as ready");
  present = true;
  onMutation();
  assert.equal(ready(document, window), false, "SSR form before hydration must not count as ready");
  inert = true;
  onMutation();
  assert.equal(ready(document, window), false, "active film must block filling");
  inert = false;
  onMutation();
  assert.equal(ready(document, window), true, "film completion before polling must be remembered");
  inert = true;
  assert.equal(ready(document, window), false, "a reopened film must still block filling");
  inert = false;
  assert.equal(ready(document, window), true, "dismissal restores readiness");

  // Reduced motion never creates a film; do not require the inert transition.
  const reducedWindow = { matchMedia: () => ({ matches: true }) };
  assert.equal(ready(document, reducedWindow), true);
});

test("the tenant assertion cannot be skipped and mutation consent is never implicit", () => {
  // An unset organization label previously recorded the tenant check as passed.
  assert.match(authSetup, /BETA_SMOKE_ORG_LABEL/);
  assert.match(authSetup, /tenant assertion cannot be skipped/);
  assert.doesNotMatch(authSetup, /tenant assertion skipped/);

  // The tenant assertion no longer depends on DOM text at all: it verifies
  // the request-authenticated Settings API response
  // (assertAuthenticatedSmokeTenant), so there is no General panel to open
  // and no visible-text fallback to order first. The settingsText-first
  // fix for the old DOM-based assertion was superseded by that
  // restructure during the #918 rebase onto main.

  // An unset BETA_ALLOW_MUTATIONS previously defaulted to "true".
  const run = read("app/scripts/beta-evidence/run.mjs");
  assert.doesNotMatch(run, /BETA_ALLOW_MUTATIONS \?\? "true"/);
  assert.match(run, /hasFlag\("allow-mutations"\) \|\| process\.env\.BETA_ALLOW_MUTATIONS === "true"/);
  // Each run starts from an empty evidence directory.
  assert.match(run, /rm\(evidenceDir, \{ recursive: true, force: true \}\)/);
});

test("third-party actions are pinned to an immutable commit", () => {
  assert.match(workflow, /actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7\.0\.2/);
  assert.doesNotMatch(workflow, /actions\/upload-artifact@v7\s*$/m);
});

test("session state is written outside the repository and removed afterwards", () => {
  assert.match(workflow, /BETA_STORAGE_STATE_PATH=\$\{RUNNER_TEMP\}/);
  assert.match(workflow, /Remove runtime storage state/);
  assert.match(workflow, /Scan evidence bundle for credential material/);
  assert.match(authSetup, /assertStorageStatePathOutsideRepo/);
  assert.match(authSetup, /chmod\(resolvedStatePath, 0o600\)/);
  // The containment check must not be purely lexical.
  const storageStatePath = read("app/scripts/beta-evidence/lib/storage-state-path.mjs");
  assert.match(storageStatePath, /realpath/);
  assert.match(storageStatePath, /symbolic link into the repository/);
});

test("a login timeout captures failure diagnostics instead of only a generic message", () => {
  // The next auth failure must be diagnosable from the artifact alone:
  // page body text, the inline server-error text, console errors, and
  // failed requests, plus a screenshot. The collectors run from the start
  // of the login attempt; the capture runs on the waitForURL timeout and
  // its summary lands in the report. Behavioral coverage lives in
  // app/scripts/beta-evidence/lib/login-failure-diagnostics.test.mjs.
  assert.match(authSetup, /captureLoginFailureDiagnostics/);
  assert.match(authSetup, /page\.on\("console"/);
  assert.match(authSetup, /page\.on\("requestfailed"/);
  assert.match(authSetup, /loginFailureDiagnostics/);
  assert.match(authSetup, /Failure diagnostics captured under auth\//);
  const diagnostics = read("app/scripts/beta-evidence/lib/login-failure-diagnostics.mjs");
  assert.match(diagnostics, /\.server-error/);
  assert.match(diagnostics, /login-failure\.png/);
  assert.match(diagnostics, /login-failure-diagnostics\.json/);
  assert.match(diagnostics, /no credential material/i);
});

test("evidence capture fails closed without explicit mutation consent", () => {
  assert.match(capture, /BETA_ALLOW_MUTATIONS=true is required/);
  assert.match(capture, /assertApprovedRcUrl/);
  assert.match(capture, /fullPage: false/);
});

test("evidence capture asserts business meaning, not just DOM presence", () => {
  // The shipped estimate formula's outputs, not incidental copy. The
  // customer-facing totals are asserted against rendered text; the tax
  // figure and the marked-up pre-tax figure are asserted against the
  // authoritative estimate API because neither is visible text at every
  // width on the builder this run targets (the tax figure has no visible
  // row on the Price stage and the pre-tax header row is hidden below lg).
  for (const total of ["\\$5,920\\.89", "\\$7,105\\.07"]) {
    assert.match(capture, new RegExp(total));
  }
  assert.match(capture, /taxAmount\) - 310\.89/);
  assert.match(capture, /preTaxTotalPrice\) - 6732\.00/);
  assert.match(capture, /overhead persists across reload/);
  assert.match(capture, /tax rate persists across reload/);
  assert.match(capture, /proposal carries the finalized estimate value/);
  assert.match(capture, /proposal does not show a placeholder price/);
  assert.match(capture, /invoice bills sell price rather than direct cost/);
});

test("S053 saved-line evidence compares the persisted row with the reviewed request", async () => {
  const acknowledgement = {
    draftLineItemId: "draft-1",
    lineItemId: "line-1",
    description: "Deck framing",
    quantity: 1.2346,
  };
  const reviewed = {
    status: "accepted",
    targetKind: "assembly",
    targetId: "assembly-1",
    description: " Deck framing ",
    quantity: 1.23456,
  };
  const saved = {
    id: "line-1",
    assemblyId: "assembly-1",
    costItemId: null,
    description: "Deck framing",
    quantity: 1.2346,
  };

  assert.equal(matchesReviewedSavedLine({ acknowledgement, reviewed, saved }), true);
  assert.equal(matchesReviewedSavedLine({
    acknowledgement,
    reviewed: { ...reviewed, targetKind: "costItem", targetId: "cost-1" },
    saved: { ...saved, assemblyId: null, costItemId: "cost-1" },
  }), true);
  assert.equal(renderedVerifiedRowMatches("Deck framing\\n1.2346 LF · saved line matched the reviewed assembly", acknowledgement), true);
  assert.equal(renderedVerifiedRowMatches("Different line\\n1.2346 LF", acknowledgement), false);
  assert.equal(renderedVerifiedRowMatches("Deck framing\\n11.2346 LF", acknowledgement), false);
  // Scope-parsed / reference-priced suggestions apply as custom lines with
  // no target on either side; a saved row carrying a target must not match.
  assert.equal(matchesReviewedSavedLine({
    acknowledgement,
    reviewed: { ...reviewed, targetKind: null, targetId: null },
    saved: { ...saved, assemblyId: null, costItemId: null },
  }), true);
  assert.equal(matchesReviewedSavedLine({
    acknowledgement,
    reviewed: { ...reviewed, targetKind: null, targetId: null },
    saved,
  }), false);
  assert.equal(matchesReviewedSavedLine({ acknowledgement, reviewed, saved: { ...saved, assemblyId: "other" } }), false);
  assert.equal(matchesReviewedSavedLine({ acknowledgement, reviewed, saved: { ...saved, description: "Other" } }), false);
  assert.equal(matchesReviewedSavedLine({ acknowledgement, reviewed, saved: { ...saved, quantity: 1.2345 } }), false);

  // A blank reviewed label uses the backend-effective acknowledgement label,
  // which the saved detail must preserve.
  assert.equal(matchesReviewedSavedLine({
    acknowledgement,
    reviewed: { ...reviewed, description: " " },
    saved,
  }), true);

  const calls = [];
  const afterReload = await reloadEstimateAndRead({
    page: { reload: async (options) => calls.push(options) },
    estimateId: "estimate-1",
    readEstimateDetail: async (id) => ({ id, lineItems: [saved] }),
  });
  assert.equal(calls.length, 1, "the exercised helper must perform a hard reload");
  assert.deepEqual(calls[0], { waitUntil: "networkidle", timeout: 60_000 });
  assert.equal(afterReload.id, "estimate-1");
});

test("S053 authenticated Estimate evidence reconciles saved line identity through reload", () => {
  assert.match(capture, /Saved line verification/);
  assert.match(capture, /row\.isVisible\(\)/);
  assert.match(capture, /renderedVerifiedRowMatches/);
  assert.match(capture, /matchesReviewedSavedLine/);
  assert.match(capture, /reloadEstimateAndRead/);
  assert.match(capture, /reviewed Apply acknowledgement succeeds/);
  assert.match(capture, /acknowledgement\.applied/);
  assert.match(capture, /acknowledgement\.skipped\.filter\(\(line\) => line\.lineItemId/);
  assert.match(capture, /matches the authenticated review/);
  assert.match(capture, /reviewed Athena saved-line IDs survive an authenticated hard reload/);
  assert.match(capture, /keeps reviewed identity and target/);
  assert.match(isolation, /name: "foreign estimate"/);
  assert.match(isolation, /method: "GET"/);
  assert.match(isolation, /apiRoute: `\/api\/proxy\/estimates\/\$\{foreignEstimateId\}`/);
  assert.match(isolation, /const deniedByApi = apiStatus === 403 \|\| apiStatus === 404/);
  assert.match(isolation, /!deniedByApi/);
});

test("tenant isolation treats a readable foreign resource as a release blocker", () => {
  assert.match(isolation, /RELEASE BLOCKER/);
  assert.match(isolation, /deniedByStatus|deniedByRedirect|deniedByNotFoundUi/);
  assert.match(isolation, /at least one of/i);
});

test("the evidence bundle is never uploaded after the credential scan rejects it", () => {
  assert.match(workflow, /id: credential_scan/);
  assert.match(workflow, /steps\.credential_scan\.outcome == 'success'/);
});

test("tenant isolation refuses to report PASS without a probeable resource", () => {
  assert.match(isolation, /No tenant-isolation probe could be constructed/);
  assert.match(isolation, /refusing to report PASS/i);
  // An Estimate id alone must execute the authenticated API denial probe.
  assert.match(workflow, /A foreign customer.*BETA_RC_FOREIGN_ESTIMATE_ID/);
  assert.match(isolation, /foreignEstimateId[\s\S]*route: foreignProjectId/);
  assert.doesNotMatch(isolation, /foreignEstimateId && foreignProjectId/);
  assert.match(workflow, /HAS_FOREIGN_RESOURCE/);
});

test("the workflow declares only the expected environment and derives the actual one", () => {
  assert.match(workflow, /BETA_EXPECTED_ENVIRONMENT: \$\{\{ inputs\.target_environment \}\}/);
  assert.doesNotMatch(workflow, /BETA_ACTUAL_ENVIRONMENT: \$\{\{ inputs\.target_environment \}\}/);
});

test("the destructive seed refuses to run against production and has no override", () => {
  assert.match(seed, /assertSeedTargetIsNotProduction\(\);/);
  assert.match(seedGuard, /Refusing to run destructive seed against a production target/);
  assert.match(seedGuard, /There is no override flag/);
  // Pooler URLs hide the project ref in the username, so the hostname alone is
  // not a sufficient production check.
  assert.match(seedGuard, /extractSupabaseProjectRef/);
  assert.match(seedGuard, /could not be determined/);
  // No environment variable or flag may re-enable destructive seeding.
  assert.doesNotMatch(seedGuard, /SEED_ALLOW_DESTRUCTIVE/);
  assert.doesNotMatch(seedGuard, /process\.argv/);
});

test("scenario-session text helpers match real innerText shapes (S069 lesson)", () => {
  // CSS-uppercased labels surface in innerText already uppercased; a
  // title-case expectation must match case-insensitively, and an
  // uppercased expectation must match title-case rendered text.
  const fieldInnerText = "FIELD DAY\nToday\nWORK BRIEFING\nReplace the component\nREPORT BACK\nJOB NOTES";
  assert.equal(innerTextIncludes(fieldInnerText, "Field day"), true);
  assert.equal(innerTextIncludes(fieldInnerText, "Work briefing"), true);
  assert.equal(innerTextIncludes("Schedule\nCrew\nPLANNING TRAY", "Planning tray"), true);
  assert.equal(innerTextIncludes(fieldInnerText, "Complete job"), false);
  // RegExp expectations are evaluated as patterns, not stringified
  // literals (S055 complete-amount check): "$7,105.070" must not satisfy
  // the cent-exact total, and case-insensitivity still applies.
  assert.equal(innerTextIncludes("Total $7,105.07 due", /\$7,105\.07(?![0-9])/), true);
  assert.equal(innerTextIncludes("Total $7,105.070 due", /\$7,105\.07(?![0-9])/), false);
  assert.equal(innerTextIncludes("SIGNED ON Dec 21", /signed on/), true);
  // Builder currency is cent-exact; CRM/Today money is whole-dollar.
  // Copying an API amount into the wrong surface's text shape is the
  // S054 defect class ($7,105 rendered vs $7,105.07 expected).
  assert.equal(formatUsdCentExact(7105.07), "$7,105.07");
  assert.equal(formatUsdWholeDollar(7105.07), "$7,105");
  assert.equal(formatUsdCentExact(12.5 * 3), "$37.50");
  // Repeated job parameters normalize to the first value.
  assert.equal(firstJobParam("?job=aaa&job=bbb"), "aaa");
  assert.equal(firstJobParam("?job=bbb&job=aaa"), "bbb");
  assert.equal(firstJobParam("?updated=1"), null);
  assert.match(scenarioSession, /__tradeosLoginFilmFinished/);
  assert.match(scenarioSession, /sameOriginHeaders = \{ origin: parsedBaseUrl\.origin \}/);
  assert.match(scenarioSession, /fullPage: true/);
  assert.doesNotMatch(scenarioSession, /storageState/);
});

test("S066 evidence is opt-in, fixture-gated, and cannot pass without explicit field-workspace proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s066-field-workspace-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's066'/);
  assert.equal((workflow.match(/BETA_SCENARIO" = "s066"/g) ?? []).length, 2);
  assert.match(runner, /S066 mobile job action workspace evidence/);
  assert.match(s066FieldWorkspace, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.match(s066FieldWorkspace, /process\.env\.BETA_S056_TECHNICIAN_EMAIL/);
  assert.doesNotMatch(s066FieldWorkspace, /BETA_S066_/);
  assert.doesNotMatch(s066FieldWorkspace, /storageState/);
  for (const checkName of [
    "projectJobRowLinksToField390",
    "projectJobRowLinksToField768",
    "fieldContextReadable390",
    "fieldContextReadable768",
    "singleNextActionStateAware",
    "refreshPreservesSelection",
    "repeatedJobParamNormalized",
    "unassignedJobHiddenNonActionable",
    "foreignJobHiddenNonActionable",
    "archivedJobNonActionable",
    "archivedJobHasNoProjectFieldLink",
  ]) {
    assert.match(s066FieldWorkspace, new RegExp(checkName), `s066 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S066 check ${checkName}`);
  }
  assert.ok(s066FieldWorkspace.includes('a[href="/field?job=${jobId}"]'));
  // Soft-navigation landing must wait for rendered content, not
  // networkidle on the prefetched loading shell (run 50908133187).
  assert.match(s066FieldWorkspace, /waitForFunction\(/);
  assert.match(s066FieldWorkspace, /did not land on the selected Field job/);
  assert.match(s066FieldWorkspace, /landed="\$\{excerpt\}"/);
  assert.ok(s066FieldWorkspace.includes("This job is archived. Open an active assigned job instead."));
  assert.match(s066FieldWorkspace, /s066-project-job-row/);
  assert.match(s066FieldWorkspace, /s066-field-workspace-report\.json/);
  assert.match(validator, /s066-field-workspace-report\.json/);
  assert.match(validator, /S066 field workspace report is stale or belongs to another run/);
  assert.match(validator, /S066 certification requires exact SHA correlation/);
});

test("S067 evidence is opt-in, fixture-gated, and cannot pass without explicit schedule/visit proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s067-schedule-visit-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's067'/);
  assert.equal((workflow.match(/BETA_SCENARIO" = "s067"/g) ?? []).length, 2);
  assert.match(runner, /S067 scheduling and visit continuity evidence/);
  assert.match(s067ScheduleVisit, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.match(s067ScheduleVisit, /process\.env\.BETA_S056_TECHNICIAN_EMAIL/);
  assert.doesNotMatch(s067ScheduleVisit, /BETA_S067_/);
  assert.doesNotMatch(s067ScheduleVisit, /storageState/);
  for (const checkName of [
    "conflictPreviewOverlap",
    "conflictingScheduleRefused409",
    "conflictingRescheduleRefused409",
    "reschedulePersisted",
    "dispatchDayContainsJob",
    "dispatchWeekContainsJob390",
    "projectJobCaptureLinkForwardsContext",
    "linkedVisitJobIdPersisted",
    "linkedVisitHistoryLabelled390",
    "projectOnlyVisitPreserved",
    "invalidJobContextWarnedProjectOnly",
    "foreignJobVisitCreateDenied",
    "technicianVisitCreateForbidden",
    "surfacesRefreshAfterCapture",
  ]) {
    assert.match(s067ScheduleVisit, new RegExp(checkName), `s067 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S067 check ${checkName}`);
  }
  assert.ok(s067ScheduleVisit.includes('a[href="/projects/${projectId}/intake?job=${jobId}"]'));
  // Soft-navigation landing must wait for the rendered linked-Job
  // section, not networkidle on the prefetched loading shell
  // (run 50909342731, same pattern as S066 run 50908133187).
  assert.match(s067ScheduleVisit, /waitForFunction\(/);
  assert.match(s067ScheduleVisit, /linked intake did not forward the Job context/);
  assert.match(s067ScheduleVisit, /landed="\$\{intakeExcerpt\}"/);
  assert.ok(s067ScheduleVisit.includes("/dispatch?mode=week"));
  assert.ok(s067ScheduleVisit.includes("Finish Visit will keep this capture linked to the Job."));
  assert.ok(s067ScheduleVisit.includes("Project-only visit"));
  assert.match(s067ScheduleVisit, /s067-dispatch-week/);
  assert.match(s067ScheduleVisit, /s067-schedule-visit-report\.json/);
  assert.match(validator, /s067-schedule-visit-report\.json/);
  assert.match(validator, /S067 schedule visit report is stale or belongs to another run/);
  assert.match(validator, /S067 certification requires exact SHA correlation/);
});

test("S060 evidence is opt-in, fixture-gated, and cannot pass without explicit Today proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s060-today-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's060'/);
  assert.equal((workflow.match(/BETA_SCENARIO" = "s060"/g) ?? []).length, 2);
  assert.match(runner, /S060 Today command board evidence/);
  assert.match(s060Today, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.match(s060Today, /process\.env\.BETA_S056_TECHNICIAN_EMAIL/);
  assert.doesNotMatch(s060Today, /BETA_S060_/);
  assert.doesNotMatch(s060Today, /storageState/);
  for (const checkName of [
    "baselineStatsCaptured",
    "todayJobScheduledAssigned",
    "upcomingJobScheduled",
    "tasksSeededDueTodayOverdueBlocked",
    "estimateAndProposalSeeded",
    "overdueInvoiceSeededSent",
    "dashboardTodayBoard1440",
    "dashboardTodayBoard390",
    "dashboardStatsAgreeWithSources",
    "dashboardProgressEstimatePresent",
    "dashboardRecentProposalNotStale",
    "upcomingContainsSeededJob",
    "needsYouSeededAttentionLabelled",
    "needsYouQueueSummaryTruthful",
    "emptyFilterStateTruthful",
    "jobDestinationCanonical",
    "taskDestinationCanonical",
    "invoiceDestinationCanonical",
    "estimateDestinationCanonical",
    "proposalDestinationCanonical",
    "mutationRefreshTaskCompleted",
    "mutationRefreshInvoiceVoided",
    "technicianFieldPresentation",
    "foreignJobAbsentAndDenied",
    "sourceDegradationGapRecorded",
  ]) {
    assert.match(s060Today, new RegExp(checkName), `s060 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S060 check ${checkName}`);
  }
  // Count truth is baseline-relative / source-cross-checked with the
  // noticed unavailable marker, never an absolute shared-org total.
  assert.ok(s060Today.includes("statDeltaIsTruthful"));
  assert.ok(s060Today.includes("independent source failure"));
  assert.ok(s060Today.includes("s060-today-board"));
  assert.ok(s060Today.includes("s060-needs-you"));
  assert.ok(s060Today.includes("s060-technician-today"));
  assert.match(s060Today, /s060-today-report\.json/);
  // The estimate create response carries `version`, not the queue
  // DTO's `revision` — reading `.revision` searched Continue working
  // for "ESTIMATE #undefined" (run 51087472064). The seeded draft is
  // also re-touched before the overview read so it ranks first in the
  // four-row newest-first Continue-working preview.
  assert.doesNotMatch(s060Today, /draftEstimate\.body\.revision/);
  assert.match(s060Today, /ESTIMATE #\$\{draftEstimate\.body\.version\}/);
  assert.match(s060Today, /draftRetouched/);
  assert.match(validator, /s060-today-report\.json/);
  assert.match(validator, /S060 Today report is stale or belongs to another run/);
  assert.match(validator, /S060 certification requires exact SHA correlation/);
});

test("S064 evidence is opt-in, fixture-gated, and cannot pass without explicit assembly-picker proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s064-assembly-picker-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's064'/);
  // Preflight generic-gate exemption, preflight s064 block, full s064 block.
  assert.equal((workflow.match(/BETA_SCENARIO" = "s064"/g) ?? []).length, 3);
  assert.match(workflow, /BETA_RC_FOREIGN_ESTIMATE_ID is required for the s064 scenario/);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s064/);
  assert.match(runner, /S064 embedded assembly picker evidence/);
  assert.match(runner, /S064 only: BETA_FOREIGN_ESTIMATE_ID, BETA_SMOKE_ORG_ID/);
  assert.match(s064Assembly, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.doesNotMatch(s064Assembly, /BETA_S064_/);
  assert.doesNotMatch(s064Assembly, /storageState/);
  for (const checkName of [
    "installedAssemblyFixtureReady",
    "starterFixtureReady",
    "pickerSearchFindsInstalled",
    "previewResolvesCostAndComponents",
    "reviewFirstNoWriteBeforeAdd",
    "explicitAddPersistsLineProvenance",
    "totalsRefreshAfterAdd",
    "lineSurvivesReload390",
    "provenanceVisiblePriceStage",
    "starterSetupGuidedNotPriced",
    "starterAddRefusedNoWrite",
    "foreignEstimateFixtureVerified",
    "foreignEstimateNonActionable",
  ]) {
    assert.match(s064Assembly, new RegExp(checkName), `s064 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S064 check ${checkName}`);
  }
  // Option locators use attribute selectors: starter template ids contain
  // colons (e.g. kitchen:wall-cabinet-prefab), which break #id selectors.
  assert.ok(s064Assembly.includes('[id="item-search-option-assembly-${installed.id}"]'));
  assert.ok(s064Assembly.includes('[id="item-search-option-starterAssembly-${starter.id}"]'));
  assert.ok(s064Assembly.includes("Setup required before this assembly can be priced or added."));
  assert.ok(s064Assembly.includes("verifyForeignEstimateIsolation"));
  assert.match(s064Assembly, /s064-assembly-preview/);
  assert.match(s064Assembly, /s064-assembly-picker-report\.json/);
  assert.match(validator, /s064-assembly-picker-report\.json/);
  assert.match(validator, /S064 assembly picker report is stale or belongs to another run/);
  assert.match(validator, /S064 certification requires exact SHA correlation/);
});

test("S065 evidence is opt-in, fixture-gated, and cannot pass without explicit takeoff proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s065-takeoff-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's065'/);
  // Preflight s065 block and full-run s065 block; the generic foreign
  // customer/project gate still applies (no exemption for s065).
  assert.equal((workflow.match(/BETA_SCENARIO" = "s065"/g) ?? []).length, 2);
  assert.match(workflow, /BETA_RC_S056_TECHNICIAN_EMAIL and BETA_RC_S056_TECHNICIAN_PASSWORD are required for the s065 technician permission-failure evidence/);
  assert.match(workflow, /BETA_RC_FOREIGN_PROJECT_ID is required for the s065 scenario/);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s065/);
  assert.match(workflow, /BETA_RC_FOREIGN_OWNER_EMAIL, BETA_RC_FOREIGN_OWNER_PASSWORD, and BETA_RC_FOREIGN_OWNER_ORG_ID are required for s065/);
  assert.doesNotMatch(workflow, /BETA_RC_S065_/);
  assert.match(runner, /S065 project takeoff evidence/);
  assert.match(runner, /S065 only: BETA_S056_TECHNICIAN_EMAIL \/ _PASSWORD, BETA_FOREIGN_PROJECT_ID, BETA_SMOKE_ORG_ID/);
  assert.match(isolation, /scenario === "s065"/);
  assert.match(s065Takeoff, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  // Reuses the S056 technician and foreign project/owner fixture secret
  // names; no new secret invented.
  assert.match(s065Takeoff, /process\.env\.BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s065Takeoff, /process\.env\.BETA_FOREIGN_PROJECT_ID/);
  assert.doesNotMatch(s065Takeoff, /BETA_S065_/);
  assert.doesNotMatch(s065Takeoff, /storageState/);
  for (const checkName of [
    "ownerIdentityVerified",
    "technicianIdentityVerified",
    "assemblyFixtureReady",
    "projectEstimateSeeded",
    "takeoffCreatedViaUi",
    "serverRecomputedQuantities",
    "clientSuppliedQuantityIgnored",
    "invalidDimensionsRefused",
    "draftApplyRefused409",
    "revisionEditCreatesNewRevision",
    "priorRevisionRetainedImmutable",
    "reviewedApplyViaUi",
    "estimateLineProvenance",
    "unmappedLineNotApplied",
    "applyIdempotentNoDuplicate",
    "takeoffSurvivesReload1440",
    "takeoffSurvivesReload1024",
    "takeoffSurvivesReload768",
    "takeoffSurvivesReload390",
    "technicianWriteForbidden403",
    "technicianPanelReadOnly",
    "foreignProjectFixtureVerified",
    "foreignTakeoffNonActionable",
    "portalTakeoffDenied"
  ]) {
    assert.match(s065Takeoff, new RegExp(checkName), `s065 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S065 check ${checkName}`);
  }
  // Server-recomputed quantities and provenance are asserted exactly,
  // never copied from a client-supplied value.
  assert.ok(s065Takeoff.includes("12 ft \u00d7 10 ft \u00d7 2 = 240 SF"));
  assert.ok(s065Takeoff.includes("12 ft \u00d7 11 ft \u00d7 2 = 264 SF"));
  assert.ok(s065Takeoff.includes("takeoff:${takeoffId}:r2:${areaLineKey}"));
  assert.ok(s065Takeoff.includes("verifyForeignProjectIsolation"));
  assert.ok(s065Takeoff.includes("Prior revisions retained: r1"));
  // Regression (run 51207739945): the takeoff panel wraps each <select>
  // in its <label>, so the label text includes every <option> and
  // getByLabel(..., { exact: true }) resolves to zero elements — the
  // Measurement selectOption timed out before any screenshot. Select
  // labels must use the substring match (scoped + count-asserted).
  assert.doesNotMatch(s065Takeoff, /getByLabel\("Measurement", \{ exact: true \}\)/);
  assert.doesNotMatch(
    s065Takeoff,
    /getByLabel\("Apply reviewed quantities to draft estimate", \{ exact: true \}\)/,
  );
  assert.match(s065Takeoff, /secondLine\.getByLabel\("Measurement"\)/);
  assert.match(s065Takeoff, /expectCount\(measurementSelect, 1, "S065 Measurement select"\)/);
  assert.match(s065Takeoff, /measurementSelect\.selectOption\("linear_run"\)/);
  assert.match(s065Takeoff, /ownerPage\.getByLabel\("Apply reviewed quantities to draft estimate"\)/);
  assert.match(s065Takeoff, /applySelect\.selectOption\(estimateId\)/);
  assert.match(s065Takeoff, /s065-takeoff-created/);
  assert.match(s065Takeoff, /s065-takeoff-reloaded/);
  assert.match(s065Takeoff, /s065-technician-readonly/);
  assert.match(s065Takeoff, /s065-takeoff-report\.json/);
  assert.match(validator, /s065-takeoff-report\.json/);
  assert.match(validator, /S065 takeoff report is stale or belongs to another run/);
  assert.match(validator, /S065 certification requires exact SHA correlation/);
  assert.match(validator, /foreign project fixture existence and distinct tenant ownership were not proven/);
});

test("review repairs: active assembly fixture, Today identity, actual day boundary", () => {
  // Picker search restricts to isActive; the fixture probe must too.
  assert.ok(s064Assembly.includes("/api/proxy/assemblies?limit=50&sort=name&order=asc&active=true"));
  assert.ok(s064Assembly.includes("assembly?.isActive !== false"));
  // Today must render the seeded job, not merely nonempty text.
  assert.ok(s067ScheduleVisit.includes("innerTextIncludes(todayText, jobTitle)"));
  assert.ok(s067ScheduleVisit.includes("workspace access unavailable"));
  // Spring-forward org days are 23 hours; span must fit the actual range.
  assert.ok(scenarioSession.includes("const todayLengthMs = todayEnd - todayStart;"));
  assert.ok(scenarioSession.includes("candidate + spanHours * hourMs <= todayEnd"));
});

test("S058 evidence is opt-in, fixture-gated, and cannot pass without explicit invoice/payment proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s058-invoice-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's058'/);
  // Preflight s058 block and full-run s058 block; the generic foreign
  // customer/project gate still applies (no exemption for s058).
  assert.equal((workflow.match(/BETA_SCENARIO" = "s058"/g) ?? []).length, 2);
  assert.match(workflow, /BETA_RC_S056_TECHNICIAN_EMAIL and BETA_RC_S056_TECHNICIAN_PASSWORD are required for the s058 technician permission-failure evidence/);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s058/);
  assert.match(workflow, /BETA_RC_FOREIGN_OWNER_EMAIL, BETA_RC_FOREIGN_OWNER_PASSWORD, and BETA_RC_FOREIGN_OWNER_ORG_ID are required for s058/);
  assert.doesNotMatch(workflow, /BETA_RC_FOREIGN_INVOICE_ID/);
  assert.match(runner, /S058 invoice and payment evidence/);
  assert.match(runner, /S058 only: BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s058Invoice, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.match(s058Invoice, /assertApprovedRcUrl\(baseUrlInput\)/);
  assert.match(s058Invoice, /\$\{name\} is required for S058 invoice evidence/);
  assert.match(s058Invoice, /process\.env\.BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s058Invoice, /process\.env\.BETA_FOREIGN_OWNER_EMAIL/);
  assert.doesNotMatch(s058Invoice, /BETA_S058_/);
  assert.doesNotMatch(s058Invoice, /BETA_FOREIGN_INVOICE_ID/);
  assert.doesNotMatch(s058Invoice, /storageState/);
  for (const checkName of [
    "ownerIdentityVerified",
    "technicianIdentityVerified",
    "invoiceFromDraftEstimateRefused409",
    "invoiceFromUnacceptedProposalRefused409",
    "invoiceWithoutPricingSourceRefused400",
    "estimateFinalizedCentExact",
    "proposalAcceptedCentExact",
    "invoiceCreatedFromAcceptedProposalCentExact",
    "paymentOnDraftInvoiceRefused409",
    "invoiceSendIssueState",
    "repeatedSendRefused409",
    "portalInvoiceApiSameAmounts",
    "portalViewMarksViewed",
    "portalInvoiceReview1440",
    "portalInvoiceReview1024",
    "portalInvoiceReview768",
    "portalInvoiceReview390",
    "partialPaymentCentSafeRemaining",
    "partiallyPaidVoidRefused409",
    "staffPartiallyPaidView1440",
    "staffPartiallyPaidView390",
    "technicianBillingWriteForbidden403",
    "overdueDerivedPastDueBalance",
    "staffOverdueView1440",
    "staffOverdueView390",
    "voidUnpaidInvoiceSucceeds",
    "repeatedVoidRefused409",
    "fullPaymentZeroBalanceReconciliation",
    "paidInvoiceVoidRefused409",
    "staffPaidView1440",
    "staffPaidView390",
    "portalPaidSameTruth768",
    "portalPaidSameTruth390",
    "invoiceAuditDeliveriesAttributed",
    "foreignInvoiceFixtureVerified",
    "foreignInvoiceInvisibleNonActionable",
    "portalForeignInvoiceDenied",
    "concurrentFinalPaymentFailsClosed",
    "overpaymentRefused409",
    "paymentAfterPaidRefused409",
    "paymentOnVoidedRefused409",
  ]) {
    assert.match(s058Invoice, new RegExp(checkName), `s058 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S058 check ${checkName}`);
  }
  for (const route of [
    "/api/proxy/invoices",
    "/send",
    "/void",
    "/mark-paid",
    "/payments",
    "/api/customer-portal/invoices/",
    "partiallyPaid=true",
    "overdue=true",
    "status=paid",
  ]) {
    assert.ok(s058Invoice.includes(route), `s058 script missing route ${route}`);
  }
  assert.ok(s058Invoice.includes("verifyForeignInvoiceIsolation"));
  // Rendered text is asserted whole-dollar only; cent strings belong to
  // API assertions, never to screenshot text expectations.
  assert.doesNotMatch(s058Invoice, /\$7,105\.07|\$5,105\.06|\$2,000\.01/);
  assert.match(s058Invoice, /s058-portal-invoice/);
  assert.match(s058Invoice, /s058-staff-partially-paid/);
  assert.match(s058Invoice, /s058-staff-overdue/);
  assert.match(s058Invoice, /s058-staff-paid/);
  assert.match(s058Invoice, /s058-portal-paid/);
  assert.match(s058Invoice, /s058-invoice-report\.json/);
  assert.match(validator, /s058-invoice-report\.json/);
  assert.match(validator, /S058 invoice and payment report is stale or belongs to another run/);
  assert.match(validator, /S058 certification requires exact SHA correlation/);
  assert.match(validator, /foreign invoice fixture existence and distinct tenant ownership were not proven/);
});

test("S055 evidence is opt-in, fixture-gated, and cannot pass without explicit contract signature proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s055-contract-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's055'/);
  // Preflight s055 block and full-run s055 block; the generic foreign
  // customer/project gate still applies (no exemption for s055).
  assert.equal((workflow.match(/BETA_SCENARIO" = "s055"/g) ?? []).length, 2);
  assert.match(workflow, /BETA_RC_S056_TECHNICIAN_EMAIL and BETA_RC_S056_TECHNICIAN_PASSWORD are required for the s055 technician permission-failure evidence/);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s055/);
  assert.match(workflow, /BETA_RC_FOREIGN_OWNER_EMAIL, BETA_RC_FOREIGN_OWNER_PASSWORD, and BETA_RC_FOREIGN_OWNER_ORG_ID are required for s055/);
  assert.doesNotMatch(workflow, /BETA_RC_FOREIGN_CONTRACT_ID/);
  assert.match(runner, /S055 contract signature evidence/);
  assert.match(runner, /S055 only: BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(capture, /scenario === "s055"/);
  assert.match(capture, /S055 proposal remains a draft for the bounded scenario/);
  assert.match(s055Contract, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.match(s055Contract, /assertApprovedRcUrl\(baseUrlInput\)/);
  assert.match(s055Contract, /\$\{name\} is required for S055 contract evidence/);
  assert.match(s055Contract, /process\.env\.BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s055Contract, /process\.env\.BETA_FOREIGN_OWNER_EMAIL/);
  assert.doesNotMatch(s055Contract, /BETA_S055_/);
  assert.doesNotMatch(s055Contract, /BETA_FOREIGN_CONTRACT_ID/);
  assert.doesNotMatch(s055Contract, /storageState/);
  for (const checkName of [
    "ownerIdentityVerified",
    "technicianIdentityVerified",
    "estimateFinalizedCentExact",
    "proposalsAcceptedCentExact",
    "contractFromUnacceptedProposalRefused409",
    "contractCreatedFromAcceptedProposalCentExact",
    "secondContractForProposalRefused409",
    "technicianContractWriteForbidden403",
    "malformedContractIdRefused400",
    "portalAccessIssuedAndRedeemed",
    "portalSessionScopedToCustomer",
    "portalContractReview1440",
    "portalContractReview1024",
    "portalContractReview768",
    "portalContractReview390",
    "portalContractApiSameAmountsScope",
    "customerSignSucceeds",
    "portalSignedSameTruth",
    "signedStatePersisted",
    "signatureAttributionRecorded",
    "signReplayRefused409",
    "voidAfterSignRefused409",
    "voidPendingContractSucceeds",
    "signAfterVoidRefused409",
    "repeatedVoidRefused409",
    "voidAttributionRecorded",
    "concurrentSignVoidExactlyOneWins",
    "auditHistoryCompleteOrdered",
    "contractorViewRefreshesToSigned",
    "contractorViewRefreshesToVoided",
    "portalVoidedTruthfulCopy",
    "signedContractPdfRenders",
    "voidedContractPdfRenders",
    "foreignContractFixtureVerified",
    "foreignContractInvisibleNonActionable",
    "portalForeignContractDenied",
    "noDownstreamInvoiceCreated",
    "noLegalOverclaimCopy",
  ]) {
    assert.match(s055Contract, new RegExp(checkName), `s055 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S055 check ${checkName}`);
  }
  for (const route of [
    "/api/proxy/contracts",
    "/api/proxy/contracts/by-project/",
    "/sign",
    "/void",
    "/api/customer-portal/contracts/",
    "/api/customer-portal/proposals/",
    "/api/documents/contracts/",
  ]) {
    assert.ok(s055Contract.includes(route), `s055 script missing route ${route}`);
  }
  assert.ok(s055Contract.includes("verifyForeignContractIsolation"));
  assert.ok(s055Contract.includes("verifyContractPdfDownload"));
  // Contract pages render cents (formatInvoiceCurrency), the inverse of
  // the S054 whole-dollar portal-proposal trap: the cent-exact complete-
  // amount pattern is the rendered-text assertion, and eyebrow labels are
  // CSS-uppercased in innerText, so captures assert sentence-case body
  // copy ("Contract review", "Agreement summary", "Signed on") and never
  // source-case labels like "Agreed amount" / "Completion status".
  assert.match(s055Contract, /expectedTotalPattern = \/\\\$7,105\\\.07\(\?!\[0-9\]\)\//);
  assert.match(s055Contract, /"Contract review", "Agreement summary"/);
  assert.doesNotMatch(s055Contract, /expectedTexts: \[[^\]]*"Agreed amount"/);
  assert.doesNotMatch(s055Contract, /expectedTexts: \[[^\]]*"Completion status"/);
  // Voided truth is asserted, never the defective copy.
  assert.match(s055Contract, /Signed on Not recorded/);
  assert.match(s055Contract, /Awaiting customer signature/);
  // ADR-007 boundary is pinned in the scenario itself.
  assert.match(s055Contract, /legalOverclaimPattern/);
  assert.match(s055Contract, /s055-portal-review/);
  assert.match(s055Contract, /s055-portal-signed/);
  assert.match(s055Contract, /s055-staff-signed/);
  assert.match(s055Contract, /s055-staff-voided/);
  assert.match(s055Contract, /s055-portal-voided/);
  assert.match(s055Contract, /s055-contract-report\.json/);
  assert.match(validator, /s055-contract-report\.json/);
  assert.match(validator, /S055 contract signature report is stale or belongs to another run/);
  assert.match(validator, /S055 certification requires exact SHA correlation/);
  assert.match(validator, /foreign contract fixture existence and distinct tenant ownership were not proven/);
});

test("S076 evidence is opt-in, staging-only, and cannot pass without the exact SLO contract and gap record", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s076-slo-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's076'/);
  // Preflight s076 block and full-run s076 block; the generic foreign
  // customer/project gate still applies (no exemption for s076).
  assert.equal((workflow.match(/BETA_SCENARIO" = "s076"/g) ?? []).length, 2);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s076/);
  assert.doesNotMatch(workflow, /BETA_RC_S076_/);
  assert.match(runner, /S076 SLO instrumentation evidence/);
  assert.match(runner, /S076 only: BETA_SMOKE_ORG_ID/);
  // Staging-only: API origin is the pinned canonical staging alias, never
  // guessed from a preview host.
  assert.match(s076Slo, /STAGING_API_ORIGIN/);
  assert.match(s076Slo, /deriveEnvironmentFromUrl\(parsedBaseUrl\.origin\) !== "staging"/);
  assert.doesNotMatch(s076Slo, /BETA_S076_/);
  assert.doesNotMatch(s076Slo, /storageState/);
  for (const checkName of [
    "stagingTargetVerified",
    "ownerIdentityVerified",
    "readySloRegistryExact",
    "readySloDependenciesExact",
    "thresholdConfigurationConsistent",
    "readySloLeakageNegative",
    "authenticatedJourneyProbesAccepted",
    "authenticatedClientErrorProbeDenied",
    "unauthenticatedJourneyProbesRefused401",
    "observabilityGapRecorded",
  ]) {
    assert.match(s076Slo, new RegExp(checkName), `s076 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S076 check ${checkName}`);
  }
  // The observability gap is asserted exact in scenario, lib, and
  // validator: emission/evaluation must never be claimed from HTTP.
  assert.match(s076SloLib, /signalEmission: "not-http-observable"/);
  assert.match(s076SloLib, /thresholdEvaluation: "not-http-observable"/);
  assert.match(validator, /observability gap for signal emission \/ threshold evaluation was not recorded exact/);
  assert.match(s076Slo, /s076-slo-report\.json/);
  assert.match(validator, /s076-slo-report\.json/);
  assert.match(validator, /S076 SLO report is stale or belongs to another run/);
  assert.match(validator, /S076 certification requires exact SHA correlation/);
});

test("S094 evidence is opt-in, staging-only, and cannot pass without exact budgets, floors, and gap record", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s094-performance-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's094'/);
  // Preflight s094 block and full-run s094 block; the generic foreign
  // customer/project gate still applies (no exemption for s094).
  assert.equal((workflow.match(/BETA_SCENARIO" = "s094"/g) ?? []).length, 2);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s094/);
  assert.doesNotMatch(workflow, /BETA_RC_S094_/);
  assert.match(runner, /S094 critical workflow performance budgets evidence/);
  assert.match(runner, /S094 only: BETA_SMOKE_ORG_ID/);
  assert.match(s094Performance, /STAGING_API_ORIGIN/);
  assert.match(s094Performance, /deriveEnvironmentFromUrl\(parsedBaseUrl\.origin\) !== "staging"/);
  assert.doesNotMatch(s094Performance, /BETA_S094_/);
  assert.doesNotMatch(s094Performance, /storageState/);
  for (const checkName of [
    "stagingTargetVerified",
    "ownerIdentityVerified",
    "readyPerformanceBudgetsExact",
    "readyPerformanceBudgetsLeakageNegative",
    "journeyBudgetsPassed",
    "costbookColdBudgetPassed",
    "costbookWarmBudgetPassed",
    "costbookConcurrentBudgetPassed",
    "renderedLoadingBudgetsPassed",
    "forcedBreachFailsClosed",
    "belowFloorIsNoData",
    "instanceColdGapRecorded",
    "reportLeakageNegative",
  ]) {
    assert.match(s094Performance, new RegExp(checkName), `s094 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S094 check ${checkName}`);
  }
  // Sample floors and threshold semantics are asserted exact in lib and
  // validator: below floor is no_data, never a pass.
  assert.match(s094PerformanceLib, /no_data, never a pass/);
  assert.match(s094PerformanceLib, /costbook-instance-cold-not-seedable/);
  assert.match(validator, /instance-cold gap was not recorded exact/);
  assert.match(s094Performance, /s094-performance-report\.json/);
  // Budget breaches record-and-continue so all 12 verdicts are sampled;
  // only identity/registry checks abort early.
  assert.match(s094Performance, /function recordCheck/);
  assert.match(s094Performance, /recordCheck\(\s*"journeyBudgetsPassed"/);
  assert.match(validator, /s094-performance-report\.json/);
  assert.match(validator, /S094 performance report is stale or belongs to another run/);
  assert.match(validator, /S094 certification requires exact SHA correlation/);
});

test("S077 evidence is opt-in, staging-only, fixture-gated, and cannot pass without exact gap records", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s077-operator-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's077'/);
  // Preflight s077 block and full-run s077 block; the generic foreign
  // customer/project gate still applies (no exemption for s077).
  assert.equal((workflow.match(/BETA_SCENARIO" = "s077"/g) ?? []).length, 2);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s077/);
  assert.match(workflow, /required for the s077 technician denial evidence/);
  assert.match(workflow, /required for s077 cross-tenant operator denial evidence/);
  assert.doesNotMatch(workflow, /BETA_RC_S077_/);
  assert.match(runner, /S077 retry and dead-letter operator controls evidence/);
  assert.match(runner, /S077 only: BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s077Operator, /deriveEnvironmentFromUrl\(parsedBaseUrl\.origin\) !== "staging"/);
  assert.doesNotMatch(s077Operator, /BETA_S077_/);
  assert.doesNotMatch(s077Operator, /storageState/);
  for (const checkName of [
    "stagingTargetVerified",
    "ownerIdentityVerified",
    "technicianIdentityVerified",
    "foreignOwnerIdentityVerified",
    "mutationsFlagEnabled",
    "operatorInspectRedacted",
    "resetRowsInvisible",
    "emailSeededRowsVisible",
    "emailDispatchNowOrGapRecorded",
    "emailMarkReviewedOrGapRecorded",
    "emailTerminalNeverResentOrGapRecorded",
    "athenaInspectRedacted",
    "athenaReplayOrGapRecorded",
    "jobRunsLedgerShape",
    "supplierRerunOrGapRecorded",
    "auditProxyAndGapRecorded",
    "flagOffGapRecorded",
    "technicianDenied403",
    "foreignTenantDenied",
    "unauthenticatedDenied401",
    "operationsPage1440",
    "operationsPage1024",
    "operationsPage768",
    "operationsPage390",
    "observabilityGapsRecorded",
  ]) {
    assert.match(s077Operator, new RegExp(checkName), `s077 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S077 check ${checkName}`);
  }
  // Gap honesty is asserted exact in scenario, lib, and validator:
  // unseedable/unobservable legs are recorded, never claimed.
  for (const code of [
    "operator-audit-not-http-observable",
    "flag-off-mutation-404-not-exercised",
    "athena-dead-letter-replay-not-exercised",
    "supplier-rerun-no-configured-target",
  ]) {
    assert.match(s077OperatorLib, new RegExp(code));
    assert.match(validator, new RegExp(code));
  }
  assert.match(s077Operator, /s077-operator-report\.json/);
  assert.match(validator, /s077-operator-report\.json/);
  assert.match(validator, /S077 operator report is stale or belongs to another run/);
  assert.match(validator, /S077 certification requires exact SHA correlation/);
  assert.match(validator, /"09n", "s077-operations"/);
});

test("S081 evidence is opt-in, staging-only, fixture-gated, and cannot pass without exact gap records", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s081-pricing-policy-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's081'/);
  // Preflight s081 block and full-run s081 block; the generic foreign
  // customer/project gate still applies (no exemption for s081).
  assert.equal((workflow.match(/BETA_SCENARIO" = "s081"/g) ?? []).length, 2);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s081/);
  assert.match(workflow, /required for the s081 technician denial evidence/);
  assert.match(workflow, /required for s081 cross-tenant pricing-policy denial evidence/);
  assert.doesNotMatch(workflow, /BETA_RC_S081_/);
  assert.match(runner, /S081 persisted organization pricing policy evidence/);
  assert.match(runner, /S081 only: BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s081PricingPolicy, /deriveEnvironmentFromUrl\(parsedBaseUrl\.origin\) !== "staging"/);
  assert.doesNotMatch(s081PricingPolicy, /BETA_S081_/);
  assert.doesNotMatch(s081PricingPolicy, /storageState/);
  // Restore-at-end and the exact API contract surfaces are load-bearing.
  assert.match(s081PricingPolicy, /priorSuggestionRestoredOrGapRecorded/);
  assert.match(s081PricingPolicy, /\/api\/proxy\/settings\/pricing-policy\/\$\{priorPolicy\.id\}\/rollback/);
  assert.match(s081PricingPolicy, /pricing-policy\/apply/);
  for (const checkName of [
    "stagingTargetVerified",
    "ownerIdentityVerified",
    "technicianIdentityVerified",
    "foreignOwnerIdentityVerified",
    "initialSuggestionRecorded",
    "policyCreatedAndActivated",
    "suggestionSourceSwitchOrGapRecorded",
    "oneActiveInvariant",
    "explicitApplySnapshotRecorded",
    "policyChangeLeavesDraftUnchanged",
    "finalizedEstimateUnchangedOrGapRecorded",
    "rollbackRestoresPriorValuesAsNewVersion",
    "effectiveDateResolution",
    "auditRowsPresent",
    "technicianDenied403",
    "foreignTenantDenied",
    "unauthenticatedDenied401",
    "priorSuggestionRestoredOrGapRecorded",
    "observabilityGapsRecorded",
  ]) {
    assert.match(s081PricingPolicy, new RegExp(checkName), `s081 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S081 check ${checkName}`);
  }
  for (const code of [
    "legacy-suggestion-switch-not-observable",
    "finalized-estimate-not-seeded",
    "prior-suggestion-not-restorable",
  ]) {
    assert.match(s081PricingPolicyLib, new RegExp(code));
  }
  // Validator reuses the lib's exact gap assessment (exact detail,
  // known codes, duplicates, leg consistency), not a substring check.
  assert.match(validator, /assessGapRecords\(\s*s081PricingPolicyEvidence\?\.gaps/);
  assert.match(s081PricingPolicy, /s081-pricing-policy-report\.json/);
  assert.match(validator, /s081-pricing-policy-report\.json/);
  assert.match(validator, /S081 pricing policy report is stale or belongs to another run/);
  assert.match(validator, /S081 certification requires exact SHA correlation/);
});

test("S061/S062/S063 session helpers match real innerText and currency shapes", () => {
  // CRM eyebrows and Today/Create eyebrows are CSS-uppercased in
  // innerText; title-case expectations must match case-insensitively.
  const crmInnerText = "FOLLOW-UPS\nWhat needs a relationship touch?\nCUSTOMERS\nRelationship records\nPROPOSAL PIPELINE\nProposal sent · $1,235";
  assert.equal(innerTextIncludes(crmInnerText, "Follow-ups"), true);
  assert.equal(innerTextIncludes(crmInnerText, "Proposal pipeline"), true);
  assert.equal(innerTextIncludes("COMMAND CENTER\nYOUR DAY. UNDER CONTROL.\nSTART SOMETHING", "Start something"), true);
  assert.equal(innerTextIncludes("CREATE\nWhat are you starting?", "Create"), true);
  // CRM proposal amounts are whole-dollar; the Today invoice balance is
  // cent-exact. The same API amount renders differently per surface —
  // copying one shape into the other is the S054 defect class.
  assert.equal(formatUsdWholeDollar(1234.56), "$1,235");
  assert.equal(formatUsdCentExact(1234.56), "$1,234.56");
  assert.equal(innerTextIncludes(crmInnerText, "Proposal sent · $1,235"), true);
  assert.equal(innerTextIncludes(crmInnerText, "$1,234.56"), false);
  // Duplicate-region counting is case-insensitive.
  assert.equal(countOccurrences("Day timeline\nDAY TIMELINE\nComing up", "Day timeline"), 2);
  assert.equal(countOccurrences("Coming up", "Queue summary"), 0);
  // Org-day seeding: 2026-12-21T04:30Z is still Dec 20 in Indianapolis
  // (EST, UTC-5); the stored task due date is UTC midnight of the due day.
  assert.equal(orgDateKey(Date.parse("2026-12-21T04:30:00.000Z"), "America/Indianapolis"), "2026-12-20");
  assert.equal(orgDateKey(Date.parse("2026-12-21T05:30:00.000Z"), "America/Indianapolis"), "2026-12-21");
  assert.equal(taskDueDateIso("2026-12-21"), "2026-12-21T00:00:00.000Z");
});

test("S061 evidence is opt-in, fixture-gated, and cannot pass without explicit Today proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s061-today-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's061'/);
  // Preflight s061/s063 block and full-run s061/s063 block.
  assert.equal((workflow.match(/BETA_SCENARIO" = "s061"/g) ?? []).length, 2);
  assert.match(workflow, /BETA_RC_FOREIGN_PROJECT_ID is required for the s061\/s063 scenario/);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s061\/s063/);
  assert.match(runner, /S061 Today page evidence/);
  assert.match(runner, /S061\/S063 only: BETA_FOREIGN_PROJECT_ID, BETA_SMOKE_ORG_ID/);
  assert.match(s061Today, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.match(s061Today, /process\.env\.BETA_FOREIGN_PROJECT_ID/);
  assert.doesNotMatch(s061Today, /BETA_S061_/);
  assert.doesNotMatch(s061Today, /storageState/);
  for (const checkName of [
    "todayJobScheduledInOrgDay",
    "overdueTaskSeeded",
    "sentProposalSeeded",
    "overdueInvoiceSeededCentExact",
    "upcomingJobSeededTomorrow",
    "overviewStructure1440",
    "overviewStructure390",
    "noDuplicateRegions",
    "comingUpSeededJob",
    "needsYouSeededRecords",
    "needsYouInvoiceBalanceCentExact",
    "todayWorkSeededJob",
    "refreshPreservesToday",
    "truthfulRestrictedDiagnostics",
    "foreignProjectFixtureVerified",
    "foreignProjectInvisibleNonActionable",
  ]) {
    assert.match(s061Today, new RegExp(checkName), `s061 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S061 check ${checkName}`);
  }
  assert.ok(s061Today.includes("verifyForeignProjectIsolation"));
  assert.ok(s061Today.includes("Workspace capabilities and access"));
  // S060 prerequisite is DONE; S061 flips only on its retained PASS.
  assert.ok(s061Today.includes("Certification prerequisite S060 is DONE"));
  assert.ok(s061Today.includes("flips IN_REVIEW -> DONE only on this retained evidence"));
  assert.match(s061Today, /s061-today-overview/);
  assert.match(s061Today, /s061-today-report\.json/);
  assert.match(validator, /s061-today-report\.json/);
  assert.match(validator, /S061 Today report is stale or belongs to another run/);
  assert.match(validator, /S061 certification requires exact SHA correlation/);
});

test("S062 evidence is opt-in, fixture-gated, and cannot pass without explicit Universal Create proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s062-universal-create-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's062'/);
  // Preflight s062 block and full-run s062 block.
  assert.equal((workflow.match(/BETA_SCENARIO" = "s062"/g) ?? []).length, 2);
  assert.match(workflow, /BETA_RC_S056_TECHNICIAN_EMAIL and BETA_RC_S056_TECHNICIAN_PASSWORD are required for the s062 technician permission-failure evidence/);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s062/);
  assert.match(runner, /S062 Universal Create evidence/);
  assert.match(runner, /S062 only: BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s062UniversalCreate, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.match(s062UniversalCreate, /process\.env\.BETA_S056_TECHNICIAN_EMAIL/);
  assert.doesNotMatch(s062UniversalCreate, /BETA_S062_/);
  assert.doesNotMatch(s062UniversalCreate, /storageState/);
  for (const checkName of [
    "createMenuEstimateFirst",
    "createMenuContextFreeHrefs",
    "createMenu1440",
    "createMenu390",
    "athenaEntryGateConsistent",
    "estimateFromScopeContinuity",
    "customerCreateLandsOnRecord",
    "customerRecordRefreshPersists",
    "jobIntentSurvivesProjectCreate",
    "invoiceIntentQueueContext",
    "changeOrderIntentQueueContext",
    "taskIntentQueueContext",
    "scheduleEntryLandsOnDispatch",
    "projectContextHrefsPreserved",
    "projectContextJobLandsOnJobForm",
    "technicianCreateMenuRefused",
    "technicianCreateApiForbidden",
    "foreignProjectFixtureVerified",
    "foreignProjectInvisibleNonActionable",
  ]) {
    assert.match(s062UniversalCreate, new RegExp(checkName), `s062 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S062 check ${checkName}`);
  }
  // Locator collisions: menu locators are scoped to the Create options
  // nav, never a bare Create label search.
  assert.ok(s062UniversalCreate.includes('nav[aria-label="Create options"]'));
  assert.ok(s062UniversalCreate.includes("/projects/new?intent=estimate#simpleScope"));
  assert.ok(s062UniversalCreate.includes("verifyForeignProjectIsolation"));
  // S058 prerequisite is DONE; S062 flips only on its retained PASS.
  assert.ok(s062UniversalCreate.includes("Certification prerequisites S052/S056/S058 are"));
  assert.ok(s062UniversalCreate.includes("flips IN_REVIEW -> DONE only on this retained evidence"));
  assert.match(s062UniversalCreate, /s062-create-menu/);
  assert.match(s062UniversalCreate, /s062-universal-create-report\.json/);
  assert.match(validator, /s062-universal-create-report\.json/);
  assert.match(validator, /S062 Universal Create report is stale or belongs to another run/);
  assert.match(validator, /S062 certification requires exact SHA correlation/);
});

test("S063 evidence is opt-in, fixture-gated, and cannot pass without explicit CRM proof", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s063-crm-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's063'/);
  // Preflight s061/s063 block and full-run s061/s063 block.
  assert.equal((workflow.match(/BETA_SCENARIO" = "s063"/g) ?? []).length, 2);
  assert.match(workflow, /BETA_RC_FOREIGN_OWNER_EMAIL, BETA_RC_FOREIGN_OWNER_PASSWORD, and BETA_RC_FOREIGN_OWNER_ORG_ID are required for s061\/s063/);
  assert.match(runner, /S063 CRM pipeline evidence/);
  assert.match(s063Crm, /requiredViewportNames = \["1440", "1024", "768", "390"\]/);
  assert.match(s063Crm, /process\.env\.BETA_FOREIGN_PROJECT_ID/);
  assert.doesNotMatch(s063Crm, /BETA_S063_/);
  assert.doesNotMatch(s063Crm, /storageState/);
  for (const checkName of [
    "leadLaneSeededBeyondFive",
    "followUpsSeededAssignedUnassigned",
    "sentProposalSeeded",
    "acceptedProposalAwardsProject",
    "crmOverview1440",
    "crmOverview390",
    "followUpOwnershipDisclosed",
    "recentCustomerReachable",
    "pipelineLanesVisible",
    "sentProposalWholeDollarAmount",
    "leadRecordsReachableDesktop",
    "leadRecordsReachableMobile",
    "awardedLinkLandsOnProject",
    "refreshPreservesCrm",
    "foreignProjectFixtureVerified",
    "foreignProjectInvisibleNonActionable",
  ]) {
    assert.match(s063Crm, new RegExp(checkName), `s063 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S063 check ${checkName}`);
  }
  // Repeated names + responsive duplicate: pipeline card locators are
  // exact-href and visibility-filtered.
  assert.ok(s063Crm.includes('#pipeline a[href="/projects/${seeded.projectId}"]:visible'));
  assert.ok(s063Crm.includes("verifyForeignProjectIsolation"));
  assert.ok(s063Crm.includes("Open awarded Project"));
  assert.match(s063Crm, /s063-crm-overview/);
  assert.match(s063Crm, /s063-crm-report\.json/);
  assert.match(validator, /s063-crm-report\.json/);
  assert.match(validator, /S063 CRM report is stale or belongs to another run/);
  assert.match(validator, /S063 certification requires exact SHA correlation/);
  assert.match(validator, /foreign project fixture existence and distinct tenant ownership were not proven/);
});

test("S102 evidence is opt-in, staging-only, fixture-gated, and cannot pass without exact gap records", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s102-payment-terms-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's102'/);
  // Preflight s102 block and full-run s102 block; the generic foreign
  // customer/project gate still applies (no exemption for s102).
  assert.equal((workflow.match(/BETA_SCENARIO" = "s102"/g) ?? []).length, 2);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s102/);
  assert.match(workflow, /required for the s102 technician denial evidence/);
  assert.match(workflow, /required for s102 cross-tenant payment-terms denial evidence/);
  assert.doesNotMatch(workflow, /BETA_RC_S102_/);
  assert.match(runner, /S102 deposit and payment-schedule terms evidence/);
  assert.match(runner, /S102 only: BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s102PaymentTerms, /deriveEnvironmentFromUrl\(parsedBaseUrl\.origin\) !== "staging"/);
  assert.doesNotMatch(s102PaymentTerms, /BETA_S102_/);
  assert.doesNotMatch(s102PaymentTerms, /storageState/);
  for (const checkName of [
    "stagingTargetVerified",
    "ownerIdentityVerified",
    "technicianIdentityVerified",
    "foreignOwnerIdentityVerified",
    "estimateFinalizedCentExact",
    "negativeSchedulesRefusedNoPartialWrite",
    "termsAuthoredCentExact",
    "proposalSentFrozenTerms",
    "postSendEditPersistedLive",
    "editAfterSendPortalStillFrozen",
    "acceptanceFreezesBillingPlan",
    "depositDueVisibility",
    "fixedDateDueReadTime",
    "portalScheduleRoundedWholeDollars",
    "milestoneBillPartialPayTransitions",
    "acceptedTermsImmutable409",
    "contractSnapshotScheduleExact",
    "contractPdfScheduleOrGapRecorded",
    "technicianWriteDenied403",
    "foreignTenantDenied",
    "unauthenticatedDenied401",
    "portalOwnOrgOnly",
    "browserSurfaces1440",
    "browserSurfaces390",
    "observabilityGapsRecorded",
  ]) {
    assert.match(s102PaymentTerms, new RegExp(checkName), `s102 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S102 check ${checkName}`);
  }
  // Gap honesty is asserted exact in scenario and lib: unbuilt legs
  // (splitting, cron sweep, direct RLS probe, PDF schedule section)
  // are recorded, never claimed.
  for (const code of [
    "payment-splitting-not-built",
    "fixed-date-cron-sweep-not-built",
    "direct-rls-probe-not-available",
    "contract-pdf-schedule-section-not-rendered",
  ]) {
    assert.match(s102PaymentTerms, new RegExp(code));
    assert.match(s102PaymentTermsLib, new RegExp(code));
  }
  // Validator reuses the lib's exact gap assessment (exact detail,
  // known codes, duplicates, leg consistency), not a substring check.
  assert.match(validator, /assessS102GapRecords\(\s*s102PaymentTermsEvidence\?\.gaps/);
  assert.match(s102PaymentTerms, /s102-payment-terms-report\.json/);
  assert.match(validator, /s102-payment-terms-report\.json/);
  assert.match(validator, /S102 payment terms report is stale or belongs to another run/);
  assert.match(validator, /S102 certification requires exact SHA correlation/);
  assert.match(validator, /"09s", "s102-proposal-schedule"/);
  assert.match(validator, /"09t", "s102-billing-plan"/);
  assert.match(validator, /"09u", "s102-portal-schedule"/);
});

test("S098 evidence is opt-in, staging-only, fixture-gated, and cannot pass without the full role matrix", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s098-multi-role-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's098'/);
  assert.equal((workflow.match(/BETA_SCENARIO" = "s098"/g) ?? []).length, 2);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s098/);
  assert.match(workflow, /required for the s098 admin handoff evidence/);
  assert.match(workflow, /required for the s098 technician handoff evidence/);
  assert.match(workflow, /required for s098 cross-tenant denial evidence/);
  assert.match(runner, /S098 multi-role multi-viewport contractor evidence/);
  assert.match(runner, /S098 only: BETA_S052_ADMIN_EMAIL/);
  assert.match(s098MultiRole, /deriveEnvironmentFromUrl\(parsedBaseUrl\.origin\) !== "staging"/);
  assert.doesNotMatch(s098MultiRole, /storageState/);
  for (const role of ["owner", "admin", "dispatcher", "technician", "customer"]) {
    assert.match(s098MultiRoleLib, new RegExp(`role: "${role}"`), `s098 matrix missing ${role}`);
  }
  for (const checkName of [
    "stagingTargetVerified",
    "ownerCellsPassed",
    "adminCellsPassed",
    "dispatcherCellsPassedOrGapRecorded",
    "technicianCellsPassed",
    "customerCellsPassed",
    "responsiveChecksPassed",
    "consoleNetworkClean",
    "tenantDenialProven",
    "unauthenticatedDenied401",
    "credentialScanClean",
    "observabilityGapsRecorded",
  ]) {
    assert.match(s098MultiRoleLib, new RegExp(`"${checkName}"`), `s098 lib missing check ${checkName}`);
  }
  assert.match(s098MultiRoleLib, /dispatcher-fixture-not-provisioned/);
  assert.match(validator, /assessS098Report\(s098MultiRoleEvidence \?\? \{\}\)/);
  assert.match(s098MultiRole, /s098-multi-role-report\.json/);
  assert.match(validator, /s098-multi-role-report\.json/);
  assert.match(validator, /S098 multi-role report is stale or belongs to another run/);
  assert.match(validator, /S098 certification requires exact SHA correlation/);
});

test("S097 evidence is opt-in, staging-only, fixture-gated, and cannot pass without exact gap records", () => {
  assert.match(workflow, /node scripts\/beta-evidence\/s097-portal-evidence\.mjs/);
  assert.match(workflow, /inputs\.scenario == 's097'/);
  // Preflight s097 block and full-run s097 block; the generic foreign
  // customer/project gate still applies (no exemption for s097).
  assert.equal((workflow.match(/BETA_SCENARIO" = "s097"/g) ?? []).length, 2);
  assert.match(workflow, /smoke_org_id \(BETA_SMOKE_ORG_ID\) is required for s097/);
  assert.match(workflow, /required for the s097 technician denial evidence/);
  assert.match(workflow, /required for s097 cross-tenant portal denial evidence/);
  assert.doesNotMatch(workflow, /BETA_RC_S097_/);
  assert.match(runner, /S097 customer portal beta evidence/);
  assert.match(runner, /S097 only: BETA_S056_TECHNICIAN_EMAIL/);
  assert.match(s097Portal, /deriveEnvironmentFromUrl\(parsedBaseUrl\.origin\) !== "staging"/);
  assert.doesNotMatch(s097Portal, /BETA_S097_/);
  assert.doesNotMatch(s097Portal, /storageState/);
  // The raw access token must never reach the report: issuance is
  // recorded by id/expiry only.
  assert.doesNotMatch(s097Portal, /report\.[^\n]*rawToken/);
  assert.match(s097Portal, /\/api\/proxy\/customer-portal\/access-tokens/);
  assert.match(s097Portal, /access-tokens\/\$\{link\.tokenId\}\/revoke/);
  for (const checkName of [
    "stagingTargetVerified",
    "ownerIdentityVerified",
    "technicianIdentityVerified",
    "foreignOwnerIdentityVerified",
    "estimateFinalizedCentExact",
    "proposalsSentCentExact",
    "portalIssuanceContract",
    "portalRedemptionAndSessionScope",
    "portalProposalReviewSameAmounts",
    "portalProposalAcceptDecision",
    "portalProposalDeclineDecision",
    "contractCreatedCentExact",
    "portalContractSignature",
    "signReplayRefused409",
    "invoiceIssuedCentExact",
    "portalInvoiceViewPaymentHandoff",
    "portalInvoicePage1440",
    "portalInvoicePage390",
    "replayRedemptionDenied",
    "revokeBeforeRedemptionDenied",
    "technicianPortalWriteForbidden403",
    "unauthenticatedDenied401",
    "foreignPortalRecordsDenied",
    "revokeAfterRedemptionKillsSession",
    "observabilityGapsRecorded",
  ]) {
    assert.match(s097Portal, new RegExp(checkName), `s097 script missing check ${checkName}`);
    assert.match(validator, new RegExp(`"${checkName}"`), `validator missing S097 check ${checkName}`);
  }
  for (const code of [
    "delivery-dispatch-not-api-observable",
    "access-token-expiry-not-waitable",
    "session-expiry-not-waitable",
  ]) {
    assert.match(s097PortalLib, new RegExp(code));
  }
  // Validator reuses the lib's exact gap assessment (exact detail,
  // known codes, duplicates, leg consistency), not a substring check.
  assert.match(validator, /assessS097GapRecords\(\s*s097PortalEvidence\?\.gaps/);
  assert.match(s097Portal, /s097-portal-report\.json/);
  assert.match(validator, /s097-portal-report\.json/);
  assert.match(validator, /S097 customer portal report is stale or belongs to another run/);
  assert.match(validator, /S097 certification requires exact SHA correlation/);
  assert.match(validator, /"09zd", "s097-portal-invoice"/);
});
