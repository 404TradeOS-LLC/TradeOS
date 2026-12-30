import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

// Code-first primitives (Dec 21, 2026), reconciled Dec 27, 2026 against
// the Figma TARGET specs built Dec 25/26 and published Dec 26 (TARGET is
// not CANONICAL). The contract is token fidelity + accessibility.
for (const name of ["dialog", "sheet", "tabs", "toast"]) {
  test(`${name} primitive is token-styled with no hardcoded colors`, async () => {
    const source = await readSource(`./${name}.tsx`);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, "no hex colors; use design tokens");
    assert.match(source, /@base-ui\/react\//);
    assert.match(source, /data-slot=/);
  });
}

test("dialog and sheet keep 44px close targets and labelled closes", async () => {
  for (const name of ["dialog", "sheet"]) {
    const source = await readSource(`./${name}.tsx`);
    assert.match(source, /size-11/);
    assert.match(source, /aria-label="Close/);
    assert.match(source, /bg-card/);
    assert.match(source, /duration-\(--dur-3\)/);
  }
});

test("tabs triggers keep 44px targets and active state tokens", async () => {
  const source = await readSource("./tabs.tsx");
  assert.match(source, /min-h-11/);
  assert.match(source, /data-active:bg-card/);
  assert.match(source, /data-active:border-primary/, "active tab carries the copper indicator");
  assert.match(source, /focus-visible:ring-ring(?!\/)/);
});

test("toast sits above control dock and maps types to semantic tokens", async () => {
  const source = await readSource("./toast.tsx");
  assert.match(source, /--control-dock-clearance/);
  // Dock is primary nav below 1900px (390 and 1440 alike); clearance must
  // not drop at sm, only where the dock hides.
  assert.match(source, /min-\[1900px\]:bottom-4/);
  assert.doesNotMatch(source, /sm:bottom-4/);
  assert.match(source, /bg-success/);
  assert.match(source, /bg-destructive/);
  assert.match(source, /bg-warning/);
  assert.match(source, /bg-primary/);
  assert.match(source, /aria-label="Dismiss notification"/);
});

test("bottom sheet primitive already exists and is not duplicated", async () => {
  const source = await readSource("./bottom-sheet.tsx");
  assert.match(source, /export function BottomSheet/);
  assert.match(source, /aria-modal="true"/);
});

test("sheet respects safe-area insets; titles clear the close target", async () => {
  const sheet = await readSource("./sheet.tsx");
  assert.match(sheet, /env\(safe-area-inset-top\)/);
  assert.match(sheet, /env\(safe-area-inset-bottom\)/);
  for (const name of ["dialog", "sheet"]) {
    const source = await readSource(`./${name}.tsx`);
    assert.match(source, /pr-10 font-heading/, `${name} title reserves the 44px close zone`);
  }
});

// Skeleton (Figma 1474:40552, canonical 2026-12-26) and Radio (Figma
// 1474:40573, TARGET — code-first) added Dec 29, 2026 from the component
// gaps assessment. Token fidelity + accessibility contract, same as above.
test("skeleton primitive is a token-only decorative pulse block", async () => {
  const source = await readSource("./skeleton.tsx");
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, "no hex colors; use design tokens");
  assert.match(source, /data-slot="skeleton"/);
  assert.match(source, /animate-pulse/);
  assert.match(source, /bg-muted/);
  // Decorative: composed skeletons own role="status" + the sr-only label.
  assert.match(source, /aria-hidden="true"/);
});

test("radio-group primitive mirrors checkbox tokens and focus states", async () => {
  const source = await readSource("./radio-group.tsx");
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, "no hex colors; use design tokens");
  assert.match(source, /@base-ui\/react\/radio/);
  assert.match(source, /@base-ui\/react\/radio-group/);
  assert.match(source, /data-slot="radio-group"/);
  assert.match(source, /data-slot="radio-group-item"/);
  assert.match(source, /border-input/);
  assert.match(source, /data-checked:border-primary/);
  assert.match(source, /focus-visible:ring-ring/);
  assert.match(source, /aria-invalid:border-destructive/);
  // 44px touch target via the same inset trick Checkbox uses.
  assert.match(source, /after:-inset-3\.5/);
});
