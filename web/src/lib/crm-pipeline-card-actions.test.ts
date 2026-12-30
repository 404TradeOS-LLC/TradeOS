import assert from "node:assert/strict";
import test from "node:test";
import {
  isCrmPipelineCardActionsEnabled,
  pipelineCardActionNotice,
  pipelineCardActions,
} from "./crm-pipeline-card-actions.ts";

test("in-card pipeline actions are off unless explicitly enabled outside production", () => {
  assert.equal(isCrmPipelineCardActionsEnabled({}), false);
  assert.equal(
    isCrmPipelineCardActionsEnabled({ CRM_PIPELINE_CARD_ACTIONS_ENABLED: "false" }),
    false,
  );
  assert.equal(
    isCrmPipelineCardActionsEnabled({ CRM_PIPELINE_CARD_ACTIONS_ENABLED: "1" }),
    false,
  );
  assert.equal(
    isCrmPipelineCardActionsEnabled({ CRM_PIPELINE_CARD_ACTIONS_ENABLED: "true" }),
    true,
  );
  assert.equal(
    isCrmPipelineCardActionsEnabled({
      CRM_PIPELINE_CARD_ACTIONS_ENABLED: "true",
      VERCEL_ENV: "preview",
    }),
    true,
  );
  // Host-independent production fence: Render has no VERCEL_ENV, so the
  // explicit marker must also hold the gate shut.
  assert.equal(
    isCrmPipelineCardActionsEnabled({
      CRM_PIPELINE_CARD_ACTIONS_ENABLED: "true",
      VERCEL_ENV: "production",
    }),
    false,
  );
  assert.equal(
    isCrmPipelineCardActionsEnabled({
      CRM_PIPELINE_CARD_ACTIONS_ENABLED: "true",
      TRADEOS_ENVIRONMENT: "production",
    }),
    false,
  );
});

test("each lane offers its next real lifecycle action with a move preview", () => {
  const ids = (stage: Parameters<typeof pipelineCardActions>[0]["stage"], extra = {}) =>
    pipelineCardActions({ stage, projectId: "p1", projectStatus: "lead", ...extra }).map(
      (action) => action.id,
    );

  assert.deepEqual(ids("lead"), ["qualify"]);
  assert.deepEqual(ids("qualified"), ["schedule-visit", "start-estimating"]);
  assert.deepEqual(ids("ready"), ["create-estimate", "start-estimating"]);
  assert.deepEqual(ids("ready", { projectStatus: "estimating" }), ["create-estimate"]);
  assert.deepEqual(ids("estimating", { projectStatus: "estimating" }), [
    "create-estimate",
    "mark-awarded",
  ]);
  assert.deepEqual(ids("proposal", { projectStatus: "estimating", proposalId: "pr1" }), [
    "add-follow-up",
    "open-proposal",
  ]);
  // Without a proposal id the card never fabricates a proposal link.
  assert.deepEqual(ids("proposal", { projectStatus: "estimating" }), ["add-follow-up"]);
  assert.deepEqual(ids("awarded", { projectStatus: "awarded" }), ["start-work"]);
});

test("previews name the canonical change and never promise a customer send", () => {
  const stages = ["lead", "qualified", "ready", "estimating", "proposal", "awarded"] as const;
  for (const stage of stages) {
    const actions = pipelineCardActions({
      stage,
      projectId: "p1",
      projectStatus: stage === "awarded" ? "awarded" : "estimating",
      proposalId: "pr1",
    });
    assert.ok(actions.length >= 1 && actions.length <= 2, stage);
    for (const action of actions) {
      assert.ok(action.preview.length > 40, `${stage}/${action.id} preview`);
      assert.doesNotMatch(action.preview, /sends? (an? )?(email|message|invoice)/i);
      if (action.kind === "commit") assert.ok(action.confirmLabel, action.id);
      if (action.kind === "link") assert.match(action.href ?? "", /^\/projects\/p1/);
    }
  }
  // Manual award must disclose that it bypasses proposal acceptance.
  const awarded = pipelineCardActions({
    stage: "estimating",
    projectId: "p1",
    projectStatus: "estimating",
  }).find((action) => action.id === "mark-awarded");
  assert.match(awarded?.preview ?? "", /without a proposal acceptance/);
});

test("return notices are fixed copy, never raw API text", () => {
  assert.match(pipelineCardActionNotice("done") ?? "", /saved/);
  assert.match(pipelineCardActionNotice("transition") ?? "", /no longer available/);
  assert.equal(pipelineCardActionNotice("anything-else"), null);
  assert.equal(pipelineCardActionNotice(undefined), null);
});
