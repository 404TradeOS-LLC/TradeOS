import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTUALS_SUGGESTION_LABEL,
  actualsCloseoutPromptVisible,
  actualsNoticeVisible,
  actualsProgressText,
  parseActualsStatus,
  parseActualsSuggestions,
  type ActualsStatus,
} from "./athena-actuals-learning.ts";

function status(over: Partial<ActualsStatus> = {}): ActualsStatus {
  return {
    enabledInEnvironment: true,
    orgEnabled: true,
    noticeOwed: true,
    notice: {
      version: "2026-12-23.1",
      existingOrg: {
        heading: "h",
        body: ["b"],
        keepOnAction: "Got it — keep learning on",
        turnOffAction: "Turn learning off",
      },
      settings: {
        heading: "Athena learning",
        toggleLabel: "Learn from my completed jobs",
        forgetAction: "Forget my pricing history",
        body: ["b"],
      },
      closeout: {
        heading: "Are this job's costs fully recorded?",
        body: "b",
        completeAction: "Yes, costs are complete",
        notYetAction: "Not yet",
        excludeAction: "Don't learn from this job",
      },
      suggestionLabel: ACTUALS_SUGGESTION_LABEL,
    },
    acknowledgement: null,
    confirmedJobs: 0,
    minJobs: 3,
    suggestionsReady: false,
    excludedJobCount: 0,
    confirmedJobIds: [],
    excludedJobIds: [],
    ...over,
  };
}

const markup = {
  kind: "pricing.markup_habit",
  suggestedPct: 18,
  basis: "Median markup on your last 3 completed jobs",
  label: ACTUALS_SUGGESTION_LABEL,
  sampleJobs: 3,
  requiresAccept: true,
  silentApply: false,
};

test("label is verbatim", () => {
  assert.equal(ACTUALS_SUGGESTION_LABEL, "Your history — confirm before quoting");
});

test("notice shows only when enabled and owed; dark is silent", () => {
  assert.equal(actualsNoticeVisible(status()), true);
  assert.equal(actualsNoticeVisible(status({ enabledInEnvironment: false })), false);
  assert.equal(actualsNoticeVisible(status({ noticeOwed: false })), false);
  assert.equal(actualsNoticeVisible(null), false);
});

test("closeout prompt only while capture can run", () => {
  assert.equal(actualsCloseoutPromptVisible(status()), true);
  assert.equal(actualsCloseoutPromptVisible(status({ enabledInEnvironment: false })), false);
  assert.equal(actualsCloseoutPromptVisible(status({ orgEnabled: false })), false);
});

test("status parser rejects a relabelled or malformed payload", () => {
  assert.ok(parseActualsStatus(status()));
  const relabelled = status();
  relabelled.notice = { ...relabelled.notice, suggestionLabel: "Suggested" };
  assert.equal(parseActualsStatus(relabelled), null);
  assert.equal(parseActualsStatus({ ...status(), confirmedJobIds: [1] }), null);
  assert.equal(parseActualsStatus(null), null);
});

test("cold-start payload carrying suggestions is silenced client-side", () => {
  const parsed = parseActualsSuggestions({
    label: ACTUALS_SUGGESTION_LABEL,
    confirmedJobs: 2,
    minJobs: 3,
    markup,
    varianceHeadsUps: [
      {
        costType: "material",
        kind: "variance",
        medianVariancePct: 15,
        sampleJobs: 3,
        basis: "material ran +15%",
        label: ACTUALS_SUGGESTION_LABEL,
        requiresAccept: true,
        silentApply: false,
      },
    ],
  });
  assert.equal(parsed?.markup, null);
  assert.deepEqual(parsed?.varianceHeadsUps, []);
});

test("suggestions must be ask-first, labelled, and sampled >=3", () => {
  const base = { label: ACTUALS_SUGGESTION_LABEL, confirmedJobs: 5, minJobs: 3, varianceHeadsUps: [] };
  assert.equal(parseActualsSuggestions({ ...base, markup })?.markup?.suggestedPct, 18);
  assert.equal(parseActualsSuggestions({ ...base, markup: { ...markup, silentApply: true } })?.markup, null);
  assert.equal(parseActualsSuggestions({ ...base, markup: { ...markup, requiresAccept: false } })?.markup, null);
  assert.equal(parseActualsSuggestions({ ...base, markup: { ...markup, label: "History" } })?.markup, null);
  assert.equal(parseActualsSuggestions({ ...base, markup: { ...markup, sampleJobs: 2 } })?.markup, null);
  assert.equal(parseActualsSuggestions({ ...base, markup: { ...markup, suggestedPct: -4 } })?.markup, null);
  assert.equal(parseActualsSuggestions({ ...base, label: "History", markup }), null);
});

test("progress text: dark, off, cold-start, ready", () => {
  assert.match(actualsProgressText(status({ enabledInEnvironment: false })), /not enabled/);
  assert.match(actualsProgressText(status({ orgEnabled: false })), /off/);
  assert.match(actualsProgressText(status({ confirmedJobs: 2 })), /2 of 3/);
  assert.match(
    actualsProgressText(status({ confirmedJobs: 4, suggestionsReady: true })),
    /Your history — confirm before quoting/,
  );
});
