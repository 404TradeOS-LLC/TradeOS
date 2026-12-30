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
//   - no placeholder-only form control: an input/Input/textarea/Textarea
//     with a placeholder needs an accessible name source — aria-label,
//     aria-labelledby, an id (for a label htmlFor), or a wrapping
//     <label>/<Field> (Field renders a <label>). Placeholder text alone
//     disappears on entry and is not a reliable accessible name.
//   - no icon-only button/Button: inner content that is only an icon
//     component (optionally a pending/icon conditional) needs an
//     aria-label or aria-labelledby (or sr-only text).
//   - error text announces itself: a <p> whose quoted className carries
//     text-destructive needs role="alert" (or another role), unless it
//     carries an id — field-level errors are then the aria-describedby /
//     aria-errormessage target of their control. Conditional cn(...)
//     classNames are not matched: text-destructive there can be a
//     non-error emphasis (e.g. an overdue amount), not an error message.
//
// CLI: node scripts/a11y-static-check.mjs [rootDir]  (default web/src)
// Exit 1 with one line per violation; exit 0 when clean.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const TAG_RE = /<(img|div|span|a)\b[^>]*>/gs;
const CONTROL_RE = /<(input|Input|textarea|Textarea)\b/g;
const BUTTON_RE = /<(button|Button)\b/g;
const ERROR_P_RE = /<p\b[^>]*>/gs;

// Brace/quote-aware opening-tag extraction: attribute values contain
// arrow functions (onChange={(e) => ...}), so a [^>]* scan truncates
// the tag at the first "=>". Returns the tag text and its end index.
function openingTag(source, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
    } else if (char === ">" && depth === 0) {
      return { tag: source.slice(start, i + 1), end: i };
    }
  }
  return { tag: source.slice(start), end: source.length };
}

function lineOf(source, index) {
  return source.slice(0, index).split("\n").length;
}

// True when the control sits inside an unclosed <label> or <Field>
// (the catalog Field wrappers render a <label> around their children).
function wrappedInLabel(source, index) {
  const before = source.slice(0, index);
  const lastOpen = Math.max(before.lastIndexOf("<label"), before.lastIndexOf("<Field"));
  const lastClose = Math.max(before.lastIndexOf("</label>"), before.lastIndexOf("</Field>"));
  return lastOpen > lastClose;
}

const ICON_ONLY_RE =
  /^(?:\{[^{}]*\?\s*)?<[A-Z][\w.]*\b[^>]*\/>(?:\s*:\s*<[A-Z][\w.]*\b[^>]*\/>\s*\})?$/s;

export function scanSource(source, path = "<source>") {
  const violations = [];
  for (const match of source.matchAll(TAG_RE)) {
    const [tag, name] = match;
    const at = `${path}:${lineOf(source, match.index)}`;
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

  for (const match of source.matchAll(CONTROL_RE)) {
    const { tag } = openingTag(source, match.index);
    if (!/\bplaceholder\s*=/.test(tag)) continue;
    if (/\baria-label\s*=/.test(tag) || /\baria-labelledby\s*=/.test(tag)) continue;
    if (/\bid\s*=/.test(tag)) continue;
    if (wrappedInLabel(source, match.index)) continue;
    violations.push(
      `${path}:${lineOf(source, match.index)} <${match[1]} placeholder> without accessible name (add aria-label, an id with a label, or wrap in a label)`,
    );
  }

  for (const match of source.matchAll(BUTTON_RE)) {
    const { tag, end } = openingTag(source, match.index);
    if (tag.trimEnd().endsWith("/>")) continue;
    if (/\baria-label\s*=/.test(tag) || /\baria-labelledby\s*=/.test(tag)) continue;
    const close = source.indexOf(`</${match[1]}>`, end);
    if (close === -1 || close - end > 600) continue;
    const inner = source.slice(end + 1, close).trim();
    if (inner.includes("sr-only")) continue;
    if (ICON_ONLY_RE.test(inner)) {
      violations.push(
        `${path}:${lineOf(source, match.index)} icon-only <${match[1]}> without aria-label`,
      );
    }
  }

  for (const match of source.matchAll(ERROR_P_RE)) {
    const [tag] = match;
    if (!/className="[^"]*\btext-destructive\b/.test(tag)) continue;
    if (/\brole\s*=/.test(tag) || /\bid\s*=/.test(tag)) continue;
    violations.push(
      `${path}:${lineOf(source, match.index)} error <p className="... text-destructive"> without role="alert" (or an id as the control's aria-describedby target)`,
    );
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
