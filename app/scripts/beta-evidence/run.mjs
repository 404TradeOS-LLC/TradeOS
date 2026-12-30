// Phase 30 — the single canonical developer entrypoint: `npm run beta:evidence`.
//
// Configuration comes from environment variables and flags only; nothing here
// requires editing source to change the RC URL.
//
//   npm run beta:evidence
//   npm run beta:evidence -- --viewport=390
//   npm run beta:evidence -- --headed
//   npm run beta:evidence -- --skip-isolation

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VIEWPORTS } from "./lib/evidence-artifacts.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

function flagValue(name) {
  const match = args.find((arg) => arg.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3) : undefined;
}
const hasFlag = (name) => args.includes(`--${name}`);

if (hasFlag("help")) {
  console.log(
    [
      "Usage: npm run beta:evidence -- [options]",
      "",
      "Options:",
      "  --viewport=<1440|1024|768|390>  Capture a single viewport instead of all four",
      "  --scenario=<canonical|s052|s053|s054|s055|s056|s057|s058|s060|s061|s062|s063|s064|s065|s066|s067|s076|s077|s081|s094|s097|s098|s102|beta_pdf> Run the normal beta flow or a bounded sprint certification scenario",
      "  --allow-mutations               Consent to creating records in the RC tenant (required to capture)",
      "  --headed                        Run the browser headed (local debugging)",
      "  --skip-isolation                Skip the tenant-isolation probe",
      "  --help                          Show this message",
      "",
      "Required environment:",
      "  BETA_RC_BASE_URL              Approved non-production RC URL",
      "  BETA_EXPECTED_ENVIRONMENT     preview | staging",
      "  BETA_SMOKE_EMAIL              RC smoke identity",
      "  BETA_SMOKE_PASSWORD           RC smoke identity password",
      "  BETA_SMOKE_ORG_LABEL          Organization the session must belong to",
      "  BETA_RC_SUPABASE_PROJECT_REF  Non-production Supabase project ref (mutating runs)",
      "  BETA_STORAGE_STATE_PATH       Path OUTSIDE the repository for session state",
      "  beta_pdf only: BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID and BETA_FOREIGN_PROPOSAL_ID",
      "  S052 only: BETA_S052_ADMIN_EMAIL / _PASSWORD and BETA_S052_INACTIVE_EMAIL / _PASSWORD",
      "  S054 only: BETA_FOREIGN_PROPOSAL_ID, BETA_FOREIGN_ESTIMATE_ID, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (foreign proposal and estimate positive controls)",
      "  S058 only: BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (foreign invoice positive control)",
      "  S055 only: BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (foreign contract positive control)",
      "  S056/S057/S060/S066/S067 only: BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_FOREIGN_JOB_ID, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (foreign job positive control)",
      "  S064 only: BETA_FOREIGN_ESTIMATE_ID, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (foreign estimate positive control)",
      "  S061/S063 only: BETA_FOREIGN_PROJECT_ID, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (foreign project positive control)",
      "  S062 only: BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_FOREIGN_PROJECT_ID, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (foreign project positive control)",
      "  S065 only: BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_FOREIGN_PROJECT_ID, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (foreign project positive control)",
      "  S076 only: BETA_SMOKE_ORG_ID (synthetic TEST Org pin; staging target only)",
      "  S077 only: BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (staging only; operator mutations must be enabled)",
      "  S081 only: BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (staging only; synthetic TEST Org pricing policy)",
      "  S094 only: BETA_SMOKE_ORG_ID (synthetic TEST Org pin; staging target only)",
      "  S098 only: BETA_S052_ADMIN_EMAIL / _PASSWORD, BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (staging only; dispatcher fixture optional, exact gap when absent)",
      "  S097 only: BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (staging only; synthetic customer portal)",
      "  S102 only: BETA_S056_TECHNICIAN_EMAIL / _PASSWORD, BETA_SMOKE_ORG_ID,",
      "             and BETA_FOREIGN_OWNER_EMAIL / _PASSWORD / _ORG_ID (staging only; synthetic TEST Org payment schedule)",
      "",
      "See docs/testing/BETA_EVIDENCE.md for the full contract.",
    ].join("\n"),
  );
  process.exit(0);
}

const requestedViewport = flagValue("viewport");
if (requestedViewport && !VIEWPORTS.some((viewport) => viewport.name === requestedViewport)) {
  console.error(
    `--viewport must be one of ${VIEWPORTS.map((viewport) => viewport.name).join(", ")}; received "${requestedViewport}".`,
  );
  process.exit(2);
}
const viewports = requestedViewport
  ? VIEWPORTS.filter((viewport) => viewport.name === requestedViewport)
  : VIEWPORTS;

const scenario = flagValue("scenario") || process.env.BETA_SCENARIO || "canonical";
if (!["canonical", "s052", "s053", "s054", "s055", "s056", "s057", "s058", "s060", "s061", "s062", "s063", "s064", "s065", "s066", "s067", "s076", "s077", "s081", "s094", "s097", "s098", "s102", "beta_pdf"].includes(scenario)) {
  console.error(`--scenario must be canonical, s052, s053, s054, s055, s056, s057, s058, s060, s061, s062, s063, s064, s065, s066, s067, s076, s077, s081, s094, s097, s098, s102, or beta_pdf; received "${scenario}".`);
  process.exit(2);
}

const runId = process.env.BETA_RUN_ID || `local-${Date.now()}`;
const storageStatePath =
  process.env.BETA_STORAGE_STATE_PATH || path.join("/tmp", `tradeos-beta-storage-state-${runId}.json`);
const evidenceDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

// Capturing evidence creates records in the RC tenant. Consent is explicit:
// an unset value means "no", never "yes".
const allowMutations = hasFlag("allow-mutations") || process.env.BETA_ALLOW_MUTATIONS === "true";

const baseEnv = {
  ...process.env,
  BETA_RUN_ID: runId,
  BETA_STORAGE_STATE_PATH: storageStatePath,
  BETA_EVIDENCE_DIR: evidenceDir,
  BETA_ALLOW_MUTATIONS: String(allowMutations),
  BETA_SCENARIO: scenario,
  BETA_REQUIRE_SHA_CORRELATION: ["s052", "s053", "s054", "s055", "s056", "s057", "s058", "s060", "s061", "s062", "s063", "s064", "s065", "s066", "s067", "s076", "s077", "s081", "s094", "s097", "s098", "s102", "beta_pdf"].includes(scenario) ? "true" : (process.env.BETA_REQUIRE_SHA_CORRELATION ?? "false"),
  BETA_STARTED_AT: process.env.BETA_STARTED_AT ?? new Date().toISOString(),
  ...(hasFlag("headed") ? { PWDEBUG: "0", BETA_HEADED: "true" } : {}),
};

function runStep(label, script, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    console.log(`\n--- ${label} ---`);
    const child = spawn(process.execPath, [path.join(here, script)], {
      stdio: "inherit",
      env: { ...baseEnv, ...extraEnv },
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) return resolve();
      reject(new Error(`${label} failed (exit ${code}). Phase: ${label}.`));
    });
  });
}

const fsPromises = await import("node:fs/promises");

// Start from an empty evidence directory so reports and screenshots from an
// earlier run can never be counted as this one's evidence.
await fsPromises.rm(evidenceDir, { recursive: true, force: true });
await fsPromises.mkdir(evidenceDir, { recursive: true });

try {
  await runStep("resolve RC target", "resolve-rc-target.mjs");

  // resolve-rc-target.mjs is the single source of truth for the URL; re-read it
  // rather than trusting the raw input a second time.
  const fs = fsPromises;
  const outDir = evidenceDir;
  const target = JSON.parse(await fs.readFile(path.join(outDir, "rc-target.json"), "utf8"));
  baseEnv.BETA_RC_BASE_URL_RESOLVED = target.baseUrl;

  await runStep("authenticate and bootstrap storage state", "auth-setup.mjs");

  for (const viewport of viewports) {
    await runStep(`capture evidence at ${viewport.width}px`, "capture-evidence.mjs", {
      BETA_VIEWPORT: viewport.name,
    });
  }

  if (!hasFlag("skip-isolation")) {
    await runStep("tenant isolation probe", "tenant-isolation.mjs");
  }

  if (scenario === "s052") {
    await runStep("S052 admin and inactive-membership evidence", "s052-role-evidence.mjs");
  }

  if (scenario === "s054") {
    await runStep("S054 proposal and customer acceptance evidence", "s054-proposal-evidence.mjs");
  }

  if (scenario === "s056") {
    await runStep("S056 scheduling and dispatch evidence", "s056-dispatch-evidence.mjs");
  }

  if (scenario === "s057") {
    await runStep("S057 mobile field execution evidence", "s057-field-evidence.mjs");
  }

  if (scenario === "s058") {
    await runStep("S058 invoice and payment evidence", "s058-invoice-evidence.mjs");
  }

  if (scenario === "s055") {
    await runStep("S055 contract signature evidence", "s055-contract-evidence.mjs");
  }

  if (scenario === "s060") {
    await runStep("S060 Today command board evidence", "s060-today-evidence.mjs");
  }

  if (scenario === "s061") {
    await runStep("S061 Today page evidence", "s061-today-evidence.mjs");
  }

  if (scenario === "s062") {
    await runStep("S062 Universal Create evidence", "s062-universal-create-evidence.mjs");
  }

  if (scenario === "s063") {
    await runStep("S063 CRM pipeline evidence", "s063-crm-evidence.mjs");
  }

  if (scenario === "s064") {
    await runStep("S064 embedded assembly picker evidence", "s064-assembly-picker-evidence.mjs");
  }

  if (scenario === "s065") {
    await runStep("S065 project takeoff evidence", "s065-takeoff-evidence.mjs");
  }

  if (scenario === "s066") {
    await runStep("S066 mobile job action workspace evidence", "s066-field-workspace-evidence.mjs");
  }

  if (scenario === "s067") {
    await runStep("S067 scheduling and visit continuity evidence", "s067-schedule-visit-evidence.mjs");
  }

  if (scenario === "s076") {
    await runStep("S076 SLO instrumentation evidence", "s076-slo-evidence.mjs");
  }

  if (scenario === "s077") {
    await runStep("S077 retry and dead-letter operator controls evidence", "s077-operator-evidence.mjs");
  }

  if (scenario === "s081") {
    await runStep("S081 persisted organization pricing policy evidence", "s081-pricing-policy-evidence.mjs");
  }

  if (scenario === "s094") {
    await runStep("S094 critical workflow performance budgets evidence", "s094-performance-evidence.mjs");
  }

  if (scenario === "s097") {
    await runStep("S097 customer portal beta evidence", "s097-portal-evidence.mjs");
  }

  if (scenario === "s098") {
    await runStep("S098 multi-role multi-viewport contractor evidence", "s098-multi-role-evidence.mjs");
  }
  if (scenario === "s102") {
    await runStep("S102 deposit and payment-schedule terms evidence", "s102-payment-terms-evidence.mjs");
  }

  await runStep("validate artifacts and write metadata", "validate-artifacts.mjs", {
    // A targeted run validates only what it captured; the validator reports
    // PARTIAL rather than PASS in that case.
    BETA_VALIDATE_VIEWPORTS: viewports.map((viewport) => viewport.name).join(","),
  });
  console.log("\nBeta evidence run complete.");
} catch (error) {
  console.error(`\nBeta evidence run FAILED: ${error.message}`);
  // Set the exit code rather than calling process.exit(): process.exit()
  // terminates immediately and the awaited cleanup in `finally` never runs,
  // which would leave an authenticated session on disk after a failed run.
  process.exitCode = 1;
} finally {
  // Never leave a reusable session lying around after a local run.
  if (!process.env.BETA_KEEP_STORAGE_STATE) {
    await fsPromises.rm(storageStatePath, { force: true }).catch(() => {});
  }
}
