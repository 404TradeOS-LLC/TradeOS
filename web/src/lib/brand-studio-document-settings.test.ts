import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  HEADER_LINE_COLOR_DEFAULT,
  HEADER_LINE_COLOR_SWATCHES,
  buildLocalBrandPreview,
  coverModeForIncludeCover,
  coverModeIncludesCover,
  defaultBrandDocumentSettings,
  defaultBrandProfile,
  headerLineColorRefusal,
  perceivedLuminance,
} from "./brand-studio.ts";

// Document settings (Figma 1503:3243/3372, Dec 27): toggle mapping,
// swatch/luminance refusal mirror, refused state keeps previous color.

test("include-cover toggle maps to defaultCoverMode none/editorial, default ON", () => {
  assert.equal(coverModeIncludesCover("editorial"), true);
  assert.equal(coverModeIncludesCover("minimal"), true);
  assert.equal(coverModeIncludesCover("photo-forward"), true);
  assert.equal(coverModeIncludesCover("none"), false);
  assert.equal(coverModeIncludesCover(""), true);
  assert.equal(coverModeIncludesCover(null), true);
  assert.equal(coverModeIncludesCover(undefined), true);
  assert.equal(coverModeForIncludeCover(false), "none");
  assert.equal(coverModeForIncludeCover(false, "minimal"), "none");
  assert.equal(coverModeForIncludeCover(true), "editorial");
  assert.equal(coverModeForIncludeCover(true, "none"), "editorial");
  // A prior non-none mode is restored, not clobbered to editorial.
  assert.equal(coverModeForIncludeCover(true, "photo-forward"), "photo-forward");
});

test("every offered swatch passes the luminance refusal rule", () => {
  assert.equal(HEADER_LINE_COLOR_DEFAULT, "#C98460");
  assert.equal(HEADER_LINE_COLOR_SWATCHES[0].hex, "#C98460");
  for (const swatch of HEADER_LINE_COLOR_SWATCHES) {
    assert.equal(headerLineColorRefusal(swatch.hex), null, swatch.label);
    const lum = perceivedLuminance(swatch.hex);
    assert.ok(lum !== null && lum >= 0.12 && lum <= 0.92, `${swatch.label} lum=${lum}`);
    // No near-black charcoal/graphite chips as drawn in the frame.
    assert.doesNotMatch(swatch.label, /charcoal|graphite/i);
  }
});

test("refusal mirror: near-black and near-white refused, mid-tones pass", () => {
  assert.equal(headerLineColorRefusal("#111111")?.reason, "near-black");
  assert.equal(headerLineColorRefusal("#F7F5F1")?.reason, "near-white");
  assert.equal(headerLineColorRefusal("#000000")?.reason, "near-black");
  assert.equal(headerLineColorRefusal("#FFFFFF")?.reason, "near-white");
  assert.equal(headerLineColorRefusal("#C98460"), null);
  assert.equal(headerLineColorRefusal("#774229"), null);
  // Empty = unset/default and malformed = format error, neither refused.
  assert.equal(headerLineColorRefusal(""), null);
  assert.equal(headerLineColorRefusal("copper"), null);
  assert.equal(perceivedLuminance("copper"), null);
});

test("refused accent never previews as itself — default copper kept", () => {
  const profile = { ...defaultBrandProfile, accentColor: "#111111" };
  const preview = buildLocalBrandPreview(profile, defaultBrandDocumentSettings, []);
  assert.equal(preview.validatedColors.accent, "#C98460");
  const kept = buildLocalBrandPreview(
    { ...defaultBrandProfile, accentColor: "#774229" },
    defaultBrandDocumentSettings,
    [],
  );
  assert.equal(kept.validatedColors.accent, "#774229");
});

const section = readFileSync(
  new URL("../components/brand-studio/document-settings-section.tsx", import.meta.url),
  "utf8",
);
const consoleSource = readFileSync(
  new URL("../components/brand-studio/brand-studio-console.tsx", import.meta.url),
  "utf8",
);

test("section is mounted in the console at #document-settings, riding saveAll", () => {
  assert.match(consoleSource, /id: "document-settings", label: "Document Settings"/);
  assert.match(consoleSource, /<DocumentSettingsSection/);
  assert.match(consoleSource, /onSave=\{saveAll\}/);
  assert.match(section, /id="document-settings"/);
  assert.match(section, /Save document settings/);
  // No literal /brand-studio/documents route is claimed in product UI.
  assert.doesNotMatch(section, /href=\{?["'`]\/brand-studio\/documents/);
});

test("refused custom hex is not committed — previous color kept", () => {
  assert.match(section, /REFUSED/);
  assert.match(section, /keeping \{previousColor\}/);
  // The refusal branch returns before onAccentChange.
  const refusalBranch = section.slice(section.indexOf("const refusal = headerLineColorRefusal"));
  assert.match(refusalBranch, /setRefused\(refusal\);\s*\n\s*return;/);
  // saveAll also refuses before any PUT.
  const saveAll = consoleSource.slice(consoleSource.indexOf("async function saveAll"));
  assert.ok(saveAll.indexOf("headerLineColorRefusal") < saveAll.indexOf("clientFetch"));
});

test("cover picture card has no org picker and no URL field", () => {
  assert.match(section, /no org-level picture/i);
  assert.match(section, /\{ projectId, fileId \}/);
  assert.doesNotMatch(section, /coverImageUrl|type="url"|Choose from project files/);
  // Synthetic preview states: picture, sketch fallback, no cover.
  assert.match(section, /With picture/);
  assert.match(section, /Sketch fallback/);
  assert.match(section, /estimate head \(no cover\)/);
  assert.match(section, /demo@example\.com/);
  assert.match(section, /812-555-0100/);
  // Mobile note strip + desktop live preview column.
  assert.match(section, /Preview updates as you change cover, picture, and color/);
  assert.match(section, /Live preview/);
});
