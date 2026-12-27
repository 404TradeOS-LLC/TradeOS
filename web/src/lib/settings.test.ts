import assert from "node:assert/strict";
import test from "node:test";
import { buildOrganizationSettingsWrite, mergeTradeOsSettingsDraft } from "./settings.ts";

const legacyKeys = [
  "aiProvider", "defaultModel", "temperature", "aiMonthlyBudget", "promptTemplate",
  "aiPermissions", "voiceTranscription", "ocrEnabled", "autoEstimate",
] as const;

test("the version 3 write sends only changed keys, so unrelated saves cannot clobber Brand Studio", () => {
  const saved = mergeTradeOsSettingsDraft({ companyName: "Acme", timezone: "America/Chicago", brandPrimary: "#111111" });
  const draft = { ...saved, timezone: "America/Denver" };
  assert.deepEqual(buildOrganizationSettingsWrite(draft, saved, 3), { timezone: "America/Denver" });
});

test("unchanged drafts and legacy Athena keys produce an empty version 3 write", () => {
  const saved = mergeTradeOsSettingsDraft({ aiProvider: "OpenAI", autoEstimate: true });
  const draft = { ...saved, aiProvider: "Other", autoEstimate: false };
  assert.deepEqual(buildOrganizationSettingsWrite(draft, saved, 3), {});
  assert.equal(saved.aiProvider, "OpenAI");
});

test("the version 2 write keeps its shipped shape: complete draft minus dormant Athena keys", () => {
  // v2 must not become partial: an independently rolled-back v2 API
  // requires every non-legacy key and would 400 a changed-keys payload.
  const saved = mergeTradeOsSettingsDraft({ companyName: "Acme", timezone: "America/Chicago" });
  const draft = { ...saved, timezone: "America/Denver", aiProvider: "OpenAI", autoEstimate: true };
  const write = buildOrganizationSettingsWrite(draft, saved, 2);
  assert.deepEqual(write, Object.fromEntries(Object.entries(draft).filter(
    ([key]) => !legacyKeys.some((legacyKey) => key === legacyKey),
  )));
  assert.equal(write.timezone, "America/Denver");
  assert.equal(write.companyName, "Acme");
});

test("old and unrecognized API write contracts retain the complete draft", () => {
  const saved = mergeTradeOsSettingsDraft({});
  const draft = mergeTradeOsSettingsDraft({ aiProvider: "OpenAI", autoEstimate: true });
  assert.deepEqual(buildOrganizationSettingsWrite(draft, saved, undefined), draft);
  assert.deepEqual(buildOrganizationSettingsWrite(draft, saved, 4), draft);
});
