import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { resolveInitialProposalEstimateId, resolveProposalTextDefaults, type ProposalEstimateOption } from "./proposal-form-defaults.ts";

function estimate(overrides: Partial<ProposalEstimateOption> & { id: string }): ProposalEstimateOption {
  return { version: 1, status: "ready", ...overrides };
}

test("defaults to the latest ready estimate version when the URL names none (beta item #11)", () => {
  // Beta staging run Dec 1: estimate v1 ($604, ready) existed, but the
  // form opened on "Use project intake only".
  const estimates = [estimate({ id: "estimate-v1", version: 1, status: "ready" })];
  assert.equal(resolveInitialProposalEstimateId(estimates), "estimate-v1");
});

test("picks the highest ready version regardless of list order", () => {
  const estimates = [
    estimate({ id: "estimate-v1", version: 1, status: "ready" }),
    estimate({ id: "estimate-v2", version: 2, status: "ready" }),
    estimate({ id: "estimate-v3", version: 3, status: "draft" }),
  ];
  assert.equal(resolveInitialProposalEstimateId(estimates), "estimate-v2");
});

test("falls back to intake when no estimate is ready", () => {
  const estimates = [
    estimate({ id: "estimate-v1", version: 1, status: "draft" }),
    estimate({ id: "estimate-v2", version: 2, status: "sent" }),
  ];
  assert.equal(resolveInitialProposalEstimateId(estimates), "");
  assert.equal(resolveInitialProposalEstimateId([]), "");
});

test("an explicit estimate from the URL wins, even a draft id", () => {
  const estimates = [estimate({ id: "estimate-v1", version: 1, status: "ready" })];
  assert.equal(resolveInitialProposalEstimateId(estimates, "estimate-v2"), "estimate-v2");
  // A draft id is not submittable; the form treats it as intake downstream.
  assert.equal(resolveInitialProposalEstimateId(estimates, "estimate-draft"), "estimate-draft");
});

test("the new-proposal form preselects through the resolver (beta item #11)", async () => {
  const form = await readFile(
    new URL("../app/(app)/projects/[id]/proposals/new/form.tsx", import.meta.url),
    "utf8",
  );
  assert.match(form, /resolveInitialProposalEstimateId\(estimates, initialEstimateId\)/);
  assert.match(form, /import \{ resolveInitialProposalEstimateId, resolveProposalTextDefaults \} from "@\/lib\/proposal-form-defaults"/);
  // The intake-only option stays available as an explicit choice; it is
  // just no longer the preselected default when a ready estimate exists.
  assert.match(form, /Use project intake only/);
});

test("estimate-backed text defaults inherit project scope, not the intake draft", () => {
  const defaults = resolveProposalTextDefaults({
    estimateSelected: true,
    projectScope: "Demo and cleanout, cabinets stay.",
    draft: { scopeOfWork: "AI intake scope", assumptions: "AI assumptions", exclusions: "AI exclusions", timeline: "AI timeline" },
  });
  assert.deepEqual(defaults, {
    scopeOfWork: "Demo and cleanout, cabinets stay.",
    assumptions: "",
    exclusions: "",
    timeline: "",
  });
});

test("intake-only text defaults keep the intake draft prefills", () => {
  const draft = { scopeOfWork: "AI intake scope", assumptions: "A", exclusions: "E", timeline: "T" };
  assert.deepEqual(
    resolveProposalTextDefaults({ estimateSelected: false, projectScope: "Project scope", draft }),
    draft,
  );
});

test("estimate-backed defaults blank the scope when the project has none saved", () => {
  const defaults = resolveProposalTextDefaults({
    estimateSelected: true,
    projectScope: null,
    draft: { scopeOfWork: "AI intake scope", assumptions: "", exclusions: "", timeline: "" },
  });
  assert.equal(defaults.scopeOfWork, "");
});
