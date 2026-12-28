#!/usr/bin/env node
// Verification-scope detection for .github/workflows/verify-repository.yml.
//
// Fail-closed by construction (2026-12-27 audit): the previous inline bash
// classified only app/ + packages/knowledge-engine/ as "app" and web/ +
// component tests as "web", so a PR touching only scripts/, forge-*/,
// tests/, or any other unlisted path ran NEITHER suite and both aggregate
// required checks passed vacuously. Here every changed path must classify
// explicitly; anything unrecognized runs BOTH suites. Only documentation
// (docs/, *.md) is a recognized no-suite surface, because docs have their
// own required workflow (docs-consistency.yml).
//
// Usage: node scripts/ci-scope.mjs <base-ref>
// Prints app/web/scripts=true|false (also appended to $GITHUB_OUTPUT
// when set). A missing/unresolvable base or a failed diff prints both true
// and exits 0 — running everything is the safe failure, never a vacuous
// pass and never a spurious red for an infrastructure hiccup.

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const APP_PREFIXES = ["app/", "packages/", "supabase/"];
const WEB_PREFIXES = ["web/", "tests/components/"];
// Root governance/evidence scripts and the forge packages are covered by
// the root pr:test suite, which verify-repository runs as its own job.
const SCRIPTS_PREFIXES = ["scripts/", "forge-agent/", "forge-worker/", "tests/playwright/"];
const BOTH_FILES = new Set([
  "package.json",
  "package-lock.json",
  "playwright.config.ts",
  "playwright.components.config.ts",
  "playwright.mcp.config.ts",
  ".nvmrc",
  ".github/workflows/verify-repository.yml",
  "scripts/ci-scope.mjs",
]);

function isDocsOnly(path) {
  return path.startsWith("docs/") || path.endsWith(".md");
}

/**
 * Classify changed paths into verification scopes.
 * Returns { app, web, scripts, unclassified } — unclassified force all.
 */
export function classifyChangedPaths(paths) {
  if (paths.filter(Boolean).length === 0) {
    // An empty diff on a PR is an anomaly, not a pass.
    return { app: true, web: true, scripts: true, unclassified: ["<empty diff>"] };
  }
  let app = false;
  let web = false;
  let scripts = false;
  const unclassified = [];
  for (const path of paths) {
    if (!path) continue;
    if (BOTH_FILES.has(path)) {
      app = true;
      web = true;
      scripts = true;
    } else if (APP_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      app = true;
    } else if (WEB_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      web = true;
    } else if (SCRIPTS_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      scripts = true;
    } else if (isDocsOnly(path)) {
      // Recognized: docs-consistency.yml owns this surface.
    } else {
      unclassified.push(path);
      app = true;
      web = true;
      scripts = true;
    }
  }
  return { app, web, scripts, unclassified };
}

function main() {
  const baseRef = process.argv[2];
  let result;
  if (!baseRef) {
    result = { app: true, web: true, scripts: true, unclassified: ["<no base ref>"] };
  } else {
    try {
      const out = execFileSync(
        "git",
        ["diff", "--name-only", `origin/${baseRef}...HEAD`],
        { encoding: "utf8" },
      );
      result = classifyChangedPaths(out.split("\n").filter(Boolean));
    } catch {
      // Unresolvable base / shallow history / git failure: run everything.
      result = { app: true, web: true, scripts: true, unclassified: ["<diff failed>"] };
    }
  }
  if (result.unclassified.length > 0) {
    console.log(
      `Unclassified paths (running both suites): ${result.unclassified.join(", ")}`,
    );
  }
  const lines = `app=${result.app}\nweb=${result.web}\nscripts=${result.scripts}\n`;
  process.stdout.write(lines);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, lines);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
