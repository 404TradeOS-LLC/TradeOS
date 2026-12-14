import type { SupplierPriceObservation } from "./supplierPrices47802";
import type { SupplierPriceRefreshOutcome } from "./supplierPriceRefresh";

/**
 * F3 scheduled-sync logic for the Terre Haute 47802 retail baseline
 * (docs/operations/f3-supplier-price-refresh-runbook.md).
 *
 * Pure, network-free scheduling/reporting logic used by the scheduled
 * GitHub Actions workflow (.github/workflows/f3-supplier-price-refresh.yml)
 * via app/scripts/scheduled-supplier-price-refresh-47802.ts.
 *
 * Runbook cadence encoded here:
 * - 90-day freshness window per observation (AIE-003 D1); a row lapses
 *   90 days after its observedAt.
 * - Full-baseline refresh every 60 days; Jones & Sons (fetcher-wired)
 *   monthly. The workflow checks weekly, which subsumes both cadences
 *   and bounds lapse-detection lag to 7 days.
 * - Refresh work starts at least 14 days before the earliest lapse in a
 *   batch: any supplier with rows lapsed or lapsing within that lead
 *   window raises an alert (the workflow opens/updates one deduped
 *   issue). Alerting never mutates prices — the scheduled run is a
 *   dry-run report; verified rows are applied only through a reviewed
 *   PR, per the runbook.
 */

export const FRESHNESS_WINDOW_DAYS = 90;
export const FULL_BASELINE_CADENCE_DAYS = 60;
export const JONES_AND_SONS_CADENCE_DAYS = 30;
export const LAPSE_LEAD_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export type SupplierLapseStatus = "fresh" | "due_within_lead" | "lapsed";

export interface SupplierLapseCalendarEntry {
  supplierCode: string;
  rowCount: number;
  earliestObservedAt: string;
  latestObservedAt: string;
  /** earliestObservedAt + 90 days: first date a row in this batch lapses. */
  earliestLapseAt: string;
  /** earliestLapseAt - 14 days: refresh work must start by this date. */
  refreshDueAt: string;
  daysUntilEarliestLapse: number;
  lapsedRows: number;
  rowsLapsingWithinLead: number;
  status: SupplierLapseStatus;
}

export interface RefreshOutcomeSummary {
  attempted: number;
  verified: number;
  /** Menards identity proven live; price provenance still not established. */
  identifierVerified: number;
  blocked: number;
  unverifiable: number;
  /** Structured blocked/unverifiable codes, e.g. store_scoped_pricing_required. */
  codes: Record<string, number>;
}

export interface ScheduledRefreshSupplierReport {
  calendar: SupplierLapseCalendarEntry;
  outcomes: RefreshOutcomeSummary;
}

export interface ScheduledRefreshReport {
  generatedAt: string;
  freshnessWindowDays: number;
  lapseLeadDays: number;
  alertRequired: boolean;
  alertReasons: string[];
  suppliers: ScheduledRefreshSupplierReport[];
}

function parseObservedAt(row: SupplierPriceObservation): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(row.observedAt);
  if (!match) {
    throw new Error(
      `Invalid observedAt "${row.observedAt}" on ${row.supplierCode}/${row.productKey}; expected YYYY-MM-DD`,
    );
  }
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (formatDate(ms) !== row.observedAt) {
    throw new Error(
      `Invalid observedAt "${row.observedAt}" on ${row.supplierCode}/${row.productKey}; not a real calendar date`,
    );
  }
  return ms;
}

function formatDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function startOfUtcDay(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/**
 * Per-supplier lapse calendar for the baseline. A row is lapsed when
 * today is past observedAt + 90 days (it remains resolvable only as a
 * stale-labelled fallback); it is inside the lead window when its lapse
 * date is within LAPSE_LEAD_DAYS, i.e. refresh work should already have
 * started per the runbook.
 */
export function computeSupplierLapseCalendar(
  rows: readonly SupplierPriceObservation[],
  now: Date,
): SupplierLapseCalendarEntry[] {
  const todayMs = startOfUtcDay(now);
  const bySupplier = new Map<string, SupplierPriceObservation[]>();
  for (const row of rows) {
    const group = bySupplier.get(row.supplierCode) ?? [];
    group.push(row);
    bySupplier.set(row.supplierCode, group);
  }

  return [...bySupplier.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([supplierCode, group]) => {
      const observedMs = group.map(parseObservedAt);
      const earliestMs = Math.min(...observedMs);
      const latestMs = Math.max(...observedMs);
      const earliestLapseMs = earliestMs + FRESHNESS_WINDOW_DAYS * DAY_MS;
      const daysUntilEarliestLapse = Math.round((earliestLapseMs - todayMs) / DAY_MS);
      let lapsedRows = 0;
      let rowsLapsingWithinLead = 0;
      for (const ms of observedMs) {
        const lapseMs = ms + FRESHNESS_WINDOW_DAYS * DAY_MS;
        if (todayMs > lapseMs) {
          lapsedRows += 1;
        } else if (lapseMs - todayMs <= LAPSE_LEAD_DAYS * DAY_MS) {
          rowsLapsingWithinLead += 1;
        }
      }
      const status: SupplierLapseStatus =
        lapsedRows > 0 ? "lapsed" : rowsLapsingWithinLead > 0 ? "due_within_lead" : "fresh";
      return {
        supplierCode,
        rowCount: group.length,
        earliestObservedAt: formatDate(earliestMs),
        latestObservedAt: formatDate(latestMs),
        earliestLapseAt: formatDate(earliestLapseMs),
        refreshDueAt: formatDate(earliestLapseMs - LAPSE_LEAD_DAYS * DAY_MS),
        daysUntilEarliestLapse,
        lapsedRows,
        rowsLapsingWithinLead,
        status,
      };
    });
}

export function summarizeRefreshOutcomes(
  outcomes: readonly SupplierPriceRefreshOutcome[],
): RefreshOutcomeSummary {
  const summary: RefreshOutcomeSummary = {
    attempted: outcomes.length,
    verified: 0,
    identifierVerified: 0,
    blocked: 0,
    unverifiable: 0,
    codes: {},
  };
  for (const outcome of outcomes) {
    if (outcome.status === "identifier_verified") {
      summary.identifierVerified += 1;
    } else {
      summary[outcome.status] += 1;
    }
    if (outcome.status === "blocked" || outcome.status === "unverifiable") {
      summary.codes[outcome.code] = (summary.codes[outcome.code] ?? 0) + 1;
    }
  }
  return summary;
}

export function buildScheduledRefreshReport(input: {
  now: Date;
  calendar: readonly SupplierLapseCalendarEntry[];
  outcomesBySupplier: ReadonlyMap<string, readonly SupplierPriceRefreshOutcome[]>;
}): ScheduledRefreshReport {
  const alertReasons: string[] = [];
  const suppliers = input.calendar.map((calendar) => {
    if (calendar.status === "lapsed") {
      alertReasons.push(
        `${calendar.supplierCode}: ${calendar.lapsedRows}/${calendar.rowCount} rows lapsed ` +
          `(earliest lapse ${calendar.earliestLapseAt}); rows resolve stale-labelled only until refreshed.`,
      );
    } else if (calendar.status === "due_within_lead") {
      alertReasons.push(
        `${calendar.supplierCode}: ${calendar.rowsLapsingWithinLead}/${calendar.rowCount} rows lapse ` +
          `within the ${LAPSE_LEAD_DAYS}-day lead window (earliest lapse ${calendar.earliestLapseAt}, ` +
          `refresh was due ${calendar.refreshDueAt}); start the refresh now.`,
      );
    }
    return {
      calendar,
      outcomes: summarizeRefreshOutcomes(input.outcomesBySupplier.get(calendar.supplierCode) ?? []),
    };
  });
  return {
    generatedAt: input.now.toISOString(),
    freshnessWindowDays: FRESHNESS_WINDOW_DAYS,
    lapseLeadDays: LAPSE_LEAD_DAYS,
    alertRequired: alertReasons.length > 0,
    alertReasons,
    suppliers,
  };
}

export function renderScheduledRefreshMarkdown(report: ScheduledRefreshReport): string {
  const lines: string[] = [
    "## F3 scheduled supplier-price refresh (dry-run report)",
    "",
    `Generated: ${report.generatedAt}. Freshness window ${report.freshnessWindowDays} days, ` +
      `lapse lead ${report.lapseLeadDays} days. This run never writes the corpus: verified ` +
      "Jones & Sons rows are applied only through a reviewed PR " +
      "(docs/operations/f3-supplier-price-refresh-runbook.md).",
    "",
  ];
  if (report.alertRequired) {
    lines.push("### Alert: refresh action required", "");
    for (const reason of report.alertReasons) {
      lines.push(`- ${reason}`);
    }
    lines.push("");
  } else {
    lines.push("No supplier is lapsed or inside the lapse lead window.", "");
  }
  lines.push(
    "| Supplier | Rows | Earliest observed | Earliest lapse | Refresh due | Status | Verified | Identifier verified | Blocked | Unverifiable |",
    "| --- | ---: | --- | --- | --- | --- | ---: | ---: | ---: | ---: |",
  );
  for (const { calendar, outcomes } of report.suppliers) {
    lines.push(
      `| ${calendar.supplierCode} | ${calendar.rowCount} | ${calendar.earliestObservedAt} | ` +
        `${calendar.earliestLapseAt} | ${calendar.refreshDueAt} | ${calendar.status} | ` +
        `${outcomes.verified} | ${outcomes.identifierVerified} | ${outcomes.blocked} | ${outcomes.unverifiable} |`,
    );
  }
  lines.push("");
  for (const { calendar, outcomes } of report.suppliers) {
    const codes = Object.entries(outcomes.codes)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, count]) => `${code} ×${count}`)
      .join(", ");
    if (codes) {
      lines.push(`- ${calendar.supplierCode} structured outcomes: ${codes}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}
