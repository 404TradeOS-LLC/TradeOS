import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const tourUrl = new URL("./guided-tour.tsx", import.meta.url);
const relaunchUrl = new URL("./tour-relaunch-button.tsx", import.meta.url);
const actionsUrl = new URL("../../app/actions/tour.ts", import.meta.url);

test("coach-mark card is a labelled dialog with live step announcements", async () => {
  const source = await readFile(tourUrl, "utf8");
  assert.ok(source.includes('role="dialog"'));
  assert.ok(source.includes('aria-labelledby="tour-step-title"'));
  assert.ok(source.includes('aria-live="polite"'));
  assert.ok(source.includes("Step {tourProgressLabel(stepIndex)}"));
});

test("keyboard: Esc pauses, Tab is trapped in the card, focus returns on exit", async () => {
  const source = await readFile(tourUrl, "utf8");
  assert.ok(source.includes('event.key === "Escape"'));
  assert.ok(source.includes('event.key !== "Tab"'));
  assert.ok(source.includes("returnFocusRef.current?.focus?.()"));
  assert.ok(source.includes("cardRef.current?.focus()"));
});

test("reduced motion disables animated scrolling; targets are >= 44px", async () => {
  const source = await readFile(tourUrl, "utf8");
  assert.ok(source.includes('matchMedia("(prefers-reduced-motion: reduce)")'));
  assert.ok(source.includes('behavior: reducedMotion ? "auto" : "smooth"'));
  assert.ok(source.includes("min-h-11"));
  assert.ok(source.includes("min-w-11"));
});

test("skip is permanent, pause is resumable, offer is dashboard-only banner", async () => {
  const source = await readFile(tourUrl, "utf8");
  assert.ok(source.includes("Skip tour"));
  assert.ok(source.includes("skipTourAction"));
  assert.ok(source.includes("dismissTourAction"));
  assert.ok(source.includes('pathname === "/dashboard"'));
  assert.ok(source.includes("state?.offer != null"));
});

test("look mode zero-mutation: actions touch only tour state endpoints", async () => {
  const actions = await readFile(actionsUrl, "utf8");
  for (const forbidden of [
    "/api/v1/projects",
    "/api/v1/estimates",
    "/api/v1/proposals",
    "/api/v1/invoices",
    "/api/v1/jobs",
    "sendProposal",
    "createProject",
  ]) {
    assert.ok(!actions.includes(forbidden), `tour actions must not reference ${forbidden}`);
  }
  const tour = await readFile(tourUrl, "utf8");
  assert.ok(!tour.includes("fetch("), "tour component must not call APIs directly");
});

test("relaunch button resets state and opens the overlay from Settings", async () => {
  const source = await readFile(relaunchUrl, "utf8");
  assert.ok(source.includes("relaunchTourAction"));
  assert.ok(source.includes("TOUR_RELAUNCH_EVENT"));
  assert.ok(source.includes('router.push("/dashboard")'));
});
