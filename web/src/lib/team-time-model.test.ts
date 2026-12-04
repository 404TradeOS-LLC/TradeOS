import test from "node:test";
import assert from "node:assert/strict";
import { buildPayrollCsvFilename, calculateShiftHours, getPayPeriodHours, isPayrollDownloadEnabled, normalizeCorrectionInput, resolvePayPeriodOnOrgChange, selectApprovedHours, serializeApprovedHoursCsv, serializeQuickBooksTimeWorksheet, type Shift } from "./team-time-model.ts";

const shift: Shift = {
  id: "shift-1", org_id: "org-1", worker_user_id: "worker-1", worker_type: "employee", job_id: "job-1",
  started_at: "2026-09-24T08:00:00.000Z", ended_at: "2026-09-24T16:00:00.000Z", break_started_at: null,
  break_minutes: 30, note: null, status: "approved", updated_at: "2026-09-24T16:00:00.000Z",
};

test("shift hour calculation subtracts completed and active breaks once", () => {
  assert.equal(calculateShiftHours(shift), "7.50");
  assert.equal(calculateShiftHours({ ...shift, ended_at: null, break_started_at: "2026-09-24T15:30:00.000Z", break_minutes: 0 }, Date.parse("2026-09-24T16:00:00.000Z")), "7.50");
});

test("payroll selection only returns approved hours for the requested worker type", () => {
  const pending = { ...shift, status: "pending" as const };
  const subcontractor = { ...shift, worker_type: "subcontractor" as const };
  const rows = [
    { worker: "A", type: "employee", job: "J", shift },
    { worker: "B", type: "employee", job: "J", shift: pending },
    { worker: "C", type: "subcontractor", job: "J", shift: subcontractor },
  ];
  assert.deepEqual(selectApprovedHours(rows, "employee").map(({ worker }) => worker), ["A"]);
  assert.deepEqual(selectApprovedHours(rows, "subcontractor").map(({ worker }) => worker), ["C"]);
});

test("correction normalization requires ordered timestamps, bounded break time, and a reason", () => {
  const input = { shiftId: "shift-1", startedAtLocal: "2026-09-24T08:00", endedAtLocal: "2026-09-24T16:00", breakMinutes: 30, reason: "  Missed punch  " };
  assert.deepEqual(normalizeCorrectionInput(input), {
    shiftId: "shift-1", startedAt: new Date(input.startedAtLocal).toISOString(), endedAt: new Date(input.endedAtLocal).toISOString(), breakMinutes: 30, reason: "Missed punch",
  });
  assert.throws(() => normalizeCorrectionInput({ ...input, endedAtLocal: input.startedAtLocal }), /later clock-out/);
  assert.throws(() => normalizeCorrectionInput({ ...input, reason: "  " }), /correction reason/);
  assert.throws(() => normalizeCorrectionInput({ ...input, breakMinutes: 1500 }), /Break minutes/);
});

test("approved-hours CSV quotes values and neutralizes spreadsheet formulas", () => {
  const csv = serializeApprovedHoursCsv([{ worker: "=HYPERLINK(\"bad\")", type: "employee", job: "Deck, repair", shift }]);
  assert.match(csv, /"​=HYPERLINK\(""bad""\)"/);
  assert.match(csv, /"Deck, repair"/);
  assert.match(csv, /"7\.50"/);
});

test("pay period includes local dates and treats exactly midnight as the end of the prior working day", () => {
  const period = { from: "2026-09-24", through: "2026-09-24", timeZone: "America/Indiana/Indianapolis" };
  const row = (id: string, started_at: string, ended_at: string) => ({
    worker: "A", type: "employee", job: "J", shift: { ...shift, id, started_at, ended_at },
  });
  const result = getPayPeriodHours([
    row("midnight", "2026-09-25T02:00:00Z", "2026-09-25T04:00:00Z"),
    row("outside", "2026-09-25T04:00:00Z", "2026-09-25T05:00:00Z"),
    row("cross-end", "2026-09-25T03:00:00Z", "2026-09-25T05:00:00Z"),
    row("cross-start", "2026-09-24T03:00:00Z", "2026-09-24T05:00:00Z"),
  ], period);
  assert.deepEqual(result?.included.map(({ shift }) => shift.id), ["midnight"]);
  assert.deepEqual(result?.crossesBoundary.map(({ shift }) => shift.id), ["cross-end", "cross-start"]);
  assert.equal(getPayPeriodHours([], { ...period, from: "2026-02-30" }), null);
  assert.equal(getPayPeriodHours([], { ...period, timeZone: "Fake/Zone" }), null);
});

test("payroll CSV filename names the worker type and the selected dates", () => {
  const period = { from: "2026-09-01", through: "2026-09-15", timeZone: "UTC" };
  assert.equal(buildPayrollCsvFilename("employee", period), "tradeos-approved-employee-2026-09-01-to-2026-09-15.csv");
  assert.equal(buildPayrollCsvFilename("subcontractor", period), "tradeos-approved-subcontractor-2026-09-01-to-2026-09-15.csv");
});

test("payroll download enables only with included hours of the requested type and no blocking shifts", () => {
  const period = { from: "2026-09-24", through: "2026-09-24", timeZone: "UTC" };
  const row = { worker: "A", type: "employee", job: "J", shift };
  const hours = getPayPeriodHours([row], period);
  assert.equal(isPayrollDownloadEnabled(false, hours, "employee"), true);
  // The employee list is non-empty, but no subcontractor hours are included.
  assert.equal(isPayrollDownloadEnabled(false, hours, "subcontractor"), false);
  assert.equal(isPayrollDownloadEnabled(true, hours, "employee"), false);
  assert.equal(isPayrollDownloadEnabled(false, null, "employee"), false);

  const pending = getPayPeriodHours([
    row,
    { ...row, shift: { ...shift, id: "pending", status: "pending" as const } },
  ], period);
  assert.equal(isPayrollDownloadEnabled(false, pending, "employee"), false);

  const crossing = getPayPeriodHours([
    row,
    { ...row, shift: { ...shift, id: "crossing", started_at: "2026-09-23T20:00:00.000Z", ended_at: "2026-09-24T02:00:00.000Z" } },
  ], period);
  assert.equal(isPayrollDownloadEnabled(false, crossing, "employee"), false);
});

test("switching companies resets the payroll selection; a same-org reload keeps it", () => {
  const selected = { from: "2026-09-01", through: "2026-09-15", timeZone: "America/Indiana/Indianapolis" };
  assert.equal(resolvePayPeriodOnOrgChange("org-1", "org-1", selected, "America/New_York"), selected);
  assert.deepEqual(resolvePayPeriodOnOrgChange("org-1", "org-2", selected, "America/New_York"), { from: "", through: "", timeZone: "America/New_York" });
  assert.deepEqual(resolvePayPeriodOnOrgChange("", "org-1", selected, "UTC"), { from: "", through: "", timeZone: "UTC" });
});

test("pay period flags open and pending shifts that overlap the selected dates", () => {
  const row = { worker: "A", type: "employee", job: "J", shift };
  const result = getPayPeriodHours([
    row,
    { ...row, shift: { ...shift, id: "pending", status: "pending" } },
    { ...row, shift: { ...shift, id: "open", started_at: "2026-09-23T10:00:00Z", ended_at: null, status: "open" } },
  ], { from: "2026-09-24", through: "2026-09-24", timeZone: "UTC" }, Date.parse("2026-09-25T05:00:00Z"));
  assert.deepEqual(result?.needsApproval.map(({ shift }) => shift.id), ["pending", "open"]);
  assert.deepEqual(result?.included.map(({ shift }) => shift.id), ["shift-1"]);
});


test("QuickBooks worksheet separates payroll employees and flags overnight shifts for allocation", () => {
  const period = { from: "2026-09-24", through: "2026-09-25", timeZone: "America/Indiana/Indianapolis" };
  const row = { worker: "=Employee", type: "employee", job: "Deck, repair", shift };
  const hours = getPayPeriodHours([
    row,
    { ...row, worker: "Subcontractor", shift: { ...shift, worker_type: "subcontractor" } },
    { ...row, worker: "Overnight", shift: { ...shift, started_at: "2026-09-25T03:00:00Z", ended_at: "2026-09-25T05:00:00Z", break_minutes: 20 } },
  ], period);
  assert.ok(hours);
  const csv = serializeQuickBooksTimeWorksheet(hours, period);
  assert.match(csv, /"​=Employee","Deck, repair","09\/24\/2026","09\/24\/2026","7\.50"/);
  assert.match(csv, /"Overnight","Deck, repair","09\/24\/2026","09\/25\/2026","","Allocate hours across dates","1\.67"/);
  assert.doesNotMatch(csv, /Subcontractor/);
  assert.equal(serializeQuickBooksTimeWorksheet({ ...hours, needsApproval: [row] }, period), "");
});
