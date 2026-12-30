import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Canonical typefaces (Figma Foundations: Space Grotesk headings, Inter UI,
// IBM Plex Mono money/IDs) must actually load, not just be named in CSS
// stacks that fall back to system faces (Figma gap lane C, 2026-12-29).
// next/font/google self-hosts at build time, so this also pins the shape
// that keeps CSP font-src 'self' (src/lib/csp.ts) true: no runtime Google
// Fonts URL anywhere in the wiring, latin subset, swap display, and mono
// not preloaded (three static weights must not compete with the two
// critical variable faces).
const fonts = readFileSync(new URL("./fonts.ts", import.meta.url), "utf8");
const layout = readFileSync(new URL("./layout.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

test("all three canonical families load via next/font with CSS variables", () => {
  assert.match(fonts, /from "next\/font\/google"/);
  assert.match(fonts, /Inter\(\{[^}]*variable: "--font-inter-loaded"/s);
  assert.match(
    fonts,
    /Space_Grotesk\(\{[^}]*variable: "--font-space-grotesk-loaded"/s,
  );
  assert.match(
    fonts,
    /IBM_Plex_Mono\(\{[^}]*variable: "--font-ibm-plex-mono-loaded"/s,
  );
});

test("font loading stays latin-subset, swap, and runtime-self-hosted", () => {
  assert.equal(fonts.match(/subsets: \["latin"\]/g)?.length, 3);
  assert.equal(fonts.match(/display: "swap"/g)?.length, 3);
  for (const source of [fonts, layout, css]) {
    assert.doesNotMatch(source, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  }
});

test("mono ships only the used weights and is not preloaded", () => {
  assert.match(fonts, /weight: \["400", "500", "600"\]/);
  assert.match(fonts, /preload: false/);
});

test("root layout applies every font variable to <html>", () => {
  assert.match(layout, /from "\.\/fonts"/);
  for (const name of ["inter", "spaceGrotesk", "ibmPlexMono"]) {
    assert.ok(
      layout.includes(`\${${name}.variable}`),
      `layout.tsx must apply ${name}.variable`,
    );
  }
});

test("globals stacks prepend the loaded faces with named fallbacks", () => {
  assert.ok(
    css.includes('--font-inter: var(--font-inter-loaded, "Inter")'),
    "Inter stack must prepend the loaded face",
  );
  assert.ok(
    css.includes(
      '--font-space-grotesk: var(--font-space-grotesk-loaded, "Space Grotesk")',
    ),
    "Space Grotesk stack must prepend the loaded face",
  );
  assert.ok(
    css.includes(
      '--font-ibm-plex-mono: var(--font-ibm-plex-mono-loaded, "IBM Plex Mono")',
    ),
    "IBM Plex Mono stack must prepend the loaded face",
  );
  // The semantic aliases every consumer reads stay wired to those stacks.
  assert.ok(css.includes("--font-sans: var(--font-inter);"));
  assert.ok(css.includes("--font-heading-base: var(--font-space-grotesk);"));
  assert.ok(css.includes("--font-mono-base: var(--font-ibm-plex-mono);"));
});
