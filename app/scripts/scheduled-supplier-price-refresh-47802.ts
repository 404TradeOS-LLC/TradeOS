/**
 * F3 scheduled-sync runner for the Terre Haute 47802 retail baseline.
 * See docs/operations/f3-supplier-price-refresh-runbook.md and
 * .github/workflows/f3-supplier-price-refresh.yml.
 *
 * Dry-run / review-first by design: this script NEVER writes the corpus
 * and never stamps a fresh observedAt. It computes the per-supplier
 * lapse calendar, fetches every Jones & Sons row through the wired
 * fetcher, collects the structured blocked outcomes for the other five
 * suppliers (no network call, no fabricated quote), and emits a JSON +
 * Markdown report. Verified rows are applied only through a reviewed
 * PR; blocked/unverifiable rows keep their old observation dates and
 * age out stale-labelled.
 *
 * Usage:
 *   npm run costbook:refresh-47802:scheduled -- \
 *     --out report.json --markdown-out report.md [--jones-limit 347]
 *
 * Exit code is 0 when the report was produced (even when an alert is
 * required — the workflow turns alertRequired into a deduped issue);
 * non-zero only when the report could not be produced.
 */
import { writeFileSync } from "node:fs";
import { SUPPLIER_PRICES_47802 } from "../modules/costbook/supplierPrices47802";
import {
  refreshSupplierPrice,
  type JonesCollectionCatalogCache,
  type SupplierPriceRefreshOutcome,
} from "../modules/costbook/supplierPriceRefresh";
import {
  buildScheduledRefreshReport,
  computeSupplierLapseCalendar,
  renderScheduledRefreshMarkdown,
} from "../modules/costbook/supplierPriceRefreshSchedule";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const outPath = argValue("--out");
  const markdownOutPath = argValue("--markdown-out");
  const jonesLimitRaw = argValue("--jones-limit");
  const jonesLimit = jonesLimitRaw === undefined ? undefined : Number(jonesLimitRaw);
  if (jonesLimit !== undefined && (!Number.isInteger(jonesLimit) || jonesLimit <= 0 || jonesLimit > 1000)) {
    throw new Error("--jones-limit must be an integer between 1 and 1000");
  }

  const now = new Date();
  const calendar = computeSupplierLapseCalendar(SUPPLIER_PRICES_47802, now);

  const outcomesBySupplier = new Map<string, SupplierPriceRefreshOutcome[]>();
  // One catalog fetch per Jones & Sons collection for the whole run,
  // not one per collection-page row (275 rows, 17 collections).
  const jonesCollectionCache: JonesCollectionCatalogCache = new Map();
  const verifiedJonesOutcomes: SupplierPriceRefreshOutcome[] = [];
  const unverifiableJonesOutcomes: SupplierPriceRefreshOutcome[] = [];
  for (const entry of calendar) {
    let rows = SUPPLIER_PRICES_47802.filter((row) => row.supplierCode === entry.supplierCode);
    if (entry.supplierCode === "JONES_AND_SONS" && jonesLimit !== undefined) {
      rows = rows.slice(0, jonesLimit);
    }
    const outcomes: SupplierPriceRefreshOutcome[] = [];
    for (const row of rows) {
      // Sequential on purpose: Jones & Sons is a small retailer site
      // and Menards identity checks are one page per resolved row;
      // blocked/unresolved rows make no network call at all.
      outcomes.push(await refreshSupplierPrice(row, { now, jonesCollectionCache }));
    }
    outcomesBySupplier.set(entry.supplierCode, outcomes);
    if (entry.supplierCode === "JONES_AND_SONS") {
      verifiedJonesOutcomes.push(...outcomes.filter((outcome) => outcome.status === "verified"));
      unverifiableJonesOutcomes.push(
        ...outcomes.filter((outcome) => outcome.status === "unverifiable")
      );
    }
  }

  const report = buildScheduledRefreshReport({ now, calendar, outcomesBySupplier });
  const markdown = renderScheduledRefreshMarkdown(report);
  // The JSON artifact carries the verified Jones & Sons rows (the
  // evidence trail a reviewed PR applies from) and the unverifiable
  // Jones & Sons rows with their structured codes/messages (the
  // worklist the applying lane triages); blocked rows are summarized
  // by structured code in the report itself.
  const payload = {
    ...report,
    verifiedJonesAndSons: verifiedJonesOutcomes,
    unverifiableJonesAndSons: unverifiableJonesOutcomes,
  };

  if (outPath) {
    writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`);
  }
  if (markdownOutPath) {
    writeFileSync(markdownOutPath, markdown);
  }
  console.log(
    JSON.stringify(
      {
        generatedAt: report.generatedAt,
        alertRequired: report.alertRequired,
        alertReasons: report.alertReasons,
        suppliers: report.suppliers.map(({ calendar: entry, outcomes }) => ({
          supplierCode: entry.supplierCode,
          status: entry.status,
          earliestLapseAt: entry.earliestLapseAt,
          ...outcomes,
        })),
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
