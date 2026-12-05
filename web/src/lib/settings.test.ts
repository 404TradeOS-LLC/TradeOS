import assert from "node:assert/strict";
import test from "node:test";
import { buildOrganizationSettingsWrite, mergeTradeOsSettingsDraft } from "./settings.ts";

const legacyKeys = [
  "aiProvider", "defaultModel", "temperature", "aiMonthlyBudget", "promptTemplate",
  "aiPermissions", "voiceTranscription", "ocrEnabled", "autoEstimate",
] as const;

test("the version 2 write keeps every other field and omits all dormant Athena keys", () => {
  const draft = mergeTradeOsSettingsDraft({ companyName: "Acme", aiProvider: "OpenAI", autoEstimate: true });
  const write = buildOrganizationSettingsWrite(draft, 2);

  assert.deepEqual(Object.keys(write).sort(), Object.keys(draft).filter(
    (key) => !legacyKeys.some((legacyKey) => key === legacyKey),
  ).sort());
  assert.deepEqual(write, Object.fromEntries(Object.entries(draft).filter(
    ([key]) => !legacyKeys.some((legacyKey) => key === legacyKey),
  )));
  assert.equal(draft.aiProvider, "OpenAI");
  assert.equal(draft.autoEstimate, true);
});

test("old and unrecognized API write contracts retain the complete draft", () => {
  const draft = mergeTradeOsSettingsDraft({ aiProvider: "OpenAI", autoEstimate: true });

  assert.deepEqual(buildOrganizationSettingsWrite(draft, undefined), draft);
  assert.deepEqual(buildOrganizationSettingsWrite(draft, 3), draft);
});
