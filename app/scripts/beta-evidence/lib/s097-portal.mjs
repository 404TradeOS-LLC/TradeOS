// S097 — pure contract for the customer portal beta evidence scenario
// (s097-portal-evidence.mjs). Shapes mirror the shipped portal API:
//   POST /api/proxy/customer-portal/access-tokens {customerId}
//        -> 201 {id, customerId, token, expiresAt}   (staff issuance)
//   POST /api/proxy/customer-portal/access-tokens/:id/revoke -> 204
//   GET  /api/customer-portal/session -> {sessionId, customerId, orgId}
//   GET  /api/customer-portal/proposals/:id | contracts/:id | invoices/:id
//   POST /api/customer-portal/proposals/:id/accept|decline
//   POST /api/customer-portal/contracts/:id/sign
//
// Honesty boundary (S068/S069/S077/S081 precedent): legs no HTTP caller
// can observe in one isolated run are recorded verbatim as gap
// records, never asserted around — the S074 email-outbox dispatch
// (issuance commits the sealed delivery intent atomically, but no API
// exposes outbox state and the synthetic recipient is example.invalid),
// access-token expiry passage (7-day TTL, no backdate endpoint), and
// portal-session expiry passage (12-hour TTL, same). The expiry
// *contract* (expiresAt ~7 days out at issuance) IS asserted; expiry,
// replay, and revocation denial semantics are proven at the same SHA
// by app/tests/customer-portal.service.test.ts, and replay/revocation
// are additionally exercised live in the scenario. The raw access
// token is validated for shape only and never retained in any report.

export const ACCESS_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
// Issuance-to-assertion clock tolerance for the expiresAt window.
export const EXPIRY_TOLERANCE_MS = 5 * 60 * 1000;

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export const cents = (value) => Math.round(Number(value) * 100);

/** Denial that proves a tenant/customer boundary, not a parser. */
export const boundaryDenied = (status) => status === 403 || status === 404;

/**
 * Problems with a staff issuance response (empty = exact contract).
 * `nowMs` is the caller's clock immediately before issuance; expiresAt
 * must land one TTL (7 days) after it, inside the tolerance window.
 * The token value itself is shape-checked only — callers must never
 * copy it into a report, log, or screenshot.
 */
export function assessIssuance(body, { customerId = null, nowMs = null } = {}) {
  const problems = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return ["issuance body is not an object"];
  }
  const keys = Object.keys(body).sort();
  const expected = ["customerId", "expiresAt", "id", "token"];
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    problems.push(`issuance keys ${JSON.stringify(keys)} != exact contract`);
  }
  if (!UUID.test(body.id ?? "")) problems.push("issuance id is not a UUID");
  if (!UUID.test(body.customerId ?? "")) problems.push("issuance customerId is not a UUID");
  if (customerId && body.customerId !== customerId) {
    problems.push("issuance customerId is not the synthetic customer");
  }
  if (typeof body.token !== "string" || body.token.length < 40 || body.token.length > 128) {
    problems.push("issuance token shape is not a 40-128 character bearer value");
  }
  const expiresMs = Date.parse(body.expiresAt ?? "");
  if (!Number.isFinite(expiresMs)) {
    problems.push("issuance expiresAt is not a date");
  } else if (nowMs !== null) {
    const delta = expiresMs - nowMs;
    if (Math.abs(delta - ACCESS_TOKEN_TTL_MS) > EXPIRY_TOLERANCE_MS) {
      problems.push(
        `issuance expiresAt is ${delta}ms after issuance, expected the 7-day TTL within tolerance`,
      );
    }
  }
  return problems;
}

/** Problems with GET /api/customer-portal/session for the pinned scope. */
export function assessSession(body, { customerId = null, orgId = null } = {}) {
  const problems = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return ["session body is not an object"];
  }
  const keys = Object.keys(body).sort();
  const expected = ["customerId", "orgId", "sessionId"];
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    problems.push(`session keys ${JSON.stringify(keys)} != exact contract`);
  }
  if (!UUID.test(body.sessionId ?? "")) problems.push("session sessionId is not a UUID");
  if (customerId && body.customerId !== customerId) {
    problems.push("session customerId is not the synthetic customer");
  }
  if (orgId && body.orgId !== orgId) problems.push("session orgId is not the pinned TEST Org");
  return problems;
}

/**
 * Problems with a portal money DTO (proposal/contract/invoice): the
 * record id must be the seeded record, the status the expected one,
 * and every named amount field cent-exact. Amounts are compared in
 * cents so a whole-dollar display rounding can never mask drift.
 */
export function assessPortalAmounts(body, { id = null, status = null, amountsCents = {} } = {}) {
  const problems = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return ["portal DTO is not an object"];
  }
  if (id && body.id !== id) problems.push("portal DTO id is not the seeded record");
  if (status && body.status !== status) {
    problems.push(`portal DTO status "${body.status}" != expected "${status}"`);
  }
  for (const [field, expectedCents] of Object.entries(amountsCents)) {
    if (cents(body[field]) !== expectedCents) {
      problems.push(`portal DTO ${field} is ${cents(body[field])}c, expected ${expectedCents}c`);
    }
  }
  return problems;
}

export const GAP_DETAILS = Object.freeze({
  "delivery-dispatch-not-api-observable":
    "Portal access issuance commits the sealed S074 email-outbox delivery intent atomically with the access-token row and returns the link to staff, but no HTTP endpoint exposes outbox/dispatch state and the synthetic recipient is example.invalid, so provider delivery was not observable in this run; issuance and redemption of the exact issued link were asserted instead. Durable delivery, retry, and no-reissue-on-retry are proven at the same SHA by the S074 email-outbox tests.",
  "access-token-expiry-not-waitable":
    "The customer portal access token carries a 7-day TTL and no endpoint backdates or force-expires a token, so expiry passage could not be exercised inside one isolated evidence run; the issuance expiresAt contract (7 days within tolerance) was asserted, and replay of the redeemed link plus revoke-before-redemption were denied live. Expired-token denial (410) is proven at the same SHA by app/tests/customer-portal.service.test.ts.",
  "session-expiry-not-waitable":
    "The redeemed portal session carries a 12-hour TTL and no endpoint backdates or force-expires a session, so session-expiry passage could not be exercised inside one isolated evidence run; revoke-after-redemption killing the live session (401) was asserted instead. Expired-session denial is proven at the same SHA by app/tests/customer-portal.service.test.ts.",
});

export function gapRecord(code) {
  const detail = GAP_DETAILS[code];
  if (!detail) throw new Error(`unknown S097 gap code: ${code}`);
  return { code, status: "not-exercised", detail };
}

// Legs whose gap must be present exactly when the leg was not exercised.
export const LEG_GAP_CODES = Object.freeze({
  deliveryDispatch: "delivery-dispatch-not-api-observable",
  accessTokenExpiry: "access-token-expiry-not-waitable",
  sessionExpiry: "session-expiry-not-waitable",
});

export function assessGapRecords(gaps, legs) {
  const problems = [];
  const codes = (Array.isArray(gaps) ? gaps : []).map((gap) => gap?.code);
  for (const gap of gaps ?? []) {
    if (!GAP_DETAILS[gap?.code] || gap.status !== "not-exercised" || gap.detail !== GAP_DETAILS[gap.code]) {
      problems.push(`gap record "${gap?.code}" is not the exact recorded gap`);
    }
  }
  if (new Set(codes).size !== codes.length) problems.push("duplicate gap records");
  for (const [leg, code] of Object.entries(LEG_GAP_CODES)) {
    if (legs?.[leg] === true && codes.includes(code)) {
      problems.push(`gap "${code}" recorded although leg ${leg} was exercised`);
    }
    if (legs?.[leg] !== true && !codes.includes(code)) {
      problems.push(`leg ${leg} was not exercised and gap "${code}" was not recorded`);
    }
  }
  return problems;
}
