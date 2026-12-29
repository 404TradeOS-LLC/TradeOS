import assert from "node:assert/strict";
import test from "node:test";
import {
  ATHENA_LEGACY_OPERATOR_ROUTES,
  ATHENA_OPERATIONS_VIEWS,
  ATHENA_OPERATOR_SECTIONS,
  athenaOperationsViewHref,
  resolveAthenaOperationsView,
} from "./athena-operator-nav.ts";

test("operator navigation is four tabs, Operations first", () => {
  assert.deepEqual(
    ATHENA_OPERATOR_SECTIONS.map((section) => section.label),
    ["Operations", "Approvals", "Traces", "Models & Cost"],
  );
  assert.deepEqual(
    ATHENA_OPERATOR_SECTIONS.map((section) => section.href),
    ["/athena/operations", "/athena/approvals", "/athena/traces", "/athena/models"],
  );
});

test("Overview, Events, and Tool health live as Operations views beside Recovery", () => {
  assert.deepEqual(
    ATHENA_OPERATIONS_VIEWS.map((view) => view.key),
    ["overview", "events", "tools", "recovery"],
  );
});

test("unknown or missing view falls back to Recovery, the historical /athena/operations content", () => {
  assert.equal(resolveAthenaOperationsView(undefined), "recovery");
  assert.equal(resolveAthenaOperationsView("bogus"), "recovery");
  assert.equal(resolveAthenaOperationsView(["events", "tools"]), "events");
  assert.equal(resolveAthenaOperationsView("overview"), "overview");
});

test("view hrefs keep the default view bare and preserve non-default windows", () => {
  assert.equal(athenaOperationsViewHref("recovery"), "/athena/operations");
  assert.equal(athenaOperationsViewHref("overview"), "/athena/operations?view=overview");
  assert.equal(athenaOperationsViewHref("events", "7d"), "/athena/operations?view=events&window=7d");
  assert.equal(athenaOperationsViewHref("tools", "24h"), "/athena/operations?view=tools");
});

test("legacy operator routes map to their Operations view", () => {
  assert.deepEqual(ATHENA_LEGACY_OPERATOR_ROUTES, {
    "/athena/ops": "overview",
    "/athena/events": "events",
    "/athena/tools": "tools",
  });
});
