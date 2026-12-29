import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNeedsYouFieldIssues,
  NEEDS_YOU_D2_LABEL,
} from "./needs-you-field-issues.ts";
import { isNeedsYouFieldIssuesEnabled } from "./needs-you-field-config.ts";
import type { TodayAttentionItem } from "./today-model.ts";

const item = (over: Partial<TodayAttentionItem>): TodayAttentionItem => ({
  id: "x", title: "T", context: "C", source: "tasks", priority: "medium",
  assignee: null, dueAt: null, href: "/field", action: "Open", ...over,
});

test("only field sources become issues; stale/supplier CONCEPT stays out", () => {
  const issues = buildNeedsYouFieldIssues([
    item({ id: "a", source: "jobs-overdue" }),
    item({ id: "b", source: "proposals" }),
    item({ id: "c", source: "invoices" }),
    item({ id: "d", source: "approvals" }),
  ]);
  assert.deepEqual(issues.map((i) => i.id), ["a"]);
});

test("deterministic order regardless of input order; dupes collapse", () => {
  const rows = [
    item({ id: "t1", source: "tasks", priority: "urgent" }),
    item({ id: "c1", source: "conflicts", priority: "medium" }),
    item({ id: "o1", source: "jobs-overdue", priority: "high", dueAt: "2026-12-20" }),
    item({ id: "o1", source: "jobs-overdue", priority: "high" }),
  ];
  const forward = buildNeedsYouFieldIssues(rows).map((i) => i.id);
  const reversed = buildNeedsYouFieldIssues([...rows].reverse()).map((i) => i.id);
  assert.deepEqual(forward, ["c1", "o1", "t1"]);
  assert.deepEqual(reversed, forward);
});

test("D2 label verbatim only on unverified/stale items; send is link-only", () => {
  const byId = Object.fromEntries(buildNeedsYouFieldIssues([
    item({ id: "s", source: "schedule", context: "Stale price on file" }),
    item({ id: "n", source: "schedule", context: "Crew unassigned" }),
  ]).map((i) => [i.id, i]));
  const stale = byId.s, clean = byId.n;
  assert.equal(stale.d2Label, "unverified — reference data, confirm before quoting");
  assert.equal(NEEDS_YOU_D2_LABEL, stale.d2Label);
  assert.equal(clean.d2Label, null);
  assert.equal(stale.sendGate, "link-only");
});

test("gate: off by default, hard-off in production", () => {
  assert.equal(isNeedsYouFieldIssuesEnabled({}), false);
  assert.equal(isNeedsYouFieldIssuesEnabled({ NEEDS_YOU_FIELD_ISSUES_ENABLED: "true" }), true);
  assert.equal(
    isNeedsYouFieldIssuesEnabled({ NEEDS_YOU_FIELD_ISSUES_ENABLED: "true", VERCEL_ENV: "production" }),
    false,
  );
});
