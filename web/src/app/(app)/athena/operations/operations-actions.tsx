"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { clientFetch } from "@/lib/clientApi";

// S077 operator mutation buttons. Rendered only when the backend reports
// mutations enabled; every action is owner/admin-gated and audited server
// side. Terminal email has no resend button by design — mark-reviewed plus
// re-issuance guidance only.
export function OperatorActionButton({
  path,
  label,
  confirmLabel,
}: {
  path: string;
  label: string;
  confirmLabel?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "confirm" | "busy" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function run() {
    setState("busy");
    setMessage(null);
    try {
      await clientFetch(path, { method: "POST", body: JSON.stringify({}) });
      router.refresh();
      setState("idle");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Action failed");
    }
  }

  if (confirmLabel && state !== "confirm" && state !== "busy") {
    return (
      <span className="inline-flex flex-col items-start gap-1">
        <Button type="button" size="sm" variant="outline" onClick={() => setState("confirm")}>
          {label}
        </Button>
        {message ? <span className="text-xs text-destructive">{message}</span> : null}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button type="button" size="sm" variant="outline" disabled={state === "busy"} onClick={run}>
        {state === "busy" ? "Working…" : confirmLabel ?? label}
      </Button>
      {message ? <span className="text-xs text-destructive">{message}</span> : null}
    </span>
  );
}
