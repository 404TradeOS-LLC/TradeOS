import { assertApprovedRcUrl } from "./rc-target.mjs";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Positive control for the S054 foreign estimate fixture: a deleted or
// mistyped estimate UUID returns the same 403/404 as a real cross-tenant
// estimate, so denial probes alone cannot prove tenant isolation. Require
// the foreign owner session to load the exact estimate (200, matching id)
// in a verified distinct tenant before any denial is accepted, and
// re-verify existence after the smoke denial. Mirrors the foreign
// proposal/job positive controls.
export async function verifyForeignEstimateIsolation({ baseUrl, estimateId, expectedOwnerOrgId, smokeRequest, ownerRequest }) {
  const origin = assertApprovedRcUrl(baseUrl);
  if (!UUID.test(estimateId ?? "") || !UUID.test(expectedOwnerOrgId ?? "")) {
    throw new Error("Foreign Estimate and expected owner organization UUIDs are required.");
  }
  async function get(request, route) {
    try { return await request.get(new URL(route, origin).href, { maxRedirects: 0, timeout: 60_000 }); }
    catch { throw new Error("Foreign Estimate evidence request failed; verify nonproduction connectivity and sessions."); }
  }
  async function read(request, route, label) {
    const response = await get(request, route);
    if (response.status() !== 200) throw new Error(`${label} could not be verified (HTTP ${response.status()}).`);
    try { return await response.json(); }
    catch { throw new Error(`${label} did not return a valid JSON response.`); }
  }
  const smoke = await read(smokeRequest, "/api/proxy/settings", "Smoke tenant identity");
  const owner = await read(ownerRequest, "/api/proxy/settings", "Foreign owner identity");
  if (!UUID.test(smoke?.orgId ?? "") || !UUID.test(owner?.orgId ?? "") ||
      owner.orgId.toLowerCase() !== expectedOwnerOrgId.toLowerCase() ||
      owner.orgId.toLowerCase() === smoke.orgId.toLowerCase() ||
      !["owner", "admin"].includes(owner.currentRole)) {
    throw new Error("Foreign fixture requires a verified owner/admin in the expected distinct tenant.");
  }
  async function verifyExists() {
    const estimate = await read(ownerRequest, `/api/proxy/estimates/${estimateId}`, "Foreign Estimate fixture");
    if (estimate?.id?.toLowerCase() !== estimateId.toLowerCase()) throw new Error("Foreign Estimate fixture identity mismatch.");
  }
  await verifyExists();
  const response = await get(smokeRequest, `/api/proxy/estimates/${estimateId}`);
  const apiStatus = response.status();
  if (apiStatus !== 403 && apiStatus !== 404) throw new Error(`Foreign Estimate was not denied (HTTP ${apiStatus}).`);
  // A disappearing fixture cannot turn a successful not-found response into
  // isolation proof. Keep these reads adjacent to the actual denied request.
  await verifyExists();
  return { passed: true, fixtureVerified: true, estimateId, smokeOrgId: smoke.orgId, ownerOrgId: owner.orgId, apiStatus };
}
