import assert from "node:assert/strict";
import test from "node:test";
import { runPreviewIssueSmoke, verifiedDeploymentToken } from "../lib/preview-issue-smoke.js";

const request = new Request("https://example.invalid/eve/v1/forge/preview-issue-smoke", { method: "POST" });
const env = { VERCEL: "1", VERCEL_ENV: "preview", VERCEL_PROJECT_ID: "prj_b0tmOrJMfK3l3XTqmuVu6O5ATtHw" };
const forbidden = () => assert.fail("unexpected auth or GitHub call");
const deploymentToken = async () => "mock-deployment-oidc";

test("production, local and other projects hide the smoke route before checking auth", async () => {
  for (const bad of [{ ...env, VERCEL_ENV: "production" }, { ...env, VERCEL: undefined }, { ...env, VERCEL_PROJECT_ID: "other" }]) {
    assert.equal((await runPreviewIssueSmoke(request, { env: bad, authenticate: forbidden, readIssue: forbidden })).status, 404);
  }
});

test("missing or invalid caller bearer is rejected by real Eve auth without GitHub access", async () => {
  const invalid = new Request(request.url, { method: "POST", headers: { authorization: "Bearer not-a-jwt" } });
  for (const req of [request, invalid]) {
    assert.equal((await runPreviewIssueSmoke(req, { env, getDeploymentToken: forbidden, readIssue: forbidden })).status, 401);
  }
});

test("checks one fixed issue as the deployment identity and emits only public fields", async () => {
  const attemptedOverride = new Request(request.url, { method: "POST", body: '{"issue":7}' });
  const response = await runPreviewIssueSmoke(attemptedOverride, { env, authenticate: async () => true,
    getDeploymentToken: deploymentToken,
    readIssue: async (issue, opts) => {
      assert.equal(issue, 910);
      assert.deepEqual(opts, { vercelEnv: "preview", vercelToken: "mock-deployment-oidc" });
      return { number: 910, state: "open", body: "private text", title: "Fixture title" };
    } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.deepEqual(body, { ok: true, issue: 910, state: "open", title: "Fixture title" });
  assert.equal(JSON.stringify(body).includes("mock-deployment-oidc"), false);
});

test("missing deployment identity fails closed before any GitHub access", async () => {
  for (const getDeploymentToken of [async () => null, async () => { throw Error("no token"); }]) {
    const response = await runPreviewIssueSmoke(request, { env, authenticate: async () => true,
      getDeploymentToken, readIssue: forbidden });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { ok: false, issue: 910 });
  }
});

test("deployment token is verified for the exact preview subject, project and environment", async () => {
  const seen = [];
  const ok = await verifiedDeploymentToken({
    getToken: async () => "mock-deployment-oidc",
    verify: async (token, config) => { seen.push([token, config]); return { ok: true }; },
  });
  assert.equal(ok, "mock-deployment-oidc");
  assert.deepEqual(seen, [["mock-deployment-oidc", {
    issuer: "https://oidc.vercel.com/billykshowalters",
    audiences: ["https://vercel.com/billykshowalters"],
    subjects: ["owner:billykshowalters:project:tradeos-forge-agent:environment:preview"],
    claims: { project_id: ["prj_b0tmOrJMfK3l3XTqmuVu6O5ATtHw"], environment: ["preview"] },
  }]]);
  // Mismatched identity (e.g. a development-subject token) fails closed.
  assert.equal(await verifiedDeploymentToken({
    getToken: async () => "mock-development-oidc",
    verify: async () => ({ ok: false }),
  }), null);
  // Absent token never reaches verification.
  assert.equal(await verifiedDeploymentToken({
    getToken: async () => "",
    verify: forbidden,
  }), null);
});

test("rejects request selectors and sanitizes upstream errors", async () => {
  const selected = new Request(request.url + "?issue=7", { method: "POST" });
  assert.equal((await runPreviewIssueSmoke(selected, { env, authenticate: forbidden, readIssue: forbidden })).status, 400);
  const response = await runPreviewIssueSmoke(request, { env, authenticate: async () => true,
    getDeploymentToken: deploymentToken,
    readIssue: async () => { throw Error("secret"); } });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, issue: 910 });
});
