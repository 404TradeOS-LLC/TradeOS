import assert from "node:assert/strict";
import test from "node:test";
import { selectTodayOverviewSections, todayRecordKey } from "./today-overview-model.ts";
import type { TodayAttentionItem, TodayWorkItem } from "./today-model.ts";

const attentionItem = (overrides: Partial<TodayAttentionItem>): TodayAttentionItem => ({
  id: "invoice-1",
  title: "Synthetic invoice overdue",
  context: "Synthetic Porch",
  source: "Invoices",
  priority: "high",
  assignee: null,
  dueAt: null,
  href: "/projects/p1/invoices/1",
  action: "Review invoice",
  ...overrides,
});

const workItem = (overrides: Partial<TodayWorkItem>): TodayWorkItem => ({
  id: "job-1",
  title: "Synthetic framing",
  context: "Synthetic Kitchen",
  kind: "job",
  start: "2026-12-27T14:00:00.000Z",
  end: "2026-12-27T16:00:00.000Z",
  assignee: null,
  status: "scheduled",
  href: "/dispatch?view=all&q=JOB-1",
  jobId: "1",
  ...overrides,
});

test("record keys unify the loader id shapes for one job", () => {
  assert.equal(todayRecordKey(attentionItem({ id: "job-overdue-42" })), "job:42");
  assert.equal(todayRecordKey(workItem({ id: "job-42", jobId: "42" })), "job:42");
  assert.equal(todayRecordKey(workItem({ id: "upcoming-42", jobId: null })), "job:42");
  assert.equal(
    todayRecordKey(attentionItem({ id: "conflict-tech-1:42:2026-12-27T14:00:00.000Z" })),
    "job:42",
  );
  assert.equal(
    todayRecordKey(attentionItem({
      id: "task-7",
      task: { projectId: "p1", taskId: "7", status: "blocked", updatedAt: "2026-12-27T12:00:00.000Z" },
    })),
    "task:7",
  );
});

test("an overdue job shown in Needs You renders once on the overview", () => {
  const sections = selectTodayOverviewSections({
    attention: [
      attentionItem({ id: "job-overdue-1", title: "Synthetic framing · overdue work", source: "Jobs" }),
    ],
    work: [workItem({}), workItem({ id: "job-2", jobId: "2", title: "Synthetic roofing" })],
    upcoming: [workItem({ id: "upcoming-1", jobId: "1" }), workItem({ id: "upcoming-3", jobId: "3", title: "Synthetic porch" })],
    progress: [attentionItem({ id: "estimate-9", title: "Synthetic deck · ESTIMATE #1", source: "Estimates" })],
  });
  assert.deepEqual(sections.attention.map((item) => item.id), ["job-overdue-1"]);
  assert.deepEqual(sections.schedule.map((item) => item.id), ["job-2"]);
  assert.deepEqual(sections.upcoming.map((item) => item.id), ["upcoming-3"]);
  assert.deepEqual(sections.progress.map((item) => item.id), ["estimate-9"]);
});

test("a due task in both queues renders once, in Needs You", () => {
  const task = { projectId: "p1", taskId: "7", status: "blocked", updatedAt: "2026-12-27T12:00:00.000Z" };
  const sections = selectTodayOverviewSections({
    attention: [attentionItem({ id: "task-7", title: "Synthetic permit check", source: "Tasks", task })],
    work: [{
      id: "task-7", title: "Synthetic permit check", context: "Synthetic Deck", kind: "task",
      start: null, end: null, assignee: null, status: "blocked", href: "/projects/p1?tab=tasks", task,
    }],
    upcoming: [],
    progress: [],
  });
  assert.equal(sections.attention.length, 1);
  assert.equal(sections.schedule.length, 0);
});

test("attention beyond the overview slice still renders in the schedule", () => {
  const filler = [1, 2, 3, 4].map((n) => attentionItem({ id: `invoice-${n}` }));
  const sections = selectTodayOverviewSections({
    attention: [...filler, attentionItem({ id: "job-overdue-1", source: "Jobs" })],
    work: [workItem({})],
    upcoming: [],
    progress: [],
  });
  assert.equal(sections.attention.length, 4);
  assert.deepEqual(sections.schedule.map((item) => item.id), ["job-1"]);
});
