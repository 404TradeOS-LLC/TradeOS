import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAthenaScopeOptions,
  type AthenaScopeOption,
} from "./athena-scope-options.ts";
import type { TodayAttentionItem, TodayWorkItem } from "./today-model.ts";

function job(overrides: Partial<TodayWorkItem> & { id: string }): TodayWorkItem {
  return {
    title: "Garden Quarter fence",
    context: "JOB-1042 · Garden Quarter · John Crowell",
    kind: "job",
    start: "2026-12-02T14:00:00.000Z",
    end: null,
    assignee: null,
    status: "scheduled",
    href: "/field?job=11111111-1111-1111-1111-111111111111",
    jobId: "11111111-1111-1111-1111-111111111111",
    projectId: "22222222-2222-2222-2222-222222222222",
    projectName: "Garden Quarter",
    customerId: "33333333-3333-3333-3333-333333333333",
    customerName: "John Crowell",
    ...overrides,
  };
}

function attention(overrides: Partial<TodayAttentionItem> & { id: string }): TodayAttentionItem {
  return {
    title: "Estimate needs review",
    context: "",
    source: "Estimates",
    priority: "medium",
    assignee: null,
    dueAt: null,
    href: "/dashboard",
    action: "Open",
    ...overrides,
  };
}

test("today's jobs become job, project, and customer options with all three ids", () => {
  const options = buildAthenaScopeOptions({ work: [job({})], attention: [], progress: [] });

  const byKind = (kind: AthenaScopeOption["kind"]) => options.filter((option) => option.kind === kind);
  assert.equal(byKind("job").length, 1);
  assert.deepEqual(byKind("job")[0].scope, {
    jobId: "11111111-1111-1111-1111-111111111111",
    projectId: "22222222-2222-2222-2222-222222222222",
    customerId: "33333333-3333-3333-3333-333333333333",
  });
  assert.equal(byKind("job")[0].label, "Garden Quarter fence");
  assert.equal(byKind("project").length, 1);
  assert.deepEqual(byKind("project")[0].scope, { projectId: "22222222-2222-2222-2222-222222222222" });
  assert.equal(byKind("project")[0].label, "Garden Quarter");
  assert.equal(byKind("customer").length, 1);
  assert.deepEqual(byKind("customer")[0].scope, { customerId: "33333333-3333-3333-3333-333333333333" });
  assert.equal(byKind("customer")[0].label, "John Crowell");
});

test("estimate and invoice options come from record hrefs on attention and progress", () => {
  const estimate = attention({
    id: "estimate-44444444-4444-4444-4444-444444444444",
    title: "Garden Quarter · ESTIMATE #2",
    href: "/projects/22222222-2222-2222-2222-222222222222/estimates/44444444-4444-4444-4444-444444444444",
  });
  const invoice = attention({
    id: "invoice-55555555-5555-5555-5555-555555555555",
    title: "Invoice #12 overdue",
    context: "$975.00 due",
    href: "/projects/22222222-2222-2222-2222-222222222222/invoices/55555555-5555-5555-5555-555555555555",
  });
  const options = buildAthenaScopeOptions({ work: [], attention: [estimate, invoice], progress: [estimate] });

  const byKind = (kind: AthenaScopeOption["kind"]) => options.filter((option) => option.kind === kind);
  // Same estimate on attention and progress dedupes to one option.
  assert.equal(byKind("estimate").length, 1);
  assert.deepEqual(byKind("estimate")[0].scope, {
    estimateId: "44444444-4444-4444-4444-444444444444",
    projectId: "22222222-2222-2222-2222-222222222222",
  });
  assert.equal(byKind("estimate")[0].label, "Garden Quarter · ESTIMATE #2");
  assert.equal(byKind("invoice").length, 1);
  assert.deepEqual(byKind("invoice")[0].scope, {
    invoiceId: "55555555-5555-5555-5555-555555555555",
    projectId: "22222222-2222-2222-2222-222222222222",
  });
  assert.equal(byKind("invoice")[0].detail, "$975.00 due");
});

test("task items contribute their project, never a guessed job", () => {
  const task: TodayWorkItem = {
    id: "task-66666666-6666-6666-6666-666666666666",
    title: "Order storm-door closer",
    // The label comes from the task target, not the display context: the
    // context here carries no project name at all.
    context: "Unrelated display text",
    kind: "task",
    start: null,
    end: null,
    assignee: null,
    status: "todo",
    href: "/projects/22222222-2222-2222-2222-222222222222?tab=tasks",
    task: {
      projectId: "22222222-2222-2222-2222-222222222222",
      projectName: "Garden Quarter",
      taskId: "66666666-6666-6666-6666-666666666666",
      status: "todo",
      updatedAt: "2026-12-02T00:00:00.000Z",
    },
  };
  const options = buildAthenaScopeOptions({ work: [task], attention: [], progress: [] });

  assert.equal(options.length, 1);
  assert.equal(options[0].kind, "project");
  assert.deepEqual(options[0].scope, { projectId: "22222222-2222-2222-2222-222222222222" });
  assert.equal(options[0].label, "Garden Quarter");
});

test("task project names containing the separator stay whole", () => {
  const task: TodayWorkItem = {
    id: "task-66666666-6666-6666-6666-666666666666",
    title: "Order storm-door closer",
    // Field-mode display context: "projectName · jobTitle". The old
    // context-parse truncated the project name at the first separator.
    context: "North · South Quarter · Fix the gate",
    kind: "task",
    start: null,
    end: null,
    assignee: null,
    status: "todo",
    href: "/projects/22222222-2222-2222-2222-222222222222?tab=tasks",
    task: {
      projectId: "22222222-2222-2222-2222-222222222222",
      projectName: "North · South Quarter",
      taskId: "66666666-6666-6666-6666-666666666666",
      status: "todo",
      updatedAt: "2026-12-02T00:00:00.000Z",
    },
  };
  const options = buildAthenaScopeOptions({ work: [task], attention: [], progress: [] });

  assert.equal(options.length, 1);
  assert.equal(options[0].label, "North · South Quarter");
});

test("a task with no project name contributes no project option", () => {
  const task: TodayWorkItem = {
    id: "task-66666666-6666-6666-6666-666666666666",
    title: "Fix the gate",
    // Field-mode context falls back to the job title when the project has
    // no name; that title must never label a project option.
    context: "Fix the gate",
    kind: "task",
    start: null,
    end: null,
    assignee: null,
    status: "todo",
    href: "/projects/22222222-2222-2222-2222-222222222222?tab=tasks",
    task: {
      projectId: "22222222-2222-2222-2222-222222222222",
      taskId: "66666666-6666-6666-6666-666666666666",
      status: "todo",
      updatedAt: "2026-12-02T00:00:00.000Z",
    },
  };
  const options = buildAthenaScopeOptions({ work: [task], attention: [], progress: [] });

  assert.deepEqual(options, []);
});

test("non-record hrefs and jobs without ids produce no options", () => {
  const options = buildAthenaScopeOptions({
    work: [job({ jobId: null, projectId: null, projectName: null, customerId: null, customerName: null })],
    attention: [
      attention({ id: "approval-1", href: "/athena/approvals?approvalId=77777777-7777-7777-7777-777777777777" }),
      attention({ id: "conflict-1", href: "/dispatch?mode=week" }),
    ],
    progress: [],
  });

  assert.deepEqual(options, []);
});

test("options are capped so the picker never lists a whole week of jobs", () => {
  const work = Array.from({ length: 20 }, (_, index) =>
    job({
      id: `job-00000000-0000-0000-0000-${String(index).padStart(12, "0")}`,
      jobId: `00000000-0000-0000-0000-${String(index).padStart(12, "0")}`,
      title: `Job ${index}`,
      projectId: null,
      projectName: null,
      customerId: null,
      customerName: null,
    }),
  );
  const options = buildAthenaScopeOptions({ work, attention: [], progress: [] });

  assert.equal(options.length, 12);
  assert.ok(options.every((option) => option.kind === "job"));
});
