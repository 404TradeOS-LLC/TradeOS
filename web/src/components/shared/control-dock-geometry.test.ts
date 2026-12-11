import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Guards the Control Dock geometry contract (beta fix-list item #8, Dec 1,
// 2026): one measured dock height lives in globals.css and every shell
// element that offsets from the dock references it. Before this contract
// the shell carried two different hardcoded assumptions — 5.5rem of bottom
// padding on the (app) `<main>` but 4.5rem under every element parked above
// the dock — while the dock actually renders ~76.5px tall at a 390px
// viewport (measured in tests/components/mobile-bottom-nav-overlap.spec.ts),
// so parked bars rode ~4.5px too low and slid under the dock pill.
const root = new URL("../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), "utf8");

test("globals.css defines the dock height and clearance tokens", () => {
  const css = read("app/globals.css");
  const height = css.match(
    /--control-dock-height:\s*calc\(([\d.]+)rem \+ env\(safe-area-inset-bottom\)\);/,
  );
  assert.ok(
    height,
    "globals.css :root must define --control-dock-height as calc(<n>rem + env(safe-area-inset-bottom))",
  );
  // Measured dock height at 390px is ~76.5px (4.78rem); the token rounds up
  // to 5rem so parked elements clear the dock with margin on any font.
  assert.ok(
    Number(height[1]) >= 4.75,
    `--control-dock-height must be >= 4.75rem (measured dock ~76.5px), got ${height[1]}rem`,
  );
  assert.ok(
    css.includes(
      "--control-dock-clearance: calc(var(--control-dock-height) + 0.75rem);",
    ),
    "globals.css :root must define --control-dock-clearance as the dock height + 0.75rem",
  );
});

test("(app) layout clears page content by the dock-clearance token", () => {
  const layout = read("app/(app)/layout.tsx");
  assert.ok(
    layout.includes("pb-[var(--control-dock-clearance)]"),
    "(app)/layout.tsx <main> must pad its bottom by var(--control-dock-clearance)",
  );
  assert.ok(
    !layout.includes("5.5rem"),
    "(app)/layout.tsx must not carry the old hardcoded 5.5rem dock offset",
  );
});

test("parked action bars sit above the dock by the clearance token", () => {
  const sticky = read("components/shared/sticky-task-action.tsx");
  const composer = read("components/athena/athena-workspace.tsx");
  const sheet = read("app/(app)/projects/[id]/jobs/[jobId]/athena/job-athena-sheet.tsx");
  // #1393 (Dec 11, 2026): parking at the bare dock-height token left only
  // ~3.5px between the sticky Continue bar and the dock pill at 390px, so
  // the bar read as overlapping the dock and taps were ambiguous. Parked
  // bars use the clearance token (dock height + 0.75rem), like the field
  // job actions already did.
  for (const [name, source] of [
    ["sticky-task-action.tsx", sticky],
    ["athena-workspace.tsx", composer],
    ["job-athena-sheet.tsx", sheet],
  ] as const) {
    assert.ok(
      source.includes("bottom-[var(--control-dock-clearance)]"),
      `${name} must park above the dock with bottom-[var(--control-dock-clearance)]`,
    );
    assert.ok(
      !source.includes("bottom-[var(--control-dock-height)]"),
      `${name} must not park at the bare dock height (only ~3.5px of gap)`,
    );
    assert.ok(
      !source.includes("4.5rem"),
      `${name} must not carry the old hardcoded 4.5rem dock assumption`,
    );
  }
  // The Athena page composer also parked at viewport bottom-0 on wide
  // screens, but the dock is fixed at every width — it must clear the dock
  // there too. The compact sheet composer keeps bottom-0: it sticks inside
  // the sheet, whose own panel already clears the dock.
  assert.ok(
    !composer.includes("2xl:bottom-0"),
    "athena-workspace.tsx must not park the page composer at 2xl:bottom-0 under the dock",
  );
  // #1393: StickyTaskAction went static at md while the dock stays fixed
  // until 1900px, so at tablet widths the in-flow Continue button slid
  // under the dock and the dock intercepted its taps. It must stay sticky
  // until exactly where the dock hides.
  assert.ok(
    sticky.includes("min-[1900px]:static"),
    "sticky-task-action.tsx must go static only at min-[1900px], where the dock hides",
  );
  assert.ok(
    !sticky.includes("md:static"),
    "sticky-task-action.tsx must not go static at md while the dock is still fixed",
  );
});

test("fixed and sheet content clear the dock by the clearance token", () => {
  const fieldActions = read("components/field/field-job-actions.tsx");
  assert.ok(
    fieldActions.includes("bottom-[var(--control-dock-clearance)]"),
    "field-job-actions.tsx must float above the dock with bottom-[var(--control-dock-clearance)]",
  );
  const sheet = read("components/ui/bottom-sheet.tsx");
  assert.ok(
    sheet.includes("pb-[var(--control-dock-clearance)]"),
    "bottom-sheet.tsx must pad scrollable sheet content by var(--control-dock-clearance)",
  );
  // #1393: field actions went static at 2xl (1536px) while the dock stays
  // fixed until 1900px — same intercepted-tap class as StickyTaskAction.
  assert.ok(
    fieldActions.includes("min-[1900px]:static"),
    "field-job-actions.tsx must go static only at min-[1900px], where the dock hides",
  );
  // The field page reserves pb-28 for the fixed action bar; that reserve
  // must last until the bar goes static at 1900px, not drop at 2xl
  // (1536px), or end-of-page content scrolls behind the fixed bar.
  const fieldPage = read("app/(app)/field/page.tsx");
  assert.ok(
    fieldPage.includes("pb-28") && fieldPage.includes("min-[1900px]:pb-6"),
    "field/page.tsx must keep pb-28 until min-[1900px], where the action bar goes static",
  );
  assert.ok(
    !fieldPage.includes("2xl:pb-6"),
    "field/page.tsx must not drop its action-bar reserve at 2xl while the bar is still fixed",
  );
  assert.ok(
    !fieldActions.includes("2xl:static"),
    "field-job-actions.tsx must not go static at 2xl while the dock is still fixed",
  );
  // #1393: settings toasts floated at bottom-4, on top of the dock pill.
  const settings = read("components/settings/settings-console.tsx");
  assert.ok(
    settings.includes("bottom-[var(--control-dock-clearance)]"),
    "settings-console.tsx toasts must float above the dock by the clearance token",
  );
});

test("header Primary nav keeps a More control where the dock is hidden", () => {
  const appNav = read("components/shared/app-nav.tsx");
  // Review P2 on PR #1366 (Dec 10, 2026): hiding the dock at >=1900px also
  // hides its More button — the only opener for the More sheet, which
  // carries the secondary nav (Brand Studio, Team & Time, Beta readiness).
  // The header Primary nav renders only primaryLinks, so a desktop More
  // button must live inside it and open the same sheet.
  const primary = appNav.match(
    /<nav[^>]*aria-label="Primary"[^>]*>([\s\S]*?)<\/nav>/,
  );
  assert.ok(primary, "app-nav.tsx must render the header Primary nav");
  assert.ok(
    primary[1].includes('aria-label={mobileOpen ? "Close more menu" : "Open more menu"}'),
    "header Primary nav must carry a More button (same labels as the dock More button)",
  );
  assert.ok(
    primary[1].includes('setMoreSheetOpener("header")') &&
      primary[1].includes("setMobileOpen((value) => !value)"),
    "header More button must open the More sheet and record itself as the opener",
  );
  assert.ok(
    primary[1].includes("<span>More</span>"),
    "header More button must be labelled More",
  );
  // Focus must return to the button that opened the sheet: the dock
  // button is hidden at >=1900px, so returning focus to it there would
  // strand keyboard users.
  assert.ok(
    appNav.includes(
      'returnFocusRef={moreSheetOpener === "header" ? headerMoreButtonRef : dockMoreButtonRef}',
    ),
    "More sheet must return focus to the header More button when it opened the sheet",
  );
});

test("Control Dock hides exactly where the header Primary nav appears", () => {
  const appNav = read("components/shared/app-nav.tsx");
  const dock = appNav.match(
    /<nav[^>]*aria-label="404TradeOS Control Dock"[^>]*>/s,
  );
  assert.ok(dock, "app-nav.tsx must render the Control Dock nav");
  const dockClass = dock[0].match(/className="([^"]+)"/);
  assert.ok(dockClass, "Control Dock nav must carry a className");
  // Walkthrough P3 (Dec 9, 2026): the dock rendered at 1920px desktop
  // width. It hides at min-[1900px] — exactly where the header Primary
  // nav appears — and not at md: the dock is the only primary navigation
  // below 1900px, so hiding it at md would strand 768–1899px widths
  // with no primary navigation at all.
  assert.ok(
    dockClass[1].includes("min-[1900px]:hidden"),
    `Control Dock must hide at min-[1900px], got: ${dockClass[1]}`,
  );
  const primary = appNav.match(/<nav[^>]*aria-label="Primary"[^>]*>/s);
  assert.ok(primary, "app-nav.tsx must render the header Primary nav");
  assert.ok(
    primary[0].includes("min-[1900px]:flex"),
    "header Primary nav must appear at min-[1900px], the same width the dock hides",
  );
});
