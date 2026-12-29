import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  closeoutArtifactStateLabel,
  closeoutStatusLabel,
} from "./closeout-status-labels.ts";

test("closeout labels match the previously duplicated surface wording", () => {
  assert.equal(closeoutStatusLabel("draft"), "Draft");
  assert.equal(closeoutStatusLabel("ready"), "Ready");
  assert.equal(closeoutStatusLabel("handed_off"), "Handed off");
  assert.equal(closeoutArtifactStateLabel("present"), "Present");
  assert.equal(closeoutArtifactStateLabel("missing"), "Missing");
  assert.equal(closeoutArtifactStateLabel("not_applicable"), "Not applicable");
});

test("unknown values fall back to the raw status", () => {
  assert.equal(closeoutStatusLabel("archived"), "archived");
  assert.equal(closeoutArtifactStateLabel("pending"), "pending");
});

test("contractor workspace and customer portal share the one label source (S070)", () => {
  const workspace = readFileSync(
    new URL("../components/projects/project-workspace.tsx", import.meta.url),
    "utf8",
  );
  const portal = readFileSync(
    new URL("../app/customer-portal/projects/[id]/page.tsx", import.meta.url),
    "utf8",
  );
  for (const [name, source] of [
    ["project-workspace", workspace],
    ["customer-portal project page", portal],
  ] as const) {
    assert.match(
      source,
      /from "@\/lib\/closeout-status-labels"/,
      `${name} must import the shared closeout labels`,
    );
    assert.doesNotMatch(
      source,
      /const (PORTAL_)?(CLOSEOUT_STATUS|ARTIFACT_STATE)_LABELS/,
      `${name} must not redeclare closeout label tables`,
    );
  }
});
