import test from "node:test";
import assert from "node:assert/strict";
import {
  isMoneyCsvCommitUiEnabled,
  isMoneyCsvImportUiEnabled,
  isMoneyReportsUiEnabled,
  isReceiptOcrUiEnabled,
} from "./money-config.ts";

test("money UI gates are dark unless exact true outside production", () => {
  assert.equal(isMoneyReportsUiEnabled({}), false);
  assert.equal(isMoneyReportsUiEnabled({ MONEY_REPORTS_ENABLED: "1" }), false);
  assert.equal(isMoneyReportsUiEnabled({ MONEY_REPORTS_ENABLED: "true" }), true);
  assert.equal(
    isMoneyReportsUiEnabled({ MONEY_REPORTS_ENABLED: "true", TRADEOS_ENVIRONMENT: "production" }),
    false,
  );
  assert.equal(
    isMoneyCsvImportUiEnabled({ MONEY_CSV_IMPORT_ENABLED: "true", VERCEL_ENV: "production" }),
    false,
  );
  assert.equal(
    isMoneyCsvImportUiEnabled({ MONEY_CSV_IMPORT_ENABLED: "true", TRADEOS_ENVIRONMENT: "staging" }),
    true,
  );
  assert.equal(isReceiptOcrUiEnabled({ RECEIPT_OCR_INTAKE_ENABLED: "TRUE" }), false);
});

test("csv commit UI gate is separate from preview and production-fenced", () => {
  assert.equal(isMoneyCsvCommitUiEnabled({ MONEY_CSV_IMPORT_ENABLED: "true" }), false);
  assert.equal(isMoneyCsvCommitUiEnabled({ MONEY_CSV_COMMIT_ENABLED: "true" }), true);
  assert.equal(isMoneyCsvCommitUiEnabled({ MONEY_CSV_COMMIT_ENABLED: "true", TRADEOS_ENVIRONMENT: "production" }), false);
});
