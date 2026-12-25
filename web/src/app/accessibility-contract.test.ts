import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// Source-level accessibility guards from the 2026-12-25 audit
// (~/workspace/prep-dec25/a11y-audit.md). Each rule bans a class pattern
// that was measured failing WCAG AA, not a style preference:
// - ring-ring/<opacity>: --ring at 50% blends to ~1.8:1 on light
//   surfaces (WCAG 1.4.11 needs 3:1 for the focus indicator).
// - text-primary / text-copper as text: copper #b87333 is 3.48:1 on
//   --background and 3.73:1 on --card (AA normal text needs 4.5:1);
//   text-accent-foreground is the passing copper-family text token.
//   text-copper also generated no CSS at all (no --color-copper token).
// - bg-<tone>/10 with text-<tone>-foreground: the foreground token is
//   white in light mode, so tinted alert/status text was ~1.1:1.
//   Tinted surfaces take text-<tone> instead.
const srcRoot = new URL("..", import.meta.url).pathname;

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

const sources = tsxFiles(srcRoot).map((path) => ({
  path: path.slice(srcRoot.length),
  text: readFileSync(path, "utf8"),
}));

test("focus rings use the solid ring token, never an opacity blend", () => {
  const offenders = sources
    .filter(({ text }) => /ring-ring\/\d+/.test(text) || /focus-visible:ring-destructive\/\d+/.test(text))
    .map(({ path }) => path);
  assert.deepEqual(offenders, []);
});

test("copper is not used as a text color", () => {
  const offenders = sources
    .filter(({ text }) => /text-copper\b/.test(text) || /text-primary(?!-foreground)\b/.test(text))
    .map(({ path }) => path);
  assert.deepEqual(offenders, []);
});

test("tinted tone surfaces do not pair with the solid-fill foreground token", () => {
  const offenders = sources
    .filter(({ text }) =>
      /bg-(warning|info|success|destructive)\/10[^"]*text-\1-foreground/.test(text),
    )
    .map(({ path }) => path);
  assert.deepEqual(offenders, []);
});

test("app-shell pages do not nest a second <main> landmark", () => {
  const offenders = sources
    .filter(({ path, text }) => path.includes("(app)") && !path.endsWith("layout.tsx") && text.includes("<main"))
    .map(({ path }) => path);
  assert.deepEqual(offenders, []);
});

test("ui primitives keep 44px default touch targets", () => {
  const button = readFileSync(join(srcRoot, "components/ui/button.tsx"), "utf8");
  assert.ok(button.includes('"h-11 gap-1.5'), "default Button height is h-11 (44px)");
  assert.ok(button.includes('icon: "size-11"'), "icon Button is size-11 (44px)");
  const input = readFileSync(join(srcRoot, "components/ui/input.tsx"), "utf8");
  assert.ok(input.includes('"h-11 w-full'), "Input height is h-11 (44px)");
});
