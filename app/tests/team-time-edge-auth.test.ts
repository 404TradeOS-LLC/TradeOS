import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import ts from "typescript";

// Exercise the source-controlled staging v6-derived candidate without
// live credentials or network. DB calls use a fake BYPASSRLS service key, so
// all denials below must come from the function's authorization logic.
const edgeSource = readFileSync(
  resolve(__dirname, "../../supabase/functions/team-time/index.ts"), "utf8",
);
const orgA = "10000000-0000-4000-8000-000000000001";
const orgB = "20000000-0000-4000-8000-000000000002";
const userA = "10000000-0000-4000-8000-000000000011";
const userB = "20000000-0000-4000-8000-000000000021";
const jobA = "10000000-0000-4000-8000-000000000081";
const shiftA = "10000000-0000-4000-8000-000000000111";
const shareId = "10000000-0000-4000-8000-000000000121";
const shiftB = "20000000-0000-4000-8000-000000000112";
const rosterRoles = ["owner", "admin", "manager", "dispatcher", "technician"];
const rosterMemberId = (i: number) => `30000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

type Call = { table: string; method: string; orgFilter: string | null; key: string | null; offset: string | null; query: string };
function harness({
  actorId = userA, role = "technician", membershipOrg = orgA,
  assigned = false, shiftsCount = 0, assignmentDeclined = false, distinctJobs = 0, modernKeys = false, rosterSize = 0, gpsShift = false, stoppedShare = false, gpsPoints = 0,
}: {
  actorId?: string; role?: string; membershipOrg?: string; assigned?: boolean; shiftsCount?: number; assignmentDeclined?: boolean; distinctJobs?: number; modernKeys?: boolean; rosterSize?: number; gpsShift?: boolean; stoppedShare?: boolean; gpsPoints?: number;
} = {}) {
  // Fixture job IDs the bootstrap can discover through assignments/shifts.
  // Distinct valid UUIDs so the jobs in-list filter is meaningful.
  const fixtureJobIds = distinctJobs > 0
    ? Array.from({length: distinctJobs}, (_, i) => `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`)
    : [jobA];
  const rosterMembers = Array.from({length: rosterSize}, (_, i) => ({
    user_id: rosterMemberId(i),
    role: rosterRoles[i % rosterRoles.length],
    org_id: membershipOrg,
    status: "active",
  }));
  const rosterProfiles = Array.from({length: rosterSize}, (_, i) => ({
    org_id: membershipOrg,
    user_id: rosterMemberId(i),
    active: i % 5 !== 4,
    worker_type: i % 2 === 0 ? "employee" : "subcontractor",
  }));
  let handle: ((request: Request) => Promise<Response>) | undefined;
  const calls: Call[] = [];
  const authCalls: { key: string | null }[] = [];
  const transport = async (input: URL | string, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(String(input));
    if (u.pathname === "/auth/v1/user") {
      authCalls.push({ key: new Headers(init.headers).get("apikey") });
      return Response.json({ id: actorId });
    }
    if (!u.pathname.startsWith("/rest/v1/")) throw new Error("Unexpected upstream path");
    const table = u.pathname.slice("/rest/v1/".length);
    const h = new Headers(init.headers);
    calls.push({ table, method: init.method ?? "GET", orgFilter: u.searchParams.get("org_id"), key: h.get("apikey"), offset: u.searchParams.get("offset"), query: u.search });
    if (table === "users") {
      const wanted = u.searchParams.get("id");
      if (wanted && wanted.startsWith("in.(") && wanted.endsWith(")")) {
        const ids = wanted.slice(4, -1).split(",").filter(Boolean);
        const rows = ids.map((id) => {
          const idx = rosterMembers.findIndex((m) => m.user_id === id);
          return idx >= 0
            ? { id, full_name: `Member ${idx}`, is_active: true }
            : { id, full_name: "Test Worker", is_active: true };
        });
        const offset = Number(u.searchParams.get("offset") ?? "0");
        const limit = Number(u.searchParams.get("limit") ?? "200");
        return Response.json(rows.slice(offset, offset + limit));
      }
      return Response.json([{ id: actorId, auth_subject: actorId, full_name: "Test Worker", is_active: true }]);
    }
    if (table === "organization_memberships") {
      const wantedOrg = u.searchParams.get("org_id");
      if (wantedOrg && wantedOrg !== `eq.${membershipOrg}`) return Response.json([]);
      const wantedUser = u.searchParams.get("user_id");
      if (wantedUser) {
        if (wantedUser.startsWith("in.(") && wantedUser.endsWith(")")) {
          // Honor the id in-list filter like real PostgREST: every listed
          // member is active, so the GPS membership filter can pass.
          const ids = wantedUser.slice(4, -1).split(",").filter(Boolean);
          const offset = Number(u.searchParams.get("offset") ?? "0");
          const limit = Number(u.searchParams.get("limit") ?? "200");
          return Response.json(ids.slice(offset, offset + limit).map((user_id) => ({ org_id: membershipOrg, role: "technician", user_id, status: "active" })));
        }
        if (wantedUser !== `eq.${actorId}`) return Response.json([]);
        return Response.json([{ org_id: membershipOrg, role, user_id: actorId, status: "active" }]);
      }
      // Roster read (no user filter): paginate the roster fixture when set.
      if (rosterSize > 0) {
        const offset = Number(u.searchParams.get("offset") ?? "0");
        const limit = Number(u.searchParams.get("limit") ?? "200");
        return Response.json(rosterMembers.slice(offset, offset + limit));
      }
      return Response.json([{ org_id: membershipOrg, role, user_id: actorId, status: "active" }]);
    }
    if (table === "team_time_profiles") {
      const wantedUser = u.searchParams.get("user_id");
      if (wantedUser) return Response.json([{org_id: membershipOrg, user_id: actorId, active: true, worker_type:"employee"}]);
      if (rosterSize > 0) {
        const offset = Number(u.searchParams.get("offset") ?? "0");
        const limit = Number(u.searchParams.get("limit") ?? "200");
        return Response.json(rosterProfiles.slice(offset, offset + limit));
      }
      return Response.json([{org_id: membershipOrg, user_id: actorId, active: true, worker_type:"employee"}]);
    }
    if (table === "jobs") {
      // Honor the id=in.(...) filter like real PostgREST: only matching rows
      // come back, so a test cannot pass while requesting one job and
      // receiving hundreds.
      const wanted = u.searchParams.get("id");
      const wantedIds = wanted && wanted.startsWith("in.(") && wanted.endsWith(")")
        ? new Set(wanted.slice(4, -1).split(",").filter(Boolean))
        : null;
      const rows = fixtureJobIds
        .filter((id) => !wantedIds || wantedIds.has(id))
        .map((id) => ({ id, org_id: membershipOrg, title: id === jobA ? "Assigned Job" : `Job ${id}` }));
      const offset = Number(u.searchParams.get("offset") ?? "0");
      const limit = Number(u.searchParams.get("limit") ?? "200");
      return Response.json(rows.slice(offset, offset + limit));
    }
    if (table === "job_assignments") {
      if (assignmentDeclined) return Response.json(u.searchParams.get("declined_at") === "is.null" ? [] : [{ id: "10000000-0000-4000-8000-000000000099", user_id: actorId, job_id: jobA }]);
      const rows = assigned ? fixtureJobIds.map((jobId, i) => ({ id: `assignment-${i}`, user_id: actorId, job_id: jobId })) : [];
      const offset = Number(u.searchParams.get("offset") ?? "0");
      const limit = Number(u.searchParams.get("limit") ?? "200");
      return Response.json(rows.slice(offset, offset + limit));
    }
    if (table === "rpc/stop_team_time_location") return new Response(null, { status: 204 });
    if (table === "team_time_live_locations") {
      if (init.method === "GET" && gpsPoints > 0) {
        // One fresh point per distinct worker, honoring limit/offset like
        // real PostgREST so the 201st point is only visible on page two.
        const offset = Number(u.searchParams.get("offset") ?? "0");
        const limit = Number(u.searchParams.get("limit") ?? "200");
        return Response.json(Array.from({length: Math.max(0, Math.min(limit, gpsPoints - offset))}, (_, i) => {
          const n = offset + i;
          return {
            shift_id: `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
            latitude: 39.4, longitude: -87.4, accuracy_meters: 12,
            seen_at: new Date().toISOString(),
            shift: { org_id: membershipOrg, worker_user_id: rosterMemberId(n), job_id: jobA },
          };
        }));
      }
      return Response.json(init.method === "GET" || (stoppedShare && init.method === "POST") ? [] : [{ shift_id: shiftA }]);
    }
    if (table === "team_time_shifts") {
      if (gpsShift && u.searchParams.get("id") === `eq.${shiftA}` && u.searchParams.get("org_id") === `eq.${membershipOrg}`) {
        return Response.json([{ id: shiftA, org_id: membershipOrg, worker_user_id: userA, job_id: jobA, status: "open", ended_at: null }]);
      }
      const offset = Number(u.searchParams.get("offset") ?? "0");
      const limit = Number(u.searchParams.get("limit") ?? "200");
      const remaining = Math.max(0, shiftsCount - offset);
      return Response.json(Array.from({length: Math.min(limit,remaining)}, (_,i) => ({
        id: `shift-${offset + i}`, org_id: membershipOrg,
        worker_user_id: actorId, job_id: fixtureJobIds[0], status: "pending",
        started_at: "2026-10-30T10:00:00Z", ended_at: "2026-10-30T11:00:00Z",
      })));
    }
    if (table === "organizations") return Response.json([{ id: membershipOrg, name:"Test Org" }]);
    return Response.json([]);
  };
  const js = ts.transpileModule(edgeSource, {
    compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 },
    fileName: "supabase/functions/team-time/index.ts",
  }).outputText;
  vm.runInNewContext(js, {
    Deno: {
      env: { get: (name: string) => ({
        SUPABASE_URL: "https://qfbgdkbamfaasmtjfyru.supabase.co",
        SUPABASE_ANON_KEY: "test-publishable",
        SUPABASE_SERVICE_ROLE_KEY: "test-bypass-role",
        ...(modernKeys ? {
          SUPABASE_PUBLISHABLE_KEYS: '{"default":"test-modern-publishable"}',
          SUPABASE_SECRET_KEYS: '{"default":"test-modern-secret"}',
        } : {}),
      } as Record<string, string>)[name] ?? "" },
      serve: (fn: (request: Request) => Promise<Response>) => { handle = fn; },
    },
    fetch: transport,
    Request, Response, Headers, URL, Date, JSON, Set, Map, Object,
  }, { filename: "team-time-edge-v6.js", timeout: 5000 });
  if (!handle) throw new Error("Edge Function did not register its request handler");
  const handler = handle;
  const request = async (body: Record<string, unknown>, token = "test-token") => {
    const res = await handler(new Request("https://staging.supabase.co/functions/v1/team-time", {
      method: "POST", headers: {Authorization: `Bearer ${token}`, "Content-Type":"application/json"},
      body: JSON.stringify(body),
    }));
    return { status: res.status, payload: await res.json() };
  };
  return { request, calls, authCalls };
}

test("rejects a valid user's cross-organization selection before any Team & Time table read", async () => {
  const h = harness();
  const r = await h.request({action:"bootstrap",orgId:orgB});
  expect(r.status).toBe(403);
  expect(h.calls.some(c => c.table.startsWith("team_time_"))).toBe(false);
  expect(h.calls.every(c => c.key==="test-bypass-role")).toBe(true);
});

test("rejects an unassigned worker before creating a shift even if the job exists", async () => {
  const h = harness();
  const r = await h.request({action:"clock_in",orgId:orgA,jobId:jobA});
  expect(r.status).toBe(403);
  expect(h.calls.some(c => c.table==="job_assignments")).toBe(true);
  expect(h.calls.some(c => c.table==="team_time_shifts" && c.method==="POST")).toBe(false);
});

test("rejects a foreign shift ID under tenant-scoped lookup", async () => {
  const h = harness();
  const r = await h.request({action:"break_start",orgId:orgA,shiftId:shiftB});
  expect(r.status).toBe(404);
  expect(h.calls.filter(c => c.table==="team_time_shifts").every(c => c.orgFilter===`eq.${orgA}`)).toBe(true);
  expect(h.calls.every(c => c.method==="GET")).toBe(true);
});

test("rejects a non-supervisor's profile configuration and approval", async () => {
  const h = harness({role:"technician"});
  const profile = await h.request({action:"configure_profile",orgId:orgA,workerId:userB,workerType:"employee"});
  const approve = await h.request({action:"approve",orgId:orgA,shiftId:shiftB});
  expect(profile.status).toBe(403);
  expect(approve.status).toBe(403);
  expect(h.calls.some(c => c.method!=="GET")).toBe(false);
});

test("supervisor bootstrap pages beyond 100 shifts without dropping pending approvals or export rows", async () => {
  const h = harness({role:"manager",shiftsCount:201});
  const r = await h.request({action:"bootstrap",orgId:orgA});
  expect(r.status).toBe(200);
  const payload = r.payload as {shifts: unknown[]};
  expect(payload.shifts).toHaveLength(201);
  const pages=h.calls.filter(c=>c.table==="team_time_shifts");
  expect(pages.map(p=>p.offset)).toEqual(["0","200"]);
  expect(pages.every(p=>p.orgFilter===`eq.${orgA}`)).toBe(true);
  expect(pages.every(p=>p.key==="test-bypass-role")).toBe(true);
});

test("clock_in denies a declined assignment whose row still exists", async () => {
  const h = harness({assigned: true, assignmentDeclined: true});
  const r = await h.request({action:"clock_in",orgId:orgA,jobId:jobA});
  expect(r.status).toBe(403);
  expect(h.calls.some(c => c.table==="team_time_shifts" && c.method==="POST")).toBe(false);
  expect(h.calls.some(c => c.table==="job_assignments" && c.query.includes("declined_at=is.null"))).toBe(true);
});

test("bootstrap pages job metadata beyond the old 100-row page", async () => {
  const h = harness({role:"manager", assigned: true, distinctJobs: 250});
  const r = await h.request({action:"bootstrap",orgId:orgA});
  expect(r.status).toBe(200);
  const payload = r.payload as {jobs: unknown[]};
  expect(payload.jobs).toHaveLength(250);
  const jobCalls = h.calls.filter(c => c.table==="jobs");
  // Job IDs travel in bounded chunks, never one giant in-list.
  expect(jobCalls).toHaveLength(3);
  const chunkSizes = jobCalls.map(c => {
    const id = new URLSearchParams(c.query).get("id") ?? "";
    return id.startsWith("in.(") ? id.slice(4, -1).split(",").filter(Boolean).length : 0;
  });
  expect(chunkSizes.every(n => n > 0 && n <= 100)).toBe(true);
  expect(chunkSizes.reduce((a, b) => a + b, 0)).toBe(250);
  expect(jobCalls.every(c => c.key==="test-bypass-role")).toBe(true);
});

test("modern Supabase key maps are read as values, not environment names", async () => {
  const h = harness({modernKeys: true});
  const r = await h.request({action:"bootstrap",orgId:orgA});
  expect(r.status).toBe(200);
  // The publishable key feeds only the unrecorded /auth/v1/user call; the
  // secret key on every recorded REST call exercises the same key() path.
  const restCalls = h.calls.filter(c => c.key !== null);
  expect(restCalls.length).toBeGreaterThan(0);
  expect(restCalls.every(c => c.key === "test-modern-secret")).toBe(true);
  expect(h.authCalls).toHaveLength(1);
  expect(h.authCalls.every(a => a.key === "test-modern-publishable")).toBe(true);
});

test("supervisor bootstrap returns the full multi-page roster", async () => {
  const h = harness({role:"manager", rosterSize: 250});
  const r = await h.request({action:"bootstrap",orgId:orgA});
  expect(r.status).toBe(200);
  const payload = r.payload as {workers: {id:string,name:string,role:string,workerType:string,active:boolean}[]};
  expect(payload.workers).toHaveLength(250);
  const byId = new Map(payload.workers.map(w => [w.id, w]));
  for (let i = 0; i < 250; i++) {
    const w = byId.get(rosterMemberId(i));
    expect(w).toBeDefined();
    expect(w?.name).toBe(`Member ${i}`);
    expect(w?.role).toBe(rosterRoles[i % rosterRoles.length]);
    expect(w?.workerType).toBe(i % 2 === 0 ? "employee" : "subcontractor");
    expect(w?.active).toBe(i % 5 !== 4);
  }
  const rosterReads = h.calls.filter(c => c.table === "organization_memberships" && !c.query.includes("user_id="));
  expect(rosterReads.map(p => p.offset)).toEqual(["0", "200"]);
});

test("oversized workspace fails explicitly rather than exporting a partial 10000-row subset", async () => {
  const h = harness({role:"manager",shiftsCount:10001});
  const r = await h.request({action:"bootstrap",orgId:orgA});
  expect(r.status).toBe(503);
  expect((r.payload as {error:string}).error).toMatch(/too many time records/i);
  expect(h.calls.some(c=>c.table==="team_time_shifts"&&c.offset==="10000")).toBe(true);
});

test("rejects absent bearer token before any privileged database read", async () => {
  const h = harness();
  const res = await h.request({action:"bootstrap",orgId:orgA},"");
  expect(res.status).toBe(401);
  expect(h.calls).toHaveLength(0);
});

test("the live-source security contract retains server JWT checks and member/job scoping", () => {
  expect(edgeSource).toMatch(/\/auth\/v1\/user/);
  expect(edgeSource).toMatch(/organization_memberships/);
  expect(edgeSource).toMatch(/job_assignments/);
  expect(edgeSource).toMatch(/service_role|key\('secret'\)/);
  expect(edgeSource).not.toMatch(/Deno\.env\.get\('SUPABASE_SERVICE_ROLE_KEY'\).*console/);
});


test("only supervisors can read live positions and the query restricts open shifts to their organization", async () => {
  const worker = harness({ gpsShift: true });
  expect((await worker.request({ action: "location_list", orgId: orgA })).status).toBe(403);
  expect(worker.calls.some((call) => call.table === "team_time_live_locations")).toBe(false);
  const supervisor = harness({ role: "dispatcher" });
  expect((await supervisor.request({ action: "location_list", orgId: orgB })).status).toBe(403);
  expect((await supervisor.request({ action: "location_list", orgId: orgA })).status).toBe(200);
  const query = new URLSearchParams(supervisor.calls.find((call) => call.table === "team_time_live_locations")?.query);
  expect(query.get("shift.org_id")).toBe(`eq.${orgA}`);
  expect(query.get("shift.ended_at")).toBe("is.null");
  expect(query.get("seen_at")).toMatch(/^gte\./);
});

test("only the worker on the open assigned shift can start or refresh their share", async () => {
  const point = { orgId: orgA, shiftId: shiftA, shareId, latitude: 39.4, longitude: -87.4, accuracyMeters: 12 };
  const other = harness({ gpsShift: true, actorId: userB, role: "owner" });
  expect((await other.request({ action: "location_start", ...point })).status).toBe(403);
  expect(other.calls.some((call) => call.table === "team_time_live_locations")).toBe(false);
  const unassigned = harness({ gpsShift: true });
  expect((await unassigned.request({ action: "location_start", ...point })).status).toBe(403);
  const worker = harness({ gpsShift: true, assigned: true });
  expect((await worker.request({ action: "location_start", ...point, latitude: 91 })).status).toBe(400);
  expect((await worker.request({ action: "location_start", ...point })).status).toBe(200);
  expect((await worker.request({ action: "location_update", ...point })).status).toBe(200);
  expect((await worker.request({ action: "location_stop", orgId: orgA, shiftId: shiftA, shareId })).status).toBe(200);
  const queries = worker.calls.filter((call) => call.table === "team_time_live_locations");
  expect(queries.map((call) => call.method)).toEqual(["POST", "PATCH"]);
  expect(worker.calls.filter((call) => call.table === "rpc/stop_team_time_location").map((call) => call.method)).toEqual(["POST"]);
  for (const call of queries.slice(1)) {
    const query = new URLSearchParams(call.query);
    expect(query.get("shift_id")).toBe(`eq.${shiftA}`);
    expect(query.get("share_id")).toBe(`eq.${shareId}`);
  }
});


test("a start suppressed by the stopped-share fence returns conflict", async () => {
  const worker = harness({ gpsShift: true, assigned: true, stoppedShare: true });
  const response = await worker.request({
    action: "location_start", orgId: orgA, shiftId: shiftA, shareId, latitude: 39.4, longitude: -87.4, accuracyMeters: 12,
  });
  expect(response.status).toBe(409);
});

test("location_list returns the first 200 live positions with a truncation flag instead of failing at 201 points", async () => {
  const supervisor = harness({ role: "dispatcher", gpsPoints: 201 });
  const response = await supervisor.request({ action: "location_list", orgId: orgA });
  expect(response.status).toBe(200);
  const payload = response.payload as { locations: { shiftId: string }[]; truncated: boolean };
  expect(payload.locations).toHaveLength(200);
  expect(payload.truncated).toBe(true);
  // One bounded fetch, not the shared allRows pagination that throws 503
  // once the second page proves a 201st point exists.
  const reads = supervisor.calls.filter((call) => call.table === "team_time_live_locations");
  expect(reads).toHaveLength(1);
  expect(new URLSearchParams(reads[0].query).get("limit")).toBe("201");
});

test("location_list reports no truncation when the fresh points fit the bound", async () => {
  const supervisor = harness({ role: "dispatcher", gpsPoints: 3 });
  const response = await supervisor.request({ action: "location_list", orgId: orgA });
  expect(response.status).toBe(200);
  const payload = response.payload as { locations: unknown[]; truncated: boolean };
  expect(payload.locations).toHaveLength(3);
  expect(payload.truncated).toBe(false);
});

test("location_list returns a server-time reference so the panel ages points in the server clock domain", async () => {
  const supervisor = harness({ role: "dispatcher", gpsPoints: 3 });
  const response = await supervisor.request({ action: "location_list", orgId: orgA });
  expect(response.status).toBe(200);
  const payload = response.payload as { serverNow: unknown };
  expect(typeof payload.serverNow).toBe("string");
  const parsed = Date.parse(payload.serverNow as string);
  expect(Number.isFinite(parsed)).toBe(true);
  expect(Math.abs(parsed - Date.now())).toBeLessThan(60_000);
});
