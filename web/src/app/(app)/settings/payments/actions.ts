"use server";

import { redirect } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

/**
 * S103 Connect onboarding (sandbox). Generates a fresh Stripe account
 * link through the authenticated owner/admin API — this is also the
 * refresh handler Stripe redirects to when an onboarding link expires
 * or is reused (account-link refresh_url contract).
 */
export async function startPaymentsOnboardingAction(): Promise<never> {
  const token = await getSessionToken();
  if (!token) redirect("/login");
  let url: string | null = null;
  try {
    const result = await apiFetch<{ url?: string }>("/api/v1/portal-payments/onboarding-link", {
      token,
      method: "POST",
    });
    url = result.url ?? null;
  } catch {
    redirect("/settings/payments?error=onboarding");
  }
  if (!url) redirect("/settings/payments?error=onboarding");
  redirect(url);
}
