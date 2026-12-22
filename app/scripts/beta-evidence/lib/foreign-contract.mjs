import { assertApprovedRcUrl } from "./rc-target.mjs";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// S055 cross-tenant contract positive control, mirroring
// foreign-proposal.mjs: the contract fixture is a run-created synthetic in
// the foreign tenant (no BETA_RC_FOREIGN_CONTRACT_ID secret exists or is required), so its
// existence and distinct tenant ownership are proven by foreign-owner
// reads bracketing the smoke owner's denied read. A deleted or mistyped
// contract UUID would otherwise deny exactly like a real cross-tenant
// contract and pass as isolation proof.
export async function verifyForeignContractIsolation({ baseUrl, contractId, expectedOwnerOrgId, smokeRequest, ownerRequest }) {
  const origin = assertApprovedRcUrl(baseUrl);
  if (!UUID.test(contractId ?? "") || !UUID.test(expectedOwnerOrgId ?? "")) {
    throw new Error("Foreign Contract and expected owner organization UUIDs are required.");
  }
  async function get(request, route) {
    try { return await request.get(new URL(route, origin).href, { maxRedirects: 0, timeout: 60_000 }); }
    catch { throw new Error("Foreign Contract evidence request failed; verify nonproduction connectivity and sessions."); }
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
    const contract = await read(ownerRequest, `/api/proxy/contracts/${contractId}`, "Foreign Contract fixture");
    if (contract?.id?.toLowerCase() !== contractId.toLowerCase()) throw new Error("Foreign Contract fixture identity mismatch.");
    return contract;
  }
  const before = await verifyExists();
  const response = await get(smokeRequest, `/api/proxy/contracts/${contractId}`);
  const apiStatus = response.status();
  if (apiStatus !== 403 && apiStatus !== 404) throw new Error(`Foreign Contract was not denied (HTTP ${apiStatus}).`);
  // A disappearing fixture cannot turn a successful not-found response into
  // isolation proof. Keep these reads adjacent to the actual denied request.
  const after = await verifyExists();
  return {
    passed: true,
    fixtureVerified: true,
    contractId,
    smokeOrgId: smoke.orgId,
    ownerOrgId: owner.orgId,
    apiStatus,
    statusBefore: before?.status ?? null,
    statusAfter: after?.status ?? null,
  };
}
