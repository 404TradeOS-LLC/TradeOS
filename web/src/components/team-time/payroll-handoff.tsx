"use client";

import { ArrowDownToLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  buildPayrollCsvFilename, calculateShiftHours, getPayPeriodHours, isPayrollDownloadEnabled, selectApprovedHours, serializeApprovedHoursCsv, serializeQuickBooksTimeWorksheet,
  type ApprovedHoursRow, type PayPeriod,
} from "@/lib/team-time-model";

function downloadCsv(contents: string, filename: string) {
  const url = URL.createObjectURL(new Blob(["\ufeff", contents], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function PayrollHandoff({ rows, busy, period, onPeriodChange, onReview }: {
  rows: ApprovedHoursRow[];
  busy: boolean;
  // Controlled by the workspace so the selection survives navigating to
  // timesheet review and back; the workspace resets it on company change.
  period: PayPeriod;
  onPeriodChange: (period: PayPeriod) => void;
  onReview: () => void;
}) {
  const hours = getPayPeriodHours(rows, period);
  const fieldsComplete = period.from && period.through;
  const blocking = Boolean(hours?.needsApproval.length || hours?.crossesBoundary.length);
  const inputClass = "min-h-11 w-full rounded-md border bg-background px-3";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Export approved crew hours</CardTitle>
        <p className="text-sm text-muted-foreground">Choose your payroll dates and time zone. Employee and subcontractor hours download separately.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid min-w-0 gap-1 text-sm">First day<input type="date" className={inputClass} value={period.from} max={period.through || undefined} onChange={(event) => onPeriodChange({ ...period, from: event.target.value })} /></label>
          <label className="grid min-w-0 gap-1 text-sm">Last day<input type="date" className={inputClass} value={period.through} min={period.from || undefined} onChange={(event) => onPeriodChange({ ...period, through: event.target.value })} /></label>
          <label className="grid min-w-0 gap-1 text-sm">Payroll time zone<input className={inputClass} value={period.timeZone} list="payroll-time-zones" spellCheck={false} onChange={(event) => onPeriodChange({ ...period, timeZone: event.target.value })} /></label>
          <datalist id="payroll-time-zones">
            {[...new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])].map((zone) => <option key={zone} value={zone} />)}
          </datalist>
        </div>
        {!hours && fieldsComplete ? <p role="alert" className="text-sm text-destructive">Enter valid dates in order and choose a time zone.</p> : null}
        {blocking && hours ? (
          <div className="space-y-2 rounded-md border border-border p-3 text-sm">
            {hours.needsApproval.length ? <p>{hours.needsApproval.length} overlapping {hours.needsApproval.length === 1 ? "shift is" : "shifts are"} open or awaiting approval.</p> : null}
            {hours.crossesBoundary.length ? <p>{hours.crossesBoundary.length} approved {hours.crossesBoundary.length === 1 ? "shift crosses" : "shifts cross"} the pay-period boundary. Review the punches and reconcile the period in your payroll process before exporting.</p> : null}
            <ul className="max-h-40 space-y-1 overflow-auto">
              {[...hours.needsApproval, ...hours.crossesBoundary].map(({ shift, worker, job }) => (
                <li key={shift.id} className="break-words text-muted-foreground">
                  {worker} · {job} · {new Date(shift.started_at).toLocaleDateString("en-US", { timeZone: period.timeZone })}
                </li>
              ))}
            </ul>
            <Button variant="outline" onClick={onReview}>Review timesheets</Button>
          </div>
        ) : null}
        {hours ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {(["employee", "subcontractor"] as const).map((type) => {
              const list = selectApprovedHours(hours.included, type);
              const total = list.reduce((sum, { shift }) => sum + Number(calculateShiftHours(shift)), 0).toFixed(2);
              return (
                <div key={type} className="rounded-lg border p-4">
                  <p className="text-sm text-muted-foreground">{type === "employee" ? "W-2 employees" : "Subcontractors"}</p>
                  <p className="mt-2 text-2xl font-semibold tabular-nums">{total} h</p>
                  <Button className="mt-4" variant="outline" disabled={!isPayrollDownloadEnabled(busy, hours, type)} onClick={() => downloadCsv(serializeApprovedHoursCsv(list), buildPayrollCsvFilename(type, period))}>
                    <ArrowDownToLine aria-hidden="true" className="mr-2 size-4" />Download CSV
                  </Button>
                </div>
              );
            })}
          </div>
        ) : null}
        <div className="space-y-3 rounded-lg border p-4">
          <div>
            <h3 className="text-sm font-semibold">QuickBooks Online Payroll via QuickBooks Time</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Use the employee worksheet to enter approved hours in QuickBooks Time and review them in QuickBooks Payroll.
              Match employees and jobs in QuickBooks. Hours spanning multiple dates need manual allocation.
            </p>
          </div>
          <Button type="button" variant="outline" disabled={!hours || !isPayrollDownloadEnabled(busy, hours, "employee")} onClick={() => {
            if (!hours) return;
            downloadCsv(serializeQuickBooksTimeWorksheet(hours, period), `tradeos-quickbooks-time-worksheet-${period.from}-to-${period.through}.csv`);
          }}>
            <ArrowDownToLine aria-hidden="true" className="mr-2 size-4" />Download QuickBooks worksheet
          </Button>
          <p className="text-xs text-muted-foreground">For CSV import, transfer the worksheet data to the Manual Time Import template from your QuickBooks Time account. Review existing entries first to avoid duplicates.</p>
          <a className="inline-flex min-h-11 items-center text-sm font-medium text-accent-foreground underline" href="https://quickbooks.intuit.com/learn-support/en-us/help-article/time-tracking/export-import-time-data-quickbooks-time/L1f77o0jJ_US_en_US">
            QuickBooks Time import instructions
          </a>
        </div>
      </CardContent>
    </Card>
  );
}
