// Athena enablement staging-proof dispatch (Lane 6, Dec 26 2026).
//
// Restore day = one dispatch: prints the Q1/Q2/Q3/Q4/formula legs
// with preconditions, steps, pass bars, and Billy's exact part, in
// enablement order. Dry-run by construction — this script dispatches
// nothing, flips no flag, and calls no network; the formula leg's
// live runner is formula-evidence.mjs, Q3/Q4 isolation legs are the
// named integration suites, Q1/Q2 are signed-in operator legs with
// Billy watching. A leg is done only when its pass bar is evidenced
// at the exact staging SHA; operator attestation is recorded by the
// operator, never inferred here.
//
// Usage: node scripts/beta-evidence/athena-enablement-evidence.mjs [--json]
import { ENABLEMENT_LEGS, validateLegs } from "./lib/athena-enablement-legs.mjs";

const errors = validateLegs();
if (errors.length > 0) {
  console.error(`::error::[athena-enablement] leg manifest invalid: ${errors.join("; ")}`);
  process.exit(1);
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ legs: ENABLEMENT_LEGS }, null, 2));
  process.exit(0);
}

console.log("[athena-enablement] DRY RUN — no network, no flags flipped, nothing dispatched.");
console.log("[athena-enablement] Order: Q1 citation -> Q2 extraction -> formula -> Q4 actuals -> Q3 research (per-org opt-in last).");
for (const leg of ENABLEMENT_LEGS) {
  console.log(`\n== ${leg.id} (${leg.mode}) — ${leg.title}`);
  console.log("  Preconditions:");
  for (const item of leg.preconditions) console.log(`    - ${item}`);
  console.log("  Steps:");
  leg.steps.forEach((step, i) => console.log(`    ${i + 1}. ${step}`));
  console.log(`  Pass bar: ${leg.passBar}`);
  console.log(`  Billy: ${leg.billy}`);
}
console.log("\n[athena-enablement] Production flips remain Billy's word per queue item, after staging proof at the exact SHA.");
