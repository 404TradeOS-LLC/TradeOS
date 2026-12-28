import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SECURITY_HEADERS } from "./security-headers.ts";

test("web origin sends the baseline security headers", () => {
  const byKey = new Map(SECURITY_HEADERS.map((h) => [h.key, h.value]));
  assert.equal(byKey.get("X-Content-Type-Options"), "nosniff");
  assert.equal(byKey.get("X-Frame-Options"), "SAMEORIGIN");
  assert.equal(byKey.get("Content-Security-Policy"), "frame-ancestors 'self'");
  assert.match(byKey.get("Strict-Transport-Security") ?? "", /max-age=31536000/);
  // Own-origin device features must stay available (Athena voice/photo,
  // team-time location); only embeds are denied.
  assert.match(byKey.get("Permissions-Policy") ?? "", /geolocation=\(self\)/);
});

test("next.config applies the headers to every route", () => {
  const config = readFileSync(new URL("../../next.config.ts", import.meta.url), "utf8");
  assert.match(config, /SECURITY_HEADERS/);
  assert.match(config, /source: "\/:path\*"/);
});
