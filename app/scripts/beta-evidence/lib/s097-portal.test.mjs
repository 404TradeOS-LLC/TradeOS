import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCESS_TOKEN_TTL_MS,
  assessGapRecords,
  assessIssuance,
  assessPortalAmounts,
  assessSession,
  boundaryDenied,
  cents,
  gapRecord,
} from "./s097-portal.mjs";

const ORG = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-12-23T17:00:00.000Z");
const issuance = {
  id: "33333333-3333-4333-8333-333333333333",
  customerId: CUSTOMER,
  token: "x".repeat(43),
  expiresAt: new Date(NOW + ACCESS_TOKEN_TTL_MS).toISOString(),
};

test("assessIssuance accepts the exact contract inside the TTL window", () => {
  assert.deepEqual(assessIssuance(issuance, { customerId: CUSTOMER, nowMs: NOW }), []);
});

test("assessIssuance rejects extra keys, wrong customer, and short tokens", () => {
  assert.ok(assessIssuance({ ...issuance, orgId: ORG }, { nowMs: NOW }).length > 0);
  assert.ok(
    assessIssuance(issuance, { customerId: ORG, nowMs: NOW }).some((p) => p.includes("customerId")),
  );
  assert.ok(assessIssuance({ ...issuance, token: "short" }, { nowMs: NOW }).length > 0);
  assert.ok(assessIssuance(null).length > 0);
});

test("assessIssuance rejects an expiresAt outside the 7-day TTL window", () => {
  const early = { ...issuance, expiresAt: new Date(NOW + 60_000).toISOString() };
  assert.ok(assessIssuance(early, { nowMs: NOW }).some((p) => p.includes("7-day TTL")));
  const late = { ...issuance, expiresAt: new Date(NOW + ACCESS_TOKEN_TTL_MS + 3_600_000).toISOString() };
  assert.ok(assessIssuance(late, { nowMs: NOW }).length > 0);
});

test("assessSession pins customer and org scope", () => {
  const session = { sessionId: "44444444-4444-4444-8444-444444444444", customerId: CUSTOMER, orgId: ORG };
  assert.deepEqual(assessSession(session, { customerId: CUSTOMER, orgId: ORG }), []);
  assert.ok(assessSession(session, { customerId: ORG, orgId: ORG }).length > 0);
  assert.ok(assessSession({ ...session, token: "leak" }, {}).length > 0);
});

test("assessPortalAmounts is cent-exact and status-exact", () => {
  const invoice = { id: "55555555-5555-4555-8555-555555555555", status: "viewed", amount: 7105.07, balanceDue: 7105.07 };
  assert.deepEqual(
    assessPortalAmounts(invoice, { id: invoice.id, status: "viewed", amountsCents: { amount: 710507, balanceDue: 710507 } }),
    [],
  );
  assert.ok(
    assessPortalAmounts({ ...invoice, amount: 7105 }, { amountsCents: { amount: 710507 } }).length > 0,
  );
  assert.ok(assessPortalAmounts(invoice, { status: "sent" }).length > 0);
});

test("boundaryDenied accepts only 403/404", () => {
  assert.equal(boundaryDenied(403), true);
  assert.equal(boundaryDenied(404), true);
  assert.equal(boundaryDenied(401), false);
  assert.equal(boundaryDenied(409), false);
  assert.equal(boundaryDenied(200), false);
});

test("gap records are exact and leg-consistent", () => {
  const legs = { deliveryDispatch: false, accessTokenExpiry: false, sessionExpiry: false };
  const gaps = [
    gapRecord("delivery-dispatch-not-api-observable"),
    gapRecord("access-token-expiry-not-waitable"),
    gapRecord("session-expiry-not-waitable"),
  ];
  assert.deepEqual(assessGapRecords(gaps, legs), []);
  assert.ok(assessGapRecords(gaps.slice(1), legs).length > 0);
  assert.ok(assessGapRecords(gaps, { ...legs, deliveryDispatch: true }).length > 0);
  assert.ok(assessGapRecords([{ ...gaps[0], detail: "softened" }, ...gaps.slice(1)], legs).length > 0);
  assert.throws(() => gapRecord("unknown-code"), /unknown S097 gap code/);
});

test("cents rounds to whole cents", () => {
  assert.equal(cents(7105.07), 710507);
  assert.equal(cents("0"), 0);
});
