// S095 accessibility certification — static guard slice.
//
// Automated checks are one leg of S095 acceptance (manual keyboard /
// screen-reader evidence at 1440/768/390 is the other, serving-gated).
// This guard pins the baseline that already holds on main so it cannot
// silently regress while that evidence is owed:
//   - every <img> carries an alt attribute (empty alt = decorative, ok)
//   - no <div>/<span> click handler without a role (keyboard users get
//     nothing from a bare onClick); modal backdrops that close on click
//     but are fully keyboard-operable (Escape + dialog semantics) opt
//     out explicitly with data-a11y-backdrop
//   - every <a> carries an href (no href-less anchors as buttons)
//   - the root layout declares <html lang=...>
//
// CLI: node scripts/a11y-static-check.mjs [rootDir]  (default web/src)
// Exit 1 with one line per violation; exit 0 when clean.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const TAG_RE = /<(img|div|span|a)\b[^>]*>/gs;

export function scanSource(source, path = "<source>") {
  const violations = [];
  for (const match of source.matchAll(TAG_RE)) {
    const [tag, name] = match;
    const line = source.slice(0, match.index).split("\n").length;
    const at = `${path}:${line}`;
    if (name === "img" && !/\balt\s*=/.test(tag)) {
      violations.push(`${at} <img> without alt attribute`);
    }
    if (
      (name === "div" || name === "span") &&
      /\bonClick\s*=/.test(tag) &&
      !/\brole\s*=/.test(tag) &&
      !/\bdata-a11y-backdrop\b/.test(tag)
    ) {
      violations.push(
        `${at} <${name} onClick> without role (use a button, or data-a11y-backdrop for keyboard-operable modal backdrops)`,
      );
    }
    if (name === "a" && !/\bhref\s*=/.test(tag)) {
      violations.push(`${at} <a> without href (use a button for actions)`);
    }
  }
  return violations;
}

export function scanLayout(source, path = "web/src/app/layout.tsx") {
  return /<html\b[^>]*\blang\s*=/.test(source)
    ? []
    : [`${path} root <html> without lang attribute`];
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else if (full.endsWith(".tsx") && !full.includes(".test.")) files.push(full);
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? "web/src";
  const violations = [];
  for (const file of walk(root)) {
    violations.push(...scanSource(readFileSync(file, "utf8"), file));
  }
  try {
    violations.push(
      ...scanLayout(readFileSync(join(root, "app/layout.tsx"), "utf8")),
    );
  } catch {
    violations.push(`${join(root, "app/layout.tsx")} missing (cannot verify html lang)`);
  }
  if (violations.length > 0) {
    console.error(`a11y static check: ${violations.length} violation(s)`);
    for (const violation of violations) console.error(`  ${violation}`);
    process.exit(1);
  }
  console.log("a11y static check: clean");
}
