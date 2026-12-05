import assert from "node:assert/strict";
import test from "node:test";
import { getAthenaDraftStatus } from "./athena-draft-status.ts";

test("only configured Google drafts are shown as configured", () => {
  assert.equal(getAthenaDraftStatus({ version: 1, state: "effective", provider: "google" }).value, "Configured");
  assert.equal(getAthenaDraftStatus({ version: 1, state: "effective", provider: "fake" }).value, "Test mode");
  assert.equal(getAthenaDraftStatus({ version: 1, state: "effective", provider: "unsupported" }).value, "Status unavailable");
});

test("limits and provider configuration problems have distinct labels", () => {
  assert.equal(getAthenaDraftStatus({ version: 1, state: "restricted", reason: "daily-spend-disabled" }).value, "Restricted");
  assert.equal(getAthenaDraftStatus({ version: 1, state: "unconfigured", reason: "provider-credentials-missing" }).value, "Unconfigured");
  assert.equal(getAthenaDraftStatus({ version: 1, state: "unavailable", reason: "provider-disabled" }).value, "Unavailable");
});

test("old and incompatible API responses leave status unknown", () => {
  assert.equal(getAthenaDraftStatus(undefined).value, "Status unavailable");
  assert.equal(getAthenaDraftStatus({ version: 2, state: "effective", provider: "google" }).value, "Status unavailable");
});

test("attributes the real draft restriction to monthly spending configuration", () => {
  const status = getAthenaDraftStatus({ version: 1, state: "restricted", reason: "monthly-spend-disabled" });
  assert.equal(status.value, "Restricted");
  assert.equal(status.description, "Monthly spending configuration has paused real model drafts.");
});
