import assert from "node:assert/strict";
import test from "node:test";
import { buildProxyPath } from "./proxy-path.ts";

test("joins and percent-encodes ordinary segments", () => {
  assert.equal(buildProxyPath(["projects", "abc 123"]), "projects/abc%20123");
  assert.equal(buildProxyPath(["invoices", "a?b#c"]), "invoices/a%3Fb%23c");
});

test("rejects traversal and separator injection", () => {
  for (const segments of [
    ["..", "cron", "email-outbox-dispatch"],
    ["projects", "..", "..", "admin"],
    ["."],
    ["a/b"],
    ["a\\b"],
    [""],
    [],
    ["ok", "bad\u0000segment"],
  ]) {
    assert.equal(buildProxyPath(segments), null, JSON.stringify(segments));
  }
});
