import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  TOUR_STEPS,
  activeTourSteps,
  tourProgressLabel,
  tourStepIndex,
} from "./tour.ts";

test("tour maps eight steps, all active since S102 shipped", () => {
  assert.deepEqual(
    TOUR_STEPS.map((s) => s.id),
    [
      "welcome",
      "project",
      "estimate-costbook",
      "athena-scope",
      "proposal-send",
      "deposit-schedule",
      "invoice-payments",
      "job",
    ],
  );
  assert.equal(activeTourSteps().length, 8);
  const deposit = activeTourSteps().find((s) => s.id === "deposit-schedule");
  assert.equal(deposit?.route, "/settings");
  assert.match(deposit?.body ?? "", /nothing is applied to a customer proposal unseen/);
  assert.equal(tourProgressLabel(0), "1 of 8");
  assert.equal(tourProgressLabel(7), "8 of 8");
});

test("every step anchors to a real route that exists in the app", async () => {
  const routeFiles: Record<string, string> = {
    "/dashboard": "../app/(app)/dashboard/page.tsx",
    "/projects": "../app/(app)/projects/page.tsx",
    "/estimates": "../app/(app)/estimates/page.tsx",
    "/athena": "../app/(app)/athena/page.tsx",
    "/dispatch": "../app/(app)/dispatch/page.tsx",
    "/settings": "../app/(app)/settings/page.tsx",
  };
  // The deposit anchor lives on the S102 defaults card the Settings page
  // renders, not in the page file itself.
  const anchorFiles: Record<string, string> = {
    "tour-deposit-schedule": "../components/settings/payment-terms-defaults-form.tsx",
  };
  for (const step of TOUR_STEPS) {
    assert.ok(routeFiles[step.route], `step ${step.id} route ${step.route} is not a real surface`);
    const source = await readFile(
      new URL(anchorFiles[step.anchor] ?? routeFiles[step.route], import.meta.url),
      "utf8",
    );
    assert.ok(
      (source.includes(`data-tour`) || source.includes(`dataTour`)) && source.includes(step.anchor),
      `step ${step.id} anchor ${step.anchor} missing on ${step.route}`,
    );
  }
});

test("estimate step showcases Costbook provenance and Athena, not typed totals", () => {
  const estimate = TOUR_STEPS.find((s) => s.id === "estimate-costbook");
  assert.match(estimate?.body ?? "", /Costbook/);
  assert.match(estimate?.body ?? "", /unverified — reference data, confirm before quoting/);
  assert.match(estimate?.title ?? "", /not typed totals/);
  const athena = TOUR_STEPS.find((s) => s.id === "athena-scope");
  assert.match(athena?.body ?? "", /Athena drafts/);
  assert.match(athena?.body ?? "", /nothing auto-sends/);
});

test("copy never invents amounts, customers, or seeded records", () => {
  for (const step of TOUR_STEPS) {
    assert.doesNotMatch(step.body, /\$\d/, `step ${step.id} invents an amount`);
    assert.doesNotMatch(step.body, /demo|sample customer|example customer/i);
  }
  const proposal = TOUR_STEPS.find((s) => s.id === "proposal-send");
  assert.match(proposal?.body ?? "", /never presses Send/);
});

test("resume index resolves by stable id and falls back to step 1", () => {
  assert.equal(tourStepIndex("athena-scope"), 3);
  assert.equal(tourStepIndex("job"), 7);
  assert.equal(tourStepIndex("deposit-schedule"), 5);
  assert.equal(tourStepIndex("gone-in-a-future-version"), 0);
  assert.equal(tourStepIndex(null), 0);
});

test("client step ids/routes/anchors mirror the server definition", async () => {
  const server = await readFile(
    new URL("../../../app/modules/tours/types.ts", import.meta.url),
    "utf8",
  );
  for (const step of TOUR_STEPS) {
    assert.ok(
      server.includes(`id: "${step.id}", route: "${step.route}", anchor: "${step.anchor}"`),
      `server definition drifted for step ${step.id}`,
    );
  }
});
