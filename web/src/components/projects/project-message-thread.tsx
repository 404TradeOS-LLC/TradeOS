import { MessageSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import type { ProjectMessageThread } from "@/lib/api";
import { formatDateTime } from "@/lib/document-workflow";
import { PROJECT_MESSAGE_MAX_LENGTH } from "@/lib/project-messaging";
import { cn } from "@/lib/utils";

/**
 * In-app project message thread (dark behind PROJECT_MESSAGING_ENABLED;
 * callers render this only when the flag is on and the thread loaded).
 * One append-only thread per Project: staff see it in the Lead/Project
 * workspace, the customer sees the same thread in their portal. Copy is
 * explicit that no email or text rides along yet.
 */
export function ProjectMessageThreadPanel({
  projectId,
  thread,
  viewerKind,
  canSend,
  sendAction,
  sendDisabledReason,
}: {
  projectId: string;
  thread: ProjectMessageThread;
  viewerKind: "staff" | "customer";
  canSend: boolean;
  sendAction: (formData: FormData) => Promise<void>;
  sendDisabledReason?: string;
}) {
  return (
    <Card className="border-border/70">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <MessageSquare className="size-4" aria-hidden="true" />
          Messages
          {thread.unreadCount > 0 ? (
            <Badge variant="outline" className="border-primary/30 bg-primary/10 text-accent-foreground">
              {thread.unreadCount} new
            </Badge>
          ) : null}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          {viewerKind === "staff"
            ? "In-app thread with your customer. They read and reply in their customer portal — no email or text is sent yet."
            : "Message your contractor about this project. Replies appear here — no email or text is sent yet."}
        </p>
      </CardHeader>
      <CardContent className="grid gap-4">
        {thread.truncated ? (
          <p className="text-xs text-muted-foreground">
            Showing the most recent {thread.messages.length} messages. Older messages are retained on the project record.
          </p>
        ) : null}
        {thread.messages.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/70 px-3 py-5 text-center text-sm text-muted-foreground">
            No messages yet.
          </p>
        ) : (
          <ol className="grid gap-3" aria-label="Project messages">
            {thread.messages.map((message) => {
              const mine = message.authorKind === viewerKind;
              const readAt = viewerKind === "staff" ? message.customerReadAt : message.staffReadAt;
              return (
                <li key={message.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
                  <div
                    className={cn(
                      "max-w-[85%] rounded-2xl border px-3.5 py-2.5 sm:max-w-[75%]",
                      mine
                        ? "border-primary/30 bg-primary/10"
                        : "border-border/70 bg-muted/30"
                    )}
                  >
                    <p className="text-xs font-medium text-muted-foreground">
                      {mine ? "You" : message.authorName} · {formatDateTime(message.createdAt)}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-foreground">{message.body}</p>
                    {mine ? (
                      <p className="mt-1 text-right text-[11px] text-muted-foreground">
                        {readAt ? `Read ${formatDateTime(readAt)}` : "Not read yet"}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {canSend ? (
          <form action={sendAction} className="grid gap-2">
            <input type="hidden" name="projectId" value={projectId} />
            <Label htmlFor={`project-message-${projectId}`}>Write a message</Label>
            <textarea
              id={`project-message-${projectId}`}
              name="body"
              required
              maxLength={PROJECT_MESSAGE_MAX_LENGTH}
              rows={3}
              placeholder={viewerKind === "staff" ? "Thanks for reaching out — …" : "Hi, I had a question about …"}
              className="w-full rounded-xl border border-border/70 bg-background px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring"
            />
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">Up to {PROJECT_MESSAGE_MAX_LENGTH} characters.</p>
              <Button type="submit">Send message</Button>
            </div>
          </form>
        ) : sendDisabledReason ? (
          <p className="text-sm text-muted-foreground">{sendDisabledReason}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
