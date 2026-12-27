import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUCKET,
  PRODUCTION_PROJECT_REF,
  STAGING_PROJECT_REF,
  isDenied,
  isLoopbackHostname,
  renderProbeReport,
  resolveConfig,
  runProbe,
} from "../storage-policy-matrix-probe.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, "..", "..");

const LOCAL_ENV = {
  POLICY_MATRIX_SUPABASE_URL: "http://127.0.0.1:54321",
  POLICY_MATRIX_ANON_KEY: "anon-key-fixture",
  POLICY_MATRIX_SERVICE_ROLE_KEY: "service-key-fixture",
};

function localConfig(overrides = {}) {
  const resolved = resolveConfig({ target: "local", env: LOCAL_ENV, ...overrides });
  assert.equal(resolved.ok, true);
  return resolved.config;
}

// Stateful in-memory stand-in for the Supabase Storage + Auth REST surface,
// implementing the declared shape: one private bucket, zero policies (anon
// and authenticated denied everywhere), service role allowed. `overrides`
// flips individual behaviors to prove the probe fails loud on drift.
function fakeSupabase(overrides = {}) {
  const objects = new Map();
  const users = new Map();
  const calls = [];
  const buckets = overrides.buckets ?? [{ id: BUCKET, name: BUCKET, public: false }];

  const json = (status, value) => ({ status, text: async () => JSON.stringify(value) });
  const raw = (status, text) => ({ status, text: async () => text });

  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url);
    const method = init.method ?? "GET";
    const bearer = (init.headers?.Authorization ?? "").replace("Bearer ", "");
    const principal =
      bearer === "service-key-fixture" ? "service" : bearer === "user-token-fixture" ? "authenticated" : "anon";
    calls.push({ method, path: parsed.pathname, principal });

    if (parsed.pathname === "/auth/v1/admin/users" && method === "POST") {
      const body = JSON.parse(init.body);
      users.set("user-1", body);
      return json(201, { id: "user-1", email: body.email });
    }
    if (parsed.pathname === "/auth/v1/token") {
      return json(200, { access_token: "user-token-fixture" });
    }
    if (parsed.pathname === "/auth/v1/admin/users/user-1" && method === "DELETE") {
      if (overrides.userDeleteFails) return json(500, { msg: "boom" });
      users.delete("user-1");
      return json(200, {});
    }
    if (parsed.pathname === "/storage/v1/bucket" && method === "GET") {
      return json(200, buckets);
    }
    if (parsed.pathname === "/storage/v1/bucket" && method === "POST") {
      const body = JSON.parse(init.body);
      buckets.push({ id: body.id, name: body.name, public: body.public });
      return json(200, { name: body.name });
    }
    const listMatch = parsed.pathname === `/storage/v1/object/list/${BUCKET}`;
    if (listMatch && method === "POST") {
      const { prefix } = JSON.parse(init.body);
      if (principal !== "service") {
        // Zero policies: RLS hides every row; list succeeds empty.
        return overrides.listLeaks
          ? json(200, [{ name: "probe.txt" }])
          : json(200, []);
      }
      const names = [...objects.keys()]
        .filter((key) => key.startsWith(`${prefix}/`))
        .map((key) => ({ name: key.slice(prefix.length + 1) }));
      return json(200, names);
    }
    const objectMatch = parsed.pathname.match(
      new RegExp(`^/storage/v1/object/(authenticated/|public/)?${BUCKET}/(.+)$`),
    );
    if (objectMatch && method === "GET") {
      const key = decodeURIComponent(objectMatch[2]);
      if (principal !== "service" && !overrides.downloadLeaks) {
        return json(objectMatch[1] === "public/" ? 400 : 403, { error: "denied" });
      }
      return objects.has(key) ? raw(200, objects.get(key)) : json(404, { error: "not found" });
    }
    if (objectMatch && method === "POST") {
      const key = decodeURIComponent(objectMatch[2]);
      if (principal !== "service" && !overrides.uploadAllowed) {
        return json(403, { error: "new row violates row-level security policy" });
      }
      if (objects.has(key) && init.headers["x-upsert"] !== "true") {
        return json(400, { error: "duplicate" });
      }
      objects.set(key, init.body);
      return json(200, { Key: `${BUCKET}/${key}` });
    }
    if (parsed.pathname === `/storage/v1/object/${BUCKET}` && method === "DELETE") {
      const { prefixes } = JSON.parse(init.body);
      if (principal !== "service" && !overrides.deleteAllowed) {
        return json(200, []); // RLS-filtered: zero rows deleted
      }
      const removed = [];
      for (const prefix of prefixes) {
        if (objects.delete(prefix)) removed.push({ name: prefix });
      }
      return json(200, removed);
    }
    return json(404, { error: `unhandled ${method} ${parsed.pathname}` });
  };

  return { fetchImpl, objects, users, calls, buckets };
}

test("staging config fails closed naming the owner-provisioned secrets until placed", () => {
  const resolved = resolveConfig({ target: "staging", env: {} });
  assert.equal(resolved.ok, false);
  assert.match(resolved.blockedReason, /STAGING_SUPABASE_ANON_KEY/);
  assert.match(resolved.blockedReason, /STAGING_SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(resolved.blockedReason, /owner must provision/);
  assert.match(resolved.blockedReason, /skip is not a pass/);
});

test("staging config pins the staging ref and never the production ref", () => {
  const resolved = resolveConfig({
    target: "staging",
    env: { STAGING_SUPABASE_ANON_KEY: "a", STAGING_SUPABASE_SERVICE_ROLE_KEY: "s" },
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.config.baseUrl, `https://${STAGING_PROJECT_REF}.supabase.co`);
  assert.notEqual(STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF);
  assert.equal(resolved.config.createBucket, false);
});

test("staging refuses --create-bucket (missing bucket must fail, not be created)", () => {
  const resolved = resolveConfig({
    target: "staging",
    createBucket: true,
    env: { STAGING_SUPABASE_ANON_KEY: "a", STAGING_SUPABASE_SERVICE_ROLE_KEY: "s" },
  });
  assert.equal(resolved.ok, false);
  assert.match(resolved.blockedReason, /local-only/);
});

test("local config refuses non-loopback hosts and names missing env", () => {
  const remote = resolveConfig({
    target: "local",
    env: { ...LOCAL_ENV, POLICY_MATRIX_SUPABASE_URL: `https://${PRODUCTION_PROJECT_REF}.supabase.co` },
  });
  assert.equal(remote.ok, false);
  assert.match(remote.blockedReason, /non-loopback/);
  const missing = resolveConfig({ target: "local", env: {} });
  assert.equal(missing.ok, false);
  assert.match(missing.blockedReason, /POLICY_MATRIX_SUPABASE_URL/);
});

test("isDenied requires a denial status and no payload bytes", () => {
  assert.equal(isDenied(403, "denied", "payload"), true);
  assert.equal(isDenied(200, "payload", "payload"), false);
  assert.equal(isDenied(403, "payload", "payload"), false);
  assert.equal(isDenied(500, "boom", "payload"), false);
});

test("declared shape passes the full matrix and cleans up objects and user", async () => {
  const fake = fakeSupabase();
  const result = await runProbe({ config: localConfig(), fetchImpl: fake.fetchImpl, runId: "unit-pass" });
  assert.equal(result.status, "pass", renderProbeReport(result));
  assert.equal(fake.objects.size, 0, "probe objects deleted");
  assert.equal(fake.users.size, 0, "synthetic user deleted");
  const surfaces = result.rows.map((entry) => entry.surface);
  for (const expected of [
    "bucket inventory",
    "service upload probe object",
    "anon download (authenticated URL)",
    "anon download (public URL)",
    "authenticated list probe prefix",
    "authenticated upload new object",
    "authenticated overwrite probe object (upsert)",
    "anon delete probe object",
    "cleanup: probe objects deleted and verified gone",
    "cleanup: synthetic authenticated user deleted",
  ]) {
    assert.ok(surfaces.includes(expected), `missing row: ${expected}`);
  }
});

test("local lane creates the declared private bucket when absent", async () => {
  const fake = fakeSupabase({ buckets: [] });
  const result = await runProbe({
    config: localConfig({ createBucket: true }),
    fetchImpl: fake.fetchImpl,
    runId: "unit-create",
  });
  assert.equal(result.status, "pass", renderProbeReport(result));
  assert.deepEqual(fake.buckets, [{ id: BUCKET, name: BUCKET, public: false }]);
});

test("a public bucket fails loud", async () => {
  const fake = fakeSupabase({ buckets: [{ id: BUCKET, name: BUCKET, public: true }] });
  const result = await runProbe({ config: localConfig(), fetchImpl: fake.fetchImpl, runId: "unit-public" });
  assert.equal(result.status, "fail");
  const row = result.rows.find((entry) => entry.surface.includes("public"));
  assert.equal(row.ok, false);
});

test("an anon/authenticated download leak fails and names the leak", async () => {
  const fake = fakeSupabase({ downloadLeaks: true });
  const result = await runProbe({ config: localConfig(), fetchImpl: fake.fetchImpl, runId: "unit-leak" });
  assert.equal(result.status, "fail");
  assert.ok(result.rows.some((entry) => !entry.ok && entry.actual.includes("PAYLOAD LEAKED")));
  assert.equal(fake.objects.size, 0, "cleanup still runs after failure");
  assert.equal(fake.users.size, 0, "user cleanup still runs after failure");
});

test("a rogue upload landing fails the prefix-contents row", async () => {
  const fake = fakeSupabase({ uploadAllowed: true });
  const result = await runProbe({ config: localConfig(), fetchImpl: fake.fetchImpl, runId: "unit-rogue" });
  assert.equal(result.status, "fail");
  const row = result.rows.find((entry) => entry.surface.includes("prefix contents"));
  assert.equal(row.ok, false);
  assert.equal(fake.objects.size, 0, "rogue objects are swept by cleanup");
});

test("a delete that actually removes the object fails the survival row", async () => {
  const fake = fakeSupabase({ deleteAllowed: true });
  const result = await runProbe({ config: localConfig(), fetchImpl: fake.fetchImpl, runId: "unit-delete" });
  assert.equal(result.status, "fail");
  assert.ok(result.rows.some((entry) => entry.surface.includes("delete probe object") && !entry.ok));
});

test("a list leak fails even though downloads stay denied", async () => {
  const fake = fakeSupabase({ listLeaks: true });
  const result = await runProbe({ config: localConfig(), fetchImpl: fake.fetchImpl, runId: "unit-list" });
  assert.equal(result.status, "fail");
  assert.ok(result.rows.some((entry) => entry.surface.includes("list probe prefix") && !entry.ok));
});

test("zero-policy inventory rows are enforced when supplied; unavailable inventory fails", async () => {
  const passing = {
    buckets: [{ id: BUCKET, name: BUCKET, public: false }],
    policies: [],
    rls: { objects: true, buckets: true },
  };
  const fake = fakeSupabase();
  const ok = await runProbe({
    config: localConfig(), fetchImpl: fake.fetchImpl, runId: "unit-inventory", inventory: passing,
  });
  assert.equal(ok.status, "pass", renderProbeReport(ok));
  assert.ok(ok.rows.some((entry) => entry.surface.includes("RLS policies")));

  const drifted = structuredClone(passing);
  drifted.policies = [{
    schemaname: "storage", tablename: "objects", policyname: "public read", cmd: "SELECT",
  }];
  const fake2 = fakeSupabase();
  const bad = await runProbe({
    config: localConfig(), fetchImpl: fake2.fetchImpl, runId: "unit-inventory-2", inventory: drifted,
  });
  assert.equal(bad.status, "fail");

  const fake3 = fakeSupabase();
  const blocked = await runProbe({
    config: localConfig(), fetchImpl: fake3.fetchImpl, runId: "unit-inventory-3", inventory: null,
  });
  assert.equal(blocked.status, "fail");
  assert.ok(blocked.rows.some((entry) => entry.actual.includes("BLOCKED")));
});

test("function inventory is resolved after declared-bucket creation", async () => {
  const fake = fakeSupabase({ buckets: [] });
  let providerCalls = 0;
  const result = await runProbe({
    config: localConfig({ createBucket: true }),
    fetchImpl: fake.fetchImpl,
    runId: "unit-inventory-late",
    inventory: () => {
      providerCalls += 1;
      // Mirrors the DB inventory: contains the bucket only if the probe
      // already created it via REST before resolving the provider.
      return {
        buckets: fake.calls.some((c) => c.method === "POST" && c.path === "/storage/v1/bucket")
          ? [{ id: BUCKET, name: BUCKET, public: false }]
          : [],
        policies: [],
        rls: { objects: true, buckets: true },
      };
    },
  });
  assert.equal(providerCalls, 1);
  assert.equal(result.status, "pass", renderProbeReport(result));
});

test("failed synthetic-user cleanup is a FAIL naming the sweep target, secrets never printed", async () => {
  const fake = fakeSupabase({ userDeleteFails: true });
  const result = await runProbe({ config: localConfig(), fetchImpl: fake.fetchImpl, runId: "unit-user" });
  assert.equal(result.status, "fail");
  const report = renderProbeReport(result);
  assert.match(report, /policy-matrix\+unit-user@example\.com/);
  assert.doesNotMatch(report, /anon-key-fixture|service-key-fixture|user-token-fixture/);
});

test("workflows wire the probe fail-closed with the declared secret names", () => {
  const staging = fs.readFileSync(
    path.join(repoRoot, ".github/workflows/storage-policy-matrix-staging-probe.yml"), "utf8",
  );
  assert.match(staging, /STAGING_SUPABASE_ANON_KEY/);
  assert.match(staging, /STAGING_SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(staging, /environment: staging/);
  assert.match(staging, /storage-policy-matrix-probe\.mjs --target staging/);
  assert.doesNotMatch(staging, /--create-bucket/);
  assert.doesNotMatch(staging, new RegExp(PRODUCTION_PROJECT_REF));

  const local = fs.readFileSync(
    path.join(repoRoot, ".github/workflows/storage-policy-matrix-local.yml"), "utf8",
  );
  assert.match(local, /supabase@2 start/);
  assert.match(local, /storage-policy-matrix-probe\.mjs --target local --create-bucket/);
  assert.match(local, /pull_request:/);
});

test("IPv6 loopback hostname is recognized with or without brackets", () => {
  assert.equal(isLoopbackHostname("[::1]"), true);
  assert.equal(isLoopbackHostname("::1"), true);
  assert.equal(isLoopbackHostname("127.0.0.1"), true);
  assert.equal(isLoopbackHostname("example.com"), false);
  const resolved = resolveConfig({
    target: "local",
    env: { ...LOCAL_ENV, POLICY_MATRIX_SUPABASE_URL: "http://[::1]:54321" },
  });
  assert.equal(resolved.ok, true);
});
