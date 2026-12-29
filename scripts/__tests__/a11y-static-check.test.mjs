import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import { scanLayout, scanSource } from "../a11y-static-check.mjs";

test("img requires alt; empty alt (decorative) passes", () => {
  assert.equal(scanSource('<img src="/x.png" />').length, 1);
  assert.equal(scanSource('<img src="/x.png" alt="" />').length, 0);
  assert.equal(scanSource('<img\n  src={url}\n  alt="Job photo"\n/>').length, 0);
});

test("div/span onClick requires a role or the backdrop opt-out", () => {
  assert.equal(scanSource("<div onClick={go}>Open</div>").length, 1);
  assert.equal(scanSource('<span onClick={go} role="button" tabIndex={0}>Open</span>').length, 0);
  assert.equal(
    scanSource('<div className="backdrop" onClick={close} data-a11y-backdrop />').length,
    0,
  );
  assert.equal(scanSource("<div>No handler</div>").length, 0);
  assert.equal(scanSource("<button onClick={go}>Open</button>").length, 0);
});

test("anchor requires href", () => {
  assert.equal(scanSource("<a onClick={go}>Open</a>").length, 1);
  assert.equal(scanSource('<a href="/jobs">Jobs</a>').length, 0);
});

test("root layout must declare html lang", () => {
  assert.equal(scanLayout('<html lang="en">').length, 0);
  assert.equal(scanLayout("<html>").length, 1);
});

test("current web tree is clean (S095 baseline pinned)", () => {
  const out = execFileSync("node", ["scripts/a11y-static-check.mjs"], {
    encoding: "utf8",
  });
  assert.match(out, /clean/);
});
