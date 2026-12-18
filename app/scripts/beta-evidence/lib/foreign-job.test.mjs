import assert from "node:assert/strict";
import test from "node:test";
import { verifyForeignJobFixture } from "./foreign-job.mjs";

const jobId = "1643d999-509c-4742-8d68-46c6a9129d55";
const smokeOrgId = "11111111-1111-4111-8111-111111111111";
const ownerOrgId = "22222222-2222-4222-8222-222222222222";
const baseUrl = "https://tradeos-costbook-web-fixture.vercel.app";
const response = (status, body) => ({ status: () => status, json: async () => body });
function fixture(options = {}) {
  const calls = [];
  let detailReads = 0;
  const smokeRequest = { get: async url => {
    calls.push(`smoke:${new URL(url).pathname}`);
    return url.endsWith("/settings") ? response(200, { orgId: smokeOrgId }) : response(options.denialStatus ?? 404);
  } };
  const ownerRequest = { get: async url => {
    calls.push(`owner:${new URL(url).pathname}`);
    if (url.endsWith("/settings")) return response(options.settingsStatus ?? 200, { orgId: options.actualOrg ?? ownerOrgId, currentRole: options.role ?? "owner" });
    detailReads++;
    return response(detailReads > 1 ? (options.afterStatus ?? 200) : (options.detailStatus ?? 200), { id: options.actualId ?? jobId });
  } };
  return { calls, input: { baseUrl, jobId, expectedOwnerOrgId: ownerOrgId, smokeRequest, ownerRequest } };
}
test("proves distinct owner membership and existing job before and after smoke denial", async () => {
  const f = fixture();
  const result = await verifyForeignJobFixture(f.input);
  assert.equal(result.passed, true);
  assert.equal(result.fixtureVerified, true);
  assert.equal(result.apiStatus, 404);
  assert.equal(result.jobId, jobId);
  assert.deepEqual(f.calls, ["smoke:/api/proxy/settings", "owner:/api/proxy/settings", `owner:/api/proxy/jobs/${jobId}`, `smoke:/api/proxy/jobs/${jobId}`, `owner:/api/proxy/jobs/${jobId}`]);
});
for (const [name, options] of [
  ["missing or deleted job", { detailStatus: 404 }],
  ["owner session expired", { settingsStatus: 401 }],
  ["owner tenant mismatch", { actualOrg: smokeOrgId }],
  ["foreign account lacks owner/admin role", { role: "technician" }],
  ["wrong job returned", { actualId: ownerOrgId }],
  ["readable foreign job", { denialStatus: 200 }],
  ["deleted during probe", { afterStatus: 404 }],
]) {
  test(`refuses isolation PASS: ${name}`, async () => {
    const f = fixture(options);
    await assert.rejects(verifyForeignJobFixture(f.input));
    if (options.detailStatus || options.settingsStatus || options.actualOrg || options.actualId) {
      assert.equal(f.calls.some(c => c === `smoke:/api/proxy/jobs/${jobId}`), false);
    }
  });
}
test("does not expose authenticated request diagnostics in errors", async () => {
  const f = fixture();
  f.input.ownerRequest.get = async () => { throw new Error("Cookie: secret-session-value"); };
  await assert.rejects(verifyForeignJobFixture(f.input), error => !error.message.includes("secret-session-value"));
});
