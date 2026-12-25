"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { clientFetch } from "@/lib/clientApi";
import {
  ACTUALS_LEARNING_PATH,
  actualsCloseoutPromptVisible,
  parseActualsStatus,
  type ActualsStatus,
} from "@/lib/athena-actuals-learning";

type Decision = "complete" | "not_yet" | "exclude";

/**
 * Closeout confirmation (Q4): the one tap that makes a completed job
 * teachable. Renders only while capture can run (environment flag on
 * + org not opted out), only for completed jobs neither confirmed nor
 * excluded. "Not yet" leaves the job unteachable and hides the prompt
 * for this session; "Don't learn from this job" excludes permanently.
 * Copy is served with the status payload (versioned, single source).
 */
export function AthenaActualsCloseoutPrompt({
  jobs,
}: {
  jobs: Array<{ id: string; title: string; jobNumber: string; status: string }>;
}) {
  const [status, setStatus] = useState<ActualsStatus | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    void clientFetch<unknown>(ACTUALS_LEARNING_PATH, { signal: controller.signal })
      .then((payload) => {
        if (!controller.signal.aborted) setStatus(parseActualsStatus(payload));
      })
      .catch(() => {
        // Non-manager (403) or unavailable: no prompt, closeout unaffected.
      });
    return () => controller.abort();
  }, []);

  if (!actualsCloseoutPromptVisible(status) || !status) return null;
  const copy = status.notice.closeout;
  const pending = jobs.filter(
    (job) =>
      job.status === "completed" &&
      !status.confirmedJobIds.includes(job.id) &&
      !status.excludedJobIds.includes(job.id) &&
      !dismissed.has(job.id),
  );
  if (pending.length === 0) return null;

  async function decide(jobId: string, decision: Decision) {
    if (busyJobId) return;
    setBusyJobId(jobId);
    try {
      await clientFetch(`${ACTUALS_LEARNING_PATH}/jobs/${jobId}/confirm`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      if (decision === "not_yet") {
        setDismissed((current) => new Set(current).add(jobId));
      } else {
        const next = parseActualsStatus(await clientFetch<unknown>(ACTUALS_LEARNING_PATH));
        if (next) setStatus(next);
        setMessages((current) => ({
          ...current,
          [jobId]:
            decision === "complete"
              ? "Recorded — this job can now teach Athena."
              : "Excluded — Athena will not learn from this job.",
        }));
      }
    } catch (error) {
      setMessages((current) => ({
        ...current,
        [jobId]:
          error instanceof Error
            ? error.message
            : "That could not be recorded. Nothing was learned from this job.",
      }));
    } finally {
      setBusyJobId(null);
    }
  }

  return (
    <Card className="border-primary/40">
      <CardHeader>
        <CardTitle>{copy.heading}</CardTitle>
        <p className="mt-1 text-sm text-muted-foreground">{copy.body}</p>
      </CardHeader>
      <CardContent className="grid gap-4">
        {pending.map((job) => (
          <div key={job.id} className="grid gap-3">
            <p className="text-sm font-medium break-words text-foreground">
              {job.title} #{job.jobNumber}
            </p>
            {messages[job.id] ? (
              <p className="text-sm text-muted-foreground" role="status">{messages[job.id]}</p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                className="min-h-11"
                disabled={busyJobId !== null}
                onClick={() => void decide(job.id, "complete")}
              >
                {busyJobId === job.id ? "Recording…" : copy.completeAction}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={busyJobId !== null}
                onClick={() => void decide(job.id, "not_yet")}
              >
                {copy.notYetAction}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
                disabled={busyJobId !== null}
                onClick={() => void decide(job.id, "exclude")}
              >
                {copy.excludeAction}
              </Button>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
