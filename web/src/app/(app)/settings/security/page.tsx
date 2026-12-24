import type { Metadata } from "next";
import Link from "next/link";
import { getTotpStatusAction } from "@/app/actions/totp";
import { TotpSecurity } from "@/components/security/totp-security";

export const metadata: Metadata = { title: "Security | TradeOS" };

export default async function SecuritySettingsPage() {
  const status = await getTotpStatusAction();
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div>
        <Link href="/settings" className="text-sm text-muted-foreground hover:text-foreground">
          ← Settings
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-foreground">Security</h1>
      </div>
      <TotpSecurity initialStatus={status} />
    </div>
  );
}
