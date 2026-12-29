"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ClientApiError, clientFetch } from "@/lib/clientApi";
import {
  ACTUALS_LEARNING_PATH,
  actualsProgressText,
  parseActualsStatus,
  type ActualsStatus,
} from "@/lib/athena-actuals-learning";

async function fetchStatus(init: RequestInit = {}): Promise<ActualsStatus> {
  const status = parseActualsStatus(await clientFetch<unknown>(ACTUALS_LEARNING_PATH, init));
  if (!status) throw new Error("Unsupported Athena learning response.");
  return status;
}

/**
 * Settings → Athena learning (Q4). Renders while the environment flag
 * is dark too: status, opt-out, and forget stay reachable so an org
 * can always see and delete what exists (pre-flip check). Copy comes
 * from the server notice payload — one versioned source of truth.
 * Owner/admin only server-side; a 403 hides the panel.
 */
export function AthenaActualsLearningPanel() {
  const [status, setStatus] = useState<ActualsStatus | null>(null);
  const [hidden, setHidden] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingForget, setConfirmingForget] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetchStatus({ signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setStatus(result);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof ClientApiError && error.status === 403) setHidden(true);
        else setErrorMessage("Athena learning status could not be loaded.");
      });
    return () => controller.abort();
  }, [loadAttempt]);

  async function run(action: () => Promise<ActualsStatus>, success: string) {
    if (busy) return;
    setBusy(true);
    setErrorMessage("");
    setNotice("");
    try {
      setStatus(await action());
      setNotice(success);
    } catch {
      setErrorMessage("That change could not be saved. Reload its current state before retrying.");
      setStatus(null);
    } finally {
      setBusy(false);
      setConfirmingForget(false);
    }
  }

  if (hidden) return null;

  const copy = status?.notice.settings;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy?.heading ?? "Athena learning"}</CardTitle>
        <CardDescription>
          {status
            ? actualsProgressText(status)
            : errorMessage
              ? "Status unavailable."
              : "Loading Athena learning status…"}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {errorMessage ? (
          <p className="text-sm text-destructive" role="alert">{errorMessage}</p>
        ) : null}
        {notice ? (
          <p className="text-sm text-muted-foreground" role="status">{notice}</p>
        ) : null}
        {status && copy ? (
          <>
            {copy.body.map((paragraph) => (
              <p key={paragraph} className="text-sm text-muted-foreground">{paragraph}</p>
            ))}
            <p className="text-sm text-muted-foreground" role="status">
              {status.confirmedJobs} confirmed completed {status.confirmedJobs === 1 ? "job" : "jobs"}
              {status.excludedJobCount > 0
                ? ` · ${status.excludedJobCount} excluded from learning`
                : ""}
              {status.acknowledgement
                ? ` · Notice acknowledged (${status.acknowledgement.choice === "keep_on" ? "kept on" : "turned off"})`
                : ""}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                role="switch"
                aria-checked={status.orgEnabled}
                variant={status.orgEnabled ? "default" : "outline"}
                className="min-h-11"
                disabled={busy}
                onClick={() =>
                  void run(
                    () =>
                      fetchStatus({
                        method: "PATCH",
                        body: JSON.stringify({ enabled: !status.orgEnabled }),
                      }),
                    status.orgEnabled
                      ? "Learning is off. New capture has stopped; learned history is kept until you forget it."
                      : "Learning is on for your organization.",
                  )
                }
              >
                {copy.toggleLabel}: {status.orgEnabled ? "On" : "Off"}
              </Button>
              {confirmingForget ? (
                <>
                  <Button
                    type="button"
                    variant="destructive"
                    className="min-h-11"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await clientFetch(`${ACTUALS_LEARNING_PATH}/forget`, { method: "POST" });
                        return fetchStatus();
                      }, "Learned pricing history deleted. Source jobs, estimates, and expenses were not touched.")
                    }
                  >
                    {busy ? "Forgetting…" : `Yes, ${copy.forgetAction.toLowerCase()}`}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={busy}
                    onClick={() => setConfirmingForget(false)}
                  >
                    Keep my history
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => setConfirmingForget(true)}
                >
                  {copy.forgetAction}
                </Button>
              )}
            </div>
            {confirmingForget ? (
              <p className="text-sm text-muted-foreground">
                This deletes the learned facts and profile for your organization. It does not
                delete jobs, estimates, or expenses, and it cannot be undone.
              </p>
            ) : null}
          </>
        ) : errorMessage ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => {
              setErrorMessage("");
              setLoadAttempt((attempt) => attempt + 1);
            }}
          >
            Reload Athena learning status
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
