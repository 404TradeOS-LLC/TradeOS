import assert from "node:assert/strict";
import test from "node:test";
import { resolveConfiguredPublicOrigin, resolvePublicRedirectOrigin, shouldRejectProxyMutation } from "./proxy-origin.ts";

const requestUrl = "https://app.404tradeos.com/api/proxy/projects/123";

test("allows same-origin authenticated proxy mutations", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(shouldRejectProxyMutation(method, requestUrl, "https://app.404tradeos.com"), false);
  }
});

test("rejects same-site sibling origins for authenticated proxy mutations", () => {
  assert.equal(
    shouldRejectProxyMutation("POST", requestUrl, "https://evil.404tradeos.com"),
    true,
  );
});

test("rejects missing or malformed origins for authenticated proxy mutations", () => {
  assert.equal(shouldRejectProxyMutation("PATCH", requestUrl, null), true);
  assert.equal(shouldRejectProxyMutation("DELETE", requestUrl, "not a url"), true);
});

test("allows a missing Origin when Sec-Fetch-Site proves a same-origin navigation", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(shouldRejectProxyMutation(method, requestUrl, null, "same-origin"), false);
  }
});

test("rejects a missing Origin without a same-origin Sec-Fetch-Site", () => {
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, null, null), true);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, null, "cross-site"), true);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, null, "same-site"), true);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, null, "none"), true);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "", "same-origin"), false);
});

test("allows a missing Origin when a same-site cookie proves the request origin", () => {
  // Regression: the staging confirm-form POST arrives with neither Origin nor
  // Sec-Fetch-Site (both stripped on the browser/proxy path), so the header
  // proofs #1088 added can never fire for it. The pending-access cookie is
  // httpOnly, SameSite=strict, path-scoped, and cleared on redeem, so its
  // presence on the request proves same-site even when headers are stripped.
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, null, null, true), false);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, null, "cross-site", true), false);
});

test("rejects a missing Origin with neither Sec-Fetch-Site nor a same-site cookie", () => {
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, null, null, false), true);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, null, "same-site", false), true);
});

test("a same-site cookie does not override a present Origin", () => {
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "https://evil.404tradeos.com", "same-origin", true), true);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "https://app.404tradeos.com", "cross-site", true), false);
  assert.equal(shouldRejectProxyMutation("DELETE", requestUrl, "not a url", null, true), true);
});

test("treats the serialized opaque origin \"null\" as a missing Origin", () => {
  // Regression: the confirm flow declares Referrer-Policy: no-referrer, so
  // Chrome serializes the confirm-form POST's Origin header as the literal
  // string "null" (proven in a real Chromium A/B: no-referrer -> "null",
  // without it -> the page origin). "null" carries no origin information,
  // so it must fall through to the Sec-Fetch-Site / cookie proofs instead of
  // being treated as an authoritative present Origin (new URL("null") throws
  // and the guard rejected before the proofs were ever consulted).
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "null", "same-origin"), false);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "null", null, true), false);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "null", "cross-site", true), false);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "null", null, false), true);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "null", "cross-site", false), true);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "null", "same-site", false), true);
});

test("a present Origin stays authoritative over Sec-Fetch-Site", () => {
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "https://app.404tradeos.com", "cross-site"), false);
  assert.equal(shouldRejectProxyMutation("POST", requestUrl, "https://evil.404tradeos.com", "same-origin"), true);
  assert.equal(shouldRejectProxyMutation("DELETE", requestUrl, "not a url", "same-origin"), true);
});

test("does not require an Origin header for safe proxy reads", () => {
  assert.equal(shouldRejectProxyMutation("GET", requestUrl, null), false);
  assert.equal(shouldRejectProxyMutation("HEAD", requestUrl, null), false);
  assert.equal(shouldRejectProxyMutation("OPTIONS", requestUrl, null), false);
});

// Finding X (Dec 28 2026): behind Render's edge request.url is
// https://localhost:10000 while the browser Origin is the public Render
// origin, so every signed-in proxy mutation 403'd. The configured public
// origin (APP_BASE_URL / NEXT_PUBLIC_APP_URL) and, only with TRUST_PROXY,
// the edge-forwarded host are trusted; unknown origins still fail closed.
const renderRequestUrl = "https://localhost:10000/api/proxy/projects/123";
const renderOrigin = "https://tradeos-staging-ja6g.onrender.com";

test("allows the configured APP_BASE_URL origin behind a proxy edge", () => {
  assert.equal(
    shouldRejectProxyMutation("POST", renderRequestUrl, renderOrigin, null, false, {
      env: { APP_BASE_URL: renderOrigin },
    }),
    false,
  );
  assert.equal(
    shouldRejectProxyMutation("POST", renderRequestUrl, renderOrigin, null, false, {
      env: { NEXT_PUBLIC_APP_URL: `${renderOrigin}/` },
    }),
    false,
  );
});

test("allows the forwarded public origin only when TRUST_PROXY is enabled", () => {
  const forwarded = { forwardedHost: "tradeos-staging-ja6g.onrender.com", forwardedProto: "https" };
  assert.equal(
    shouldRejectProxyMutation("POST", renderRequestUrl, renderOrigin, null, false, {
      ...forwarded,
      env: { TRUST_PROXY: "1" },
    }),
    false,
  );
  // Without TRUST_PROXY the forwarded headers are attacker-controllable and
  // must not widen the trusted set.
  assert.equal(
    shouldRejectProxyMutation("POST", renderRequestUrl, renderOrigin, null, false, {
      ...forwarded,
      env: {},
    }),
    true,
  );
  assert.equal(
    shouldRejectProxyMutation("POST", renderRequestUrl, renderOrigin, null, false, {
      ...forwarded,
      env: { TRUST_PROXY: "false" },
    }),
    true,
  );
});

test("unknown origins still fail closed behind a proxy edge", () => {
  const context = {
    forwardedHost: "tradeos-staging-ja6g.onrender.com",
    forwardedProto: "https",
    env: { APP_BASE_URL: renderOrigin, TRUST_PROXY: "1" },
  };
  assert.equal(shouldRejectProxyMutation("POST", renderRequestUrl, "https://evil.example.com", null, false, context), true);
  assert.equal(shouldRejectProxyMutation("POST", renderRequestUrl, "http://tradeos-staging-ja6g.onrender.com", null, false, context), true);
  assert.equal(shouldRejectProxyMutation("POST", renderRequestUrl, "not a url", null, false, context), true);
  // A spoofed forwarded host carrying a path/userinfo never becomes trusted.
  assert.equal(
    shouldRejectProxyMutation("POST", renderRequestUrl, "https://evil.example.com", null, false, {
      forwardedHost: "evil.example.com@tradeos-staging-ja6g.onrender.com",
      forwardedProto: "https",
      env: { TRUST_PROXY: "1" },
    }),
    true,
  );
});

test("malformed APP_BASE_URL does not widen the trusted set", () => {
  assert.equal(
    shouldRejectProxyMutation("POST", renderRequestUrl, renderOrigin, null, false, {
      env: { APP_BASE_URL: "not a url" },
    }),
    true,
  );
});

// Tier 1 item 7 (Dec 29 2026): portal redemption built its 303 redirect from
// request.url, which is https://localhost:<port> behind Render's edge, so
// customers were redirected to their own machine. resolvePublicRedirectOrigin
// picks the configured/trusted public origin and fails closed (null) rather
// than ever emitting an internal origin in production.
const redeemRequestUrl = "https://localhost:10000/customer-portal/access/redeem";

test("redirect origin prefers the configured APP_BASE_URL behind a proxy edge", () => {
  assert.equal(
    resolvePublicRedirectOrigin(redeemRequestUrl, {
      env: { NODE_ENV: "production", APP_BASE_URL: renderOrigin, TRUST_PROXY: "1" },
      forwardedHost: "tradeos-staging-ja6g.onrender.com",
      forwardedProto: "https",
    }),
    renderOrigin,
  );
  assert.equal(
    resolvePublicRedirectOrigin(redeemRequestUrl, {
      env: { NODE_ENV: "production", NEXT_PUBLIC_APP_URL: `${renderOrigin}/` },
    }),
    renderOrigin,
  );
});

test("redirect origin uses the forwarded host only when TRUST_PROXY is enabled", () => {
  const forwarded = { forwardedHost: "tradeos-staging-ja6g.onrender.com", forwardedProto: "https" };
  assert.equal(
    resolvePublicRedirectOrigin(redeemRequestUrl, { ...forwarded, env: { NODE_ENV: "production", TRUST_PROXY: "1" } }),
    renderOrigin,
  );
  // Untrusted forwarded headers are attacker-controllable: honoring them
  // would be an open redirect, so production localhost fails closed.
  assert.equal(
    resolvePublicRedirectOrigin(redeemRequestUrl, { ...forwarded, env: { NODE_ENV: "production" } }),
    null,
  );
  assert.equal(
    resolvePublicRedirectOrigin(redeemRequestUrl, {
      forwardedHost: "evil.example.com",
      forwardedProto: "https",
      env: { NODE_ENV: "production", TRUST_PROXY: "false" },
    }),
    null,
  );
});

test("redirect origin fails closed on internal production hosts with no public origin", () => {
  for (const url of [
    "https://localhost:10000/customer-portal/access/redeem",
    "http://127.0.0.1:3000/customer-portal/access/redeem",
    "http://[::1]:3000/customer-portal/access/redeem",
  ]) {
    assert.equal(resolvePublicRedirectOrigin(url, { env: { NODE_ENV: "production" } }), null);
  }
  // A non-HTTPS configured origin is not trusted in production.
  assert.equal(
    resolvePublicRedirectOrigin(redeemRequestUrl, {
      env: { NODE_ENV: "production", APP_BASE_URL: "http://tradeos-staging-ja6g.onrender.com" },
    }),
    null,
  );
  // Malformed configuration never becomes a redirect target.
  assert.equal(
    resolvePublicRedirectOrigin(redeemRequestUrl, {
      env: { NODE_ENV: "production", APP_BASE_URL: "not a url" },
    }),
    null,
  );
});

test("redirect origin keeps direct serving and local development working", () => {
  assert.equal(
    resolvePublicRedirectOrigin("https://app.404tradeos.com/customer-portal/access/redeem", {
      env: { NODE_ENV: "production" },
    }),
    "https://app.404tradeos.com",
  );
  assert.equal(
    resolvePublicRedirectOrigin("http://localhost:3000/customer-portal/access/redeem", {
      env: { NODE_ENV: "development", APP_BASE_URL: "http://localhost:3000" },
    }),
    "http://localhost:3000",
  );
  assert.equal(
    resolvePublicRedirectOrigin("http://localhost:3000/customer-portal/access/redeem", { env: {} }),
    "http://localhost:3000",
  );
});

test("configured public origin for metadataBase never falls back to localhost", () => {
  assert.equal(
    resolveConfiguredPublicOrigin({ NODE_ENV: "production", APP_BASE_URL: "https://tradeos-staging-ja6g.onrender.com/" }),
    "https://tradeos-staging-ja6g.onrender.com",
  );
  assert.equal(resolveConfiguredPublicOrigin({ NODE_ENV: "production" }), null);
  assert.equal(
    resolveConfiguredPublicOrigin({ NODE_ENV: "production", APP_BASE_URL: "http://localhost:10000" }),
    null,
  );
});
