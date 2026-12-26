import type { Metadata } from "next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Verify it's you | TradeOS" };

// Same centered Card shell as signup / invite / finish-setup. This page
// previously rendered a bare max-w-md column with no Card, breaking the
// auth-screen pattern.
export default function LoginVerifyPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1>Verify it&apos;s you</h1>
          </CardTitle>
          <CardDescription>
            Enter the 6-digit code from your authenticator app, or one of your recovery codes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <VerifyForm />
        </CardContent>
      </Card>
    </main>
  );
}
