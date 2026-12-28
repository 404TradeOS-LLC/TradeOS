"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createInvoiceAction, type CreateInvoiceResult } from "@/app/actions/invoices";
import { changeOrderPreviewCharge } from "../../../../../../../../app/domain/changeOrderBilling";
import { submitInvoiceDraft, type InvoiceAttempt } from "./submit-invoice-draft";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { Textarea } from "@/components/ui/textarea";
import type { ChangeOrder, Estimate, Proposal } from "@/lib/api";

interface ManualLine {
  description: string;
  quantity: string;
  unitPrice: string;
}

const EMPTY_LINE: ManualLine = { description: "", quantity: "1", unitPrice: "" };

export function NewInvoiceForm({ projectId, projectName, customerName, estimates, proposals, changeOrders = [], createRequestKey }: { projectId: string; projectName: string; customerName: string; estimates: Estimate[]; proposals: Proposal[]; changeOrders?: ChangeOrder[]; createRequestKey: string }) {
  const router = useRouter();
  const attempt = useRef<InvoiceAttempt | null>(null);
  const errorContext = useRef<HTMLDivElement>(null);
  const [state, formAction, isPending] = useActionState<CreateInvoiceResult | undefined, FormData>(async (previous, data) => {
    if (previous && "invoiceId" in previous) return previous;
    const result = await submitInvoiceDraft(attempt, data, createInvoiceAction);
    if ("invoiceId" in result) router.replace(`/projects/${projectId}/invoices/${encodeURIComponent(result.invoiceId)}`);
    return result;
  }, undefined);
  const unconfirmed = state && "error" in state && state.unconfirmed;
  const confirmed = state && "invoiceId" in state;
  const [percentComplete, setPercentComplete] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [billingCapOverrideReason, setBillingCapOverrideReason] = useState("");
  // The override field appears only after the cumulative billing cap
  // refuses a save (audit finding 10) — no standing clutter, and billing
  // past the agreed price always takes a deliberate written reason.
  const billingCapExceeded = state && "error" in state && state.billingCapExceeded;
  const [type, setType] = useState<"full" | "progress">("full");
  const [estimateId, setEstimateId] = useState("");
  const [proposalId, setProposalId] = useState("");
  const [lines, setLines] = useState<ManualLine[]>([{ ...EMPTY_LINE }]);
  const eligibleEstimates = estimates.filter((estimate) => estimate.status !== "draft");
  const acceptedProposals = proposals.filter(
    (proposal) => proposal.status === "accepted" && proposal.finalPrice !== null && proposal.estimateId === estimateId
  );
  // Beta fix-list item #2: approved change orders are added to an
  // estimate-derived invoice as lines by the backend. Show them here so the
  // contractor sees the extra billing before saving — never a surprise on
  // the saved draft. Manual (estimate-less) invoices do not add them; the
  // caller owns those lines in full.
  const approvedChangeOrders = changeOrders.filter((changeOrder) => changeOrder.status === "approved");
  // Option A ledger: an approved change order may already be billed in full
  // (or in part) on an earlier invoice. The preview shows the *remaining*
  // amount per change order — the backend caps the new charge at it — and
  // marks fully-billed change orders as excluded, so the preview matches
  // what the next invoice will actually bill. `remainingAmount` comes from
  // the project detail (billed on non-voided invoices only); payloads
  // without it fall back to the full approved amount.
  const remainingAmount = (changeOrder: ChangeOrder): number =>
    changeOrder.remainingAmount ?? Number(changeOrder.amount);
  const billableChangeOrders = approvedChangeOrders.filter((changeOrder) => remainingAmount(changeOrder) > 0);
  const fullyBilledChangeOrders = approvedChangeOrders.filter((changeOrder) => remainingAmount(changeOrder) <= 0);
  // A progress invoice bills only percentComplete of each change order's
  // APPROVED amount, capped at the remaining amount — the same rule the
  // backend bills by (`changeOrderPreviewCharge`, app/domain/
  // changeOrderBilling.ts, shared with the service so the preview can never
  // drift from the saved line). Scaling the remainder instead would
  // understate the charge: a $100 change order with $50 already billed
  // shows $50 on a 50% progress invoice, not $25.
  const changeOrderScale = type === "progress" ? (Number(percentComplete) || 0) / 100 : 1;
  const changeOrderDisplayAmount = (changeOrder: ChangeOrder): string =>
    changeOrderPreviewCharge(Number(changeOrder.amount), remainingAmount(changeOrder), changeOrderScale).toFixed(2);
  // The estimate is optional: with no estimate selected, the invoice is built
  // from the manual line items below instead of an estimate's priced scope.
  const manualMode = estimateId === "";
  // DES-7 (b): the design's "NOT SAVED" badge shows whenever the form holds
  // unsaved changes. Dirty means any field differs from its initial value:
  // a chosen estimate/proposal, a type/progress/due-date entry, or any manual
  // line edit. It clears on save (confirmed) and never shows while the save
  // is pending or awaiting an unconfirmed-save retry.
  const isDirty =
    type !== "full" ||
    percentComplete !== "" ||
    dueDate !== "" ||
    notes !== "" ||
    estimateId !== "" ||
    proposalId !== "" ||
    lines.length !== 1 ||
    lines[0]?.description !== "" ||
    lines[0]?.quantity !== "1" ||
    lines[0]?.unitPrice !== "";
  const showNotSavedBadge = isDirty && !confirmed && !unconfirmed && !isPending;

  useEffect(() => {
    if (!isPending && state && "error" in state) errorContext.current?.focus();
  }, [state, isPending]);

  function updateLine(index: number, patch: Partial<ManualLine>) {
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  return (
    <Card className="w-full max-w-[680px] [--card-spacing:--spacing(5)]">
      <CardHeader>
        <p className="text-xs font-medium uppercase text-accent-foreground">{isPending ? "Saving draft" : unconfirmed ? "Save not confirmed" : confirmed ? "Draft · not sent" : "Not saved"}</p>
        {showNotSavedBadge ? (
          <p>
            <span
              data-testid="not-saved-badge"
              className="inline-flex items-center rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400"
            >
              NOT SAVED
            </span>
          </p>
        ) : null}
        <CardTitle>{projectName}</CardTitle>
        <p className="text-xs text-muted-foreground">{unconfirmed ? "Retry with these details. If you leave or reload, check the project’s invoices before creating another." : "Choose how to price this invoice."}</p>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="flex flex-col gap-4">
          <section className="space-y-2 rounded-lg border p-3.5" aria-label="Project and customer">
            <h2 className="font-semibold">Project and customer</h2>
            <p className="text-xs text-muted-foreground">{projectName} · {customerName}</p>
          </section>
          {unconfirmed && !isPending && <section className="space-y-2 rounded-lg border p-3.5" aria-label="Last submitted details">
            <h2 className="font-semibold">Last submitted details</h2>
            <p className="text-xs text-muted-foreground">{type === "progress" ? `Progress invoice · ${percentComplete}%` : "Full invoice"}{estimateId ? ` · ESTIMATE #${estimates.find(estimate => estimate.id === estimateId)?.version ?? ""}` : " · Manual line items"}</p>
            {proposalId && <p className="text-xs text-muted-foreground">Accepted proposal pricing</p>}
            {manualMode && <ul className="space-y-1 text-xs text-muted-foreground">{lines.map((line, index) => <li key={index}>Line {index + 1} · {line.description} · {line.quantity} × ${line.unitPrice}</li>)}</ul>}
            {dueDate && <p className="text-xs text-muted-foreground">Due date · {dueDate}</p>}
          </section>}
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="createRequestKey" value={createRequestKey} />
          {/* Disabled fields are omitted from FormData; unconfirmed retries must
              resend the retained attempt.data, not incoming form values. */}
          <fieldset disabled={isPending || Boolean(unconfirmed || confirmed)} className={`${unconfirmed && !isPending ? "hidden" : "flex"} min-w-0 flex-col gap-4 rounded-lg border p-3.5 [&_input:not([type=radio])]:h-11 [&_select]:h-11`}>
            <legend className="sr-only">Invoice details</legend>
            <h2 className="font-semibold">Invoice details</h2>
            <SelectField
              label="Estimate"
              name="estimateId"
              value={estimateId}
              onChange={(event) => {
                setEstimateId(event.target.value);
                setProposalId("");
              }}
            >
              <option value="">No estimate — manual invoice</option>
              {eligibleEstimates.map((estimate) => (
                <option key={estimate.id} value={estimate.id}>
                  #{estimate.version} · {estimate.status} · ${Number(estimate.totalPrice).toFixed(2)}
                </option>
              ))}
            </SelectField>
            {acceptedProposals.length > 0 ? (
              <SelectField label="Accepted proposal price" name="proposalId" value={proposalId} onChange={(event) => setProposalId(event.target.value)}>
                <option value="">Use estimate price</option>
                {acceptedProposals.map((proposal) => (
                  <option key={proposal.id} value={proposal.id}>
                    Accepted proposal · ${Number(proposal.finalPrice).toFixed(2)}
                  </option>
                ))}
              </SelectField>
            ) : null}
            {!manualMode && approvedChangeOrders.length > 0 ? (
              <section className="space-y-1 rounded-lg border p-3.5" aria-label="Approved change orders">
                <h2 className="font-semibold">Approved change orders</h2>
                <p className="text-xs text-muted-foreground">Added to this invoice as lines.</p>
                <ul className="space-y-1 text-sm">
                  {billableChangeOrders.map((changeOrder) => (
                    <li key={changeOrder.id}>
                      Change order #{changeOrder.coNumber} · ${changeOrderDisplayAmount(changeOrder)}
                    </li>
                  ))}
                  {fullyBilledChangeOrders.map((changeOrder) => (
                    <li key={changeOrder.id}>
                      Change order #{changeOrder.coNumber} · Already billed — not added
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {manualMode && (
              <div className="flex flex-col gap-3">
                <input type="hidden" name="lineCount" value={lines.length} />
                <p className="text-sm text-muted-foreground">Enter the work to bill. Each line is quantity × unit price.</p>
                {lines.map((line, index) => (
                  <div key={index} className="flex flex-col gap-2 rounded-lg border border-input p-3">
                    <div className="flex flex-col gap-2">
                      <Label htmlFor={`lineDescription${index}`}>{index > 0 ? `Line ${index + 1} · Description` : "Description"}</Label>
                      <Input
                        id={`lineDescription${index}`}
                        name={`lineDescription${index}`}
                        value={line.description}
                        onChange={(event) => updateLine(index, { description: event.target.value })}
                        placeholder="e.g. Deep clean bathtub"
                      />
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <div className="flex flex-1 flex-col gap-2">
                        <Label htmlFor={`lineQuantity${index}`}>{index > 0 ? `Line ${index + 1} · Quantity` : "Quantity"}</Label>
                        <Input
                          id={`lineQuantity${index}`}
                          name={`lineQuantity${index}`}
                          type="number"
                          min="0"
                          step="any"
                          value={line.quantity}
                          onChange={(event) => updateLine(index, { quantity: event.target.value })}
                        />
                      </div>
                      <div className="flex flex-1 flex-col gap-2">
                        <Label htmlFor={`lineUnitPrice${index}`}>{index > 0 ? `Line ${index + 1} · Unit price ($)` : "Unit price ($)"}</Label>
                        <Input
                          id={`lineUnitPrice${index}`}
                          name={`lineUnitPrice${index}`}
                          type="number"
                          min="0"
                          step="any"
                          value={line.unitPrice}
                          onChange={(event) => updateLine(index, { unitPrice: event.target.value })}
                        />
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-11 w-full sm:w-auto"
                        disabled={lines.length === 1}
                        onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                      >
                        Remove line {index + 1}
                      </Button>
                    </div>
                  </div>
                ))}
                <div>
                  <Button type="button" variant="outline" className="h-11 w-full sm:w-auto" onClick={() => setLines((current) => [...current, { ...EMPTY_LINE }])}>
                    Add line item
                  </Button>
                </div>
              </div>
            )}
            <div role="group" aria-label="Invoice type" className="flex min-h-11 items-center gap-4 rounded-lg border px-2.5 text-sm">
              <label className="flex min-h-11 items-center gap-2">
                <input type="radio" name="type" value="full" checked={type === "full"} onChange={() => setType("full")} /> Full
              </label>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="type"
                  value="progress"
                  checked={type === "progress"}
                  onChange={() => setType("progress")}
                />{" "}
                Progress
              </label>
            </div>
            {type === "progress" && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="percentComplete">Percent complete</Label>
                <Input id="percentComplete" name="percentComplete" type="number" min="0" max="100" step="any" value={percentComplete} onChange={(event) => setPercentComplete(event.target.value)} />
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="dueDate">Due date</Label>
              <Input id="dueDate" name="dueDate" type="text" inputMode="text" value={dueDate} onChange={(event) => setDueDate(event.target.value)} autoComplete="off" placeholder="MM/DD/YYYY or YYYY-MM-DD" aria-describedby="dueDate-hint" />
              <p id="dueDate-hint" className="text-xs text-muted-foreground">Optional. Type MM/DD/YYYY or YYYY-MM-DD.</p>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="notes">Notes for the customer</Label>
              <Textarea id="notes" name="notes" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} placeholder="e.g. Labor only — owner supplies paint, primer, and caulk." aria-describedby="notes-hint" />
              <p id="notes-hint" className="text-xs text-muted-foreground">Optional. Printed on the invoice PDF.</p>
            </div>
            {billingCapExceeded && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="billingCapOverrideReason">Billing-cap override reason</Label>
                <Textarea id="billingCapOverrideReason" name="billingCapOverrideReason" value={billingCapOverrideReason} onChange={(event) => setBillingCapOverrideReason(event.target.value)} maxLength={500} placeholder="Why is billing past the estimate/contract + approved change orders authorized?" aria-describedby="billing-cap-override-hint" />
                <p id="billing-cap-override-hint" className="text-xs text-muted-foreground">Recorded on the invoice with your name and the exact overage. Leave blank and fix the invoice instead if this billing is a mistake.</p>
              </div>
            )}
          </fieldset>
          {state && "error" in state && (
            <div
              ref={errorContext}
              tabIndex={-1}
              role="alert"
              aria-labelledby="invoice-error-summary-heading"
              data-testid="invoice-error-summary"
              // F9 §11.4: a real error summary — heading + message — that
              // focus moves to on a rejected submission. The ring uses
              // `focus:`, not `focus-visible:`: focus arrives here
              // programmatically (see the effect above) after a pointer
              // submit, and `:focus-visible` does not match script focus
              // after pointer activation, so the old ring never showed.
              className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
            >
              <h2 id="invoice-error-summary-heading" className="font-semibold">
                {unconfirmed ? "Invoice save not confirmed" : "Check the invoice details"}
              </h2>
              <p>{state.error}</p>
              {unconfirmed && <p>Retry the same draft here, or check this project’s invoices before starting another draft.</p>}
            </div>
          )}
          {/* DES-7 (b) round-2: the NOT SAVED badge appears outside a live
              region, so announce the unsaved state from this persistently
              mounted status region instead — it exists (empty) before the
              message changes, and the saving/saved messages are preserved. */}
          <p role="status" className="sr-only">{isPending ? "Saving invoice draft" : confirmed ? "Invoice draft saved" : showNotSavedBadge ? "Not saved — unsaved changes" : ""}</p>
          <Button type="submit" className="h-11 w-full sm:max-w-[300px]" disabled={isPending || Boolean(confirmed)}>
            {isPending ? "Saving…" : confirmed ? "Draft saved" : unconfirmed ? "Retry same draft" : "Save invoice draft"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
