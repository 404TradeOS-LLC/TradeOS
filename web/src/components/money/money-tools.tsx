"use client";

import { useActionState, useRef, useState } from "react";
import {
  commitMoneyCsvAction,
  parseReceiptOcrAction,
  previewMoneyCsvAction,
  type MoneyCsvActionState,
  type MoneyCsvCommitActionState,
  type ReceiptOcrActionState,
} from "@/app/actions/money";
import { formatCents, moneyCsvSkipLabel } from "@/lib/money-model";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/**
 * Money intake tools (dark, server-gated by the page): bank CSV import
 * preview + commit (the no-provider bank-sync alternative) and receipt
 * OCR text draft. Preview/draft write nothing. Commit renders only
 * when the page passes commitEnabled (MONEY_CSV_COMMIT_ENABLED outside
 * production; backend re-checks) and records reviewed expense rows on
 * one chosen job; income rows are skipped, never payments.
 */
export interface MoneyCsvJobOption { id: string; label: string; }

export function MoneyCsvImportTool({ commitEnabled = false, jobs = [] }: {
  commitEnabled?: boolean; jobs?: MoneyCsvJobOption[];
}) {
  const [state, action, pending] = useActionState<MoneyCsvActionState, FormData>(
    previewMoneyCsvAction, {},
  );
  const [csvText, setCsvText] = useState("");
  const [visibleRows, setVisibleRows] = useState(100);
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = state.preview;
  const [commitState, commitAction, commitPending] =
    useActionState<MoneyCsvCommitActionState, FormData>(commitMoneyCsvAction, {});
  const [jobId, setJobId] = useState("");
  const commitResult = commitState.result;

  return (
    <section aria-labelledby="csv-import-heading" className="border border-border/70 bg-card px-4 py-4">
      <h2 id="csv-import-heading" className="font-semibold text-foreground">Bank CSV import{commitEnabled ? "" : " preview"}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Export a CSV from your bank and preview it here — no bank login, no
        provider. Review the rows{commitEnabled
          ? ", then commit the expense rows to a job below. Income rows are skipped."
          : ", then record expenses and payments through the existing flows."}
      </p>
      <form action={action} className="mt-3 flex flex-col gap-3">
        <label className="text-sm font-medium text-foreground" htmlFor="money-csv-file">
          Choose a .csv file
        </label>
        <input
          id="money-csv-file"
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          className="text-sm text-muted-foreground"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (file) setCsvText(await file.text());
          }}
        />
        <label className="text-sm font-medium text-foreground" htmlFor="money-csv-text">
          Or paste CSV text
        </label>
        <Textarea
          id="money-csv-text"
          name="csvText"
          value={csvText}
          onChange={(event) => setCsvText(event.target.value)}
          rows={6}
          placeholder={"Date,Description,Amount\n2026-12-01,ABC Supply,-123.45"}
        />
        <div>
          <Button type="submit" disabled={pending || !csvText.trim()}>
            {pending ? "Previewing…" : "Preview import"}
          </Button>
        </div>
      </form>
      {state.error ? (
        <p role="alert" className="mt-3 border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          {state.error}
        </p>
      ) : null}
      {preview ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            {preview.rowCount} rows · {preview.expenseCount} expenses (
            {formatCents(preview.expenseTotalCents)} out) · {preview.incomeCount} income (
            {formatCents(preview.incomeTotalCents)} in)
            {preview.duplicateCount > 0 ? ` · ${preview.duplicateCount} possible duplicates` : ""}
            {preview.warningCount > 0 ? ` · ${preview.warningCount} rows need review` : ""}
            {preview.truncated ? " · truncated to the first 2,000 rows" : ""}
            {" "}· preview only, nothing saved.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b border-border/70 text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Description</th>
                  <th className="py-2 pr-3 font-medium">Category</th>
                  <th className="py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.slice(0, visibleRows).map((row) => (
                  <tr key={row.line} className="border-b border-border/40 last:border-b-0">
                    <td className="py-2 pr-3 whitespace-nowrap">{row.date ?? "—"}</td>
                    <td className="py-2 pr-3">
                      {row.description || "—"}
                      {row.warnings.length > 0 ? (
                        <span className="block text-xs text-warning">{row.warnings.join(" ")}</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3">{row.category ?? "—"}</td>
                    <td className="py-2 text-right font-mono whitespace-nowrap">
                      {row.amountCents === null ? "—" : formatCents(row.amountCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.rows.length > visibleRows ? (
            <div className="flex items-center gap-3">
              <p className="text-sm text-muted-foreground">
                Showing {visibleRows} of {preview.rows.length} rows.
              </p>
              <Button type="button" variant="outline"
                onClick={() => setVisibleRows((count) => count + 200)}>
                Show more rows
              </Button>
            </div>
          ) : null}
          {commitEnabled ? (
            <form action={commitAction} className="flex flex-col gap-3 border-t border-border/70 pt-3">
              <input type="hidden" name="csvText" value={csvText} />
              <label className="text-sm font-medium text-foreground" htmlFor="money-csv-job">
                Commit expense rows to job
              </label>
              <select id="money-csv-job" name="jobId" value={jobId}
                onChange={(event) => setJobId(event.target.value)}
                className="min-h-11 border border-border/70 bg-card px-3 text-sm text-foreground">
                <option value="">Choose a job…</option>
                {jobs.map((job) => <option key={job.id} value={job.id}>{job.label}</option>)}
              </select>
              <p className="text-sm text-muted-foreground">
                Records {preview.expenseCount} expense rows as job expenses.
                Duplicates, income, and rows missing date/description/amount are
                skipped with a reason. Re-committing the same file to the same
                job will not duplicate rows.
              </p>
              <div>
                <Button type="submit" disabled={commitPending || !jobId || preview.expenseCount === 0}>
                  {commitPending ? "Committing…" : "Commit expenses to job"}
                </Button>
              </div>
            </form>
          ) : null}
          {commitState.error ? (
            <p role="alert" className="border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
              {commitState.error}
            </p>
          ) : null}
          {commitResult ? (
            <div role="status" className="flex flex-col gap-2 text-sm">
              <p className="font-medium text-foreground">
                Committed {commitResult.recordedCount} expenses (
                {formatCents(commitResult.recordedTotalCents)})
                {commitResult.skippedCount > 0 ? ` · skipped ${commitResult.skippedCount}` : ""}
                {commitResult.truncated ? " · file was truncated" : ""}.
              </p>
              {commitResult.skipped.length > 0 ? (
                <ul className="list-disc pl-5 text-muted-foreground">
                  {commitResult.skipped.slice(0, 50).map((row) => (
                    <li key={row.line}>Line {row.line}: {moneyCsvSkipLabel(row.reason)}
                      {row.detail ? ` — ${row.detail}` : ""}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export function ReceiptOcrTool() {
  const [state, action, pending] = useActionState<ReceiptOcrActionState, FormData>(
    parseReceiptOcrAction, {},
  );
  const draft = state.draft;
  const [ocrText, setOcrText] = useState("");
  return (
    <section aria-labelledby="receipt-ocr-heading" className="border border-border/70 bg-card px-4 py-4">
      <h2 id="receipt-ocr-heading" className="font-semibold text-foreground">Receipt text draft</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Paste receipt text (from your phone&apos;s scan or copy) to draft the
        vendor, date, and total. Nothing is saved — check every field, then
        record the expense on its job.
      </p>
      <form action={action} className="mt-3 flex flex-col gap-3">
        <label className="text-sm font-medium text-foreground" htmlFor="receipt-ocr-text">
          Receipt text
        </label>
        <Textarea id="receipt-ocr-text" name="ocrText" rows={6}
          value={ocrText} onChange={(event) => setOcrText(event.target.value)}
          placeholder={"Jones and Sons\n12/02/2026\nSubtotal 40.00\nTax 2.80\nTOTAL $42.80"} />
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? "Reading…" : "Draft from receipt text"}
          </Button>
        </div>
      </form>
      {state.error ? (
        <p role="alert" className="mt-3 border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          {state.error}
        </p>
      ) : null}
      {draft ? (
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-muted-foreground">Vendor</dt><dd className="font-medium">{draft.vendor ?? "—"}</dd></div>
          <div><dt className="text-muted-foreground">Date</dt><dd className="font-medium">{draft.incurredOn ?? "—"}</dd></div>
          <div><dt className="text-muted-foreground">Total</dt>
            <dd className="font-mono font-medium">{draft.totalCents === null ? "—" : formatCents(draft.totalCents)}</dd></div>
          <div><dt className="text-muted-foreground">Subtotal</dt>
            <dd className="font-mono">{draft.subtotalCents === null ? "—" : formatCents(draft.subtotalCents)}</dd></div>
          <div><dt className="text-muted-foreground">Tax</dt>
            <dd className="font-mono">{draft.taxCents === null ? "—" : formatCents(draft.taxCents)}</dd></div>
          <div><dt className="text-muted-foreground">Paid by</dt>
            <dd>{draft.paymentMethod ?? "—"}{draft.cardLast4 ? ` ····${draft.cardLast4}` : ""}</dd></div>
        </dl>
      ) : null}
      {draft && draft.warnings.length > 0 ? (
        <ul className="mt-3 list-disc pl-5 text-sm text-warning">
          {draft.warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      ) : null}
    </section>
  );
}
