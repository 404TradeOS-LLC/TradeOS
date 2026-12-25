"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  DueTrigger,
  PaymentRowBasis,
  PaymentRowKind,
  PaymentTerms,
  ProposalPaymentScheduleEntry,
} from "@/lib/api";

interface RowState {
  kind: PaymentRowKind;
  label: string;
  basis: PaymentRowBasis;
  percent: string;
  fixedDollars: string;
  dueTrigger: DueTrigger;
  dueDate: string;
  notes: string;
}

const MAX_ROWS = 12;
const BLANK_MILESTONE: RowState = {
  kind: "milestone", label: "", basis: "percent", percent: "", fixedDollars: "",
  dueTrigger: "manual", dueDate: "", notes: "",
};

function initialRows(
  terms: PaymentTerms | null | undefined,
  schedule: ProposalPaymentScheduleEntry[],
  preserveEmpty = false,
): RowState[] {
  if (terms && terms.rows.length > 0) {
    return terms.rows.map((row) => ({
      kind: row.kind,
      label: row.label,
      basis: row.basis,
      percent: row.percentBp !== null ? String(row.percentBp / 100) : "",
      fixedDollars: row.fixedCents !== null ? (row.fixedCents / 100).toFixed(2) : "",
      dueTrigger: row.dueTrigger,
      dueDate: row.dueDate ?? "",
      notes: row.notes ?? "",
    }));
  }
  if (schedule.length > 0) {
    return schedule.map((entry, index) => {
      const isDeposit = index === 0 && /deposit/i.test(entry.label);
      const isLast = index === schedule.length - 1 && schedule.length > 1;
      return {
        kind: isDeposit ? "deposit" : isLast ? "final" : "milestone",
        label: entry.label,
        basis: isLast ? "remainder" : "percent",
        percent: entry.amountPercent ? String(entry.amountPercent) : "",
        fixedDollars: "",
        dueTrigger: isDeposit ? "on_acceptance" : "manual",
        dueDate: "",
        notes: entry.notes ?? "",
      };
    });
  }
  // Existing-proposal editor: no schedule stays no schedule until staff
  // explicitly adds one — never silently template payment obligations.
  if (preserveEmpty) return [];
  return [
    { kind: "deposit", label: "Deposit", basis: "percent", percent: "30", fixedDollars: "", dueTrigger: "on_acceptance", dueDate: "", notes: "" },
    { kind: "final", label: "Balance on completion", basis: "remainder", percent: "", fixedDollars: "", dueTrigger: "on_completion", dueDate: "", notes: "" },
  ];
}

const TRIGGER_LABELS: Record<DueTrigger, string> = {
  on_acceptance: "Due on acceptance",
  on_job_start: "Due at job start",
  on_completion: "Due on completion",
  fixed_date: "Due on a date",
  manual: "Manual (mark due)",
};

const selectClass = "h-10 rounded-md border border-input bg-background px-3 text-sm";

/**
 * S102 payment-terms authoring: deposit row first, percent/fixed/balance
 * rows with due triggers, up to 12 rows. The server derives cent amounts
 * and refuses a schedule that does not sum to the final price; the running
 * percent total and the >50% deposit warning (warning only, D3) are
 * display aids, never the guarantee.
 */
export function PaymentScheduleFields({
  schedule,
  terms,
  preserveEmpty = false,
  totalCents,
}: {
  schedule: ProposalPaymentScheduleEntry[];
  terms?: PaymentTerms | null;
  preserveEmpty?: boolean;
  totalCents?: number | null;
}) {
  const [rows, setRows] = useState<RowState[]>(() => initialRows(terms, schedule, preserveEmpty));
  const [note, setNote] = useState(terms?.paymentTermsNote ?? "");

  const update = (index: number, patch: Partial<RowState>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const addRow = () =>
    setRows((current) => {
      if (current.length >= MAX_ROWS) return current;
      const last = current[current.length - 1];
      // Only a final/remainder row must stay last; a lone deposit stays
      // first and the new milestone appends after it.
      return last && (last.kind === "final" || last.basis === "remainder")
        ? [...current.slice(0, -1), { ...BLANK_MILESTONE }, last]
        : [...current, { ...BLANK_MILESTONE }];
    });
  const removeRow = (index: number) =>
    setRows((current) => (current.length <= 1 ? current : current.filter((_, i) => i !== index)));

  const percentTotal = rows.reduce(
    (sum, row) => sum + (row.basis === "percent" ? Number(row.percent) || 0 : 0),
    0,
  );
  const hasRemainder = rows.some((row) => row.basis === "remainder");
  const deposit = rows[0]?.kind === "deposit" ? rows[0] : null;
  const pricedTotalCents = totalCents ?? (terms && terms.totalCents > 0 ? terms.totalCents : null);
  const depositWarning = Boolean(
    deposit &&
      ((deposit.basis === "percent" && (Number(deposit.percent) || 0) > 50) ||
        (deposit.basis === "fixed" &&
          pricedTotalCents !== null &&
          pricedTotalCents > 0 &&
          (Number(deposit.fixedDollars) || 0) * 100 * 2 > pricedTotalCents)),
  );
  const hasFixed = rows.some((row) => row.basis === "fixed");

  return (
    <div className="grid gap-4">
      <div>
        <p className="text-sm leading-none font-medium">Payment schedule</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Deposit first, then milestones. Rows must total the final price exactly — use a
          &ldquo;balance&rdquo; row to absorb the remainder. Amounts are derived to the cent on save.
        </p>
      </div>
      <input type="hidden" name="paymentRowCount" value={rows.length} />
      {rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No payment schedule on this proposal. Add a milestone to create one.
        </p>
      )}
      {rows.map((row, index) => (
        <div key={`payment-row-${index}`} className="grid gap-4 rounded-xl border border-border/60 bg-muted/20 p-4">
          <div className="grid gap-4 md:grid-cols-[1fr_150px_150px]">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`paymentLabel${index}`}>
                {index === 0 ? "Deposit / first payment" : `Milestone ${index + 1}`}
              </Label>
              <Input
                id={`paymentLabel${index}`}
                name={`paymentLabel${index}`}
                value={row.label}
                onChange={(event) => update(index, { label: event.target.value })}
                placeholder={index === 0 ? "Deposit" : "Progress payment"}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`paymentKind${index}`}>Kind</Label>
              <select
                id={`paymentKind${index}`}
                name={`paymentKind${index}`}
                value={row.kind}
                onChange={(event) => update(index, { kind: event.target.value as PaymentRowKind })}
                className={selectClass}
              >
                <option value="deposit" disabled={index !== 0}>Deposit</option>
                <option value="milestone">Milestone</option>
                <option value="final" disabled={index !== rows.length - 1}>Final</option>
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`paymentBasis${index}`}>Basis</Label>
              <select
                id={`paymentBasis${index}`}
                name={`paymentBasis${index}`}
                value={row.basis}
                onChange={(event) => update(index, { basis: event.target.value as PaymentRowBasis })}
                className={selectClass}
              >
                <option value="percent">Percent</option>
                <option value="fixed">Fixed $</option>
                <option value="remainder" disabled={index !== rows.length - 1}>Balance</option>
              </select>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-[140px_1fr_170px]">
            {row.basis === "percent" ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`paymentPercent${index}`}>Percent</Label>
                <Input
                  id={`paymentPercent${index}`}
                  name={`paymentPercent${index}`}
                  value={row.percent}
                  onChange={(event) => update(index, { percent: event.target.value })}
                  inputMode="decimal"
                  placeholder="30"
                />
              </div>
            ) : row.basis === "fixed" ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`paymentFixed${index}`}>Amount ($)</Label>
                <Input
                  id={`paymentFixed${index}`}
                  name={`paymentFixed${index}`}
                  value={row.fixedDollars}
                  onChange={(event) => update(index, { fixedDollars: event.target.value })}
                  inputMode="decimal"
                  placeholder="2500.00"
                />
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="text-sm leading-none font-medium">Amount</p>
                <p className="flex h-10 items-center text-sm text-muted-foreground">Balance of total</p>
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor={`paymentTrigger${index}`}>Due</Label>
              <select
                id={`paymentTrigger${index}`}
                name={`paymentTrigger${index}`}
                value={row.dueTrigger}
                onChange={(event) => update(index, { dueTrigger: event.target.value as DueTrigger })}
                className={selectClass}
              >
                {Object.entries(TRIGGER_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
              {row.dueTrigger === "fixed_date" && (
                <Input
                  id={`paymentDueDate${index}`}
                  name={`paymentDueDate${index}`}
                  type="date"
                  value={row.dueDate}
                  onChange={(event) => update(index, { dueDate: event.target.value })}
                  aria-label="Due date"
                />
              )}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`paymentNotes${index}`}>Notes</Label>
              <Input
                id={`paymentNotes${index}`}
                name={`paymentNotes${index}`}
                value={row.notes}
                onChange={(event) => update(index, { notes: event.target.value })}
                placeholder="Due at scheduling…"
              />
            </div>
          </div>
          {rows.length > 1 && (
            <div>
              <Button type="button" variant="ghost" size="sm" onClick={() => removeRow(index)}>
                Remove row
              </Button>
            </div>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={addRow} disabled={rows.length >= MAX_ROWS}>
          Add milestone
        </Button>
        <p className="text-sm text-muted-foreground" role="status">
          Percent rows total {percentTotal.toFixed(2)}%
          {hasRemainder
            ? " + balance"
            : hasFixed
              ? " — derived amounts must equal the final price"
              : percentTotal === 100
                ? " — totals 100%"
                : " — must total 100% or end with a balance row"}
        </p>
      </div>
      {depositWarning && (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm" role="status">
          Deposit is over 50% of the total. That is allowed — just double-check it before sending.
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="paymentTermsNote">Payment terms note</Label>
        <Input
          id="paymentTermsNote"
          name="paymentTermsNote"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Deposit due on signing; balance on completion."
        />
      </div>
    </div>
  );
}
