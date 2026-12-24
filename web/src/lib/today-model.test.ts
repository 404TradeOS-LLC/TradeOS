import { buildAthenaEstimateIdentity } from "./athena-estimate-handoff.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { prioritizeTodayAttention, safeTodayTimeZone, taskNeedsAttention, todayDateKey, taskDueBucket, isTodayTask, type TodayAttentionItem } from "./today-model.ts";

const row = (id: string, priority: TodayAttentionItem["priority"], dueAt: string | null): TodayAttentionItem => ({ id, title: id, priority, dueAt, context: "", source: "Tasks", assignee: null, href: "/projects", action: "Open" });

test("attention is ordered by severity then earliest deadline, with stable null-deadline ordering", () => {
  const ordered = prioritizeTodayAttention([row("low", "medium", "2026-01-01T00:00:00Z"), row("urgent-late", "urgent", "2026-10-26T18:00:00Z"), row("urgent-early", "urgent", "2026-10-26T10:00:00Z"), row("urgent-none", "urgent", null)]);
  assert.deepEqual(ordered.map((item) => item.id), ["urgent-early", "urgent-late", "urgent-none", "low"]);
});

test("a repeated source record occupies one attention row", () => {
  const result = prioritizeTodayAttention([row("task-a", "high", null), { ...row("task-a", "high", null), title: "Fresh snapshot" }, row("invoice-a", "high", null)]);
  assert.equal(result.length, 2);
  assert.equal(result.find((item) => item.id === "task-a")?.title, "Fresh snapshot");
});

test("task deadline follows organization day rather than UTC midnight", () => {
  const zone = "America/Indiana/Indianapolis";
  const now = "2026-10-27T02:00:00Z";
  assert.equal(todayDateKey(now, zone), "2026-10-26");
  assert.equal(taskNeedsAttention({ status: "todo", dueDate: "2026-10-26T16:00:00Z" }, now, zone), false);
  assert.equal(taskNeedsAttention({ status: "todo", dueDate: "2026-10-25T16:00:00Z" }, now, zone), true);
});

test("completed and missing/invalid deadlines never create overdue work; blocked status does", () => {
  const now = "2026-10-26T12:00:00Z";
  assert.equal(taskNeedsAttention({ status: "completed", dueDate: "2020-01-01T00:00:00Z" }, now, "UTC"), false);
  assert.equal(taskNeedsAttention({ status: "todo", dueDate: null }, now, "UTC"), false);
  assert.equal(taskNeedsAttention({ status: "todo", dueDate: "invalid" }, now, "UTC"), false);
  assert.equal(taskNeedsAttention({ status: "blocked", dueDate: null }, now, "UTC"), true);
});

test("DST day identity is stable and invalid timezone falls back to UTC", () => {
  assert.equal(todayDateKey("2026-11-01T05:30:00Z", "America/New_York"), "2026-11-01");
  assert.equal(todayDateKey("2026-11-01T06:30:00Z", "America/New_York"), "2026-11-01");
  assert.equal(safeTodayTimeZone("invalid-zone"), "UTC");
  assert.equal(todayDateKey("invalid", "UTC"), null);
});

// Execute the actual server loader with transport/session seams and real domain logic.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { hasPermission, isSupportedRole, normalizeRole } from "../../../app/domain/contracts.ts";
import * as attentionModel from "../components/dashboard/needs-attention-model.ts";
import * as todayModel from "./today-model.ts";
import * as todayMap from "./today-map.ts";
import * as dashboardWeather from "./dashboard-weather.ts";
import type { TodayData } from "./today-model.ts";

const FIXTURE_NOW = "2026-10-26T12:00:00.000Z";
class FixtureDate extends Date {
  constructor(value?: string | number | Date) {
    super(value === undefined ? FIXTURE_NOW : value instanceof Date ? value.getTime() : value);
  }
  static now() { return Date.parse(FIXTURE_NOW); }
}

function createLoader(role = "owner", overrides: Record<string, (...args: unknown[]) => Promise<unknown>> = {}, authenticated = true) {
  const calls: { method: string; args: unknown[] }[] = [];
  const summary = { generatedAt: FIXTURE_NOW, activeJobs: 3, scheduledToday: 1, scope: { source: role === "technician" ? "assigned_only" : "organization", role }, todayRangeUtc: { start: "2026-10-26T04:00:00Z", end: "2026-10-27T04:00:00Z" }, weekRangeUtc: { start: "2026-10-26T04:00:00Z", end: "2026-11-02T05:00:00Z" }, timezone: { value: "America/Indiana/Indianapolis" } };
  const base: Record<string, (...args: unknown[]) => Promise<unknown>> = {
    getOrganizationSettings: async () => ({ orgId: "org-a", currentRole: role, currentUserId: "user-a", settings: { companyName: "Acme" }, teamMembers: [{ userId: "user-a", fullName: "Billy Showalter" }] }),
    getDispatchSummary: async () => summary,
    getAthenaCapabilities: async () => ({ kernelEnabled: true }),
    listJobsForDispatch: async () => ({ items: [{ id: "job-a", title: "Paint cabinets", jobNumber: "J1", status: "scheduled", archivedAt: null, scheduledStart: "2026-10-26T12:00:00Z", scheduledEnd: "2026-10-26T16:00:00Z", project: { id: "project-a", name: "Kitchen" }, customer: null, assignedTechnicians: [{ userId: "user-a", name: "Billy" }], isOverdue: false }], total: 1 }),
    listAssignedJobTasks: async () => [], listOrganizationProjectTasks: async () => [], listProposalQueue: async () => ({ items: [], total: 0, nextCursor: null }),
    listEstimateQueue: async () => ({ items: [], total: 0, nextCursor: null }), listInvoiceQueue: async () => ({ items: [], total: 0, nextCursor: null }), listDueBillingMilestones: async () => [],
    listAthenaApprovals: async () => [], getScheduleConflicts: async () => ({ conflicts: [] }),
    // Hero-photo read (2026-12-23): default fixture project has a stored
    // photo plus a legacy fileUrl-only photo that must never be used.
    getProject: async () => ({ id: "project-a", name: "Kitchen", projectFiles: [
      { id: "file-legacy", fileType: "photo", fileUrl: "https://example.invalid/legacy.jpg", fileName: "legacy.jpg", storagePath: null, createdAt: "2026-10-26T11:00:00Z" },
      { id: "file-photo", fileType: "photo", fileUrl: "", fileName: "kitchen.jpg", storagePath: "org-a/project-a/kitchen.jpg", createdAt: "2026-10-26T10:00:00Z" },
    ] }),
  };
  const api = Object.fromEntries(Object.entries({ ...base, ...overrides }).map(([method, fn]) => [method, async (...args: unknown[]) => { calls.push({ method, args }); return fn(...args); }]));
  const code = ts.transpileModule(readFileSync(new URL("./today-data.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const runtimeModule: { exports: Record<string, unknown> } = { exports: {} };
  vm.runInNewContext(code, { module: runtimeModule, exports: runtimeModule.exports, Date: FixtureDate, Intl, Map, Set, AbortSignal,
    require: (specifier: string) => {
      switch (specifier) {
        case "server-only": return {};
        case "react": return { cache: (fn: unknown) => fn };
        case "../../../app/domain/contracts": return { hasPermission, isSupportedRole, normalizeRole };
        case "@/lib/api": return { ...api, toInclusiveEndBoundary: (value: string) => new Date(Date.parse(value) - 1).toISOString() };
        // The cached getters are request-scoped React cache() wrappers
        // around the same three api reads (Fluid plan 2.2): in the VM
        // there is no request store, so the stub passes straight through
        // to the recording api fns, which keeps the call assertions
        // (method names, token args) identical to the pre-cache loader.
        case "@/lib/cached-org-reads": return {
          getCachedOrganizationSettings: (...args: unknown[]) => (api as Record<string, (...a: unknown[]) => Promise<unknown>>).getOrganizationSettings(...args),
          getCachedDispatchSummary: (...args: unknown[]) => (api as Record<string, (...a: unknown[]) => Promise<unknown>>).getDispatchSummary(...args),
          getCachedAthenaCapabilities: (...args: unknown[]) => (api as Record<string, (...a: unknown[]) => Promise<unknown>>).getAthenaCapabilities(...args),
        };
        case "@/lib/athena-estimate-handoff": return { buildAthenaEstimateIdentity };
        case "@/lib/session": return { getSessionToken: async () => authenticated ? "private-test-token" : null, getSession: async () => authenticated ? { sub: "user-a", email: "billy@example.test" } : null };
        case "@/components/dashboard/needs-attention-model": return attentionModel;
        case "./today-model": return todayModel;
        // The day-map geocode is stubbed to fail-soft null: the loader
        // fixture carries no site addresses, and the loader must stay
        // deterministic and offline. The pin cap comes from the real
        // module so the constant cannot drift from the stub.
        case "./geocode": return { geocodeAddress: async () => null };
        // Storage asset resolution stubbed to the private-proxy shape:
        // the loader must only accept accessMode "private-proxy".
        case "./storage": return { resolveProjectFileAssets: (projectId: string, files: Array<Record<string, unknown>>) => files.map((file) => ({ ...file, accessUrl: `/api/projects/${projectId}/files/${String(file.id)}`, accessMode: "private-proxy" })) };
        case "./today-map": return todayMap;
        case "./dashboard-weather": return dashboardWeather;
        default: throw new Error(`Unstubbed dependency ${specifier}`);
      }
    },
  });
  return { calls, run: runtimeModule.exports.loadTodayData as () => Promise<TodayData | null> };
}

test("actual loader preserves authenticated owner scope and never serializes credentials", async () => {
  const fixture = createLoader(); const data = await fixture.run(); assert.ok(data);
  assert.equal(data.viewer.presentation, "owner"); assert.equal(data.viewer.name, "Billy");
  assert.equal(data.generatedAt, FIXTURE_NOW);
  assert.equal(data.viewer.timeZone, "America/Indiana/Indianapolis"); assert.equal(data.companyName, "Acme");
  assert.equal(data.stats.find((stat) => stat.id === "active-jobs")?.value, 3);
  assert.equal(data.work[0].title, "Paint cabinets");
  // Hero photo: stored photo via private proxy; legacy fileUrl ignored.
  assert.equal(data.heroPhoto?.url, "/api/projects/project-a/files/file-photo");
  assert.equal(data.heroPhoto?.href, "/projects/project-a");
  assert.equal(data.viewer.userId, "user-a");
  // The optional photo read carries an abort signal (deadline reaches
  // the API fetch, not just a caller-side timeout).
  const heroCall = fixture.calls.find((call) => call.method === "getProject");
  assert.ok(heroCall?.args[2] instanceof AbortSignal);
  assert.equal(JSON.stringify(data).includes("example.invalid"), false);
  assert.ok(fixture.calls.every((call) => call.args[0] === "private-test-token"));
  assert.equal(JSON.stringify(data).includes("private-test-token"), false);
});

test("hero photo read starts in parallel with other Today reads, not serially after them", async () => {
  let heroStarted = false;
  let heroStartedBeforeTasksFinished = false;
  const fixture = createLoader("owner", {
    getProject: async () => {
      heroStarted = true;
      return { id: "project-a", name: "Kitchen", projectFiles: [
        { id: "file-photo", fileType: "photo", fileUrl: "", fileName: "kitchen.jpg", storagePath: "org-a/project-a/kitchen.jpg", createdAt: "2026-10-26T10:00:00Z" },
      ] };
    },
    listOrganizationProjectTasks: async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      heroStartedBeforeTasksFinished = heroStarted;
      return [];
    },
  });
  const data = await fixture.run(); assert.ok(data);
  assert.equal(heroStartedBeforeTasksFinished, true);
  assert.equal(data.heroPhoto?.url, "/api/projects/project-a/files/file-photo");
});

test("stalled hero photo read is cancelled at its deadline and loaded records survive", async () => {
  const fixture = createLoader("owner", {
    // Never resolves on its own; only the abort signal ends it, the
    // way a stalled endpoint behaves behind fetch.
    getProject: (...args: unknown[]) => new Promise((_resolve, reject) => {
      const signal = args[2] as AbortSignal;
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
  });
  const started = Date.now();
  const data = await fixture.run(); assert.ok(data);
  const elapsed = Date.now() - started;
  assert.equal(data.heroPhoto, null);
  assert.equal(data.work.length, 1);
  assert.equal(data.work[0].title, "Paint cabinets");
  // Bounded by the 1s hero deadline (S094 tightening), not the stalled endpoint.
  assert.ok(elapsed >= 900 && elapsed < 2500, `elapsed ${elapsed}ms`);
});

test("actual field loader skips commercial, organization-task, approval and manager-conflict reads", async () => {
  const fixture = createLoader("technician"); const data = await fixture.run(); assert.ok(data);
  assert.equal(data.viewer.presentation, "field"); assert.equal(data.work[0].href, "/field?job=job-a");
  for (const method of ["listOrganizationProjectTasks", "listProposalQueue", "listEstimateQueue", "listInvoiceQueue", "listAthenaApprovals", "getScheduleConflicts"]) assert.equal(fixture.calls.some((call) => call.method === method), false, method);
  assert.equal(data.stats.find((stat) => stat.id === "tasks-due")?.value, 0);
  assert.ok(data.sources.some((source) => source.id === "tasks" && source.state === "ready"));
  assert.ok(data.sources.some((source) => source.id === "task-writes" && source.state === "restricted"));
});

test("actual loader rejects missing identity and unsupported roles before operational queue reads", async () => {
  const anonymous = createLoader("owner", {}, false); assert.equal(await anonymous.run(), null); assert.equal(anonymous.calls.length, 0);
  const unknown = createLoader("unknown-role"); assert.equal(await unknown.run(), null); assert.equal(unknown.calls.some((call) => call.method.startsWith("list")), false);
});

test("actual loader keeps schedule usable after an independent queue failure and marks attention unknown", async () => {
  const fixture = createLoader("owner", { listProposalQueue: async () => { throw new Error("network unavailable"); } });
  const data = await fixture.run(); assert.ok(data); assert.equal(data.work.length, 1);
  assert.equal(data.stats.find((stat) => stat.id === "active-jobs")?.value, 3);
  assert.equal(data.stats.find((stat) => stat.id === "attention")?.value, null);
  assert.ok(data.sources.some((source) => source.id === "proposals" && source.state === "unavailable"));
});

test("actual loader marks bounded queues partial and excludes passive or settled records", async () => {
  const invoice = { id: "invoice", projectId: "p", projectName: "Kitchen", customerName: "Customer", documentNumber: 1, status: "paid", balanceDue: 0, amount: 100, paidAmount: 100, dueDate: "2020-01-01T00:00:00Z", updatedAt: "2020-01-01T00:00:00Z" };
  const proposal = { id: "proposal", projectId: "p", projectName: "Kitchen", customerName: "Customer", status: "draft", amount: 100, contractId: null, sentAt: null, updatedAt: "2020-01-01T00:00:00Z" };
  const fixture = createLoader("owner", { listInvoiceQueue: async () => ({ items: [invoice], total: 100, nextCursor: "cursor" }), listProposalQueue: async () => ({ items: [proposal], total: 1, nextCursor: null }) });
  const data = await fixture.run(); assert.ok(data); assert.equal(data.attention.length, 0);
  assert.equal(data.stats.find((stat) => stat.id === "attention")?.value, null);
  assert.ok(data.sources.some((source) => source.id === "invoices-coverage" && source.state === "partial"));
});

test("disabled Athena skips pending approvals and does not advertise active capability", async () => {
  const fixture = createLoader("owner", { getAthenaCapabilities: async () => ({ kernelEnabled: false }) });
  const data = await fixture.run(); assert.ok(data); assert.equal(data.athenaEnabled, false);
  assert.equal(fixture.calls.some((call) => call.method === "listAthenaApprovals"), false);
  assert.equal(data.stats.find((stat) => stat.id === "approvals")?.value, null);
});

test("Athena capability failure makes owner approval and total attention unknown", async () => {
  const fixture = createLoader("owner", { getAthenaCapabilities: async () => { throw new Error("timeout"); } });
  const data = await fixture.run(); assert.ok(data);
  assert.equal(data.stats.find((stat) => stat.id === "attention")?.value, null);
  assert.ok(data.sources.some((source) => source.id === "approvals" && source.state === "unavailable"));
  assert.equal(fixture.calls.some((call) => call.method === "listAthenaApprovals"), false);
});

test("real upcoming schedule remains separate from today's work and excludes terminal jobs", async () => {
  const future = { id: "job-next", title: "Future cabinet install", jobNumber: "J2", status: "scheduled", archivedAt: null, scheduledStart: "2026-10-28T12:00:00Z", scheduledEnd: "2026-10-28T16:00:00Z", project: { id: "project-a", name: "Kitchen" }, customer: null, assignedTechnicians: [{ userId: "user-a", name: "Billy" }], isOverdue: false };
  const fixture = createLoader("owner", { listJobsForDispatch: async (_token, params) => {
    const range = params as { scheduledFrom: string };
    return range.scheduledFrom === "2026-10-27T04:00:00Z" ? { items: [future, { ...future, id: "closed", status: "completed" }], total: 2 } : { items: [], total: 0 };
  } });
  const data = await fixture.run(); assert.ok(data);
  assert.equal(data.work.length, 0);
  assert.equal(data.upcoming?.length, 1);
  assert.equal(data.upcoming?.[0].title, "Future cabinet install");
  assert.equal(data.stats.find((stat) => stat.id === "people")?.value, 0);
  const upcomingRead = fixture.calls.find((call) => call.method === "listJobsForDispatch" && (call.args[1] as { scheduledFrom: string }).scheduledFrom === "2026-10-27T04:00:00Z");
  assert.equal((upcomingRead?.args[1] as { scheduledTo: string }).scheduledTo, "2026-11-02T04:59:59.999Z");
  assert.ok(data.sources.some((source) => source.id === "site-visits" && source.state === "restricted"));
  assert.ok(data.sources.some((source) => source.id === "crew-groups" && source.state === "restricted"));
});


test("upcoming work excludes already-started multi-day jobs returned by overlap filtering", async () => {
  // The jobs endpoint's scheduledFrom is overlap-based (#1396): an active
  // job that started today and runs past tomorrow's midnight comes back in
  // the upcoming query. It is today's work, not "Coming up", and must not
  // crowd out genuinely future commitments.
  const ongoing = { id: "job-ongoing", title: "Ongoing remodel", jobNumber: "J0", status: "in_progress", archivedAt: null, scheduledStart: "2026-10-26T12:00:00Z", scheduledEnd: "2026-10-29T16:00:00Z", project: { id: "project-a", name: "Kitchen" }, customer: null, assignedTechnicians: [], isOverdue: false };
  const future = { id: "job-next", title: "Future cabinet install", jobNumber: "J2", status: "scheduled", archivedAt: null, scheduledStart: "2026-10-28T12:00:00Z", scheduledEnd: "2026-10-28T16:00:00Z", project: { id: "project-a", name: "Kitchen" }, customer: null, assignedTechnicians: [], isOverdue: false };
  const fixture = createLoader("owner", { listJobsForDispatch: async (_token, params) => {
    const range = params as { scheduledFrom: string };
    return range.scheduledFrom === "2026-10-27T04:00:00Z" ? { items: [ongoing, future], total: 2 } : { items: [], total: 0 };
  } });
  const data = await fixture.run(); assert.ok(data);
  assert.equal(data.upcoming?.length, 1);
  assert.equal(data.upcoming?.[0].title, "Future cabinet install");
});

test("stored midnight UTC task deadline preserves its calendar day in Indiana and positive timezones", () => {
  const task = { status: "todo", dueDate: "2026-10-26T00:00:00.000Z" };
  // Both users are on October 26 locally, despite the deadline instant being Oct 25 in Indiana.
  for (const zone of ["America/Indiana/Indianapolis", "Asia/Tokyo"]) {
    assert.equal(taskDueBucket(task, "2026-10-26T12:00:00Z", zone), "today");
    assert.equal(isTodayTask(task, "2026-10-26T12:00:00Z", zone), true);
    assert.equal(taskNeedsAttention(task, "2026-10-26T12:00:00Z", zone), false);
  }
  assert.equal(taskDueBucket(task, "2026-10-27T02:00:00Z", "America/Indiana/Indianapolis"), "today");
  assert.equal(taskDueBucket(task, "2026-10-27T05:00:00Z", "America/Indiana/Indianapolis"), "overdue");
  assert.equal(taskDueBucket(task, "2026-10-26T16:00:00Z", "Asia/Tokyo"), "overdue");
});

test("actual loader reconciles midnight-UTC task KPI, work list and attention to the stored due day", async () => {
  for (const timeZone of ["America/Indiana/Indianapolis", "Asia/Tokyo"]) {
    const storedDay = todayDateKey(FIXTURE_NOW, timeZone);
    const fixture = createLoader("owner", {
      getOrganizationSettings: async () => ({ currentRole: "owner", currentUserId: "user-a", settings: { companyName: "Acme", timezone: timeZone }, teamMembers: [] }),
      listOrganizationProjectTasks: async () => [{ id: "task-midnight", projectId: "project-a", projectName: "Kitchen", title: "Finish trim", status: "todo", priority: "medium", assignedTo: "Billy", dueDate: `${storedDay}T00:00:00.000Z`, updatedAt: "2026-10-20T00:00:00Z" }],
    });
    const data = await fixture.run(); assert.ok(data);
    assert.equal(data.stats.find((stat) => stat.id === "tasks-due")?.value, 1, timeZone);
    assert.equal(data.work.filter((item) => item.kind === "task").length, 1, timeZone);
    assert.equal(data.attention.some((item) => item.id === "task-task-midnight"), false, timeZone);
  }
});

function jobFixture(id: string, scheduledStart: string | null, extra: Record<string, unknown> = {}) {
  return { id, title: `Work ${id}`, jobNumber: id, status: "on_site", archivedAt: null, scheduledStart, scheduledEnd: null,
    project: { id: "project-a", name: "Kitchen" }, customer: null, assignedTechnicians: [{ userId: "user-a", name: "Billy" }],
    isOverdue: true, isUnassigned: false, needsAttention: true, ...extra };
}

test("overdue attention includes unfinished prior-day jobs, dedupes today's overlap and retains assigned field routes", async () => {
  const prior = jobFixture("prior", "2026-10-25T12:00:00Z");
  const current = jobFixture("current", "2026-10-26T10:00:00Z");
  for (const role of ["owner", "technician"]) {
    const fixture = createLoader(role, { listJobsForDispatch: async (_token, params) => {
      const filter = params as { needsAttention?: boolean; scheduledFrom?: string };
      return filter.needsAttention ? { items: [prior, current, prior], total: 3 }
        : filter.scheduledFrom === "2026-10-26T04:00:00Z" ? { items: [current], total: 1 } : { items: [], total: 0 };
    } });
    const data = await fixture.run(); assert.ok(data);
    assert.equal(data.attention.filter((item) => item.source === "Jobs").length, 2);
    assert.equal(data.attention.filter((item) => item.id === "job-overdue-current").length, 1);
    const oldJob = data.attention.find((item) => item.id === "job-overdue-prior"); assert.ok(oldJob);
    assert.equal(oldJob.dueAt, "2026-10-25T12:00:00Z");
    assert.equal(oldJob.href, role === "technician" ? "/field?job=prior" : "/dispatch?view=all&q=prior");
    assert.equal(data.work.some((item) => item.id === "job-prior"), false);
    const read = fixture.calls.find((call) => call.method === "listJobsForDispatch" && (call.args[1] as { needsAttention?: boolean }).needsAttention);
    assert.ok(read);
    assert.equal((read.args[1] as { scheduledFrom?: string }).scheduledFrom, undefined);
    assert.equal((read.args[1] as { scheduledTo: string }).scheduledTo, FIXTURE_NOW);
    assert.ok(data.sources.some((source) => source.id === "jobs-overdue" && source.state === "ready"));
  }
});

test("broad needsAttention candidates do not invent overdue exceptions for unassigned or unscheduled jobs", async () => {
  const candidates = [
    jobFixture("unassigned", "2026-10-25T10:00:00Z", { isOverdue: false, isUnassigned: true }),
    jobFixture("unscheduled", null, { isOverdue: false, status: "unscheduled" }),
    jobFixture("complete", "2026-10-25T10:00:00Z", { status: "completed" }),
    jobFixture("archived", "2026-10-25T10:00:00Z", { archivedAt: "2026-10-25T11:00:00Z" }),
  ];
  const fixture = createLoader("owner", { listJobsForDispatch: async (_token, params) => ({ items: (params as { needsAttention?: boolean }).needsAttention ? candidates : [], total: (params as { needsAttention?: boolean }).needsAttention ? candidates.length : 0 }) });
  const data = await fixture.run(); assert.ok(data);
  assert.equal(data.attention.length, 0);
  assert.equal(data.stats.find((stat) => stat.id === "attention")?.value, 0);
});

test("bounded overdue candidate pagination marks Needs You unknown rather than a complete count", async () => {
  const prior = jobFixture("prior", "2026-10-25T12:00:00Z");
  const fixture = createLoader("owner", { listJobsForDispatch: async (_token, params) => (params as { needsAttention?: boolean }).needsAttention
    ? { items: Array.from({ length: 100 }, () => prior), total: 501 } : { items: [], total: 0 } });
  const data = await fixture.run(); assert.ok(data);
  const reads = fixture.calls.filter((call) => call.method === "listJobsForDispatch" && (call.args[1] as { needsAttention?: boolean }).needsAttention);
  assert.equal(reads.length, 5);
  assert.equal(data.attention.length, 1);
  assert.equal(data.stats.find((stat) => stat.id === "attention")?.value, null);
  assert.ok(data.sources.some((source) => source.id === "jobs-overdue-coverage" && source.state === "partial"));
});

test("an overdue-read failure leaves today's schedule usable and aggregate attention unknown", async () => {
  const current = jobFixture("current", "2026-10-26T10:00:00Z", { isOverdue: false });
  const fixture = createLoader("owner", { listJobsForDispatch: async (_token, params) => {
    if ((params as { needsAttention?: boolean }).needsAttention) throw new Error("overdue read offline");
    return { items: [current], total: 1 };
  } });
  const data = await fixture.run(); assert.ok(data);
  assert.equal(data.work.length, 1);
  assert.equal(data.stats.find((stat) => stat.id === "attention")?.value, null);
  assert.ok(data.sources.some((source) => source.id === "jobs-overdue" && source.state === "unavailable"));
});


test("manager scheduled, overdue and upcoming Jobs navigate to the canonical filtered Dispatch source", async () => {
  const job = jobFixture("specific", "2026-10-26T10:00:00Z", { jobNumber: "JOB #42/A&B" });
  // Upcoming is future-start only (#1396 overlap filtering): the same job
  // starting tomorrow is what that read returns for its href assertion.
  const upcomingJob = { ...job, scheduledStart: "2026-10-28T10:00:00Z" };
  const fixture = createLoader("owner", { listJobsForDispatch: async (_token, params) => {
    const range = params as { scheduledFrom?: string };
    return { items: [range.scheduledFrom === "2026-10-27T04:00:00Z" ? upcomingJob : job], total: 1 };
  } });
  const data = await fixture.run(); assert.ok(data);
  const destination = "/dispatch?view=all&q=JOB%20%2342%2FA%26B";
  assert.equal(data.work.find((item) => item.kind === "job")?.href, destination);
  assert.equal(data.upcoming?.[0].href, destination);
  assert.equal(data.attention.find((item) => item.source === "Jobs")?.href, destination);
  assert.equal(JSON.stringify(data).includes("tab=jobs"), false);
});

test("task mutation targets come from the source record and completed refreshes clear work and attention", async () => {
  const task = { id: "task-saved", projectId: "project-a", projectName: "Kitchen", title: "Inspect flashing", status: "blocked", priority: "high", assignedTo: "Office", dueDate: "2026-10-26T00:00:00.000Z", updatedAt: FIXTURE_NOW };
  const { run } = createLoader("dispatcher", { listOrganizationProjectTasks: async () => [task] });
  const before = (await run())!;
  assert.deepEqual(JSON.parse(JSON.stringify(before.attention[0].task)), { taskId: task.id, projectId: task.projectId, projectName: task.projectName, status: "blocked", updatedAt: FIXTURE_NOW });
  assert.equal(before.attention[0].status, "blocked");
  assert.equal(before.work.find(item => item.id === `task-${task.id}`)?.task?.taskId, task.id);
  task.status = "completed";
  const after = (await run())!;
  assert.equal(after.attention.some(item => item.id === `task-${task.id}`), false);
  assert.equal(after.work.some(item => item.id === `task-${task.id}`), false);
  assert.equal(after.stats.find(item => item.id === "tasks-due")?.value, 0);
  assert.equal(after.stats.find(item => item.id === "attention")?.value, 0);
});


test("field tasks use active job scope, stored due day and read-only source navigation", async () => {
  const task = { id: "shared-task", jobId: "job-a", projectId: "project-a", projectName: "Kitchen", jobTitle: "Paint cabinets", title: "Collect materials", status: "blocked", priority: "high", assignedTo: "Another crew member", dueDate: "2026-10-26T00:00:00Z", updatedAt: FIXTURE_NOW };
  const fixture = createLoader("technician", { listAssignedJobTasks: async () => [task, { ...task, id: "ordinary", status: "todo", dueDate: null }] });
  const data = await fixture.run(); assert.ok(data);
  assert.equal(data.stats.find((stat) => stat.id === "tasks-due")?.value, 1);
  const work = data.work.filter((row) => row.kind === "task"); assert.equal(work.length, 2);
  assert.ok(work.every((row) => row.href === "/field?job=job-a" && !row.task));
  const item = data.attention.find((row) => row.id === "task-shared-task"); assert.ok(item);
  assert.equal(item.source, "Job tasks"); assert.equal(item.task, undefined);
  assert.equal(item.action, "Open assigned job");
  assert.equal(data.attention.some((row) => row.id === "task-ordinary"), false);
  assert.equal(fixture.calls.filter((call) => call.method === "listAssignedJobTasks").length, 1);
});

test("field task failure preserves jobs and marks task counts unknown", async () => {
  for (const load of [async () => { throw new Error("network unavailable"); }, async () => [{ id: "missing-job", status: "todo" }]]) {
    const data = await createLoader("technician", { listAssignedJobTasks: load }).run(); assert.ok(data);
    assert.ok(data.work.some((row) => row.kind === "job"));
    assert.equal(data.stats.find((stat) => stat.id === "tasks-due")?.value, null);
    assert.ok(data.sources.some((source) => source.id === "tasks" && source.state === "unavailable"));
  }
});

test("capped field task results do not claim an exact total", async () => {
  const data = await createLoader("technician", { listAssignedJobTasks: async () => Array.from({ length: 50 }, (_, i) => ({ id: String(i), jobId: "job-a", title: "Shared task", projectName: "Kitchen", status: "todo", dueDate: "2026-10-26T00:00:00Z" })) }).run(); assert.ok(data);
  assert.equal(data.stats.find((stat) => stat.id === "tasks-due")?.value, null);
  assert.ok(data.sources.some((source) => source.id === "tasks-coverage" && source.state === "partial"));
});


test("field loader grants edit targets only to explicit personal identity on assigned Jobs", async () => {
  const base = { id: "own", projectId: "project-a", jobId: "job-a", projectName: "Kitchen", title: "Inspect", status: "blocked", assignedTo: "Same display name", updatedAt: FIXTURE_NOW };
  const data = await createLoader("technician", { listAssignedJobTasks: async () => [{ ...base, assignedUserId: "user-a", canUpdateStatus: true }, { ...base, id: "other", assignedUserId: "other" }, { ...base, id: "legacy" }] }).run(); assert.ok(data);
  const own = data.work.find(row => row.id === "task-own"); assert.equal(own?.task?.access, "assigned-field"); assert.equal(own?.task?.jobId, "job-a");
  assert.equal(data.work.find(row => row.id === "task-other")?.task, undefined);
  assert.equal(data.work.find(row => row.id === "task-legacy")?.task, undefined);
});

test("actual loader surfaces due deposit milestones in attention without billing them", async () => {
  const milestone = {
    id: "milestone-a", planId: "plan-a", sortOrder: 0, kind: "deposit", label: "Deposit",
    amountCents: 213152, displayAmountDollars: 2132, dueTrigger: "on_acceptance", dueDate: null,
    dueAt: FIXTURE_NOW, status: "due", invoiceId: null, paidCents: 0, balanceCents: 213152,
    unappliedCents: 0, waiveReason: null, notes: null, changeOrderId: null, projectId: "project-a",
    projectName: "Kitchen", customerName: "Customer", proposalId: "proposal-a",
  };
  const fixture = createLoader("owner", { listDueBillingMilestones: async () => [milestone] });
  const data = await fixture.run(); assert.ok(data);
  const item = data.attention.find((entry) => entry.id === "billing-milestone-milestone-a");
  assert.equal(item?.title, "Deposit due · Kitchen");
  assert.equal(item?.balanceDue, 2131.52);
  assert.equal(item?.href, "/projects/project-a#billing-plan-plan-a");
  assert.equal(item?.action, "Create invoice");
});

test("actual loader marks due-milestone read failures unavailable, not empty (S102)", async () => {
  const fixture = createLoader("owner", {
    listDueBillingMilestones: async () => { throw new Error("billing milestones 500"); },
  });
  const data = await fixture.run(); assert.ok(data);
  assert.ok(data.sources.some((source) => source.id === "billing-milestones" && source.state === "unavailable"));
});
