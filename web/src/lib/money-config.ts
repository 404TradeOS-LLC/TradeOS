/**
 * Money page gates (dark, Dec 30 2026). Each surface needs its exact
 * "true" flag AND a non-production environment: staging enablement
 * after proof must never light production (host-independent fence,
 * same pattern as field-target-config). The backend re-checks its own
 * flags on every call; these gates only decide what renders.
 */
type Env = Record<string, string | undefined>;

function gate(env: Env, name: string): boolean {
  if (env[name] !== "true") return false;
  if (env.VERCEL_ENV === "production") return false;
  if (env.TRADEOS_ENVIRONMENT === "production") return false;
  return true;
}

export const isMoneyReportsUiEnabled = (env: Env = process.env) =>
  gate(env, "MONEY_REPORTS_ENABLED");
export const isMoneyCsvImportUiEnabled = (env: Env = process.env) =>
  gate(env, "MONEY_CSV_IMPORT_ENABLED");
export const isMoneyCsvCommitUiEnabled = (env: Env = process.env) =>
  gate(env, "MONEY_CSV_COMMIT_ENABLED");
export const isReceiptOcrUiEnabled = (env: Env = process.env) =>
  gate(env, "RECEIPT_OCR_INTAKE_ENABLED");
