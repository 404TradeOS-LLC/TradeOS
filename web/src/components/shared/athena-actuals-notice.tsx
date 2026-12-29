"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { clientFetch } from "@/lib/clientApi";
import {
  ACTUALS_LEARNING_PATH,
  actualsNoticeVisible,
  parseActualsStatus,
  type ActualsStatus,
} from "@/lib/athena-actuals-learning";

/**
 * Existing-org notice (Q4): renders on first load after the
 * environment flag is enabled, until the current notice version is
 * acknowledged. Learning is default ON (including existing beta
 * orgs), so both actions carry equal visual weight — same variant,
 * same size, one tap each — and acknowledgement records version +
 * actor + choice server-side. Dark, acknowledged, or non-manager
 * (403) renders nothing.
 */
export function AthenaActualsNotice() {
  const [status, setStatus] = useState<ActualsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void clientFetch<unknown>(ACTUALS_LEARNING_PATH, { signal: controller.signal })
      .then((payload) => {
        if (!controller.signal.aborted) setStatus(parseActualsStatus(payload));
      })
      .catch(() => {
        // Advisory surface: a failed status read (including the
        // non-manager 403) must never block the app shell. The notice
        // is owed again on the next load until acknowledged.
      });
    return () => controller.abort();
  }, []);

  if (!actualsNoticeVisible(status) || !status) return null;
  const copy = status.notice.existingOrg;

  async function acknowledge(choice: "keep_on" | "turn_off") {
    if (busy) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const next = parseActualsStatus(
        await clientFetch<unknown>(`${ACTUALS_LEARNING_PATH}/acknowledge`, {
          method: "POST",
          body: JSON.stringify({ choice }),
        }),
      );
      if (!next) throw new Error("Unsupported Athena learning response.");
      setStatus(next);
    } catch {
      setErrorMessage("Your choice could not be recorded. Try again — learning settings are unchanged.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Athena learning notice"
      className="mb-5 rounded-2xl border border-primary/40 bg-primary/5 p-4 sm:p-5"
    >
      <h2 className="font-heading text-base font-semibold text-foreground">{copy.heading}</h2>
      {copy.body.map((paragraph) => (
        <p key={paragraph} className="mt-2 max-w-3xl text-sm text-muted-foreground">
          {paragraph}
        </p>
      ))}
      {errorMessage ? (
        <p className="mt-3 text-sm text-destructive" role="alert">{errorMessage}</p>
      ) : null}
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full sm:w-auto"
          disabled={busy}
          onClick={() => void acknowledge("keep_on")}
        >
          {copy.keepOnAction}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full sm:w-auto"
          disabled={busy}
          onClick={() => void acknowledge("turn_off")}
        >
          {copy.turnOffAction}
        </Button>
      </div>
    </section>
  );
}
