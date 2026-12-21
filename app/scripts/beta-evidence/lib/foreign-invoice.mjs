import { assertApprovedRcUrl } from "./rc-target.mjs";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// S058 cross-tenant invoice positive control, mirroring
// foreign-proposal.mjs: the invoice fixture is a run-created synthetic in
// the foreign tenant (no BETA_RC_FOREIGN_INVOICE_ID secret exists), so its
// existence and distinct tenant ownership are proven by foreign-owner
// reads bracketing the smoke owner's denied read. A deleted or mistyped
// invoice UUID would otherwise deny exactly like a real cross-tenant
// invoice and pass as isolation proof.
export async function verifyForeignInvoiceIsolation({ baseUrl, invoiceId, expectedOwnerOrgId, smokeRequest, ownerRequest }) {
  const origin = assertApprovedRcUrl(baseUrl);
  if (!UUID.test(invoiceId ?? "") || !UUID.test(expectedOwnerOrgId ?? "")) {
    throw new Error("Foreign Invoice and expected owner organization UUIDs are required.");
  }
  async function get(request, route) {
    try { return await request.get(new URL(route, origin).href, { maxRedirects: 0, timeout: 60_000 }); }
    catch { throw new Error("Foreign Invoice evidence request failed; verify nonproduction connectivity and sessions."); }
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
    const invoice = await read(ownerRequest, `/api/proxy/invoices/${invoiceId}`, "Foreign Invoice fixture");
    if (invoice?.id?.toLowerCase() !== invoiceId.toLowerCase()) throw new Error("Foreign Invoice fixture identity mismatch.");
    return invoice;
  }
  const before = await verifyExists();
  const response = await get(smokeRequest, `/api/proxy/invoices/${invoiceId}`);
  const apiStatus = response.status();
  if (apiStatus !== 403 && apiStatus !== 404) throw new Error(`Foreign Invoice was not denied (HTTP ${apiStatus}).`);
  // A disappearing fixture cannot turn a successful not-found response into
  // isolation proof. Keep these reads adjacent to the actual denied request.
  const after = await verifyExists();
  return {
    passed: true,
    fixtureVerified: true,
    invoiceId,
    smokeOrgId: smoke.orgId,
    ownerOrgId: owner.orgId,
    apiStatus,
    statusBefore: before?.status ?? null,
    statusAfter: after?.status ?? null,
  };
}
