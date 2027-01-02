#!/usr/bin/env node
// Prisma drift guard: TradeOS is on Prisma 7 (see .github/dependabot.yml —
// Prisma 8 is a migration project, #1719, not a bump). Every operational
// Prisma CLI invocation must be pinned so it can never silently fetch a
// newer major:
//   - CI/scripts (local deps installed): `npx --no-install prisma ...`
//   - Docs examples (no install context): `npx prisma@7 ...`
// Historical records (docs/archive, docs/architecture evidence) and generic
// templates under packages/ are out of scope — they describe the past or
// other projects, not how TradeOS runs Prisma today.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const PINNED_MAJOR = 7;

const SCAN_ROOTS = [".github", "app/scripts", "scripts", "docs", "app/.claude"];
const EXCLUDED_PREFIXES = ["docs/archive/", "docs/architecture/"];
const TEXT_EXT = /\.(ya?ml|md|sh|mjs|cjs|js|ts|json)$/;

// An invocation is unpinned when a package runner calls bare `prisma`
// (no @<major> pin, no --no-install local-only flag).
const UNPINNED = /\b(?:npx|npm exec|pnpm dlx|yarn dlx|bunx)\s+(?:--yes\s+|-y\s+)?prisma(?=[\s"'`]|$)/;
const WRONG_MAJOR = /\bprisma@\^?(\d+)(?:\.\d+){0,2}\b/g;

export function findViolations(relPath, content) {
  const violations = [];
  content.split("\n").forEach((line, i) => {
    if (UNPINNED.test(line)) {
      violations.push(`${relPath}:${i + 1}: unpinned Prisma invocation: ${line.trim().slice(0, 120)}`);
    }
    for (const match of line.matchAll(WRONG_MAJOR)) {
      if (Number(match[1]) !== PINNED_MAJOR) {
        violations.push(`${relPath}:${i + 1}: Prisma pinned to major ${match[1]}, expected ${PINNED_MAJOR}`);
      }
    }
  });
  return violations;
}

export function checkPackagePins(appPackageJson) {
  const violations = [];
  const deps = { ...appPackageJson.dependencies, ...appPackageJson.devDependencies };
  for (const name of ["prisma", "@prisma/client", "@prisma/adapter-pg"]) {
    const range = deps[name];
    if (!range) {
      violations.push(`app/package.json: ${name} missing`);
    } else if (!new RegExp(`^\\^?${PINNED_MAJOR}\\.`).test(range)) {
      violations.push(`app/package.json: ${name} is "${range}", expected ^${PINNED_MAJOR}.x`);
    }
  }
  return violations;
}

function walk(dir, root, out) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".git") continue;
    const full = join(dir, entry);
    const rel = relative(root, full);
    if (EXCLUDED_PREFIXES.some((p) => rel.startsWith(p))) continue;
    if (statSync(full).isDirectory()) walk(full, root, out);
    else if (TEXT_EXT.test(entry) && !rel.endsWith("prisma-pin-check.mjs") && !rel.endsWith("prisma-pin-check.test.mjs")) out.push(full);
  }
  return out;
}

export function runCheck(root) {
  const violations = checkPackagePins(JSON.parse(readFileSync(join(root, "app/package.json"), "utf8")));
  for (const scanRoot of SCAN_ROOTS) {
    let files;
    try {
      files = walk(join(root, scanRoot), root, []);
    } catch {
      continue;
    }
    for (const file of files) {
      violations.push(...findViolations(relative(root, file), readFileSync(file, "utf8")));
    }
  }
  return violations;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? process.cwd();
  const violations = runCheck(root);
  if (violations.length) {
    console.error(`Prisma pin guard FAILED (${violations.length}):`);
    for (const v of violations) console.error(`  ${v}`);
    console.error("Pin CI/scripts with `npx --no-install prisma` and docs with `npx prisma@7`.");
    process.exit(1);
  }
  console.log(`Prisma pin guard passed: all invocations pinned to major ${PINNED_MAJOR}.`);
}
