// Allowlist + body shaping for POSTs through the customer-portal catch-all
// route (web/src/app/api/customer-portal/[...path]/route.ts).
//
// The backend portal router (app/backend/routes/customerPortal.routes.ts)
// exposes exactly five POSTs behind requireCustomerPortalSession:
// proposal accept, proposal decline, contract sign, S103 invoice
// self-pay (sandbox-fenced server-side; 503 when not enabled), and
// in-app project message send (dark behind PROJECT_MESSAGING_ENABLED;
// the backend 404s while off, so allowlisting it here enables nothing
// by itself). Those — and only
// those — may be forwarded by the web route. Everything else stays 405,
// including the staff-only access-token issue/revoke endpoints and the
// one-time magic-link redeem endpoint, which must never be reachable
// through the portal-session cookie surface (redeem returns session
// material; issue/revoke require a staff JWT). Keeping the allowlist
// explicit also preserves the S068/S069 certified negatives: a portal
// change-order decision POST and a portal closeout-document POST remain
// 405, proving no such mutation exists on the portal surface.
//
// Authorization itself is unchanged and stays server-side: the route only
// forwards the HttpOnly portal-session cookie value as the
// x-tradeos-portal-session header, and the backend session middleware +
// customer/tenant scoping decide whether the mutation is allowed. The
// route adds the same-origin mutation guard the staff proxy uses
// (shouldRejectProxyMutation) before forwarding.

const ALLOWED_MUTATIONS: ReadonlyArray<readonly [string, string]> = [
  ["proposals", "accept"],
  ["proposals", "decline"],
  ["contracts", "sign"],
  ["invoices", "pay"],
  ["projects", "messages"],
];

export function isAllowedCustomerPortalMutation(path: string[]): boolean {
  if (path.length !== 3) return false;
  const [resource, id, action] = path;
  if (!id) return false;
  return ALLOWED_MUTATIONS.some(
    ([allowedResource, allowedAction]) => resource === allowedResource && action === allowedAction,
  );
}

/** Accept/sign carry signature attribution; decline does not. */
export function customerPortalMutationCarriesSignature(path: string[]): boolean {
  return path[2] === "accept" || path[2] === "sign";
}

export interface SignatureAttribution {
  ip?: string;
  userAgent?: string;
}

// Backend schema caps (customerPortal.controller.ts sign/accept schemas).
const MAX_REPORTED_IP_LENGTH = 120;
const MAX_REPORTED_USER_AGENT_LENGTH = 512;

/**
 * Parse a portal mutation JSON body and stamp server-observed signature
 * attribution, mirroring the portal server actions
 * (acceptPortalProposalAction / signContractAction): client-supplied
 * signatureIpReported / signatureUserAgentReported values are always
 * overwritten (or removed when the server observed nothing), so a caller
 * cannot spoof provenance beyond what the web tier actually saw. Returns
 * the serialized body to forward, or null when the body is not a JSON
 * object. An empty body is treated as {} so optional-field mutations
 * (decline) and backend validation errors behave as they do today.
 */
export function shapeCustomerPortalMutationBody(
  bodyText: string,
  carriesSignature: boolean,
  attribution: SignatureAttribution,
): string | null {
  let parsed: unknown;
  try {
    parsed = bodyText.trim() === "" ? {} : JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const body = { ...(parsed as Record<string, unknown>) };
  delete body.signatureIpReported;
  delete body.signatureUserAgentReported;
  if (carriesSignature) {
    const ip = attribution.ip?.trim().slice(0, MAX_REPORTED_IP_LENGTH);
    const userAgent = attribution.userAgent?.trim().slice(0, MAX_REPORTED_USER_AGENT_LENGTH);
    if (ip) body.signatureIpReported = ip;
    if (userAgent) body.signatureUserAgentReported = userAgent;
  }
  return JSON.stringify(body);
}
