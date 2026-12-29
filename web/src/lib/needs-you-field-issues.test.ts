import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNeedsYouFieldIssues,
  NEEDS_YOU_D2_LABEL,
} from "./needs-you-field-issues.ts";
import { isNeedsYouFieldIssuesEnabled } from "./needs-you-field-config.ts";
import type { TodayAttentionItem } from "./today-model.ts";

const item = (over: Partial<TodayAttentionItem>): TodayAttentionItem => ({
  id: "x", title: "T", context: "C", source: "Tasks", priority: "medium",
  assignee: null, dueAt: null, href: "/field", action: "Open", ...over,
});

test("only field sources become issues; stale/supplier CONCEPT stays out", () => {
  const issues = buildNeedsYouFieldIssues([
    item({ id: "job-overdue-a", source: "Jobs" }),
    item({ id: "b", source: "Proposals" }),
    item({ id: "c", source: "Invoices" }),
    item({ id: "d", source: "Approvals" }),
  ]);
  assert.deepEqual(issues.map((i) => i.id), ["job-overdue-a"]);
});

test("deterministic order regardless of input order; dupes collapse", () => {
  const rows = [
    item({ id: "task-t1", source: "Job tasks", priority: "urgent" }),
    item({ id: "conflict-c1", source: "Schedule", title: "JOB-1 · scheduling conflict", priority: "medium" }),
    item({ id: "job-overdue-o1", source: "Jobs", priority: "high", dueAt: "2026-12-20" }),
    item({ id: "job-overdue-o1", source: "Jobs", priority: "high" }),
  ];
  const forward = buildNeedsYouFieldIssues(rows).map((i) => i.id);
  const reversed = buildNeedsYouFieldIssues([...rows].reverse()).map((i) => i.id);
  assert.deepEqual(forward, ["conflict-c1", "job-overdue-o1", "task-t1"]);
  assert.deepEqual(reversed, forward);
});

test("D2 label verbatim only on unverified/stale items; send is link-only", () => {
  const byId = Object.fromEntries(buildNeedsYouFieldIssues([
    item({ id: "s", source: "Schedule", context: "Stale price on file" }),
    item({ id: "n", source: "Schedule", context: "Crew unassigned" }),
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

test("loader-shaped items map to kinds; generic Schedule is not a conflict", () => {
  const byId = Object.fromEntries(buildNeedsYouFieldIssues([
    item({ id: "job-overdue-1", source: "Jobs", title: "Roof · overdue work" }),
    item({ id: "task-1", source: "Tasks", title: "Order shingles" }),
    item({ id: "task-2", source: "Job tasks", title: "Blocked task" }),
    item({ id: "conflict-tech:job:start", source: "Schedule", title: "JOB-9 · scheduling conflict" }),
    item({ id: "schedule-1", source: "Schedule", title: "Crew starts late" }),
  ]).map((i) => [i.id, i.kind]));
  assert.deepEqual(byId, {
    "job-overdue-1": "overdue-job",
    "task-1": "task",
    "task-2": "task",
    "conflict-tech:job:start": "scheduling-conflict",
    "schedule-1": "schedule",
  });
});
