import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, CreditCard, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { startPaymentsOnboardingAction } from "./actions";

export const metadata: Metadata = {
  title: "Payments | TradeOS",
  description: "Customer online payments setup for this TradeOS organization.",
};

interface PaymentAccount {
  onboardingStatus: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  sandboxEnabled: boolean;
}

function statusLabel(status: string): string {
  return status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/**
 * S103 payments settings: the real return destination for Stripe
 * Connect onboarding (return_url) and, with ?onboarding=refresh, the
 * landing page for expired/single-use onboarding links — the button
 * below mints a fresh authenticated account link. Sandbox only: while
 * the livemode fence is off this page says so plainly and offers no
 * live-money setup.
 */
export default async function PaymentsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ onboarding?: string; error?: string }>;
}) {
  const [token, query] = await Promise.all([getSessionToken(), searchParams]);
  const account = token
    ? await apiFetch<PaymentAccount>("/api/v1/portal-payments/account", { token }).catch(() => null)
    : null;
  const sandboxEnabled = account?.sandboxEnabled === true;
  const complete = account?.chargesEnabled === true && account?.payoutsEnabled === true;

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <div className="grid gap-2">
        <Link href="/settings" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Settings
        </Link>
        <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Customer payments
        </h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Let customers pay invoices online by card or bank account through Stripe. Your business is the
          merchant of record; TradeOS never holds the funds.
        </p>
      </div>

      {query.onboarding === "return" ? (
        <div className="rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm text-foreground">
          Welcome back from Stripe. Your setup status below updates automatically once Stripe confirms it —
          if anything is still outstanding, continue setup to finish.
        </div>
      ) : null}
      {query.onboarding === "refresh" ? (
        <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-foreground">
          That Stripe setup link expired or was already used. Continue setup below to get a fresh link.
        </div>
      ) : null}
      {query.error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          Stripe setup could not be opened. Verify you are an owner or admin, then try again.
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <CreditCard className="size-5 text-accent-foreground" aria-hidden="true" />
                Online payment account
              </CardTitle>
              <CardDescription>
                {sandboxEnabled
                  ? "Test-mode (sandbox) setup. No live customer money moves until live payments are explicitly enabled."
                  : "Online payments are not enabled in this environment yet. Setup opens when the payments sandbox is turned on."}
              </CardDescription>
            </div>
            <Badge variant={complete ? "default" : "outline"}>
              {account ? statusLabel(account.onboardingStatus) : "Unavailable"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="text-xs uppercase tracking-[0.14em] text-muted-foreground">Charges</div>
              <div className="mt-1 font-medium">{account?.chargesEnabled ? "Enabled" : "Not enabled"}</div>
            </div>
            <div>
              <div className="text-xs uppercase tracking-[0.14em] text-muted-foreground">Payouts</div>
              <div className="mt-1 font-medium">{account?.payoutsEnabled ? "Enabled" : "Not enabled"}</div>
            </div>
          </div>
          {sandboxEnabled ? (
            <form action={startPaymentsOnboardingAction}>
              <Button type="submit">{complete ? "Review Stripe setup" : "Continue Stripe setup"}</Button>
            </form>
          ) : null}
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Setup happens on Stripe&apos;s secure pages; TradeOS never sees bank credentials.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
