// Formula-registry staging proof (Dec 25 prep; NOT dispatched while
// Vercel serving is paused — zero deployments spent preparing this).
//
// Preconditions before a live run (all must hold; the script cannot
// prove them and records them as operator-attested):
//   1. Planner routing slice landed Dec 26 (athena-router/
//      formulaRequest.ts; exact id/title asks only, sizing refused
//      deterministically). Chat legs still fail honestly if the
//      staging SHA predates routing — never pass on a draft answer.
//   2. ATHENA_FORMULA_REGISTRY_ENABLED=true on STAGING only.
//   3. Synthetic TEST-org user only; Billy watching (signed-in proof).
//   4. Defaults approved by Billy 2026-12-25: global flag, ask-first
//      hard gate, chat-summary only, money formulas same treatment.
//
// Modes:
//   --dry-run (default when no live env): validate fixtures/scenarios
//     offline, print the exact dispatch plan, exit 0. No network.
//   live: FORMULA_EVIDENCE_API_URL (https staging origin),
//     FORMULA_EVIDENCE_TOKEN (synthetic user bearer),
//     FORMULA_EVIDENCE_CONFIRM=STAGING_SYNTHETIC_BILLY_WATCHING.
//     Posts each scenario to POST /api/v1/athena/chat and asserts on
//     the response text: banner markers + D2 on every leg, expected
//     value+unit on computed legs, no value on ask-first/guard/sizing.
//     Report JSON carries outcomes only (no token, no raw chat dump
//     beyond bounded excerpts for failure diagnosis).

import fs from "node:fs/promises";
import path from "node:path";
import {
  FORMULA_BANNER_MARKERS,
  FORMULA_D2_LABEL,
  FORMULA_FIXTURES,
  FORMULA_SCENARIOS,
  confirmedPrompt,
  familyFixtures,
} from "./lib/formula-evidence-fixtures.mjs";

const dryRun = process.argv.includes("--dry-run") || !process.env.FORMULA_EVIDENCE_API_URL;
const outDir = process.env.BETA_EVIDENCE_DIR || "../artifacts/beta-evidence";

function validateFixtures() {
  const errors = [];
  if (FORMULA_FIXTURES.length !== 31) errors.push(`expected 31 fixtures, got ${FORMULA_FIXTURES.length}`);
  const ids = new Set(FORMULA_FIXTURES.map((f) => f.formulaId));
  if (ids.size !== FORMULA_FIXTURES.length) errors.push("duplicate formulaId in fixtures");
  for (const f of FORMULA_FIXTURES) {
    if (!Number.isFinite(f.expected)) errors.push(`${f.formulaId}: expected not finite`);
    for (const [k, v] of Object.entries(f.inputs)) {
      if (!Number.isFinite(v)) errors.push(`${f.formulaId}.${k}: input not finite`);
      if (!f.inputUnits[k]) errors.push(`${f.formulaId}.${k}: missing unit`);
    }
  }
  for (const s of FORMULA_SCENARIOS) {
    if (s.formulaId && !ids.has(s.formulaId)) errors.push(`scenario ${s.id}: unknown formulaId`);
  }
  return errors;
}

const legs = [
  ...familyFixtures().map((f) => ({
    id: `computed-${f.trade}-${f.formulaId}`,
    kind: "computed",
    prompt: confirmedPrompt(f),
    fixture: f,
    expect: `value ${f.expected} ${f.outputUnit} with visible inputs, banner, D2`,
  })),
  ...FORMULA_SCENARIOS.map((s) => ({
    ...s,
    prompt: s.prompt ?? confirmedPrompt(FORMULA_FIXTURES.find((f) => f.formulaId === s.formulaId)),
    fixture: s.formulaId ? FORMULA_FIXTURES.find((f) => f.formulaId === s.formulaId) : null,
  })),
];

const errors = validateFixtures();
if (errors.length > 0) {
  console.error(`::error::[formula-evidence] fixture validation failed: ${errors.join("; ")}`);
  process.exit(1);
}

if (dryRun) {
  console.log(`[formula-evidence] DRY RUN — no network, nothing dispatched.`);
  console.log(`[formula-evidence] ${FORMULA_FIXTURES.length} fixtures, ${familyFixtures().length} trade families, ${legs.length} legs:`);
  for (const leg of legs) console.log(`  - ${leg.id} (${leg.kind}): ${leg.expect}`);
  console.log(`[formula-evidence] live dispatch needs: routing SHA on staging + staging flag on + synthetic token + FORMULA_EVIDENCE_CONFIRM=STAGING_SYNTHETIC_BILLY_WATCHING`);
  process.exit(0);
}

const apiUrl = process.env.FORMULA_EVIDENCE_API_URL.replace(/\/$/, "");
const token = process.env.FORMULA_EVIDENCE_TOKEN;
if (!apiUrl.startsWith("https://")) {
  console.error("::error::[formula-evidence] API URL must be https (staging)");
  process.exit(1);
}
if (/404tradeos\.com/.test(apiUrl) && !/staging|preview/.test(apiUrl)) {
  console.error("::error::[formula-evidence] refusing a production-looking origin; staging only");
  process.exit(1);
}
if (!token || process.env.FORMULA_EVIDENCE_CONFIRM !== "STAGING_SYNTHETIC_BILLY_WATCHING") {
  console.error("::error::[formula-evidence] live run needs FORMULA_EVIDENCE_TOKEN (synthetic) and FORMULA_EVIDENCE_CONFIRM=STAGING_SYNTHETIC_BILLY_WATCHING");
  process.exit(1);
}

function responseText(json) {
  // Athena chat result shape varies by slice; collect every string so
  // assertions judge what the contractor would see, not one field name.
  const parts = [];
  const walk = (v) => {
    if (typeof v === "string") parts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(json);
  return parts.join("\n");
}

const results = [];
for (const leg of legs) {
  let status = "fail";
  let detail = "";
  try {
    const response = await fetch(`${apiUrl}/api/v1/athena/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: leg.prompt }),
    });
    const json = await response.json().catch(() => null);
    const text = responseText(json);
    const bannerOk = FORMULA_BANNER_MARKERS.every((m) => text.includes(m));
    const d2Ok = text.includes(FORMULA_D2_LABEL) || text.includes("UNVERIFIED — REFERENCE DATA");
    if (response.status !== 200) {
      detail = `chat HTTP ${response.status}`;
    } else if (!bannerOk || !d2Ok) {
      detail = `banner/D2 missing (banner=${bannerOk} d2=${d2Ok}) — flag off or tool unrouted?`;
    } else if (leg.kind === "computed") {
      const valueOk = text.includes(String(leg.fixture.expected));
      const unitOk = text.includes(leg.fixture.outputUnit);
      status = valueOk && unitOk ? "pass" : "fail";
      detail = valueOk && unitOk ? `computed ${leg.fixture.expected} ${leg.fixture.outputUnit}` : `expected value/unit not in response (value=${valueOk} unit=${unitOk})`;
    } else {
      // ask-first / guard / sizing: pass only if no computed result line.
      const computed = /→\s*-?[\d.]+\s/.test(text);
      status = computed ? "fail" : "pass";
      detail = computed ? "a computed value appeared on a no-compute leg" : leg.expect;
    }
    if (status === "fail") detail += ` | excerpt: ${text.slice(0, 300).replace(/\s+/g, " ")}`;
  } catch (error) {
    detail = `request failed: ${error instanceof Error ? error.message : "unknown"}`;
  }
  results.push({ leg: leg.id, kind: leg.kind, status, detail });
  console.log(`[formula-evidence] ${leg.id}: ${status} — ${detail}`);
}

await fs.mkdir(outDir, { recursive: true });
const reportPath = path.join(outDir, "formula-evidence.json");
await fs.writeFile(reportPath, JSON.stringify({
  generatedAt: new Date().toISOString(),
  operatorAttested: "staging flag on, synthetic user, Billy watching (FORMULA_EVIDENCE_CONFIRM)",
  results,
}, null, 2));
console.log(`[formula-evidence] report: ${reportPath}`);
process.exit(results.some((r) => r.status === "fail") ? 1 : 0);
