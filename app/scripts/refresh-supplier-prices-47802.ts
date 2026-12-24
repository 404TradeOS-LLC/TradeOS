/**
 * F3 refresh-path runner for the Terre Haute 47802 retail baseline.
 * See docs/operations/f3-supplier-price-refresh-runbook.md.
 *
 * Review-first by design: this script NEVER writes the corpus. It
 * fetches each selected row through supplierPriceRefresh and prints a
 * JSON report of verified / identifier_verified / blocked /
 * unverifiable outcomes. A human
 * (or a reviewed lane) applies verified rows to
 * app/modules/costbook/supplierPrices47802.ts in a PR; blocked and
 * unverifiable rows keep their old observation dates.
 *
 * Usage:
 *   npm run costbook:refresh-47802 -- --supplier JONES_AND_SONS --limit 25
 *   npm run costbook:refresh-47802 -- --supplier LOWES
 */
import { SUPPLIER_PRICES_47802 } from "../modules/costbook/supplierPrices47802";
import {
  refreshSupplierPrice,
  type JonesCollectionCatalogCache,
} from "../modules/costbook/supplierPriceRefresh";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const supplier = argValue("--supplier");
  const limitRaw = argValue("--limit");
  const limit = limitRaw === undefined ? 25 : Number(limitRaw);
  if (!supplier) {
    throw new Error("--supplier <SUPPLIER_CODE> is required (e.g. JONES_AND_SONS)");
  }
  if (!Number.isInteger(limit) || limit <= 0 || limit > 1000) {
    throw new Error("--limit must be an integer between 1 and 1000");
  }

  const rows = SUPPLIER_PRICES_47802.filter((row) => row.supplierCode === supplier).slice(0, limit);
  if (rows.length === 0) {
    throw new Error(`No 47802 baseline rows for supplier ${supplier}`);
  }

  const outcomes = [];
  const jonesCollectionCache: JonesCollectionCatalogCache = new Map();
  for (const row of rows) {
    outcomes.push(await refreshSupplierPrice(row, { jonesCollectionCache }));
  }

  const summary = {
    supplier,
    attempted: outcomes.length,
    verified: outcomes.filter((outcome) => outcome.status === "verified").length,
    identifierVerified: outcomes.filter((outcome) => outcome.status === "identifier_verified").length,
    blocked: outcomes.filter((outcome) => outcome.status === "blocked").length,
    unverifiable: outcomes.filter((outcome) => outcome.status === "unverifiable").length,
  };
  console.log(JSON.stringify({ summary, outcomes }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
