"use client";

import { useActionState, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { addFieldJobNoteAction, type FieldActionState } from "@/app/actions/field";
import { queueFieldNote } from "./field-outbox-client";

export function FieldNoteForm({
  jobId,
  offlineQueueEnabled = false,
  userScope = "",
}: {
  jobId: string;
  /** Dark slice gate, resolved server-side; off = shipped behavior. */
  offlineQueueEnabled?: boolean;
  userScope?: string;
}) {
  const [state, action, pending] = useActionState(addFieldJobNoteAction, undefined satisfies FieldActionState);
  const [queuedMessage, setQueuedMessage] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={formRef}
      action={action}
      className="grid gap-3"
      onSubmit={(event) => {
        setQueuedMessage(null);
        setQueueError(null);
        // Dark offline slice: only intercept when the device already
        // knows it is offline, so nothing was sent and queueing cannot
        // duplicate a note the server already accepted. Online submits
        // keep the shipped server-action path untouched.
        if (!offlineQueueEnabled || navigator.onLine) return;
        event.preventDefault();
        const body = String(new FormData(event.currentTarget).get("body") ?? "");
        const result = queueFieldNote(userScope, { jobId, body });
        if (result.ok && result.stored) {
          formRef.current?.reset();
          setQueuedMessage("Saved on this device. It will send when you reconnect.");
        } else if (result.ok) {
          setQueueError("This device couldn't save the note. Keep this page open and reconnect before leaving.");
        } else if (result.reason === "full") {
          setQueueError("Too many notes are waiting on this device. Reconnect to send them before adding more.");
        } else if (result.reason === "too-long") {
          setQueueError("Keep notes to 5,000 characters or fewer.");
        } else if (result.reason === "conflict" || result.reason === "duplicate") {
          setQueueError("This note conflicts with a note already saved on this device. Review the saved notes above before resending.");
        } else {
          setQueueError("Write a note before saving.");
        }
      }}
    >
      <input type="hidden" name="jobId" value={jobId} />
      <Textarea
        name="body"
        rows={3}
        maxLength={5000}
        placeholder="What should the office know about this job?"
        aria-label="Job note"
        required
      />
      {state?.error ? <p className="text-sm text-destructive" role="alert">{state.error}</p> : null}
      {queueError ? <p className="text-sm text-destructive" role="alert">{queueError}</p> : null}
      {queuedMessage ? <p className="text-sm text-success" role="status">{queuedMessage}</p> : null}
      <Button type="submit" disabled={pending} className="min-h-11 w-full sm:w-auto sm:justify-self-end">
        {pending ? "Saving…" : "Add note"}
      </Button>
    </form>
  );
}
