"use client";

/**
 * One-screen talk-through review (Dec 26, 2026): scope in -> estimate
 * out. Everything Athena defaulted or suggested is shown here with its
 * provenance for one-tap confirm/edit — no serial questions. Dark
 * behind ATHENA_TALKTHROUGH_ESTIMATE_ENABLED (server-gated by caller);
 * confirming hands off to the existing builder, nothing is sent here.
 */
export interface TalkthroughReviewLine {
  description: string;
  hours: number;
  hoursProvenance: "contractor" | "history" | "org-default" | "suggested";
  amount: number;
}

export function AthenaTalkthroughReview(props: {
  customerName: string | null;
  address: string | null;
  lines: TalkthroughReviewLine[];
  exclusions: string[];
  grossTotal: number;
  discountAmount: number;
  total: number;
  warnings: string[];
  onConfirm: () => void;
  onEditLine: (index: number) => void;
  /** Inside the Athena workspace panel instead of a standalone page. */
  embedded?: boolean;
  confirmDisabled?: boolean;
  /** Blockers open: parsed scope only — $0.00 is a price claim. */
  hideMoney?: boolean;
}) {
  const money = (n: number) => `$${n.toFixed(2)}`;
  const Wrapper = props.embedded ? "section" : "main";
  return (
    <Wrapper className={props.embedded ? "w-full" : "mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-8"}>
      {props.embedded ? null : (
        <p className="text-xs text-muted-foreground">TradeOS / Athena / Talk-through estimate</p>
      )}
      {props.embedded ? (
        <h3 className="font-heading text-lg font-semibold tracking-tight">Review your estimate</h3>
      ) : (
        <h1 className="mt-3 font-heading text-3xl font-semibold tracking-tight">Review your estimate</h1>
      )}
      <p className="mt-2 text-sm text-muted-foreground">
        {props.customerName ?? "Customer"} · {props.address ?? "Address"} — check it, tap confirm. Nothing is sent to the customer here.
      </p>
      {props.warnings.map((w) => (
        <p key={w} role="note" className="mt-3 rounded-xl border border-border/70 bg-card p-3 text-sm">{w}</p>
      ))}
      <section aria-label="Estimate lines" className="mt-6 rounded-2xl border border-border/70 bg-card p-4 sm:p-6">
        <ul className="grid gap-2">
          {props.lines.map((line, i) => (
            <li key={`${line.description}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/50 pb-2 text-sm">
              <span>
                {line.description} ({line.hours} hours)
                {line.hoursProvenance === "suggested" ? (
                  <span className="ml-2 text-xs text-muted-foreground">suggested — unverified — reference data, confirm before quoting</span>
                ) : null}
              </span>
              <span className="flex items-center gap-3">
                {props.hideMoney ? null : <span>{money(line.amount)}</span>}
                <button type="button" className="text-xs underline" aria-label={`Edit ${line.description}`} onClick={() => props.onEditLine(i)}>Edit</button>
              </span>
            </li>
          ))}
        </ul>
        {props.exclusions.length ? (
          <p className="mt-3 text-sm text-muted-foreground">Not included: {props.exclusions.join(", ")}.</p>
        ) : null}
        {props.hideMoney ? null : (
        <dl className="mt-4 grid gap-1 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(props.grossTotal)}</dd></div>
          {props.discountAmount > 0 ? (
            <div className="flex justify-between"><dt>Discount</dt><dd>-{money(props.discountAmount)}</dd></div>
          ) : null}
          <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{money(props.total)}</dd></div>
        </dl>
        )}
        <button type="button" onClick={props.onConfirm} disabled={props.confirmDisabled} className="mt-5 min-h-11 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60">
          Confirm estimate
        </button>
      </section>
    </Wrapper>
  );
}
