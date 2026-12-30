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
//   - no unnamed form control: every input/Input/textarea/Textarea/
//     select needs an accessible name source — aria-label,
//     aria-labelledby, an id (for a label htmlFor), or a wrapping
//     <label>/<Field> (Field renders a <label>). Placeholder text alone
//     disappears on entry and is not a reliable accessible name.
//     Exempt: hidden/submit/button/reset/image inputs (not nameable
//     controls) and primitives that spread {...props} (the caller
//     supplies the name; the call site is what this rule checks).
//   - no icon-only button/Button: inner content that is only an icon
//     component (optionally a pending/icon conditional) needs an
//     aria-label or aria-labelledby (or sr-only text).
//   - error text announces itself: a <p> whose quoted className carries
//     text-destructive needs role="alert" (or another role), unless it
//     carries an id — field-level errors are then the aria-describedby /
//     aria-errormessage target of their control. Conditional cn(...)
//     classNames are not matched: text-destructive there can be a
//     non-error emphasis (e.g. an overdue amount), not an error message.
//   - every <nav> landmark is labelled (aria-label/aria-labelledby) so
//     landmark navigation can tell the many section navs apart
//   - every <iframe> carries a title; every role=dialog/alertdialog
//     carries aria-label/aria-labelledby
//   - no icon-only link (<a>/<Link> whose content is only an icon)
//   - no positive tabIndex (breaks natural focus order)
//   - zoom is never disabled (maximumScale 1 / userScalable false)
//   - no <main> inside components/ outside the shell/entry/skeleton
//     allowlist: app layouts already render the one <main>, so a
//     component-level <main> nests a second main landmark
//
// CLI: node scripts/a11y-static-check.mjs [rootDir]  (default web/src)
// Exit 1 with one line per violation; exit 0 when clean.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const TAG_RE = /<(img|div|span|a)\b[^>]*>/gs;
const CONTROL_RE = /<(input|Input|textarea|Textarea|select|Select)\b/g;
const LINK_RE = /<(a|Link)\b/g;
const NAV_IFRAME_RE = /<(nav|iframe)\b/g;
// Components allowed to render the page <main>: they are shells/entry/
// loading surfaces rendered outside the app layout that owns <main>.
const MAIN_ALLOWLIST = [
  "customer-portal/portal-access-shell.tsx",
  "shared/customer-portal-skeleton.tsx",
  "entry/login-entry.tsx",
];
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
    if (/\btype\s*=\s*"(hidden|submit|button|reset|image)"/.test(tag)) continue;
    if (tag.includes("{...")) continue; // primitive: caller supplies the name
    if (/\baria-label\s*=/.test(tag) || /\baria-labelledby\s*=/.test(tag)) continue;
    if (/\bid\s*=/.test(tag)) continue;
    if (wrappedInLabel(source, match.index)) continue;
    violations.push(
      `${path}:${lineOf(source, match.index)} <${match[1]}> without accessible name (add aria-label, an id with a label, or wrap in a label; placeholder alone is not a name)`,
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

  // Full-line comments can mention tags in prose (<nav> below, an
  // <iframe> in a history note); the landmark/frame scans below run on
  // a copy with those lines blanked so prose never reads as markup.
  const codeOnly = source.replace(/^\s*\/\/.*$/gm, "");

  for (const match of codeOnly.matchAll(NAV_IFRAME_RE)) {
    const { tag } = openingTag(codeOnly, match.index);
    const at = `${path}:${lineOf(codeOnly, match.index)}`;
    if (match[1] === "nav" && !/\baria-label(ledby)?\s*=/.test(tag)) {
      violations.push(`${at} <nav> without aria-label (label every nav landmark)`);
    }
    if (match[1] === "iframe" && /\bsrc\s*=/.test(tag) && !/\btitle\s*=/.test(tag)) {
      violations.push(`${at} <iframe> without title`);
    }
  }

  for (const match of codeOnly.matchAll(/role\s*=\s*"(dialog|alertdialog)"/g)) {
    const start = codeOnly.lastIndexOf("<", match.index);
    if (start === -1) continue;
    const { tag } = openingTag(codeOnly, start);
    if (!/\baria-label(ledby)?\s*=/.test(tag)) {
      violations.push(
        `${path}:${lineOf(codeOnly, match.index)} role="${match[1]}" without aria-label/aria-labelledby`,
      );
    }
  }

  for (const match of source.matchAll(LINK_RE)) {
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

  for (const match of source.matchAll(/tabIndex\s*=\s*(?:\{\s*([1-9]\d*)\s*\}|"([1-9]\d*)")/g)) {
    violations.push(
      `${path}:${lineOf(source, match.index)} positive tabIndex=${match[1] ?? match[2]} (breaks natural focus order; use 0 or -1)`,
    );
  }

  for (const match of source.matchAll(/maximumScale\s*:\s*1(?:\.0)?\b|userScalable\s*:\s*false|maximum-scale\s*=\s*1(?:\.0)?\b/g)) {
    violations.push(
      `${path}:${lineOf(source, match.index)} zoom disabled (${match[0]}); pinch zoom must stay available`,
    );
  }

  if (
    path.includes("components/") &&
    !MAIN_ALLOWLIST.some((allowed) => path.endsWith(allowed))
  ) {
    for (const match of codeOnly.matchAll(/<main\b/g)) {
      violations.push(
        `${path}:${lineOf(codeOnly, match.index)} <main> in a component nests inside the layout <main> landmark (use a div/section)`,
      );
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
