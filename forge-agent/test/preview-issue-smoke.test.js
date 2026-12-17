import assert from "node:assert/strict";
import test from "node:test";
import { runPreviewIssueSmoke } from "../lib/preview-issue-smoke.js";

const request = new Request("https://example.invalid/eve/v1/forge/preview-issue-smoke", { method: "POST" });
const env = { VERCEL: "1", VERCEL_ENV: "preview", VERCEL_PROJECT_ID: "prj_b0tmOrJMfK3l3XTqmuVu6O5ATtHw" };
const forbidden = () => assert.fail("unexpected auth or GitHub call");

test("production, local and other projects hide the smoke route before checking auth", async () => {
  for (const bad of [{ ...env, VERCEL_ENV: "production" }, { ...env, VERCEL: undefined }, { ...env, VERCEL_PROJECT_ID: "other" }]) {
    assert.equal((await runPreviewIssueSmoke(request, { env: bad, authenticate: forbidden, readIssue: forbidden })).status, 404);
  }
});

test("missing or invalid bearer is rejected by real Eve auth without GitHub access", async () => {
  const invalid = new Request(request.url, { method: "POST", headers: { authorization: "Bearer not-a-jwt" } });
  for (const req of [request, invalid]) {
    assert.equal((await runPreviewIssueSmoke(req, { env, readIssue: forbidden })).status, 401);
  }
});

test("checks one fixed issue and emits only its number and outcome", async () => {
  const attemptedOverride = new Request(request.url, { method: "POST", body: '{"issue":7}' });
  const response = await runPreviewIssueSmoke(attemptedOverride, { env, authenticate: async () => true,
    readIssue: async (issue, opts) => {
      assert.equal(issue, 910);
      assert.deepEqual(opts, { vercelEnv: "preview" });
      return { number: 910, body: "private text", title: "private title" };
    } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { ok: true, issue: 910 });
});

test("rejects request selectors and sanitizes upstream errors", async () => {
  const selected = new Request(request.url + "?issue=7", { method: "POST" });
  assert.equal((await runPreviewIssueSmoke(selected, { env, authenticate: forbidden, readIssue: forbidden })).status, 400);
  const response = await runPreviewIssueSmoke(request, { env, authenticate: async () => true,
    readIssue: async () => { throw Error("secret"); } });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, issue: 910 });
});
