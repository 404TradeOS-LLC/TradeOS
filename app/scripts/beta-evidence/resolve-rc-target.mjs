// Phase 2/3/44 — resolve and prove the beta-evidence target before anything
// touches it.
//
// Writes a machine-readable rc-target.json that every later step reads, so the
// URL is decided exactly once and never re-guessed mid-run.

import fs from "node:fs/promises";
import path from "node:path";
import {
  assertApprovedRcUrl,
  assertDeploymentSha,
  assertEnvironmentIdentity,
  assertNonProductionDataPlane,
  deriveEnvironmentFromUrl,
  resolveRcBaseUrl,
  RcTargetError,
} from "./lib/rc-target.mjs";

import { correlateStagingRuntime } from "./lib/staging-runtime-correlation.mjs";

const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function fatal(phase, error) {
  const code = error instanceof RcTargetError ? error.code : "UNEXPECTED";
  console.error(`::error::[${phase}] ${error.message}`);
  console.error(`::error::failure-code=${code}`);
  process.exitCode = 1;
  return code;
}

async function main() {
  const expectedEnvironment = process.env.BETA_EXPECTED_ENVIRONMENT;
  const actualEnvironment = process.env.BETA_ACTUAL_ENVIRONMENT;
  const allowMutations = process.env.BETA_ALLOW_MUTATIONS === "true";

  await fs.mkdir(outDir, { recursive: true });

  // 1. Deterministic URL resolution across the supported sources.
  const { url, source } = resolveRcBaseUrl([
    { source: "workflow_input", value: process.env.BETA_RC_BASE_URL },
    { source: "repository_variable", value: process.env.BETA_RC_BASE_URL_VARIABLE },
    { source: "deployment_metadata", value: process.env.BETA_RC_DEPLOYMENT_URL },
  ]);

  // 2. The resolved URL must be an approved non-production host.
  const parsed = assertApprovedRcUrl(url);

  // 3. Environment identity. The "actual" side is derived from the deployment
  //    that was resolved, not copied from the operator's own input, so the
  //    assertion can actually fail when the declared environment is wrong.
  const derivedEnvironment = deriveEnvironmentFromUrl(parsed.origin);
  const environment = assertEnvironmentIdentity(expectedEnvironment, derivedEnvironment);
  if (actualEnvironment && actualEnvironment.trim().toLowerCase() !== derivedEnvironment) {
    throw new RcTargetError(
      `BETA_ACTUAL_ENVIRONMENT is "${actualEnvironment}" but the resolved deployment is "${derivedEnvironment}".`,
      "ENV_MISMATCH",
    );
  }

  // 4. Mutating evidence additionally requires a proven non-production data plane.
  let supabaseRef = null;
  if (allowMutations) {
    supabaseRef = assertNonProductionDataPlane(process.env.BETA_RC_SUPABASE_PROJECT_REF);
  }

  // 5. Correlate the deployment with the commit it should have been built from.
  let deploymentSha = null;
  const expectedSha = process.env.BETA_EXPECTED_SHA;
  const reportedSha = process.env.BETA_RC_DEPLOYMENT_SHA;
  let shaCorrelationSource = null;
  if (environment === "staging" && expectedSha) {
    // A repository variable is configuration, not observation of the target.
    // BETA_RC_DEPLOYMENT_SHA is set but updated only out-of-band (no
    // workflow sets it; verified 2026-11-26: value 6b1bc94f…, updated
    // 2026-11-25T05:19:33Z), so a stale value used to fail every staging
    // run here before any live check ran — the Nov 24 push→fail→redispatch
    // pile-up. The live correlation below is the proof: it reads the
    // deployment's own /api/staging-runtime-identity + /health + /ready
    // and fails closed on any mismatch, so the configured value is no
    // longer consulted on the staging path. Only the explicit
    // require_sha_correlation scenarios (s052/s053/s054/s055/s056/s057/s058/s060/s061/s062/s063/s064/s065/s066/s067/s076/s077/s081/beta_pdf) still assert
    // the configured value first, as defence in depth for those
    // certification paths.
    if (reportedSha && process.env.BETA_REQUIRE_SHA_CORRELATION === "true") {
      assertDeploymentSha(expectedSha, reportedSha);
    }
    const live = await correlateStagingRuntime({
      baseUrl: parsed.origin,
      expectedSha,
      projectRef: assertNonProductionDataPlane(process.env.BETA_RC_SUPABASE_PROJECT_REF),
    });
    deploymentSha = live.deploymentSha;
    shaCorrelationSource = live.source;
    supabaseRef = live.dataPlaneRef;
  } else if (process.env.BETA_REQUIRE_SHA_CORRELATION === "true") {
    deploymentSha = assertDeploymentSha(expectedSha, reportedSha);
    shaCorrelationSource = "configured-deployment-metadata";
  } else if (expectedSha && reportedSha) {
    deploymentSha = assertDeploymentSha(expectedSha, reportedSha);
    shaCorrelationSource = "configured-deployment-metadata";
  }

  const target = {
    runId: process.env.BETA_RUN_ID ?? null,
    resolvedAt: new Date().toISOString(),
    baseUrl: parsed.origin,
    resolutionSource: source,
    environment,
    environmentSource: "derived-from-deployment-host",
    mutationsAllowed: allowMutations,
    // Ref is a project identifier, not a credential; recording it is what makes
    // the isolation claim auditable after the fact.
    dataPlaneRef: supabaseRef,
    expectedCommitSha: expectedSha ?? null,
    deploymentCommitSha: deploymentSha,
    shaCorrelated: deploymentSha !== null,
    shaCorrelationSource,
  };

  const targetPath = path.join(outDir, "rc-target.json");
  await fs.writeFile(targetPath, `${JSON.stringify(target, null, 2)}\n`);

  console.log(
    `Resolved RC target: ${target.baseUrl} (source: ${source}, environment: ${environment} derived from the deployment host)`,
  );
  console.log(`SHA correlation: ${target.shaCorrelated ? `${deploymentSha} matches expected` : "not asserted"}`);
  console.log(`Mutations allowed: ${allowMutations}`);
  return target;
}

try {
  await main();
} catch (error) {
  fatal("resolve-rc-target", error);
}
