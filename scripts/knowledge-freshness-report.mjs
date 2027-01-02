#!/usr/bin/env node
// Knowledge corpus freshness report (dark, offline, read-only).
// Reads committed knowledge-manifests/*/*.json.gz + digests.json pins,
// prints a summary, optionally writes JSON (--out <path>). Exit 1 only
// on pin/count problems; stale documents are reported, not fatal —
// stale citations are labelled in product, and recheck is reviewer
// work, not a CI failure. No DB, no network, no publish, ever.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { summarizeCorpus } from "./knowledge-freshness-lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestsRoot = path.join(root, "knowledge-manifests");
const outIndex = process.argv.indexOf("--out");
const outPath = outIndex >= 0 ? process.argv[outIndex + 1] : null;
const nowArg = process.argv.find((a) => a.startsWith("--now="));
const now = nowArg ? new Date(nowArg.slice("--now=".length)) : new Date();

// Approval eligibility comes from the batch registry: registered
// batches may replace the headline clock; excluded (staging-only,
// approval outstanding) or unregistered batches are pending and
// reported separately, never headline winners.
const registry = JSON.parse(
  fs.readFileSync(path.join(manifestsRoot, "batch-registry.json"), "utf8"),
);
const registeredBatches = new Set((registry.batches ?? []).map((b) => b.dir));

const entries = [];
for (const batch of fs.readdirSync(manifestsRoot).sort()) {
  const dir = path.join(manifestsRoot, batch);
  if (!fs.statSync(dir).isDirectory()) continue;
  const pins = new Map();
  const digestsPath = path.join(dir, "digests.json");
  if (fs.existsSync(digestsPath)) {
    for (const pin of JSON.parse(fs.readFileSync(digestsPath, "utf8"))) pins.set(pin.file, pin);
  }
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json.gz")).sort()) {
    const manifest = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, file))).toString("utf8"));
    entries.push({
      batch,
      file,
      manifest,
      pin: pins.get(file.replace(/\.gz$/, "")) ?? null,
      eligible: registeredBatches.has(batch),
    });
  }
}

const report = summarizeCorpus(entries, now);
console.log(
  `[knowledge-freshness] ${report.totals.manifests} manifests, ${report.totals.documents} documents, ${report.totals.passages} passages`,
);
for (const b of report.batches) {
  console.log(`  ${b.batch}: ${b.manifests} manifests, ${b.documents} docs, ${b.passages} passages (${b.collections.join(", ")})`);
}
if (report.totals.duplicateRevisionsCollapsed > 0) {
  const collapsed = Object.entries(report.duplicateRevisionsByBatch)
    .map(([batch, count]) => `${batch}=${count}`)
    .join(", ");
  console.log(
    `[knowledge-freshness] headline counts/clocks use the latest-checked revision per document/scope: ${report.totals.duplicateRevisionsCollapsed} earlier committed revision(s) collapsed (${collapsed}) of ${report.totals.committedDocuments} committed documents; per-batch counts above are raw. Committed is not published — a re-check freshens an environment only once it publishes there.`,
  );
}
if (report.pendingApproval.documents > 0) {
  const pending = Object.entries(report.pendingApproval.byBatch)
    .map(([batch, count]) => `${batch}=${count}`)
    .join(", ");
  console.log(
    `[knowledge-freshness] pending approval (excluded/unregistered, not in headline counts/clocks): ${report.pendingApproval.documents} documents, ${report.pendingApproval.passages} passages (${pending})`,
  );
}
console.log(
  `[knowledge-freshness] clock: fresh=${report.byState.fresh} due-soon=${report.byState["due-soon"]} stale=${report.byState.stale} undated=${report.byState.undated} earliest-deadline=${report.earliestRecheckDeadline ?? "none"}`,
);
console.log(
  `[knowledge-freshness] runtime labels: current=${report.byRuntimeState.current} stale=${report.byRuntimeState.stale} unverified=${report.byRuntimeState.unverified} clock/runtime divergences=${report.clockRuntimeDivergenceTotal}`,
);
for (const problem of report.problems) console.error(`::error::[knowledge-freshness] ${problem}`);
if (outPath) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`[knowledge-freshness] wrote ${outPath}`);
}
process.exit(report.problems.length > 0 ? 1 : 0);
