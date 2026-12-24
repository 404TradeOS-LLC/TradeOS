"use client";

import { useState } from "react";
import { verifyChallengeAction } from "@/app/actions/totp";

export function VerifyForm() {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="mt-6 space-y-4"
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
      <label className="block text-sm font-medium text-foreground">
        Code
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          autoFocus
          className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground"
          placeholder="123456 or XXXX-XXXX-XXXX-XXXX"
        />
      </label>
      {error ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy || code.trim().length < 6}
        className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        Verify
      </button>
    </form>
  );
}
