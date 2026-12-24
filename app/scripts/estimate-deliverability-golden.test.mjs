import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// rc-smoke run 51473254632 failed before any workflow step:
// "page.goto: url: expected string, got object" — Playwright requires a
// string URL, so every navigation must stringify the URL object (the
// pattern every other evidence script already uses). Run 51473990008 then
// proved the next stale contract: customer/project creation redirects to
// the detail route, so list-URL waits can never fire.
test("golden workflow navigations pass string URLs to page.goto", () => {
  const source = fs.readFileSync(
    new URL("./estimate-deliverability-golden.mjs", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /page\.goto\(\s*new URL\([^)]*\),/);
  const stringified = source.match(/new URL\([^\n]*\)\.toString\(\)/g) ?? [];
  assert.ok(stringified.length >= 4, `expected >=4 stringified navigations, got ${stringified.length}`);
  assert.doesNotMatch(source, /waitForURL\(\/\\\/customers/);
  assert.doesNotMatch(source, /waitForURL\(\/\\\/projects/);
});
