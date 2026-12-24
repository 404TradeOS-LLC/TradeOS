import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// rc-smoke run 51473254632 failed before any workflow step:
// "page.goto: url: expected string, got object" — Playwright requires a
// string URL, so every navigation must stringify the URL object (the
// pattern every other evidence script already uses).
test("golden workflow navigations pass string URLs to page.goto", () => {
  const source = fs.readFileSync(
    new URL("./estimate-deliverability-golden.mjs", import.meta.url),
    "utf8",
  );
  const navigations =
    source.match(/page\.goto\(new URL\([^)]*\)(?:\.toString\(\))?/g) ?? [];
  assert.equal(navigations.length, 4);
  for (const navigation of navigations) {
    assert.ok(
      navigation.endsWith(".toString()"),
      `navigation must stringify its URL: ${navigation}`,
    );
  }
});
