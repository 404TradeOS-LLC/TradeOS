import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildContentSecurityPolicy,
  cspMode,
  cspResponseHeaderName,
  generateNonce,
  sanitizeCspReport,
  supabaseStorageOrigin,
} from "./csp.ts";

test("CSP ships dark: unset or unknown mode is off", () => {
  assert.equal(cspMode({}), "off");
  assert.equal(cspMode({ TRADEOS_CSP_MODE: "" }), "off");
  assert.equal(cspMode({ TRADEOS_CSP_MODE: "on" }), "off");
  assert.equal(cspMode({ TRADEOS_CSP_MODE: "ENFORCE" }), "off");
  assert.equal(cspMode({ TRADEOS_CSP_MODE: "report-only" }), "report-only");
  assert.equal(cspMode({ TRADEOS_CSP_MODE: " enforce " }), "enforce");
  assert.equal(cspResponseHeaderName("off"), null);
  assert.equal(
    cspResponseHeaderName("report-only"),
    "Content-Security-Policy-Report-Only",
  );
  assert.equal(cspResponseHeaderName("enforce"), "Content-Security-Policy");
});

test("nonces are unique and inside the CSP nonce grammar", () => {
  const a = generateNonce();
  const b = generateNonce();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9+/=_-]+$/);
});

test("report-only policy locks scripts to the nonce without unsafe-inline/eval", () => {
  const policy = buildContentSecurityPolicy({
    nonce: "abc123",
    mode: "report-only",
    isDev: false,
    supabaseUrl: "https://example.supabase.co",
  });
  assert.match(policy, /script-src 'self' 'nonce-abc123' 'strict-dynamic'/);
  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(policy, /'unsafe-eval'/);
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /base-uri 'self'/);
  assert.match(policy, /form-action 'self'/);
  assert.match(policy, /frame-ancestors 'self'/);
  assert.match(policy, /connect-src 'self'/);
  assert.match(policy, /report-uri \/api\/csp-report/);
  // Report-only must not assert upgrade-insecure-requests.
  assert.doesNotMatch(policy, /upgrade-insecure-requests/);
});

test("image sources cover tiles, data/blob previews, and storage origin only", () => {
  const policy = buildContentSecurityPolicy({
    nonce: "abc123",
    mode: "report-only",
    isDev: false,
    supabaseUrl: "https://example.supabase.co/some/path?x=1",
  });
  assert.match(
    policy,
    /img-src 'self' data: blob: https:\/\/tile\.openstreetmap\.org https:\/\/example\.supabase\.co/,
  );
  assert.doesNotMatch(policy, /img-src[^;]*\bhttps:(?!\/\/)/);
});

test("enforce adds upgrade-insecure-requests; dev adds unsafe-eval for React tooling", () => {
  const enforce = buildContentSecurityPolicy({
    nonce: "abc123",
    mode: "enforce",
    isDev: false,
  });
  assert.match(enforce, /upgrade-insecure-requests/);
  const dev = buildContentSecurityPolicy({
    nonce: "abc123",
    mode: "report-only",
    isDev: true,
  });
  assert.match(dev, /'unsafe-eval'/);
  assert.doesNotMatch(dev, /upgrade-insecure-requests/);
});

test("style attributes keep unsafe-inline, style elements do not", () => {
  const policy = buildContentSecurityPolicy({
    nonce: "abc123",
    mode: "enforce",
    isDev: false,
  });
  assert.match(policy, /style-src 'self' 'nonce-abc123'/);
  assert.match(policy, /style-src-attr 'unsafe-inline'/);
});

test("a nonce outside the grammar is rejected, never interpolated", () => {
  assert.throws(() =>
    buildContentSecurityPolicy({
      nonce: "x'; script-src *",
      mode: "enforce",
      isDev: false,
    }),
  );
});

test("supabase storage origin cannot inject extra CSP sources", () => {
  assert.equal(
    supabaseStorageOrigin("https://example.supabase.co"),
    "https://example.supabase.co",
  );
  assert.equal(supabaseStorageOrigin(undefined), null);
  assert.equal(supabaseStorageOrigin("not a url"), null);
  assert.equal(supabaseStorageOrigin("javascript:alert(1)"), null);
  assert.equal(supabaseStorageOrigin("http://example.supabase.co"), null);
  assert.equal(
    supabaseStorageOrigin("http://localhost:54321"),
    "http://localhost:54321",
  );
  // Credentials/path/query are dropped by origin serialization.
  assert.equal(
    supabaseStorageOrigin("https://user:pass@example.supabase.co/x?y=1"),
    "https://example.supabase.co",
  );
});

test("violation reports are reduced to directive + origin/path, query stripped", () => {
  const sanitized = sanitizeCspReport({
    "csp-report": {
      "effective-directive": "script-src-elem",
      "blocked-uri": "https://evil.example/x.js?token=secret",
      "document-uri": "https://app.404tradeos.com/auth/confirm?code=secret",
      disposition: "report",
      "script-sample": "alert(1)",
    },
  });
  assert.deepEqual(sanitized, {
    directive: "script-src-elem",
    blockedUri: "https://evil.example/x.js",
    documentUri: "https://app.404tradeos.com/auth/confirm",
    disposition: "report",
  });
  assert.equal(
    sanitizeCspReport({
      "csp-report": { "violated-directive": "img-src", "blocked-uri": "data" },
    })?.blockedUri,
    "data",
  );
  assert.equal(sanitizeCspReport(null), null);
  assert.equal(sanitizeCspReport({}), null);
  assert.equal(sanitizeCspReport({ "csp-report": {} }), null);
});

test("proxy sets the enforcing header name on the request so Next stamps nonces in report-only", () => {
  const proxy = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /request\.headers\.set\("x-nonce", nonce\)/);
  assert.match(proxy, /request\.headers\.set\("Content-Security-Policy", policy\)/);
  assert.match(proxy, /cspResponseHeaderName\(mode\)/);
  // Inbound nonce/CSP headers from the client are never trusted.
  assert.match(proxy, /request\.headers\.delete\("x-nonce"\)/);
});

test("root layout nonces the theme script only when CSP is enabled", () => {
  const layout = readFileSync(
    new URL("../app/layout.tsx", import.meta.url),
    "utf8",
  );
  assert.match(layout, /cspMode\(\) === "off"/);
  assert.match(layout, /nonce=\{nonce\}/);
});
