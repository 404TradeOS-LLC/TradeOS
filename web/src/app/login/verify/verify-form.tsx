"use client";

import { useState } from "react";
import { verifyChallengeAction } from "@/app/actions/totp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function VerifyForm() {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        const result = await verifyChallengeAction(code.trim());
        if (result?.error) {
          setError(result.error);
          setBusy(false);
        }
      }}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="code">Code</Label>
        <Input
          id="code"
          name="code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          autoFocus
          placeholder="123456 or XXXX-XXXX-XXXX-XXXX"
          className="h-11"
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy || code.trim().length < 6} className="h-11">
        {busy ? "Verifying…" : "Verify"}
      </Button>
    </form>
  );
}
