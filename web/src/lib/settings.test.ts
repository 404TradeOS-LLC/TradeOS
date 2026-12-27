import assert from "node:assert/strict";
import test from "node:test";
import { buildOrganizationSettingsWrite, mergeTradeOsSettingsDraft } from "./settings.ts";

test("the version 2 write sends only changed keys, so unrelated saves cannot clobber Brand Studio", () => {
  const saved = mergeTradeOsSettingsDraft({ companyName: "Acme", timezone: "America/Chicago", brandPrimary: "#111111" });
  const draft = { ...saved, timezone: "America/Denver" };
  assert.deepEqual(buildOrganizationSettingsWrite(draft, saved, 2), { timezone: "America/Denver" });
});

test("unchanged drafts and legacy Athena keys produce an empty version 2 write", () => {
  const saved = mergeTradeOsSettingsDraft({ aiProvider: "OpenAI", autoEstimate: true });
  const draft = { ...saved, aiProvider: "Other", autoEstimate: false };
  assert.deepEqual(buildOrganizationSettingsWrite(draft, saved, 2), {});
  assert.equal(saved.aiProvider, "OpenAI");
});

test("old and unrecognized API write contracts retain the complete draft", () => {
  const saved = mergeTradeOsSettingsDraft({});
  const draft = mergeTradeOsSettingsDraft({ aiProvider: "OpenAI", autoEstimate: true });
  assert.deepEqual(buildOrganizationSettingsWrite(draft, saved, undefined), draft);
  assert.deepEqual(buildOrganizationSettingsWrite(draft, saved, 3), draft);
});
