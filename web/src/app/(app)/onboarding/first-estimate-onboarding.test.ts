import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

function read(file: string): string {
  return fs.readFileSync(path.join(here, file), "utf8");
}

test("onboarding route renders the two-step form behind the app auth shell", () => {
  const page = read("page.tsx");
  assert.match(page, /FirstEstimateOnboardingForm/);
  assert.match(page, /title: "Get started \| TradeOS"/);
  const form = read("first-estimate-onboarding-form.tsx");
  assert.match(form, /"use client"/);
  assert.match(form, /Two things before your first estimate/);
  assert.match(form, /First useful estimate before full setup/);
});

test("wizard follows the Figma rail: work, then the real-estimate composer", () => {
  const form = read("first-estimate-onboarding-form.tsx");
  assert.match(form, /STEP_TITLES = \["Your work", "Build a real estimate"\]/);
  assert.match(form, /Step \{step\} of 2/);
  assert.match(form, /ONBOARDING_WORK_TYPES/);
  assert.match(form, /aria-pressed/);
  assert.match(form, /Give Athena a job you&apos;ve actually quoted/);
  assert.match(form, /What did the customer want done\?/);
  assert.match(form, /You don&apos;t need measurements, products, or line items yet\./);
  assert.match(form, /Build My First Estimate/);
  assert.match(form, /What TradeOS does next/);
  assert.match(form, /None of this blocks the first estimate\./);
});

test("wizard asks for the optional region and persists it; it does not collect a labor rate (DES-3 slice 2, Codex P1 on PR #1105)", () => {
  const form = read("first-estimate-onboarding-form.tsx");
  // The labor-rate control is gone: no estimate-pricing consumer reads
  // the persisted baseline yet, so collecting a rate promised a first
  // estimate it never applied. Region stays.
  assert.ok(!form.includes("Your labor rate"), "no labor-rate control");
  assert.ok(!form.includes("carries into your first estimate"), "no labor-rate promise");
  assert.ok(!form.includes('name="laborRate"'), "no labor-rate field is submitted");
  assert.ok(!form.includes("formatLaborRateDollars"), "no labor-rate pre-fill");
  assert.match(form, /Region \(optional\)/);
  assert.match(form, /initialState\?\.region/);
  assert.match(form, /saveOnboardingProgressAction/);
  assert.match(form, /name="region"/);
  assert.match(form, /initialState\?\.workTypes/);
  assert.match(form, /initialState\?\.scopeText/);
  assert.match(form, /initialState\?\.currentStep === 2 \? 2 : 1/);
});

test("step 2 carries the known-context work chip and example jobs from the frame", () => {
  const form = read("first-estimate-onboarding-form.tsx");
  assert.match(form, /ONBOARDING_EXAMPLE_SCOPES/);
  assert.match(form, /contextChips/);
});

test("wizard offers a skip that never invents a completed state", () => {
  const form = read("first-estimate-onboarding-form.tsx");
  assert.match(form, /skipFirstEstimateOnboarding/);
  assert.match(form, /Skip for now — go to Today/);
});

test("dashboard bypass sends only a brand-new org to onboarding and fails open", () => {
  const dashboard = read("../dashboard/page.tsx");
  assert.match(dashboard, /isFirstRunRedirectNeeded/);
  assert.match(dashboard, /redirect\("\/onboarding"\)/);
  // S094: the gate and the Today load start concurrently (the gate used
  // to serialize ahead of the whole fan-out), but the redirect decision
  // is still awaited before the Today data is, so a brand-new org never
  // renders the empty Today view.
  assert.ok(
    dashboard.indexOf("const firstRunPromise = isFirstRunRedirectNeeded();") <
      dashboard.indexOf("await firstRunPromise"),
    "the bypass check starts before it is awaited",
  );
  assert.ok(
    dashboard.indexOf("const dataPromise = loadTodayData();") <
      dashboard.indexOf("await firstRunPromise"),
    "the Today load starts concurrently with the bypass check",
  );
  assert.ok(
    dashboard.indexOf('redirect("/onboarding")') < dashboard.indexOf("await dataPromise"),
    "the bypass decision must land before the dashboard data is awaited",
  );
  assert.ok(!dashboard.includes("finish-setup"), "dashboard must not reroute onboarding through /finish-setup");

  const firstRun = read("../../../lib/onboarding-first-run.ts");
  assert.match(firstRun, /import "server-only"/);
  assert.match(firstRun, /ONBOARDING_SKIPPED_COOKIE/);
  assert.match(firstRun, /hasPermission\(settings\.currentRole, "crm\.write"\)/);
  assert.match(firstRun, /listProjects\(token, \{ limit: 1 \}\)/);
  assert.match(firstRun, /listEstimateQueue\(token, \{ status: "draft,ready", limit: 1 \}\)/);
  assert.match(firstRun, /shouldRedirectToOnboarding/);
  assert.match(firstRun, /\} catch \{\s*return false;\s*\}/);
});

test("beta feedback Dec 1: the two steps read as now, deferred setup as later; region looks empty; the trade requirement is explicit", () => {
  const form = read("first-estimate-onboarding-form.tsx");
  // (a) The header promises two things; the rail must label which card is
  // the two steps and which card is the later setup, so the four deferred
  // items never read as part of the two.
  assert.match(form, /Now · 2 steps/);
  assert.match(form, /Later · after your first estimate/);
  assert.match(form, /Deferred setup/);
  // (b) The region placeholder must not look like a prefilled value.
  assert.match(form, /placeholder="City, State"/);
  assert.ok(!form.includes('placeholder="Terre Haute, IN"'), "no place-looking region placeholder");
  // (c) The trade requirement is visible next to the chips, a picked trade
  // shows a checkmark, and Continue still gates on at least one pick.
  assert.match(form, /Trade types — pick at least one to continue/);
  assert.match(form, /Pick at least one trade above — Continue stays off until you do\./);
  assert.match(form, /selected — Continue is ready\./);
  assert.match(form, /selected \? "✓ " : ""/);
  assert.match(form, /disabled=\{!step1Valid\}/);
});

test("login still lands on the dashboard; onboarding is a dashboard decision, not an auth one", () => {
  const auth = read("../../actions/auth.ts");
  assert.match(auth, /redirect\("\/dashboard"\)/);
  assert.ok(!auth.includes("/onboarding"), "auth actions must not redirect into onboarding");
});
