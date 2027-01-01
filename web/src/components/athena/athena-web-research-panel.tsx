"use client";

// Athena web-research Slice S-C panel: corpus-miss research form, result
// card, and confirm/discard/review queue. Dark: renders nothing unless
// the capabilities transport flag reports web research enabled, and the
// API routes 404 while the flag is off regardless of this component.
// Every finding renders the D2 label verbatim with tiered citations and
// expiry; nothing here prices, saves to a record, or sends anything —
// confirm only marks the finding contractor-confirmed reference data.

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { Textarea } from "@/components/ui/textarea";
import { clientFetch } from "@/lib/clientApi";
import { GoogleSearchSuggestions } from "@/components/athena/google-search-suggestions";
import {
  parseWebResearchCapability,
  parseWebResearchFinding,
  parseWebResearchFindings,
  parseWebResearchOutcome,
  webResearchOutcomeMessage,
  type WebResearchFinding,
  type WebResearchQuestionClass,
} from "@/lib/athena-web-research";

const QUESTION_CLASSES: Array<{ value: WebResearchQuestionClass; label: string }> = [
  { value: "install_spec", label: "Install spec" },
  { value: "code_permit", label: "Code / permit rule" },
  { value: "product_compatibility", label: "Product compatibility" },
  { value: "method", label: "Method" },
];

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

function FindingCard({
  finding,
  busy,
  onTransition,
}: {
  finding: WebResearchFinding;
  busy: boolean;
  onTransition: (finding: WebResearchFinding, action: "confirm" | "discard" | "review") => void;
}) {
  const actionable = finding.status === "pending_confirmation" || finding.status === "in_review";
  return (
    <div className="space-y-3 rounded-lg border border-border/70 bg-muted/20 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="h-auto max-w-full py-1 text-left whitespace-normal">Web — {finding.label}</Badge>
        <Badge variant="secondary">{finding.status.replace(/_/g, " ")}</Badge>
        {finding.expired ? <Badge variant="destructive">expired — research again</Badge> : null}
      </div>
      <p className="text-sm break-words">{finding.claim}</p>
      {finding.searchSuggestionsHtml ? (
        <GoogleSearchSuggestions html={finding.searchSuggestionsHtml} />
      ) : null}
      <ul className="space-y-2">
        {finding.citations.map((citation) => (
          <li key={citation.sourceUrl} className="text-sm break-words text-muted-foreground">
            <span className="font-medium text-foreground">
              [Tier {citation.tier}] {citation.publisher}
            </span>{" "}
            · retrieved {formatDate(citation.retrievedAt)}
            <span className="block">“{citation.excerpt}”</span>
            <a
              className="-ml-1 inline-flex min-h-11 items-center rounded-md px-1 underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring"
              href={citation.sourceUrl}
              target="_blank"
              rel="noreferrer"
            >
              Source
            </a>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Query: {finding.query} · Expires {formatDate(finding.expiresAt)}. Confirming marks this
        contractor-confirmed reference data only — it never prices a line or goes to a customer.
      </p>
      {actionable ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            className="min-h-11"
            disabled={busy || finding.expired}
            onClick={() => onTransition(finding, "confirm")}
          >
            Confirm
          </Button>
          {finding.status === "pending_confirmation" ? (
            <Button
              type="button"
              className="min-h-11"
              variant="outline"
              disabled={busy || finding.expired}
              onClick={() => onTransition(finding, "review")}
            >
              Save to review queue
            </Button>
          ) : null}
          <Button
            type="button"
            className="min-h-11"
            variant="ghost"
            disabled={busy}
            onClick={() => onTransition(finding, "discard")}
          >
            Discard
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function AthenaWebResearchPanel() {
  const [enabled, setEnabled] = useState(false);
  const [question, setQuestion] = useState("");
  const [questionClass, setQuestionClass] = useState<WebResearchQuestionClass>("install_spec");
  const [product, setProduct] = useState("");
  const [jurisdiction, setJurisdiction] = useState("");
  const [researching, setResearching] = useState(false);
  const [message, setMessage] = useState("");
  const [queue, setQueue] = useState<WebResearchFinding[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    try {
      const [pending, inReview] = await Promise.all([
        clientFetch<unknown>("/api/v1/athena/web-research/findings?status=pending_confirmation"),
        clientFetch<unknown>("/api/v1/athena/web-research/findings?status=in_review"),
      ]);
      setQueue([...parseWebResearchFindings(pending), ...parseWebResearchFindings(inReview)]);
    } catch {
      setQueue([]);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void clientFetch<unknown>("/api/v1/athena/capabilities", { signal: controller.signal })
      .then((capabilities) => {
        if (controller.signal.aborted) return;
        const on = parseWebResearchCapability(capabilities);
        setEnabled(on);
        if (on) void loadQueue();
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [loadQueue]);

  if (!enabled) return null;

  async function research() {
    if (researching || question.trim().length < 8) return;
    setResearching(true);
    setMessage("Not in my corpus — researching.");
    try {
      const raw = await clientFetch<unknown>("/api/v1/athena/web-research/research", {
        method: "POST",
        body: JSON.stringify({
          question: question.trim(),
          questionClass,
          corpusOutcome: "miss",
          ...(product.trim() ? { product: product.trim() } : {}),
          ...(jurisdiction.trim() ? { jurisdiction: jurisdiction.trim() } : {}),
        }),
      });
      const outcome = parseWebResearchOutcome(raw);
      if (!outcome) {
        setMessage("Web research is temporarily unavailable.");
      } else if (outcome.status === "finding") {
        setMessage("");
        setQueue((current) => [outcome.finding, ...current.filter((f) => f.id !== outcome.finding.id)]);
      } else {
        setMessage(webResearchOutcomeMessage(outcome));
      }
    } catch {
      setMessage("Web research is temporarily unavailable.");
    } finally {
      setResearching(false);
    }
  }

  async function transition(finding: WebResearchFinding, action: "confirm" | "discard" | "review") {
    if (busyId) return;
    setBusyId(finding.id);
    setMessage("");
    try {
      const raw = await clientFetch<{ finding?: unknown }>(
        `/api/v1/athena/web-research/findings/${finding.id}/transition`,
        { method: "POST", body: JSON.stringify({ action }) },
      );
      const updated = parseWebResearchFinding(raw?.finding);
      setQueue((current) =>
        updated && (updated.status === "pending_confirmation" || updated.status === "in_review")
          ? current.map((f) => (f.id === updated.id ? updated : f))
          : current.filter((f) => f.id !== finding.id),
      );
    } catch {
      setMessage("That finding could not be updated. Reload the queue and try again.");
      void loadQueue();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Web research</CardTitle>
        <CardDescription>
          When Athena&apos;s knowledge corpus misses, she can research install specs, code/permit
          rules, product compatibility, and methods on the web. Findings are unverified reference
          data with tiered citations — confirm before quoting, and never priced or sent to a
          customer. Queries are built from technical subject terms only; customer names and
          addresses never leave TradeOS.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="web-research-question">Question</Label>
          <Textarea
            id="web-research-question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="What butt joint gap does LP SmartSide lap siding require?"
            maxLength={500}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <SelectField
            id="web-research-class"
            label="Question type"
            className="min-h-11"
            value={questionClass}
            onChange={(event) => setQuestionClass(event.target.value as WebResearchQuestionClass)}
          >
            {QUESTION_CLASSES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <div className="space-y-2">
            <Label htmlFor="web-research-product">Product (optional)</Label>
            <Input
              className="min-h-11"
              id="web-research-product"
              value={product}
              onChange={(event) => setProduct(event.target.value)}
              maxLength={120}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="web-research-jurisdiction">Jurisdiction (optional)</Label>
            <Input
              className="min-h-11"
              id="web-research-jurisdiction"
              value={jurisdiction}
              onChange={(event) => setJurisdiction(event.target.value)}
              placeholder="Indiana"
              maxLength={80}
            />
          </div>
        </div>
        <Button type="button" className="min-h-11" disabled={researching || question.trim().length < 8} onClick={() => void research()}>
          {researching ? "Researching…" : "Research the web"}
        </Button>
        {message ? (
          <p className="text-sm text-muted-foreground" role="status">
            {message}
          </p>
        ) : null}
        {queue.length > 0 ? (
          <div className="space-y-3">
            <h3 className="text-sm font-medium">Review queue</h3>
            {queue.map((finding) => (
              <FindingCard
                key={finding.id}
                finding={finding}
                busy={busyId === finding.id}
                onTransition={(f, action) => void transition(f, action)}
              />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No findings waiting for review.</p>
        )}
      </CardContent>
    </Card>
  );
}
