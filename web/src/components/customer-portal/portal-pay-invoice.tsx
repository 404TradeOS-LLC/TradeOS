"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface Eligibility {
  enabled: boolean;
  balanceDueRoundedDollars: number;
  balanceDueCents: number;
  processing: { attemptId: string; amountCents: number } | null;
}

function exactDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * S103 portal self-pay (sandbox). Renders nothing unless the backend
 * reports the invoice eligible (feature fence + contractor onboarding +
 * payable balance), so production/manual-payment UX is unchanged while
 * the livemode fence is off. Portal balance shows rounded whole dollars;
 * the confirmation line shows the exact charge amount to the cent
 * (design §6) before redirecting to hosted Stripe Checkout.
 */
export function PortalPayInvoice({ invoiceId }: { invoiceId: string }) {
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [partial, setPartial] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/customer-portal/invoices/${invoiceId}/pay/eligibility`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setEligibility(data as Eligibility | null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [invoiceId]);

  if (!eligibility?.enabled) return null;

  const trimmed = partial.trim();
  const parsedCents = trimmed === "" ? null : Math.round(Number(trimmed) * 100);
  // Nonblank non-numeric input is invalid (never silently full balance);
  // display and submission use this one validated amount. A sub-$1
  // amount is allowed only when it clears the whole balance, matching
  // the server rule.
  const inputValid = parsedCents === null || Number.isFinite(parsedCents);
  const amountCents = parsedCents !== null && Number.isFinite(parsedCents) ? parsedCents : eligibility.balanceDueCents;
  const amountValid =
    inputValid &&
    amountCents > 0 &&
    amountCents <= eligibility.balanceDueCents &&
    (amountCents >= 100 || amountCents === eligibility.balanceDueCents);

  async function pay() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/customer-portal/invoices/${invoiceId}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(trimmed === "" ? {} : { amountCents }),
      });
      const data = (await res.json().catch(() => null)) as { checkoutUrl?: string; error?: string } | null;
      if (!res.ok || !data?.checkoutUrl) {
        setError(data?.error ?? "Online payment could not be started. Please try again.");
        setBusy(false);
        return;
      }
      window.location.href = data.checkoutUrl;
    } catch {
      setError("Online payment could not be started. Please try again.");
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pay online</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 text-sm">
        <p>
          Balance due: <span className="font-medium">${eligibility.balanceDueRoundedDollars.toLocaleString()}</span>{" "}
          <span className="text-muted-foreground">(exact balance {exactDollars(eligibility.balanceDueCents)})</span>
        </p>
        {eligibility.processing ? (
          <p className="text-muted-foreground">
            A bank payment of {exactDollars(eligibility.processing.amountCents)} is processing. Bank payments can
            take a few business days to settle; your balance updates once it confirms.
          </p>
        ) : (
          <>
            <label className="grid gap-1">
              <span className="text-muted-foreground">Pay a different amount (optional; $1.00 minimum unless paying the full balance)</span>
              <input
                inputMode="decimal"
                placeholder={exactDollars(eligibility.balanceDueCents)}
                value={partial}
                onChange={(event) => setPartial(event.target.value)}
                className="w-44 rounded-md border border-border bg-background px-3 py-2"
              />
            </label>
            <p>
              You will be charged exactly <span className="font-medium">{exactDollars(amountCents)}</span> by card or
              bank account (ACH) on our payment provider&apos;s secure page.
            </p>
            {error ? <p role="alert" className="text-destructive">{error}</p> : null}
            <div>
              <Button onClick={pay} disabled={busy || !amountValid}>
                {busy ? "Starting secure checkout…" : `Pay ${exactDollars(amountCents)}`}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
