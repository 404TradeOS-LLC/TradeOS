import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Guards globals.css / Figma drift: the light-theme (:root) surface tokens
// must carry the exact Figma variable values from the TradeOS — Product
// Design System library (master file xImUa9CYUjx3Cb3zTrkfnY), sampled
// 2026-11-22 via get_variable_defs. The previous oklch round numbers
// rendered slightly different colors (background #f9f6f4 vs #f7f5f1,
// foreground warm #241e18 vs cool neutral #222426, border #e3ddd7 vs
// #dbd6cd, accent color-mix #f0e4d9 vs #eee7df, accent-foreground #8a5620
// vs #94542f). Hex is deliberate: it is verbatim what Figma reports.
// Dark-mode Figma values were not sampled in that pass, so .dark is not
// pinned here; secondary/sidebar/destructive/ring/chart tokens were not
// sampled either. One exception: dark --copper is pinned unified with
// light (#b87333) since 2026-12-02 — the dark theme previously used pale
// tan #e8c99a and copper accents rendered beige in dark mode.
const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");
const light = css.slice(0, css.indexOf(".dark {"));

const FIGMA_LIGHT_TOKENS: Record<string, string> = {
  "--background": "#f7f5f1",
  "--foreground": "#222426",
  "--card": "#fffdf9",
  "--card-foreground": "#222426",
  "--popover": "#fffdf9",
  "--popover-foreground": "#222426",
  "--muted": "#f0eeea",
  "--muted-foreground": "#696965",
  "--accent": "#eee7df",
  "--accent-foreground": "#94542f",
  "--border": "#dbd6cd",
  // --input deliberately diverges from Figma (inputs-only, 2026-12-27):
  // the Figma value is 1.33:1 on --background, under WCAG 1.4.11's 3:1
  // for control boundaries. Pinned by the contrast test below instead.
  // Already-matching tokens, pinned so a future edit cannot silently drift them.
  "--copper": "#b87333",
  "--copper-foreground": "#0d0a07",
  "--warning": "#a36717",
  "--success": "#0c855c",
  "--info": "#2d6ded",
};

test("light theme tokens match the Figma design-system values exactly", () => {
  for (const [token, value] of Object.entries(FIGMA_LIGHT_TOKENS)) {
    assert.ok(
      light.includes(`${token}: ${value};`),
      `globals.css :root should carry ${token}: ${value} (Figma value)`,
    );
  }
});

test("dark theme copper is the same copper as light, not the old pale tan", () => {
  const dark = css.slice(css.indexOf(".dark {"));
  assert.ok(dark.includes("--copper: #b87333;"), "dark --copper must be #b87333, unified with light");
  assert.ok(!dark.includes("--copper: #e8c99a;"), "old dark tan #e8c99a is gone");
});

test("light accent is the flat Figma value, not the old color-mix approximation", () => {
  assert.ok(!light.includes("color-mix(in oklch, var(--copper) 14%"), "old --accent color-mix approximation is gone");
  assert.ok(!light.includes("--accent-foreground: #8a5620;"), "old --accent-foreground #8a5620 is gone");
});

test("light radius base still matches the Figma radius scale", () => {
  assert.ok(light.includes("--radius: 0.5rem;"), "radius base 0.5rem (8px) missing");
});

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

function lightToken(token: string): string {
  const match = new RegExp(`${token}: (#[0-9a-f]{6});`).exec(light);
  assert.ok(match, `light ${token} must be a hex value`);
  return match[1] ?? "";
}

test("input border clears WCAG 1.4.11 3:1 on every light surface, border token unchanged", () => {
  const input = lightToken("--input");
  for (const surface of ["--background", "--card", "--muted", "--accent"]) {
    const ratio = contrastRatio(input, lightToken(surface));
    assert.ok(ratio >= 3, `--input ${input} on ${surface} is ${ratio.toFixed(2)}:1, under 3:1`);
  }
  assert.equal(lightToken("--border"), "#dbd6cd", "decorative --border stays the Figma value");
  const dark = css.slice(css.indexOf(".dark {"));
  assert.ok(dark.includes("--input: #8a7f72;"), "dark --input is the solid >=3:1 value, not white/14%");
});
