export type Job = { id: string; title: string; scheduled_start: string | null; scheduled_end: string | null };
export type Worker = { id: string; name: string; role: string; workerType: "employee" | "subcontractor" | null; active: boolean };
export type Shift = {
  id: string; org_id: string; worker_user_id: string; worker_type: "employee" | "subcontractor";
  job_id: string; started_at: string; ended_at: string | null; break_started_at: string | null;
  break_minutes: number; note?: string | null; status: "open" | "pending" | "approved";
  updated_at: string;
};
export type WorkspaceData = {
  orgId?: string; role?: string; user: { id: string; name: string }; workerType: Worker["workerType"];
  supervisor: boolean; jobs: Job[]; assignedJobIds?: string[]; shifts: Shift[]; workers: Worker[];
  organizations?: Array<{ id: string; name: string; role: string }>; selectOrganization?: boolean;
};
export type ApprovedHoursRow = { worker: string; type: string; job: string; shift: Shift };
export type CorrectionInput = { shiftId: string; startedAtLocal: string; endedAtLocal: string; breakMinutes: number; reason: string };

export function calculateShiftHours(shift: Shift, now = Date.now()): string {
  const end = shift.ended_at ? Date.parse(shift.ended_at) : now;
  const breakNow = shift.break_started_at ? Math.max(0, end - Date.parse(shift.break_started_at)) / 60_000 : 0;
  return (Math.max(0, (end - Date.parse(shift.started_at)) / 60_000 - shift.break_minutes - breakNow) / 60).toFixed(2);
}

function csvCell(value: unknown) {
  const safe = String(value ?? "").replace(/^[\x2d=+@\t\r]/, "\u200b$&").replaceAll('"', '""');
  return `"${safe}"`;
}

export function serializeApprovedHoursCsv(rows: ApprovedHoursRow[], now = Date.now()): string {
  return [["Worker", "Worker type", "Job", "Start", "End", "Break minutes", "Hours"], ...rows.map(({ worker, type, job, shift }) => [worker, type, job, shift.started_at, shift.ended_at, shift.break_minutes, calculateShiftHours(shift, now)])]
    .map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export function selectApprovedHours(rows: ApprovedHoursRow[], workerType: Shift["worker_type"]): ApprovedHoursRow[] {
  return rows.filter(({ shift }) => shift.status === "approved" && shift.worker_type === workerType);
}

export function normalizeCorrectionInput(input: CorrectionInput) {
  const startedAt = new Date(input.startedAtLocal);
  const endedAt = new Date(input.endedAtLocal);
  const reason = input.reason.trim();
  if (!input.shiftId || !Number.isFinite(startedAt.getTime()) || !Number.isFinite(endedAt.getTime()) || endedAt <= startedAt) {
    throw new Error("Enter a valid clock-in and later clock-out time.");
  }
  if (!Number.isInteger(input.breakMinutes) || input.breakMinutes < 0 || input.breakMinutes > 1440) {
    throw new Error("Break minutes must be between 0 and 1,440.");
  }
  if (!reason || reason.length > 500) throw new Error("Enter a correction reason up to 500 characters.");
  return { shiftId: input.shiftId, startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString(), breakMinutes: input.breakMinutes, reason };
}

export type PayPeriod = { from: string; through: string; timeZone: string };

export type PayPeriodHours = { included: ApprovedHoursRow[]; needsApproval: ApprovedHoursRow[]; crossesBoundary: ApprovedHoursRow[] };

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Closed shifts use an exclusive end timestamp, including at local midnight. */
export function getPayPeriodHours(rows: ApprovedHoursRow[], period: PayPeriod, now = Date.now()): PayPeriodHours | null {
  if (!isCalendarDate(period.from) || !isCalendarDate(period.through) || period.from > period.through) return null;
  if (!period.timeZone.trim()) return null;

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: period.timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return null;
  }
  function dateKey(timestamp: number): string {
    const parts = formatter.formatToParts(timestamp);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  }

  const included: ApprovedHoursRow[] = [];
  const needsApproval: ApprovedHoursRow[] = [];
  const crossesBoundary: ApprovedHoursRow[] = [];
  for (const row of rows) {
    const start = Date.parse(row.shift.started_at);
    const end = row.shift.ended_at ? Date.parse(row.shift.ended_at) : now;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    const firstDay = dateKey(start);
    const lastDay = dateKey(Math.max(start, end - 1));
    if (firstDay > period.through || lastDay < period.from) continue;
    if (row.shift.status !== "approved" || !row.shift.ended_at) {
      needsApproval.push(row);
    } else if (firstDay < period.from || lastDay > period.through) {
      crossesBoundary.push(row);
    } else {
      included.push(row);
    }
  }
  return { included, needsApproval, crossesBoundary };
}

/** Download filename for one worker type's approved-hours CSV. */
export function buildPayrollCsvFilename(type: Shift["worker_type"], period: PayPeriod): string {
  return `tradeos-approved-${type}-${period.from}-to-${period.through}.csv`;
}

/**
 * The PayrollHandoff download-enable decision: a CSV downloads only for a
 * valid pay period with no blocking shifts and at least one included
 * approved shift of the requested worker type, and never while a request
 * is in flight. An invalid period yields no download section at all, so
 * it is disabled here as well.
 */
export function isPayrollDownloadEnabled(busy: boolean, hours: PayPeriodHours | null, type: Shift["worker_type"]): boolean {
  if (busy || !hours) return false;
  if (hours.needsApproval.length || hours.crossesBoundary.length) return false;
  return selectApprovedHours(hours.included, type).length > 0;
}

/**
 * Payroll-selection rule for company switches: changing companies resets
 * the selection to empty dates in the device time zone; a same-org reload
 * (for example after approving a shift) keeps the chosen dates.
 */
export function resolvePayPeriodOnOrgChange(currentOrgId: string, nextOrgId: string, currentPeriod: PayPeriod, deviceTimeZone: string): PayPeriod {
  if (nextOrgId === currentOrgId) return currentPeriod;
  return { from: "", through: "", timeZone: deviceTimeZone };
}

/** Worksheet for manual entry in QuickBooks Time. Its import template is account-specific. */
export function serializeQuickBooksTimeWorksheet(hours: PayPeriodHours, period: PayPeriod): string {
  if (!isPayrollDownloadEnabled(false, hours, "employee")) return "";
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: period.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  const rows = selectApprovedHours(hours.included, "employee").map(({ worker, job, shift }) => {
    const start = Date.parse(shift.started_at);
    const end = Date.parse(shift.ended_at!);
    const startDay = day.format(start);
    const endDay = day.format(Math.max(start, end - 1));
    const total = calculateShiftHours(shift);
    const spansDays = startDay !== endDay;
    return [
      worker, job, startDay, endDay, spansDays ? "" : total, spansDays ? "Allocate hours across dates" : "",
      total, shift.break_minutes, shift.started_at, shift.ended_at, period.timeZone, shift.worker_user_id, shift.job_id,
    ];
  });
  return [
    ["Employee", "Job", "First work date", "Last work date", "Hours for date", "Review", "Net shift hours",
      "Break minutes", "Clock in (UTC)", "Clock out (UTC)", "Payroll time zone", "TradeOS worker ID", "TradeOS job ID"],
    ...rows,
  ].map((row) => row.map(csvCell).join(",")).join("\r\n");
}
