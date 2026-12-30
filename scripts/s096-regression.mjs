// S096 — scheduled full-regression evidence contract.
//
// Pure helpers + tiny CLI used by .github/workflows/nightly-full-regression.yml:
//   node scripts/s096-regression.mjs --redact <in.log> <out.log>
//   node scripts/s096-regression.mjs --manifest <job> <conclusion> <out.json>
//   node scripts/s096-regression.mjs --check-workflow <workflow.yml>
//   node scripts/s096-regression.mjs --check-manifest <manifest.json> <sha> <runId> <attempt>
//
// Acceptance (docs/SPRINT_BACKLOG.md S096): critical repository,
// integration, RLS, migration, and browser evidence on a governed
// cadence and a release-candidate trigger; failures retain useful
// redacted diagnostics; stale artifacts cannot pass; flaky ownership
// is explicit; no production mutation occurs. This module is the
// mechanical half of that contract — the workflow is the other half,
// and validateWorkflow() below pins the two together so a future edit
// cannot silently drop a job, a timeout, redaction, or the RC guard.

import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const REQUIRED_JOBS = Object.freeze([
  "identity",
  "app-unit",
  "app-integration",
  "migration",
  "browser",
  "web",
]);

// Explicit flaky ownership: a failure that passes on rerun is owned by
// the lane that last touched the failing suite, recorded in a tracked
// issue with the run link. Rerun-until-green without recording the
// flake is not a pass. The owner string travels in every manifest so
// the artifact itself names who owns a flake in that job.
export const FLAKY_OWNERS = Object.freeze({
  identity: "PR queue (workflow identity guard)",
  "app-unit": "lane that last touched the failing app suite; tracked issue with run link required",
  "app-integration": "lane that last touched the failing integration/RLS suite; tracked issue with run link required",
  migration: "lane that last touched the failing migration/contract check; tracked issue with run link required",
  browser: "lane that last touched the failing browser/a11y check; tracked issue with run link required",
  web: "lane that last touched the failing web suite; tracked issue with run link required",
});

export const TRIGGERS = Object.freeze(["nightly", "release-candidate"]);
export const CONCLUSIONS = Object.freeze(["success", "failure", "cancelled"]);

const SHA = /^[0-9a-f]{40}$/i;

/**
 * Redact credential-shaped material from a diagnostic log while
 * keeping the failure readable. Test output should never contain a
 * real secret (the nightly workflow references no secrets at all),
 * but a stack trace can echo a connection string or token from a
 * fixture, and retained artifacts must not become a credential store.
 */
export function redactLog(text) {
  return String(text)
    // URL credentials: scheme://user:pass@host -> scheme://[redacted]@host
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s:]+:[^/@\s]+@/gi, "$1[redacted]@")
    // Authorization headers / bearer tokens
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted]")
    // key=value / key: value credential assignments
    .replace(
      /\b(password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi,
      "$1$2[redacted]",
    )
    // Well-known token shapes
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[redacted-github-token]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[redacted-github-token]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[redacted-api-key]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, "[redacted-jwt]")
    // Email addresses (operator/customer PII has no place in artifacts)
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted-email]");
}

export function buildManifest({ job, conclusion, sha, runId, runAttempt, trigger, startedAt }) {
  return {
    sprint: "S096",
    job,
    conclusion,
    sha: typeof sha === "string" ? sha.toLowerCase() : sha,
    runId: String(runId ?? ""),
    runAttempt: String(runAttempt ?? ""),
    trigger,
    startedAt,
    flakyOwner: FLAKY_OWNERS[job] ?? null,
    productionMutation: false,
  };
}

/**
 * Problems with a run manifest. When `expected` carries the current
 * run's sha/runId/runAttempt, any mismatch is a stale artifact and
 * must fail — a retained log from an earlier run can never stand in
 * for this one.
 */
export function assessManifest(manifest, expected = {}) {
  const problems = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["manifest is not an object"];
  }
  if (manifest.sprint !== "S096") problems.push(`sprint "${manifest.sprint}" != S096`);
  if (!REQUIRED_JOBS.includes(manifest.job)) problems.push(`job "${manifest.job}" is not a required S096 job`);
  if (!CONCLUSIONS.includes(manifest.conclusion)) problems.push(`conclusion "${manifest.conclusion}" unknown`);
  if (!SHA.test(manifest.sha ?? "")) problems.push("sha is not a full 40-hex commit SHA");
  if (!/^\d+$/.test(manifest.runId ?? "")) problems.push("runId is not numeric");
  if (!/^\d+$/.test(manifest.runAttempt ?? "")) problems.push("runAttempt is not numeric");
  if (!TRIGGERS.includes(manifest.trigger)) problems.push(`trigger "${manifest.trigger}" unknown`);
  if (!manifest.startedAt || !Number.isFinite(Date.parse(manifest.startedAt))) {
    problems.push("startedAt is not a parseable timestamp");
  }
  if (!manifest.flakyOwner) problems.push("flakyOwner missing — flaky ownership must be explicit");
  if (manifest.productionMutation !== false) problems.push("productionMutation must be exactly false");
  if (expected.sha && manifest.sha !== String(expected.sha).toLowerCase()) {
    problems.push(`stale artifact: sha ${manifest.sha} != expected ${String(expected.sha).toLowerCase()}`);
  }
  if (expected.runId && manifest.runId !== String(expected.runId)) {
    problems.push(`stale artifact: runId ${manifest.runId} != expected ${expected.runId}`);
  }
  if (expected.runAttempt && manifest.runAttempt !== String(expected.runAttempt)) {
    problems.push(`stale artifact: runAttempt ${manifest.runAttempt} != expected ${expected.runAttempt}`);
  }
  return problems;
}

/** Problems with the nightly workflow text against the S096 contract. */
export function validateWorkflow(text) {
  const problems = [];
  const need = (pattern, label) => {
    if (!pattern.test(text)) problems.push(`workflow missing ${label}`);
  };
  need(/schedule:\s*\n\s*- cron:/, "governed schedule (cron)");
  need(/workflow_dispatch:/, "manual / release-candidate trigger");
  need(/trigger_reason:/, "trigger_reason input");
  need(/release-candidate/, "release-candidate trigger value");
  need(/expected_sha:/, "expected_sha RC identity input");
  need(/^permissions:\n  contents: read$/m, "read-only permissions");
  if (/secrets\./.test(text)) problems.push("workflow must reference no secrets");
  if (/environment:\s*production/.test(text)) problems.push("workflow must not target the production environment");
  for (const job of REQUIRED_JOBS) {
    need(new RegExp(`^  ${job}:$`, "m"), `job ${job}`);
  }
  const timeouts = [...text.matchAll(/timeout-minutes: (\d+)/g)];
  if (timeouts.length !== REQUIRED_JOBS.length) {
    problems.push(`expected ${REQUIRED_JOBS.length} bounded jobs, found ${timeouts.length} timeouts`);
  }
  for (const job of REQUIRED_JOBS.filter((name) => name !== "identity")) {
    need(
      new RegExp(`name: nightly-${job}-\\$\\{\\{ github\\.run_id \\}\\}-\\$\\{\\{ github\\.run_attempt \\}\\}`),
      `run-scoped artifact for ${job}`,
    );
    need(new RegExp(`s096-regression\\.mjs --manifest ${job} `), `manifest step for ${job}`);
  }
  const redactions = [...text.matchAll(/s096-regression\.mjs --redact /g)].length;
  if (redactions !== REQUIRED_JOBS.length - 1) {
    problems.push(`expected ${REQUIRED_JOBS.length - 1} redaction steps, found ${redactions}`);
  }
  const retentions = [...text.matchAll(/retention-days: 14/g)].length;
  if (retentions !== REQUIRED_JOBS.length - 1) {
    problems.push(`expected ${REQUIRED_JOBS.length - 1} 14-day retentions, found ${retentions}`);
  }
  // Raw logs must never be the uploaded artifact: only .redacted.log
  // and the manifest may appear in an upload path.
  for (const match of text.matchAll(/^\s+(nightly-logs\/\S+)$/gm)) {
    if (!/\.redacted\.log$|\.manifest\.json$/.test(match[1])) {
      problems.push(`upload path is not redacted/manifest: ${match[1].trim()}`);
    }
  }
  return problems;
}

function main(argv) {
  const [mode, ...rest] = argv;
  if (mode === "--redact") {
    const [input, output] = rest;
    let raw = "";
    try {
      raw = readFileSync(input, "utf8");
    } catch {
      raw = "(no log captured for this job)\n";
    }
    writeFileSync(output, redactLog(raw));
    return 0;
  }
  if (mode === "--manifest") {
    const [job, conclusion, output] = rest;
    const manifest = buildManifest({
      job,
      conclusion: CONCLUSIONS.includes(conclusion) ? conclusion : "failure",
      sha: process.env.GITHUB_SHA ?? "",
      runId: process.env.GITHUB_RUN_ID ?? "",
      runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? "",
      trigger: TRIGGERS.includes(process.env.S096_TRIGGER) ? process.env.S096_TRIGGER : "nightly",
      startedAt: new Date().toISOString(),
    });
    const problems = assessManifest(manifest, {
      sha: process.env.GITHUB_SHA,
      runId: process.env.GITHUB_RUN_ID,
      runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    });
    writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`);
    if (problems.length > 0) {
      console.error(`S096 manifest problems: ${problems.join("; ")}`);
      return 1;
    }
    return 0;
  }
  if (mode === "--check-workflow") {
    const problems = validateWorkflow(readFileSync(rest[0], "utf8"));
    if (problems.length > 0) {
      console.error(problems.join("\n"));
      return 1;
    }
    console.log("S096 workflow contract OK");
    return 0;
  }
  if (mode === "--check-manifest") {
    const [file, sha, runId, runAttempt] = rest;
    const problems = assessManifest(JSON.parse(readFileSync(file, "utf8")), { sha, runId, runAttempt });
    if (problems.length > 0) {
      console.error(problems.join("\n"));
      return 1;
    }
    console.log("S096 manifest OK (not stale)");
    return 0;
  }
  console.error("usage: s096-regression.mjs --redact|--manifest|--check-workflow|--check-manifest ...");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
