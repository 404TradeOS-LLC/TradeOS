#!/usr/bin/env node
// Demo-data cleanup — DRY-RUN ONLY. Default is a no-op report.
//
// Usage:
//   node scripts/demo-data-cleanup.mjs --input snapshot.json [--log plan.log]
//
// snapshot.json: { "customers": [{id,name,email,phone}],
//                  "projects":  [{id,customerId,name,status,childCounts}] }
// exported read-only from the hello@ org after serving is restored.
//
// There is deliberately NO --apply path in this script. Actually deleting
// requires a separate, reviewed execution step (see
// docs/DEMO_DATA_PLAN_2026-12-25.md checklist) once Billy's keep/delete
// decision is recorded and the signed-in re-audit confirms the inventory.
// Passing --apply exits with an error and changes nothing.

import { readFileSync, writeFileSync } from "node:fs";
import { buildPlan, EXPECTED } from "./demo-data-cleanup-lib.mjs";

const args = process.argv.slice(2);
if (args.includes("--apply")) {
  console.error(
    "REFUSED: --apply is not implemented. This tool is dry-run only; " +
      "deletion is a separate reviewed step per docs/DEMO_DATA_PLAN_2026-12-25.md.",
  );
  process.exit(2);
}
const inputIdx = args.indexOf("--input");
if (inputIdx === -1 || !args[inputIdx + 1]) {
  console.error("Usage: node scripts/demo-data-cleanup.mjs --input snapshot.json [--log plan.log]");
  process.exit(2);
}

const snapshot = JSON.parse(readFileSync(args[inputIdx + 1], "utf8"));
const plan = buildPlan(snapshot);

const lines = [
  `Demo-data cleanup plan (DRY RUN — nothing deleted) ${new Date().toISOString()}`,
  `Eligible: ${plan.eligible.customers.length}/${EXPECTED.customers} customers, ` +
    `${plan.eligible.projects.length}/${EXPECTED.projects} projects`,
  `Kept (real, never eligible): ${plan.kept.customers.length} customers, ${plan.kept.projects.length} projects`,
  ...plan.logLines,
];
if (!plan.ok) {
  lines.push("PLAN REFUSED — resolve blockers first:");
  for (const blocker of plan.blockers) lines.push(`  BLOCKER: ${blocker}`);
}
const report = lines.join("\n");
console.log(report);

const logIdx = args.indexOf("--log");
if (logIdx !== -1 && args[logIdx + 1]) {
  writeFileSync(args[logIdx + 1], report + "\n");
  console.log(`Log written to ${args[logIdx + 1]}`);
}
process.exit(plan.ok ? 0 : 1);
