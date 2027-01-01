"use client";

import { FormEvent, Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, CircleSlash2, ImagePlus, Layers, Sparkles, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  describeAthenaClientError,
  isAthenaRetryableClientError,
  sendAthenaMessage,
  type AthenaDictationInput,
  type AthenaKernelResult,
  type AthenaKernelState,
  type AthenaSelectedScope,
} from "@/lib/athena-client";
import { clientFetch } from "@/lib/clientApi";
import type { AthenaScopeOption } from "@/lib/athena-scope-options";
import { cn } from "@/lib/utils";
import { ATHENA_REVIEW_NOTES_KEY, makeAthenaReviewNotes } from "@/lib/athena-estimate-handoff";
import { AthenaConfirmationCard, type SaveJobNoteResult } from "./athena-confirmation-card";
import { AthenaDictation, type AthenaDictationProvenance } from "./athena-dictation";
import { prepareAthenaPhoto } from "@/lib/athena-photo";
import { AthenaContextUsed, AthenaTrustRail } from "./athena-context-used";
import { AthenaTalkthroughReview } from "./athena-talkthrough-review";
import { GoogleSearchSuggestions } from "./google-search-suggestions";
import {
  sendTalkthroughTurns,
  type TalkthroughReview,
  type TalkthroughTurn,
  type TalkthroughWritePlan,
} from "@/lib/athena-talkthrough-client";
import {
  attachmentLabel,
  conversationTitle,
  parseConversationList,
  parseConversationTurns,
  type AthenaConversationSummary,
} from "@/lib/athena-conversations";

interface JobWriteTarget {
  jobId: string;
  jobNumber: string;
  jobTitle: string;
}

interface AthenaWorkspaceProps {
  selectedScope?: AthenaSelectedScope;
  compact?: boolean;
  canCreateEstimate?: boolean;
  estimateHandoffIdentity?: string | null;
  /** Job-scoped mode (DES-4 Option A): enables the Confirm Write flow for
   *  saving a result as a job note. Absent on /athena and Today. */
  jobWriteTarget?: JobWriteTarget;
  /** Performs the job note write (POST /api/v1/jobs/:jobId/notes via the
   *  authenticated proxy). Supplied by the job route's client wrapper; the
   *  workspace itself never fetches. */
  onSaveJobNote?: (body: string) => Promise<SaveJobNoteResult>;
  /** Real record details for the context rail, keyed by scope-row label
   *  ("Job", "Customer", "Project", "Change order", "Estimate",
   *  "Field notes"). Overrides the generic "attached" copy. */
  scopeDetails?: Record<string, string>;
  /** Job-specific starter prompts; defaults to the generic STARTERS. */
  starters?: readonly string[];
  /** Whether the actor may review Athena approvals (owner/admin). Controls
   *  the approvals-queue link on an awaiting_approval result. */
  canReviewApprovals?: boolean;
  /** Sheet mode (DES-4 mobile context sheet, frame 289:165): pin the composer
   *  to the bottom of the sheet's scroll container instead of the page. */
  stickyComposer?: boolean;
  /** Composer placeholder override; defaults to the scope-aware copy. The
   *  job route uses the frame's "Ask about this job…" wording. */
  composerPlaceholder?: string;
  /** Records already loaded for Today, offered as explicit scope in the
   *  compact composer. The workspace never fetches record lists itself. */
  scopeOptions?: AthenaScopeOption[];
  /** Real loaded attention titles for the canonical Today "Start here"
   *  list (frames 1245:2446 / 1245:2492). Display only; the workspace
   *  never invents or fetches these. */
  startHere?: readonly string[];
  /** Talk-through estimate (Dec 26): server capability flag
   *  ATHENA_TALKTHROUGH_ESTIMATE_ENABLED, default OFF — the affordance
   *  renders only while true and the endpoint 404s while dark. */
  talkthroughEnabled?: boolean;
  /** ESTIMATE_MANUAL_DISCOUNT_ENABLED: while false, "make it $800"
   *  from chat is refused server-side exactly like the builder. */
  manualDiscountEnabled?: boolean;
  /** Trust rail (Figma 289:2 right rail), server capability
   *  ATHENA_TRUST_RAIL_ENABLED, default OFF: while false the workspace
   *  keeps the two-column layout, Context used in the left rail, and
   *  the static Trust card; while true the right rail renders CONTEXT
   *  USED / TRUST / NOT IN THIS RESPONSE from response metadata only. */
  trustRailEnabled?: boolean;
}

interface ConversationTurn {
  id: number;
  role: "user" | "athena" | "error";
  text: string;
  /** Resumed-turn attachment label ("Project photo attached"); never a path. */
  attachmentLabel?: string;
  result?: AthenaKernelResult;
  /** False for a verbatim starter prompt: starters are real chat requests,
   *  not contractor-authored scope, so they can never be added to the
   *  estimate notes. */
  canAddToEstimate?: boolean;
}

interface ContractorNote {
  id: number;
  text: string;
}

interface RetrySubmission {
  message: string;
  photo?: string;
  dictation?: AthenaDictationInput;
  conversationId?: string;
  idempotencyKey: string;
  /** Scope the failed request was actually submitted with. A retry replays
   *  the original operation, so it must reuse this scope — not the picker's
   *  current state, which the user may have changed after the failure. */
  selectedScope?: AthenaSelectedScope;
}

function createAthenaIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `athena-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const STARTERS = [
  "Turn a scope into an estimate",
  "Summarize the selected work",
  "Find what needs attention",
  "Draft a follow-up",
] as const;

/** Whitespace-insensitive comparison form: a starter edited only by
 *  adding/removing/repeating whitespace is still the verbatim starter. */
function normalizeStarterText(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function scopeLabel(scope?: AthenaSelectedScope) {
  if (scope?.jobId) return "Job scoped";
  if (scope?.estimateId) return "Estimate scoped";
  if (scope?.invoiceId) return "Invoice scoped";
  if (scope?.customerId) return "Customer scoped";
  if (scope?.projectId) return "Project scoped";
  return "Whole business";
}

/** A record (not just a page) is attached to this workspace's requests. */
function hasRecordScope(scope?: AthenaSelectedScope) {
  return Boolean(scope?.jobId || scope?.customerId || scope?.projectId || scope?.estimateId || scope?.invoiceId);
}

function scopeRows(scope?: AthenaSelectedScope, details?: Record<string, string>) {
  const rows: Array<{ label: string; detail: string }> = [];
  if (scope?.jobId) rows.push({ label: "Job", detail: details?.Job ?? "Selected Job attached" });
  if (scope?.customerId) rows.push({ label: "Customer", detail: details?.Customer ?? "Customer attached" });
  // Canonical rail order (Figma 289:2): Job, Customer, Change order,
  // Estimate. The row renders only when the route supplies a change order
  // detail — like "Field notes", it is details-gated, not scope-gated.
  if (details?.["Change order"]) rows.push({ label: "Change order", detail: details["Change order"] });
  if (scope?.estimateId) rows.push({ label: "Estimate", detail: details?.Estimate ?? "Estimate attached" });
  if (scope?.projectId) rows.push({ label: "Project", detail: details?.Project ?? "Owning Project attached" });
  if (scope?.invoiceId) rows.push({ label: "Invoice", detail: details?.Invoice ?? "Invoice attached" });
  if (scope?.page) rows.push({ label: "Page", detail: details?.Page ?? "Current TradeOS page attached" });
  if (details?.["Field notes"]) rows.push({ label: "Field notes", detail: details["Field notes"] });
  if (rows.length === 0) rows.push({ label: "Business", detail: "No record selected" });
  return rows;
}

function statePresentation(state: AthenaKernelState) {
  switch (state) {
    case "succeeded":
      return { label: "Context ready", icon: CheckCircle2, className: "border-success/30 bg-success/10 text-success" };
    case "partially_succeeded":
      return { label: "Partially complete", icon: AlertTriangle, className: "border-warning/30 bg-warning/10 text-warning" };
    case "needs_clarification":
      return { label: "Needs one answer", icon: Sparkles, className: "border-primary/30 bg-primary/10 text-accent-foreground" };
    case "awaiting_approval":
      return { label: "Confirmation required", icon: AlertTriangle, className: "border-warning/30 bg-warning/10 text-warning" };
    case "degraded":
      return { label: "Some context unavailable", icon: AlertTriangle, className: "border-warning/30 bg-warning/10 text-warning" };
    case "denied":
      return { label: "Not permitted", icon: CircleSlash2, className: "border-destructive/30 bg-destructive/10 text-destructive" };
    case "failed":
    case "expired":
    case "cancelled":
      return { label: "Not completed", icon: CircleSlash2, className: "border-destructive/30 bg-destructive/10 text-destructive" };
    default:
      return { label: "Working state", icon: Sparkles, className: "border-border bg-muted/50 text-muted-foreground" };
  }
}

function ResultCard({
  result,
  jobWriteTarget,
  canReviewApprovals = false,
  onRequestSaveNote,
}: {
  result: AthenaKernelResult;
  jobWriteTarget?: JobWriteTarget;
  canReviewApprovals?: boolean;
  onRequestSaveNote?: (summary: string) => void;
}) {
  const presentation = statePresentation(result.state);
  const StateIcon = presentation.icon;
  const detail = result.message && result.message !== result.summary ? result.message : null;
  const visibleFollowUps =
    result.state === "needs_clarification"
      ? result.followUps.filter((followUp) => followUp.kind === "question").slice(0, 1)
      : result.followUps;

  const evidenceNotes: AthenaKernelResult["warnings"] = [];
  const requestNotices: AthenaKernelResult["warnings"] = [];
  for (const warning of result.warnings) {
    if (warning.code.startsWith("truth_protocol_")) {
      evidenceNotes.push(warning);
    } else {
      requestNotices.push(warning);
    }
  }
  const claimCounts = [
    { label: "verified", count: result.draftEvidence?.verified },
    { label: "unverified", count: result.draftEvidence?.unverified },
    { label: "stale", count: result.draftEvidence?.stale },
  ].filter(({ count }) => typeof count === "number" && Number.isSafeInteger(count) && count > 0);
  const warningGroups = [
    { title: "Evidence notes", warnings: evidenceNotes },
    { title: "Request notices", warnings: requestNotices },
  ].filter(({ warnings }) => warnings.length > 0);

  return (
    <article className="rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-foreground">✦ Understanding</span>
        <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium", presentation.className)}>
          <StateIcon className="size-3.5" aria-hidden="true" />
          {presentation.label}
        </span>
      </div>

      <p className="mt-3 text-sm leading-6 text-foreground sm:text-[15px]">{result.summary}</p>
      {result.webResearch?.searchSuggestionsHtml ? (
        <div className="mt-3">
          <GoogleSearchSuggestions html={result.webResearch.searchSuggestionsHtml} />
        </div>
      ) : null}
      {detail ? <p className="mt-2 text-sm leading-6 text-muted-foreground">{detail}</p> : null}

      {claimCounts.length > 0 ? (
        <div className="mt-4 border-t border-border/60 pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">Claims checked in this draft</h3>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground">
            {claimCounts.map(({ label, count }) => <li key={label}>{count} {label}</li>)}
          </ul>
        </div>
      ) : null}

      {warningGroups.map(({ title, warnings }) => (
        <div key={title} className="mt-4 rounded-xl border border-warning/30 bg-warning/10 p-3">
          <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">{title}</h3>
          <ul className="mt-2 grid gap-1.5 text-sm text-muted-foreground">
            {warnings.map((warning, index) => (
              <li key={`${warning.code}-${index}`} className="flex gap-2">
                <span aria-hidden="true">—</span>
                <span>{warning.message}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {visibleFollowUps.length > 0 ? (
        <div className="mt-4 border-t border-border/60 pt-4">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {result.state === "needs_clarification" ? "Missing detail" : "Recommended next"}
          </p>
          <ul className="mt-2 grid gap-2 text-sm text-foreground">
            {visibleFollowUps.map((followUp, index) => (
              <li key={`${followUp.kind}-${index}`} className="rounded-xl border border-border/70 bg-background/70 px-3 py-2">
                {followUp.label}
              </li>
            ))}
          </ul>
          {result.state === "needs_clarification" ? (
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              This Workspace does not yet carry prior response context into the next request. Start a new request with this missing detail included.
            </p>
          ) : null}
        </div>
      ) : null}

      {result.state === "succeeded" && jobWriteTarget && onRequestSaveNote && result.summary.trim().length > 0 ? (
        <div className="mt-4 border-t border-border/60 pt-4">
          <Button type="button" size="sm" variant="outline" onClick={() => onRequestSaveNote(result.summary)}>
            Save as job note
          </Button>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Review the note before it is saved. Nothing is written until you confirm it.
          </p>
        </div>
      ) : null}

      {result.state === "awaiting_approval" ? (
        <AthenaConfirmationCard
          mode="awaiting-approval"
          summary={result.summary}
          jobNumber={jobWriteTarget?.jobNumber}
          canReviewApprovals={canReviewApprovals}
        />
      ) : null}

      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-border/60 pt-3 font-mono text-[11px] text-muted-foreground">
        <span>Trace {result.traceId.slice(0, 8)}</span>
        <span>Execution {result.executionId.slice(0, 8)}</span>
      </div>
    </article>
  );
}

export function AthenaWorkspace({
  selectedScope,
  compact = false,
  canCreateEstimate = false,
  estimateHandoffIdentity = null,
  jobWriteTarget,
  onSaveJobNote,
  scopeDetails,
  starters,
  canReviewApprovals = false,
  stickyComposer = false,
  composerPlaceholder,
  scopeOptions,
  startHere,
  talkthroughEnabled = false,
  manualDiscountEnabled = false,
  trustRailEnabled = false,
}: AthenaWorkspaceProps) {
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [contractorNotes, setContractorNotes] = useState<ContractorNote[]>([]);
  const [selectedStarter, setSelectedStarter] = useState<string | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [retrySubmission, setRetrySubmission] = useState<RetrySubmission | null>(null);
  const [pendingNote, setPendingNote] = useState<{ turnId: number; draft: string } | null>(null);
  const [isSavingNote, setIsSavingNote] = useState(false);
  const nextTurnIdRef = useRef(1);
  const scoped = scopeRows(selectedScope, scopeDetails);
  const latestResult = turns[turns.length - 1]?.result;

  const [scopeOverride, setScopeOverride] = useState<AthenaScopeOption | null>(null);
  const [scopePickerOpen, setScopePickerOpen] = useState(false);
  const [photo, setPhoto] = useState<{ name: string; data: string } | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [dictating, setDictating] = useState(false);
  // Talk-through estimate state: contractor turns replayed server-side
  // per request; no money state is trusted from this client.
  const [talkthroughMode, setTalkthroughMode] = useState(false);
  const [talkthroughTurns, setTalkthroughTurns] = useState<TalkthroughTurn[]>([]);
  const [talkthroughReview, setTalkthroughReview] = useState<TalkthroughReview | null>(null);
  const [talkthroughPlan, setTalkthroughPlan] = useState<TalkthroughWritePlan | null>(null);
  const [talkthroughBusy, setTalkthroughBusy] = useState(false);
  const [talkthroughError, setTalkthroughError] = useState<string | null>(null);
  // Dark transport slices (capabilities-gated, default off): voice-channel
  // sends with dictation provenance, and durable conversations. While the
  // flags are off the workspace keeps its legacy behavior exactly —
  // channel "text", each submission independent, nothing persisted.
  const [transport, setTransport] = useState({ voiceEnabled: false, conversationsEnabled: false });
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [dictated, setDictated] = useState<{ text: string; provenance: AthenaDictationProvenance } | null>(null);
  const [transportNotice, setTransportNotice] = useState("");
  useEffect(() => {
    let cancelled = false;
    clientFetch<{ transport?: { voiceEnabled?: unknown; conversationsEnabled?: unknown } }>(
      "/api/v1/athena/capabilities",
    )
      .then((capabilities) => {
        if (cancelled) return;
        setTransport({
          voiceEnabled: capabilities.transport?.voiceEnabled === true,
          conversationsEnabled: capabilities.transport?.conversationsEnabled === true,
        });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  // Conversation list/resume/archive (dark): only fetched/rendered while
  // conversationsEnabled is on. Archived conversations are view-only —
  // the API refuses appends (409) and there is no unarchive — so viewing
  // one blocks sending until a new/active conversation is chosen.
  const [conversations, setConversations] = useState<AthenaConversationSummary[]>([]);
  const [conversationsBusy, setConversationsBusy] = useState(false);
  const [viewingArchivedId, setViewingArchivedId] = useState<string | null>(null);
  const refreshConversations = useCallback(async () => {
    try {
      const body = await clientFetch<unknown>("/api/v1/athena/conversations");
      setConversations(parseConversationList(body));
    } catch {
      setTransportNotice("Conversation history could not be loaded.");
    }
  }, []);
  useEffect(() => {
    if (transport.conversationsEnabled && !compact) void refreshConversations();
  }, [transport.conversationsEnabled, compact, refreshConversations]);

  const startNewConversation = () => {
    setConversationId(null);
    setViewingArchivedId(null);
    setTurns([]);
    setRetrySubmission(null);
    setTransportNotice("");
  };

  const resumeConversation = async (conversation: AthenaConversationSummary) => {
    if (isSending || conversationsBusy) return;
    setConversationsBusy(true);
    try {
      const body = await clientFetch<unknown>(
        `/api/v1/athena/conversations/${encodeURIComponent(conversation.id)}`,
      );
      const records = parseConversationTurns(body);
      setTurns(
        records.map((record) => ({
          id: nextTurnIdRef.current++,
          role: record.role,
          text: record.text,
          attachmentLabel: attachmentLabel(record) ?? undefined,
          canAddToEstimate: false,
        })),
      );
      if (conversation.status === "archived") {
        setConversationId(null);
        setViewingArchivedId(conversation.id);
        setTransportNotice("This conversation is archived and read-only. Start a new conversation to continue.");
      } else {
        setConversationId(conversation.id);
        setViewingArchivedId(null);
        setTransportNotice("");
      }
      setRetrySubmission(null);
    } catch {
      setTransportNotice("That conversation could not be loaded.");
    } finally {
      setConversationsBusy(false);
    }
  };

  const archiveConversation = async (conversation: AthenaConversationSummary) => {
    if (conversationsBusy) return;
    setConversationsBusy(true);
    try {
      await clientFetch<unknown>(`/api/v1/athena/conversations/${encodeURIComponent(conversation.id)}/archive`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (conversationId === conversation.id) startNewConversation();
      await refreshConversations();
    } catch {
      setTransportNotice("That conversation could not be archived.");
    } finally {
      setConversationsBusy(false);
    }
  };

  const deleteConversation = async (conversation: AthenaConversationSummary) => {
    if (conversationsBusy) return;
    setConversationsBusy(true);
    try {
      await clientFetch<unknown>(`/api/v1/athena/conversations/${encodeURIComponent(conversation.id)}`, {
        method: "DELETE",
      });
      if (conversationId === conversation.id || viewingArchivedId === conversation.id) {
        startNewConversation();
      }
      await refreshConversations();
    } catch {
      setTransportNotice("That conversation could not be deleted.");
    } finally {
      setConversationsBusy(false);
    }
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const effectiveScope = scopeOverride?.scope ?? selectedScope;
  // The scope picker is a Today control: only Today supplies scopeOptions
  // (records already loaded for the day). The job sheet renders the same
  // compact composer with a fixed job scope and no scopeOptions — offering
  // "Whole business" there would claim no record is attached while the job
  // scope still applies, so the picker stays out of that workspace.
  const canOfferScope = scopeOptions !== undefined;
  // Sheet mode (mobile context sheet): the workspace fills the sheet panel
  // so the composer anchors to the sheet bottom even when the conversation
  // is empty — sticky positioning alone cannot anchor content shorter than
  // its scroll container (DES-4 D4). Compact without stickyComposer (Today)
  // keeps its natural height.
  const sheetMode = compact && stickyComposer;

  // Tracks a note POST while it is in flight. A new chat request replaces
  // the visible exchange (and its confirmation card), so submitting during a
  // save would unmount the card mid-flight and lose its error and draft.
  // The composer stays disabled until the save completes, then normal
  // replacement resumes.
  const saveJobNote = useCallback(
    async (body: string): Promise<SaveJobNoteResult> => {
      if (!onSaveJobNote) return { ok: false as const, error: "Saving is unavailable." };
      setIsSavingNote(true);
      try {
        return await onSaveJobNote(body);
      } finally {
        setIsSavingNote(false);
      }
    },
    [onSaveJobNote]
  );

  const prepareEstimate = () => {
    if (!canCreateEstimate || !estimateHandoffIdentity) return;
    const payload = makeAthenaReviewNotes(contractorNotes.map((note) => note.text), Date.now(), estimateHandoffIdentity);
    if (!payload) { setHandoffError("Add a note before reviewing."); return; }
    try { window.sessionStorage.setItem(ATHENA_REVIEW_NOTES_KEY, payload); setHandoffError(null); router.push("/athena/review-notes"); }
    catch { setHandoffError("This browser blocked the transfer."); }
  };

  const editNote = (id: number, text: string) => {
    setContractorNotes((current) => current.map((note) => note.id === id ? { ...note, text } : note));
    setHandoffError(null);
  };

  const removeNote = (id: number) => {
    setContractorNotes((current) => current.filter((note) => note.id !== id));
    setHandoffError(null);
  };

  // 2026-11-25 draft-refusal regression (production side effect): every
  // typed message used to auto-append to the estimate notes, so plain
  // questions ("What's on my schedule today?") landed in the Estimate
  // handoff panel as Estimate notes 1-3. Notes are now added only by an
  // explicit tap on the message itself - asking a question never creates
  // scope. A note added twice is a no-op (same turn id).
  const addNote = (turn: ConversationTurn) => {
    if (!canCreateEstimate || !estimateHandoffIdentity || turn.canAddToEstimate === false) return;
    setContractorNotes((current) => (current.some((note) => note.id === turn.id) ? current : [...current, { id: turn.id, text: turn.text }]));
    setHandoffError(null);
  };

  const submitMessage = async (
    message: string,
    options: { idempotencyKey?: string; addUserTurn?: boolean; selectedScope?: AthenaSelectedScope; photo?: string; dictation?: AthenaDictationInput; conversationId?: string } = {}
  ) => {
    const trimmed = message.trim();
    if (!trimmed || isSending || isSavingNote || dictating || photoBusy) return;
    if (viewingArchivedId) {
      setTransportNotice("This conversation is archived and read-only. Start a new conversation to continue.");
      return;
    }

    const idempotencyKey = options.idempotencyKey ?? createAthenaIdempotencyKey();
    // A retry replays the scope the original request was submitted with
    // (recorded in retrySubmission); a fresh submission uses the picker's
    // current effective scope. Never silently re-scope a retry.
    const submittedScope = options.selectedScope ?? effectiveScope;
    // A new request replaces the visible exchange, so a pending note draft
    // for the previous result closes with it.
    setPendingNote(null);

    if (options.addUserTurn !== false) {
      const userId = nextTurnIdRef.current++;
      // Starter prompts are real chat requests, not contractor-authored
      // scope. A verbatim starter records canAddToEstimate false so its
      // turn never offers the estimate-notes action. Eligibility is
      // decided from the normalized submitted text against the active
      // starter prompts — not from selectedStarter alone, which any
      // edit (including appending a space, in either composer variant)
      // clears while the trimmed submission stays the unchanged starter.
      const normalized = normalizeStarterText(trimmed);
      const isStarterPrompt = (starters ?? STARTERS).some(
        (starter) => normalizeStarterText(starter) === normalized
      );
      const userTurn: ConversationTurn = { id: userId, role: "user", text: trimmed, canAddToEstimate: !options.photo && trimmed !== selectedStarter && !isStarterPrompt };
      // Durable-conversation mode keeps the visible exchange; legacy mode
      // replaces it (each submission independent).
      setTurns((current) => (transport.conversationsEnabled ? [...current, userTurn] : [userTurn]));
      setSelectedStarter(null);
      setHandoffError(null);
    } else {
      // A retry belongs to the same single request/result exchange. Remove the
      // prior transport error before replaying the same idempotent request.
      setTurns((current) => current.filter((turn) => turn.role === "user"));
    }
    setRetrySubmission(null);
    setDraft("");
    setDictated(null);
    setIsSending(true);

    // Voice provenance applies only to an unedited dictated draft and
    // only while the voice flag is on; otherwise this is a text send
    // (the server 404s voice sends while dark).
    const dictation = options.dictation
      ?? (transport.voiceEnabled && dictated && dictated.text.trim() === trimmed
        ? { transcript: trimmed, ...dictated.provenance }
        : undefined);
    let activeConversationId = options.conversationId ?? conversationId ?? undefined;
    if (!activeConversationId && transport.conversationsEnabled && options.addUserTurn !== false) {
      try {
        const created = await clientFetch<{ conversation: { id: string } }>("/api/v1/athena/conversations", {
          method: "POST",
          body: JSON.stringify({ selectedScope: submittedScope }),
        });
        activeConversationId = created.conversation.id;
        setConversationId(activeConversationId);
        setTransportNotice("");
      } catch {
        // Chat still works without persistence; say so instead of
        // implying the exchange was preserved.
        setTransportNotice("Conversation history could not be started; this exchange will not be preserved.");
      }
    }

    try {
      const result = await sendAthenaMessage({
        message: trimmed,
        photo: options.photo,
        dictation,
        conversationId: activeConversationId,
        selectedScope: submittedScope,
        channel: dictation ? "voice" : "text",
        viewportClass: typeof window !== "undefined" && window.innerWidth < 768 ? "compact" : "regular",
        idempotencyKey,
      });
      const resultId = nextTurnIdRef.current++;
      setTurns((current) => [...current, { id: resultId, role: "athena", text: result.summary, result }]);
      if (transport.conversationsEnabled && !compact) void refreshConversations();
      // A typed terminal envelope means the backend outcome is known. Do not
      // replay that recorded result with the same idempotency key. Same-key
      // retry is reserved for thrown transport/runtime failures where the
      // server outcome is genuinely ambiguous.
    } catch (error) {
      // Preserve the same request key only when the outcome is genuinely
      // ambiguous/retryable. Validation, auth, feature-disabled, and conflict
      // responses require a changed input/session/deployment state instead.
      if (isAthenaRetryableClientError(error)) {
        setRetrySubmission({ message: trimmed, idempotencyKey, selectedScope: submittedScope, photo: options.photo, dictation, conversationId: activeConversationId });
      } else {
        setRetrySubmission(null);
      }
      const errorId = nextTurnIdRef.current++;
      setTurns((current) => [...current, { id: errorId, role: "error", text: describeAthenaClientError(error) }]);
    } finally {
      setIsSending(false);
    }
  };

  const runTalkthrough = async (nextTurns: TalkthroughTurn[]) => {
    setTalkthroughBusy(true);
    setTalkthroughError(null);
    try {
      const result = await sendTalkthroughTurns(nextTurns);
      setTalkthroughTurns(nextTurns);
      setTalkthroughReview(result.review);
      setTalkthroughPlan(result.writePlan);
      return true;
    } catch (error) {
      setTalkthroughError(error instanceof Error ? error.message : "Talk-through request failed");
      return false;
    } finally {
      setTalkthroughBusy(false);
    }
  };

  const submitTalkthrough = async (text: string) => {
    const turn: TalkthroughTurn = talkthroughTurns.length === 0
      ? { kind: "scope", text }
      : { kind: "adjust", text };
    if (await runTalkthrough([...talkthroughTurns, turn])) setDraft("");
  };

  const resetTalkthrough = () => {
    setTalkthroughTurns([]);
    setTalkthroughReview(null);
    setTalkthroughPlan(null);
    setTalkthroughError(null);
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (dictating || photoBusy || isSending || isSavingNote || talkthroughBusy) return;
    if (talkthroughMode && talkthroughEnabled) {
      // Dictation lands in this same composer, so dictated scope and
      // typed scope take the identical path into the session.
      const text = draft.trim();
      if (text) void submitTalkthrough(text);
      return;
    }
    const message = draft.trim() || (photo ? "Describe the visible jobsite conditions in this photo. Flag anything uncertain." : "");
    if (!message) return;
    const photoData = photo?.data;
    setPhoto(null);
    setPhotoError("");
    void submitMessage(message, { photo: photoData });
  };

  // Starters only fill the composer. Nothing is sent until Send is tapped,
  // and a verbatim starter is never contractor scope (see canAddToEstimate).
  const applyStarter = (starter: string) => {
    setDraft(starter);
    setSelectedStarter(starter);
    setDictated(null);
  };

  const addPhoto = async (file?: File) => {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError("");
    try {
      setPhoto({ name: file.name, data: await prepareAthenaPhoto(file) });
    } catch {
      setPhotoError("That photo could not be prepared. Try a smaller JPEG or PNG.");
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <div className={cn("mx-auto w-full", sheetMode ? "flex flex-1 flex-col" : "grid", compact ? "max-w-none gap-3" : trustRailEnabled ? "max-w-7xl gap-5" : "max-w-5xl gap-5")}>
      {!compact ? (
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border/70 pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent-foreground">Athena</p>
          <h1 className="mt-1 font-heading text-2xl font-semibold tracking-tight sm:text-3xl">Work with the context TradeOS already knows.</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            Ask from the whole business or attach a TradeOS record. Athena should resolve toward real work, drafts, recommendations, or explicit next actions.
          </p>
        </div>
      </header>
      ) : null}

      {canCreateEstimate && estimateHandoffIdentity && contractorNotes.length > 0 ? (
        <section aria-label="Estimate handoff" className="rounded-2xl border border-primary/25 bg-primary/5 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-foreground">Start an estimate from your notes</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Transfers only the notes you add into the existing Project scope form for review.
                Athena replies and other questions are not verified scope or preserved conversation memory.
              </p>
            </div>
            <Button type="button" onClick={prepareEstimate} disabled={isSending}>
              Review notes <ArrowRight className="ml-2 size-4" aria-hidden="true" />
            </Button>
          </div>
          <div className="mt-4 grid gap-3">
            <p className="text-xs text-muted-foreground">
              Review and edit the notes selected for the scope. Only these notes move to the Project form.
              { " " }{contractorNotes.map((note) => note.text.trim()).filter(Boolean).join("\n\n").length} / 4,000 characters
            </p>
            {contractorNotes.map((note, index) => (
              <div key={note.id} className="rounded-xl border border-border/70 bg-card p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <label htmlFor={`athena-note-${note.id}`} className="text-xs font-semibold">
                    Estimate note {index + 1}
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Remove note ${index + 1}`}
                    onClick={() => removeNote(note.id)}
                  >
                    Remove note
                  </Button>
                </div>
                <Textarea
                  id={`athena-note-${note.id}`}
                  aria-label={`Estimate note ${index + 1}`}
                  value={note.text}
                  rows={2}
                  onChange={(event) => editNote(note.id, event.target.value)}
                />
              </div>
            ))}
          </div>
          {handoffError ? <p role="alert" className="mt-3 text-sm text-destructive">{handoffError}</p> : null}
        </section>
      ) : null}

      <div className={cn(sheetMode ? "flex flex-1 flex-col" : "grid gap-4", !compact && (trustRailEnabled ? "xl:grid-cols-[220px_minmax(0,1fr)_260px]" : "xl:grid-cols-[220px_minmax(0,1fr)]"))}>
        {!compact ? <aside className="grid content-start gap-4">
          {transport.conversationsEnabled ? (
          <section aria-label="Conversations" className="rounded-2xl border border-border/70 bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Conversations</p>
              <Button type="button" size="sm" variant="outline" onClick={startNewConversation} disabled={isSending || conversationsBusy}>
                New
              </Button>
            </div>
            <div className="mt-3 grid gap-2">
              {conversations.length === 0 ? (
                <p className="text-xs leading-5 text-muted-foreground">No saved conversations yet. Your next exchange starts one.</p>
              ) : conversations.map((conversation) => {
                const isCurrent = conversationId === conversation.id || viewingArchivedId === conversation.id;
                return (
                  <div key={conversation.id} className={cn("rounded-xl border px-3 py-2.5", isCurrent ? "border-primary/50 bg-primary/5" : "border-border/60 bg-background/70")}>
                    <button
                      type="button"
                      className="block w-full text-left"
                      onClick={() => void resumeConversation(conversation)}
                      disabled={isSending || conversationsBusy}
                      aria-current={isCurrent ? "true" : undefined}
                    >
                      <span className="block truncate text-sm font-medium text-foreground">{conversationTitle(conversation)}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {conversation.status === "archived" ? "Archived · " : ""}{conversation.turnCount} turns
                        {conversation.lastActivityAt ? ` · ${new Date(conversation.lastActivityAt).toLocaleDateString()}` : ""}
                      </span>
                    </button>
                    <div className="mt-2 flex gap-2">
                      {conversation.status === "active" ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => void archiveConversation(conversation)} disabled={conversationsBusy}>
                          Archive
                        </Button>
                      ) : null}
                      <Button type="button" size="sm" variant="outline" onClick={() => void deleteConversation(conversation)} disabled={conversationsBusy}>
                        Delete
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">Saved for your account only. Delete removes a conversation and its turns.</p>
          </section>
          ) : null}
          <section className="rounded-2xl border border-border/70 bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Selected context</p>
              <Badge variant="outline">{scopeLabel(selectedScope)}</Badge>
            </div>
            <div className="mt-4 grid gap-3">
              {scoped.map((row) => (
                <div key={row.label} className="rounded-xl border border-border/60 bg-background/70 px-3 py-2.5">
                  <p className="text-sm font-medium text-foreground">{row.label}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{row.detail}</p>
                </div>
              ))}
              {!trustRailEnabled ? <AthenaContextUsed result={latestResult} /> : null}
            </div>
            {hasRecordScope(selectedScope) ? (
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                Requests include the attached record above.{" "}
                {!jobWriteTarget ? (
                  <a href="/athena" className="font-medium text-foreground underline underline-offset-2">
                    Clear scope and ask about the whole business
                  </a>
                ) : null}
              </p>
            ) : (
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                No record is attached, so Athena answers from the whole business. Open Athena from a job, project, or customer to attach that record instead.
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-border/70 bg-card p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Start something</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">Tap one to fill the composer. Edit it, then Send — tapping never sends.</p>
            <div className="mt-3 grid gap-2">
              {(starters ?? STARTERS).map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => applyStarter(starter)}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/70 px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted/40"
                >
                  <span>{starter}</span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              ))}
            </div>
          </section>
        </aside> : null}

        <section aria-label={compact ? "Ask Athena" : undefined} aria-labelledby={compact ? undefined : "athena-workspace-heading"} className={cn("min-w-0 rounded-2xl border border-border/70 bg-card", sheetMode && "flex flex-1 flex-col")}>
          {!compact ? (
          <div className="border-b border-border/70 px-4 py-4 sm:px-5">
            <h2 id="athena-workspace-heading" className="font-heading text-lg font-semibold">Athena Workspace</h2>
            <p className="mt-1 text-sm text-muted-foreground">Tell me what you’re trying to build or fix, and I’ll turn it into TradeOS work.</p>
            <p className="mt-1 text-xs text-muted-foreground">{transport.conversationsEnabled ? "This conversation is preserved for your account; Athena can use earlier turns in it." : "Each submission is independent in this build; include the detail Athena needs in each request."}</p>
          </div>
          ) : null}

          {compact && canOfferScope ? (
            <div className="px-4 pt-4 sm:px-5 sm:pt-5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-accent-foreground">Athena · Operations partner</p>
              <h2 className="mt-2 font-heading text-xl font-semibold tracking-tight sm:text-2xl">Athena Workspace</h2>
              <p className="mt-1.5 text-sm leading-6 text-muted-foreground">Tell me what you’re trying to build or fix, and I’ll turn it into TradeOS work.</p>
              {startHere && startHere.length > 0 ? (
                <div className="mt-4">
                  <p className="text-sm text-muted-foreground">Start here: {startHere[0]}</p>
                  <ol className="mt-1.5 grid gap-1 text-sm text-muted-foreground">
                    {startHere.slice(0, 3).map((item, index) => (
                      <li key={`${index}-${item}`}>{String(index + 1).padStart(2, "0")} · {item}</li>
                    ))}
                  </ol>
                </div>
              ) : null}
              <p className="mt-4 text-xs font-semibold text-accent-foreground">Start something</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {(starters ?? STARTERS).map((starter) => (
                  <button
                    key={starter}
                    type="button"
                    onClick={() => { setDraft(starter); setSelectedStarter(starter); setDictated(null); }}
                    className="inline-flex min-h-11 items-center rounded-lg border border-border bg-background/70 px-3 py-2 text-left text-sm text-foreground transition-colors hover:border-primary/40 hover:bg-muted/40"
                  >
                    {starter}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className={cn("grid content-start gap-4 p-4 sm:p-5", compact ? "min-h-0" : "min-h-[28rem]", sheetMode && "flex-1")} aria-live="polite">
            {turns.length === 0 ? (
              compact ? null : <div className="flex min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-border/70 bg-muted/20 px-5 text-center">
                <div className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-accent-foreground">
                  <Sparkles className="size-5" aria-hidden="true" />
                </div>
                <h3 className="mt-4 font-heading text-lg font-semibold">Start with the work, not AI settings.</h3>
                <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                  Describe the job, ask what needs attention, or request a draft. Athena will use the authenticated TradeOS kernel and existing business-tool boundaries.
                </p>
                <p className="mt-2 max-w-md text-xs leading-5 text-muted-foreground">
                  {hasRecordScope(selectedScope)
                    ? "Scope: the attached record in Selected context travels with each request."
                    : "Scope: whole business — no record is attached to this page."}
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {(starters ?? STARTERS).map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => applyStarter(starter)}
                      className="inline-flex min-h-11 items-center rounded-lg border border-border bg-background/70 px-3 py-2 text-left text-sm text-foreground transition-colors hover:border-primary/40 hover:bg-muted/40"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">Starters fill the composer below. Nothing sends until you tap Send.</p>
              </div>
            ) : (
              turns.map((turn) =>
                turn.role === "user" ? (
                  <Fragment key={turn.id}>
                    <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-foreground px-4 py-3 text-sm leading-6 text-background">
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.15em] text-background/65">You</p>
                      {turn.text}
                      {turn.attachmentLabel ? <p className="mt-1 text-xs text-background/70">{turn.attachmentLabel}</p> : null}
                    </div>
                    {canCreateEstimate && estimateHandoffIdentity && turn.canAddToEstimate ? (
                      <div className="flex justify-end">
                        {contractorNotes.some((note) => note.id === turn.id) ? (
                          <span className="text-xs text-muted-foreground">Added to estimate notes</span>
                        ) : (
                          <Button type="button" size="sm" variant="outline" onClick={() => addNote(turn)}>
                            Add to estimate notes
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </Fragment>
                ) : turn.role === "error" ? (
                  <div key={turn.id} className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive" role="alert">
                    {turn.text}
                  </div>
                ) : turn.result ? (
                  <Fragment key={turn.id}>
                    <ResultCard
                      result={turn.result}
                      jobWriteTarget={jobWriteTarget}
                      canReviewApprovals={canReviewApprovals}
                      onRequestSaveNote={
                        jobWriteTarget && onSaveJobNote && pendingNote?.turnId !== turn.id
                          ? (summary) => setPendingNote({ turnId: turn.id, draft: summary })
                          : undefined
                      }
                    />
                    {pendingNote?.turnId === turn.id && jobWriteTarget && onSaveJobNote ? (
                      <AthenaConfirmationCard
                        mode="confirm-write"
                        jobTitle={jobWriteTarget.jobTitle}
                        jobNumber={jobWriteTarget.jobNumber}
                        draft={pendingNote.draft}
                        onConfirm={saveJobNote}
                        onClose={() => setPendingNote(null)}
                      />
                    ) : null}
                  </Fragment>
                ) : null
              )
            )}

            {compact && effectiveScope?.jobId ? <AthenaContextUsed result={latestResult} /> : null}

            {retrySubmission && !isSending ? (
              <div className="rounded-2xl border border-warning/30 bg-warning/10 p-4" role="alert">
                <p className="text-sm font-medium text-foreground">This request is safe to retry.</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  The original request key is preserved so Athena can reconcile the same operation instead of creating a duplicate.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() =>
                    void submitMessage(retrySubmission.message, {
                      idempotencyKey: retrySubmission.idempotencyKey,
                      addUserTurn: false,
                      selectedScope: retrySubmission.selectedScope,
                      photo: retrySubmission.photo,
                      dictation: retrySubmission.dictation,
                      conversationId: retrySubmission.conversationId,
                    })
                  }
                >
                  Retry safely
                </Button>
              </div>
            ) : null}

            {isSending ? (
              <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">Athena is working in TradeOS context…</span>
                <span className="ml-2">No optimistic business-state change is shown before the kernel returns.</span>
              </div>
            ) : null}
          </div>

          {/* DES-4 D4: while a Confirm Write card is open the composer drops
            its stickiness, so the card above it is never split around the
            composer with its actions under the Control Dock. */}
          {talkthroughMode && talkthroughEnabled ? (
            <section aria-label="Talk-through estimate" className="border-t border-border/70 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-heading text-base font-semibold">Talk-through estimate</h3>
                <Button type="button" size="sm" variant="outline" onClick={resetTalkthrough} disabled={talkthroughBusy}>
                  Start over
                </Button>
              </div>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                Give the scope in one go — dictate or type it below — and Athena puts the estimate
                on one review screen. Adjust in plain words (&ldquo;remove wallpaper entirely&rdquo;,
                &ldquo;carpet 5 hours&rdquo;). Nothing is sent to the customer here; sending stays yours.
              </p>
              {!manualDiscountEnabled ? (
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  Stated-total discounts (&ldquo;make it 800&rdquo;) are not enabled in this
                  environment yet, in chat or the builder — Athena will say so rather than set one.
                </p>
              ) : null}
              {talkthroughError ? <p role="alert" className="mt-3 text-sm text-destructive">{talkthroughError}</p> : null}
              {talkthroughReview?.state === "blockers" ? (
                <div className="mt-4 rounded-xl border border-border/70 bg-background/70 p-4">
                  <p className="text-sm font-semibold">One round of questions — answer them together below:</p>
                  <ul className="mt-2 grid gap-1 text-sm text-muted-foreground">
                    {talkthroughReview.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
                  </ul>
                </div>
              ) : null}
              {talkthroughReview && talkthroughReview.lines.length > 0 && !talkthroughPlan ? (
                <div className="mt-4">
                  <AthenaTalkthroughReview
                    embedded
                    customerName={talkthroughReview.customerName}
                    address={talkthroughReview.address}
                    lines={talkthroughReview.lines}
                    exclusions={talkthroughReview.exclusions}
                    grossTotal={talkthroughReview.grossTotal}
                    discountAmount={talkthroughReview.discountAmount}
                    total={talkthroughReview.total}
                    warnings={talkthroughReview.warnings}
                    confirmDisabled={talkthroughBusy || talkthroughReview.state !== "review"}
                    hideMoney={talkthroughReview.state === "blockers"}
                    onConfirm={() => void runTalkthrough([...talkthroughTurns, { kind: "confirm" }])}
                    onEditLine={(index) => {
                      const line = talkthroughReview.lines[index];
                      const keyword = ["carpet", "toilets", "knee", "countertops", "vanities", "appliances", "flooring", "sweep", "contents"]
                        .find((word) => line.description.toLowerCase().includes(word))
                        ?? line.description.split(/\s+/)[0].toLowerCase();
                      setDraft(`${keyword} ${line.hours} hours`);
                    }}
                  />
                </div>
              ) : null}
              {talkthroughPlan ? (
                <div className="mt-4 rounded-xl border border-primary/25 bg-primary/5 p-4" role="status">
                  <p className="text-sm font-semibold">
                    Builder write plan ready — {talkthroughPlan.lines.length} lines, total ${talkthroughPlan.total.toFixed(2)}.
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    Nothing has been saved or sent. Draft creation in the builder is the next
                    staging-proved step; the send gate stays contractor-only.
                  </p>
                  <pre className="mt-3 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">{talkthroughPlan.customerText}</pre>
                </div>
              ) : null}
            </section>
          ) : null}

          <form onSubmit={onSubmit} className={cn("border-t border-border/70 bg-card/95 p-4 sm:p-5", !compact && !pendingNote && "sticky bottom-[var(--control-dock-clearance)] backdrop-blur", compact && stickyComposer && !pendingNote && "sticky bottom-0 backdrop-blur", sheetMode && "mt-auto")}>
            {compact ? (
              <>
                <div className="flex items-start gap-3">
                  {/* Plain img, not next/image: the component-test harness
                    bundles this workspace in a plain webpack bundle with no
                    `process` global, and next/image reads `process` at module
                    evaluation (use-image-config), which unmounts the whole
                    Today page there. A fixed 40px static mark needs no
                    optimizer. */}
                  {/* eslint-disable-next-line @next/next/no-img-element -- see comment above */}
                  <img src="/brand/mark-copper-1024.png" alt="" width={40} height={40} className="mt-1 shrink-0 rounded-lg border border-border" />
                  <div className="min-w-0 flex-1">
                    <label htmlFor="athena-message" className="sr-only">Ask Athena</label>
                    <Textarea
                      id="athena-message"
                      value={draft}
                      onChange={(event) => {
                        setDraft(event.target.value);
                        setSelectedStarter(null);
                        if (dictated && event.target.value !== dictated.text) setDictated(null);
                      }}
                      placeholder={talkthroughMode ? "Give the scope in one go — customer, address, rate, work…" : composerPlaceholder ?? "Ask about your work…"}
                      maxLength={4000}
                      rows={2}
                      disabled={isSending || isSavingNote}
                    />
                  </div>
                </div>
                {scopeOverride ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {scopeOverride ? (
                      <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-foreground">
                        {scopeLabel(scopeOverride.scope)} · {scopeOverride.label}
                        <button type="button" aria-label="Remove attached scope" onClick={() => setScopeOverride(null)} className="flex min-h-6 min-w-6 items-center justify-center rounded-full hover:bg-primary/20">
                          <X size={14} aria-hidden="true" />
                        </button>
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {scopePickerOpen ? (
                  <div className="mt-3 rounded-xl border border-border/70 bg-background/70 p-2" role="group" aria-label="Attach scope">
                    <button type="button" onClick={() => { setScopeOverride(null); setScopePickerOpen(false); }} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted/60">
                      <span>Whole business</span><span className="text-xs text-muted-foreground">No record attached</span>
                    </button>
                    {(scopeOptions ?? []).length === 0 ? (
                      <p className="px-3 py-2 text-xs leading-5 text-muted-foreground">No records loaded for today. Ask about the whole business.</p>
                    ) : (
                      (["job", "project", "customer", "estimate", "invoice"] as const).map((kind) => {
                        const options = (scopeOptions ?? []).filter((option) => option.kind === kind);
                        if (options.length === 0) return null;
                        return (
                          <div key={kind} className="mt-2 border-t border-border/60 pt-2 first:mt-0 first:border-t-0 first:pt-0">
                            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{kind === "job" ? "Jobs" : kind === "project" ? "Projects" : kind === "customer" ? "Customers" : kind === "estimate" ? "Estimates" : "Invoices"}</p>
                            {options.map((option) => (
                              <button key={`${option.kind}:${option.id}`} type="button" onClick={() => { setScopeOverride(option); setScopePickerOpen(false); }} className="flex min-h-11 w-full flex-col items-start justify-center gap-0.5 rounded-lg px-3 py-2 text-left hover:bg-muted/60">
                                <span className="text-sm font-medium">{option.label}</span>
                                <span className="text-xs text-muted-foreground">{option.detail}</span>
                              </button>
                            ))}
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : null}
                {canOfferScope ? (
                  <Button type="button" className="mt-3" variant="outline" size="sm" disabled={isSending || isSavingNote} aria-expanded={scopePickerOpen} onClick={() => setScopePickerOpen((open) => !open)}>
                    <Layers size={15} aria-hidden="true" /> Add scope
                  </Button>
                ) : null}
                {canOfferScope ? <p className="mt-3 text-xs leading-5 text-muted-foreground">{transport.conversationsEnabled ? "Selected scope and your authenticated permissions travel with this request; earlier turns in this conversation are preserved for your account." : "Each submission is independent in this build. Selected scope and your authenticated permissions travel with this request; prior response text does not."}</p> : null}
                {transportNotice ? <p role="status" className="mt-2 text-xs leading-5 text-muted-foreground">{transportNotice}</p> : null}
              </>
            ) : (
              <>
                <label htmlFor="athena-message" className="sr-only">Ask Athena</label>
                <Textarea
                  id="athena-message"
                  value={draft}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setSelectedStarter(null);
                    if (dictated && event.target.value !== dictated.text) setDictated(null);
                  }}
                  placeholder={talkthroughMode ? "Give the scope in one go — customer, address, rate, work…" : composerPlaceholder ?? (selectedScope ? "Ask about the selected TradeOS work…" : "Ask Athena about your business or describe work to estimate…")}
                  maxLength={4000}
                  rows={3}
                  disabled={isSending || isSavingNote}
                />
              </>
            )}
            <input ref={fileInputRef} type="file" accept="image/*" aria-label="Add a photo" className="hidden" onChange={(event) => {
              void addPhoto(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }} />
            {photo ? (
              <div className="mt-3 flex items-center gap-3 rounded-lg border border-border p-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element -- local preview from the in-memory attachment */}
                <img src={`data:image/jpeg;base64,${photo.data}`} alt="" width={44} height={44} className="size-11 rounded object-cover" />
                <div className="min-w-0 grow">
                  <p className="truncate text-sm font-medium">{photo.name}</p>
                  <p className="text-xs text-muted-foreground">Sent to Gemini for photo analysis when you tap Send.</p>
                </div>
                <button type="button" className="grid size-11 shrink-0 place-items-center rounded hover:bg-muted" aria-label="Remove photo" onClick={() => setPhoto(null)}>
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            ) : null}
            {photoError ? <p role="alert" className="mt-2 text-sm text-destructive">{photoError}</p> : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" disabled={isSending || isSavingNote || photoBusy} onClick={() => fileInputRef.current?.click()}>
                <ImagePlus size={15} aria-hidden="true" /> {photoBusy ? "Preparing photo…" : "Add photo"}
              </Button>
              <AthenaDictation disabled={isSending || isSavingNote} onListeningChange={setDictating} onTranscript={(text, provenance) => {
                setDraft((current) => {
                  const next = [current.trimEnd(), text].filter(Boolean).join(" ").slice(0, 4000);
                  // Provenance covers the whole draft only when the draft
                  // is exactly the dictated text; typed prefix text makes
                  // this a text send (server enforces transcript match).
                  setDictated(current.trim() ? null : { text: next, provenance });
                  return next;
                });
                setSelectedStarter(null);
              }} />
              {talkthroughEnabled ? (
                <Button
                  type="button"
                  variant={talkthroughMode ? "default" : "outline"}
                  size="sm"
                  aria-pressed={talkthroughMode}
                  disabled={isSending || isSavingNote || talkthroughBusy}
                  onClick={() => setTalkthroughMode((mode) => !mode)}
                >
                  Talk-through estimate
                </Button>
              ) : null}
              <Button type="submit" className="ml-auto" disabled={isSending || isSavingNote || photoBusy || dictating || talkthroughBusy || (!photo && !draft.trim())}>
                {talkthroughBusy ? "Working…" : isSending ? "Working…" : talkthroughMode ? (talkthroughTurns.length ? "Update estimate" : "Build estimate") : "Send"}
              </Button>
            </div>
          </form>
        </section>

        {!compact ? <aside aria-label={trustRailEnabled ? "Response context and trust" : undefined} className="grid content-start gap-4">
          <section className="rounded-2xl border border-border/70 bg-card p-4">
            {trustRailEnabled ? <AthenaTrustRail result={latestResult} /> : (
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Trust</p>
            )}
            <div className={cn("mt-4 grid gap-3", trustRailEnabled && "border-t border-border/70 pt-3")}>
              <div>
                <p className="text-sm font-medium">Selected scope</p>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{scopeLabel(selectedScope)} request context is sent to the kernel.</p>
              </div>
              <div className="border-t border-border/60 pt-3">
                <p className="text-sm font-medium">Write path</p>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                  {jobWriteTarget
                    ? "Job notes save only after you confirm them here, through the existing Job note service. Business changes remain behind registered Athena tools and existing service permissions."
                    : "Business changes remain behind registered Athena tools and existing service permissions."}
                </p>
              </div>
              <div className="border-t border-border/60 pt-3">
                <p className="text-sm font-medium">Authority</p>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">Customers, Projects, Jobs, estimates, invoices, and other domain services remain the source of truth.</p>
              </div>
            </div>
          </section>

        </aside> : null}
      </div>
    </div>
  );
}
