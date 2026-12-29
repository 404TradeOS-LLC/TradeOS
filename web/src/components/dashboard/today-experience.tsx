"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { ArrowRight, BriefcaseBusiness, CheckCheck, ChevronRight, ClipboardList, Clock3, ExternalLink, Filter, MapPin, RefreshCw, Search, ShieldCheck, WifiOff, X } from "lucide-react";
import { AthenaWorkspace } from "@/components/athena/athena-workspace";
import { buildAthenaScopeOptions } from "@/lib/athena-scope-options";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { AttentionItem } from "./attention-item";
import { TodayHero, TodayHeroAction } from "./today-hero";
import { buildTodayHeroStatus } from "./today-hero-model";
import { useTodayHeroStyle } from "@/lib/use-today-hero-style";
import { Button, buttonVariants } from "@/components/ui/button";
import { canUseUniversalCreate } from "@/lib/universal-create-access";
import { buildUniversalCreateHref } from "@/lib/universal-create";
import { buildDayMapPins } from "@/lib/today-map";
import { DayMap } from "./day-map";
import { formatTimelineTimeRange } from "./today-timeline-label";
import { formatInvoiceCurrency } from "@/lib/document-workflow";
import type { TodayData, TodayAttentionItem, TodayWorkItem } from "@/lib/today-model";
import { TodayTaskEditor } from "./today-task-editor";
import { canUpdateTodayTask, type TodayTaskStatus } from "@/lib/today-task-actions";
import type { TodayTaskTarget } from "@/lib/today-model";
import { cn } from "@/lib/utils";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { LifecycleLine } from "@/components/motion/lifecycle-line";
import { JOB_LIFECYCLE_STAGES, jobLifecycle } from "@/lib/motion/adapters";
import "./today-experience.css";

type View = "today" | "attention" | "work";
type Selection = { task?: TodayTaskTarget; title: string; context: string; href: string; action: string; status?: string; assignee?: string | null; dueAt?: string | null; source?: string };
function localTime(value: string | null | undefined, timeZone: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Unscheduled";
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
}
function localDate(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(new Date(value));
}
function AttentionQueueSummary({ data }: { data: TodayData }) {
  const categories = [
    { id: "invoices", source: "Invoices", label: "Overdue invoices" },
    { id: "proposals", source: "Proposals", label: "Stale proposals" },
  ];
  const visible = categories.filter(({ id }) =>
    data.sources.some((source) => source.id === id && source.state !== "restricted"),
  );
  if (!visible.length) return null;

  // The headline states a total only when the attention stat knows it.
  // When a source is unavailable the stat is null (same condition as the
  // badge's "—"), so the loaded count is labelled as loaded, never
  // presented as a complete total.
  const attentionTotal = data.stats.find((s) => s.id === "attention")?.value;
  const loaded = data.attention.length;
  const headline = attentionTotal == null
    ? `${loaded} loaded ${loaded === 1 ? "thing" : "things"} actually waiting on you`
    : `${loaded} ${loaded === 1 ? "thing" : "things"} actually waiting on you`;

  return (
    <aside className="today-panel today-queue-summary" aria-label="Queue summary">
      <div className="today-panel-heading"><h2>Queue summary</h2></div>
      <div className="space-y-4 p-4 text-sm">
        <p>{headline}</p>
        <dl className="space-y-2">
          {visible.map(({ id, source, label }) => {
            const count = data.attention.filter((item) => item.source === source && (id !== "proposals" || item.status !== "Unsigned")).length;
            const state = data.sources.find((entry) => entry.id === id)?.state;
            const partial = state === "partial" || data.sources.some((entry) =>
              entry.id === `${id}-coverage` && entry.state === "partial",
            );
            return (
              <div key={id} className="flex justify-between gap-3">
                <dt>{label}</dt>
                <dd className="text-right tabular-nums">{state === "unavailable" ? "Unavailable" : partial ? `${count} loaded` : count}</dd>
              </div>
            );
          })}
        </dl>
        <div className="border-t border-border pt-3">
          <h3 className="font-medium">Ordering</h3>
          <p className="mt-1 text-xs text-muted-foreground">Urgency first, then earliest date. Overdue invoices are oldest first, and stale proposals precede other unsigned proposals.</p>
        </div>
      </div>
    </aside>
  );
}

function AttentionRow({ item, onOpen }: { item: TodayAttentionItem; onOpen: (item: Selection) => void }) {
  const severity = item.priority === "urgent" ? "urgent" : item.priority === "high" ? "action" : "info";
  const status = item.priority === "urgent" ? "Urgent" : item.priority === "high" ? "Needs action" : "Review";
  const invoiceDetails = item.balanceDue != null && item.dueAt
    ? `${formatInvoiceCurrency(item.balanceDue)} due · due date ${localDate(item.dueAt, "UTC")}`
    : null;
  return <AttentionItem title={item.title} description={[item.context, invoiceDetails].filter(Boolean).join(" · ")} meta={`${item.source}${item.assignee ? ` · ${item.assignee}` : ""}`} severity={severity} status={item.balanceDue != null || item.source === "Proposals" ? item.status ?? status : status} action={item.action} actionHref={item.directAction ? item.href : undefined} onAction={() => onOpen(item)} />;
}
function WorkRow({ item, onOpen, timeZone, showDate = false }: { item: TodayWorkItem; onOpen: (item: Selection) => void; timeZone: string; showDate?: boolean }) {
  return <li><button type="button" className="today-work-row" onClick={() => onOpen({ ...item, action: item.kind === "task" ? "Open task workspace" : "Open work", source: item.kind })}>
    <time className="w-20 shrink-0 text-xs text-muted-foreground">{showDate && item.start ? <span className="mb-1 block font-medium text-accent-foreground">{localDate(item.start, timeZone)}</span> : null}{localTime(item.start, timeZone)}</time>
    <span className={cn("today-record-icon", item.kind === "task" ? "text-warning bg-warning/10" : "text-primary bg-primary/10")}>{item.kind === "task" ? <ClipboardList size={18} /> : item.kind === "visit" ? <MapPin size={18} /> : <BriefcaseBusiness size={18} />}</span>
    <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{item.title}</span><span className="mt-1 block text-xs leading-5 text-muted-foreground">{item.context}</span><span className="text-xs text-muted-foreground">{item.assignee || "Unassigned"} · {item.status.replaceAll("_", " ")}</span></span><ChevronRight className="shrink-0 text-muted-foreground" size={16} />
  </button></li>;
}
function Timeline({ work, timeZone, onOpen, weather, crewGps }: { work: TodayWorkItem[]; timeZone: string; onOpen: (item: Selection) => void; weather?: ReactNode; crewGps?: ReactNode }) {
  const scheduled = work.filter(item => item.start && Number.isFinite(Date.parse(item.start)));
  const pins = buildDayMapPins(work);
  return <section className="today-panel"><div className="today-panel-heading"><div><h2>Day timeline</h2><p>Scheduled work · {timeZone}</p></div></div>
    {pins.length ? <DayMap pins={pins} timeZone={timeZone} /> : null}
    {weather}
    {crewGps}
    {scheduled.length ? <div className="today-timeline" tabIndex={0} aria-label="Scrollable daily timeline"><div className="today-timeline-inner">
      <div className="today-hours">{[0,4,8,12,16,20,24].map(hour => <span key={hour}>{hour === 0 || hour === 24 ? 12 : hour > 12 ? hour - 12 : hour}{hour >= 12 && hour < 24 ? " PM" : " AM"}</span>)}</div>
      {scheduled.map(item => {
        const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(item.start!));
        const hour = Number(parts.find(p => p.type === "hour")?.value) + Number(parts.find(p => p.type === "minute")?.value) / 60;
        const start = Math.min(96, Math.max(0, hour / 24 * 100));
        const minutes = item.end ? (Date.parse(item.end) - Date.parse(item.start!)) / 60000 : 60;
        const width = Math.min(100 - start, Math.max(8, Math.min(100, minutes / 1440 * 100)));
        return <div className="today-timeline-lane" key={item.id}><button type="button" style={{ marginLeft: `${start}%`, width: `${width}%` }} className="today-timeline-block" title={`${item.title} · ${localTime(item.start, timeZone)}${item.end ? ` – ${localTime(item.end, timeZone)}` : ""}`} onClick={() => onOpen({ ...item, action: "Open scheduled work", source: item.kind })}><span>{item.title}</span><small>{formatTimelineTimeRange(item.start, item.end, timeZone)}</small></button></div>;
      })}
    </div></div> : <p className="today-empty">No scheduled work is available in this view. Open Schedule to coordinate the next job.</p>}
    <Link className="today-panel-footer" href="/dispatch">Open full dispatch <ArrowRight size={15} /></Link>
  </section>;
}
function ContextWorkspace({ selected, onClose, timeZone, role, online, onTaskSaved }: { selected: Selection | null; onClose: () => void; timeZone: string; role: string; online: boolean; onTaskSaved: (status: TodayTaskStatus) => void }) {
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useBodyScrollLock(Boolean(selected));
  useEffect(() => {
    if (selected && !ref.current?.open) ref.current?.showModal();
    if (!selected && ref.current?.open) ref.current.close();
  }, [selected]);
  // Today work items carry a plain status string, not a validated job
  // status, so the line renders only for job items whose status maps
  // exactly onto the linear job lifecycle. Tasks, visits, and any other
  // status keep the existing status text alone.
  const jobLifecycleState = selected?.source === "job" ? jobLifecycle(selected.status ?? "") : null;
  return <dialog ref={ref} className="today-dialog" aria-labelledby="today-context-title" onClose={onClose} onCancel={event => { if (saving) event.preventDefault(); }} onClick={event => { if (!saving && event.target === event.currentTarget) onClose(); }}>
    {selected ? <div className="today-context"><div className="flex items-start justify-between gap-4"><div><p className="today-eyebrow">{selected.source || "Work"} workspace</p><h2 id="today-context-title" className="mt-3 font-heading text-2xl font-semibold">{selected.title}</h2></div><button type="button" autoFocus disabled={saving} onClick={onClose} aria-label="Close workspace" className="today-icon-button"><X size={20} /></button></div><p className="mt-5 text-sm leading-7 text-muted-foreground">{selected.context}</p><dl className="my-6 grid grid-cols-2 gap-5 rounded-xl border border-border p-4 text-sm"><div><dt className="text-xs text-muted-foreground">Responsible party</dt><dd className="mt-1">{selected.assignee || "Not assigned"}</dd></div><div><dt className="text-xs text-muted-foreground">Status</dt><dd className="mt-1 capitalize">{selected.status?.replaceAll("_", " ") || "Requires review"}</dd></div>{selected.dueAt ? <div><dt className="text-xs text-muted-foreground">Due</dt><dd className="mt-1">{localDate(selected.dueAt, selected.task || ["task", "tasks", "job tasks"].includes(selected.source?.toLowerCase() || "") ? "UTC" : timeZone)}</dd></div> : null}</dl>{jobLifecycleState ? <div className="mt-6"><LifecycleLine label="Job progress" stages={JOB_LIFECYCLE_STAGES} current={jobLifecycleState.current} completed={jobLifecycleState.completed} /></div> : null}{selected.task && canUpdateTodayTask(role, selected.task) ? <TodayTaskEditor key={selected.task.taskId} task={selected.task} online={online} onBusy={setSaving} onSaved={onTaskSaved} /> : null}<Link href={selected.href} aria-disabled={saving || undefined} onClick={event => { if (saving) event.preventDefault(); else onClose(); }} className={buttonVariants({ className: "w-full min-h-11" })}>{selected.action}<ExternalLink size={16} /></Link><p className="mt-4 text-xs leading-6 text-muted-foreground">Review details, history, and permitted actions in the source workspace. Today refreshes from saved records; an item stays open until its source is resolved.</p></div> : null}
  </dialog>;
}
export function TodayExperience({ data, initialView = "today", weather, crewGps }: { data: TodayData; initialView?: View; weather?: ReactNode; crewGps?: ReactNode }) {
  const router = useRouter();
  const [pending, refresh] = useTransition();
  const [selected, setSelected] = useState<Selection | null>(null);
  const [taskFeedback, setTaskFeedback] = useState<string | null>(null);
  const attentionSearchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [priority, setPriority] = useState("all");
  const [assignee, setAssignee] = useState("all");
  const [workKind, setWorkKind] = useState("all");
  const [online, setOnline] = useState(true);
  const [now, setNow] = useState(data.generatedAt);
  const heroStyle = useTodayHeroStyle(data.viewer.userId);
  useEffect(() => {
    const connection = () => setOnline(navigator.onLine);
    const tick = () => { setNow(new Date().toISOString()); if (navigator.onLine && document.visibilityState === "visible" && !refDialogOpen()) refresh(() => router.refresh()); };
    connection();
    window.addEventListener("online", connection); window.addEventListener("offline", connection);
    const timer = window.setInterval(tick, 60_000);
    return () => { clearInterval(timer); window.removeEventListener("online", connection); window.removeEventListener("offline", connection); };
  }, [router]);
  const timeZone = data.viewer.timeZone;
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(new Date(now)));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const unavailable = data.sources.filter(s => s.state === "unavailable" || s.state === "partial");
  const attentionCount = data.stats.find(s => s.id === "attention")?.value;
  const attentionBadge = attentionCount == null ? "—" : String(attentionCount);
  const stale = Date.parse(now) - Date.parse(data.generatedAt) > 180_000;
  const roleLabel = data.viewer.presentation === "owner" ? "Owner" : data.viewer.presentation === "office" ? "Office manager" : "Field crew";
  const attention = data.attention.filter(item => (source === "all" || item.source === source) && (priority === "all" || item.priority === priority) && (assignee === "all" || item.assignee === assignee) && `${item.title} ${item.context} ${item.assignee || ""} ${item.action}`.toLowerCase().includes(query.toLowerCase()));
  const hasAttentionFilters = Boolean(query || source !== "all" || priority !== "all" || assignee !== "all");
  function clearQueueFilters() {
    setQuery("");
    setSource("all");
    setPriority("all");
    setAssignee("all");
    attentionSearchRef.current?.focus();
  }
  const restrictedSources = data.sources.filter(s => s.state === "restricted");
  const work = data.work.filter(item => workKind === "all" || item.kind === workKind);
  const next = data.attention[0] || data.progress[0];
  const allSources = [...new Set(data.attention.map(item => item.source))];
  const attentionSourceCounts = new Map<string, number>();
  for (const item of data.attention) attentionSourceCounts.set(item.source, (attentionSourceCounts.get(item.source) ?? 0) + 1);
  const assignees = [...new Set(data.attention.map(item => item.assignee).filter(Boolean))] as string[];
  // Focus order follows the canonical visual order at both widths.
  // Below 1024px Athena renders first (frame 1245:2446); at/above it
  // the hero and view nav sit above Athena (frame 1245:2492). CSS
  // pins the visual positions (flex order / grid areas) either way,
  // so the keyed blocks below are emitted in DOM order matching the
  // active breakpoint — keyboard focus never jumps backward around
  // the composer, and reordering preserves Athena composer state.
  const [desktopOverview, setDesktopOverview] = useState(false);
  // Reordering the keyed blocks moves their DOM nodes, which drops
  // focus from whatever was focused inside a moved block (e.g. the
  // Athena composer textarea crossing 1024px upward, hero/nav links
  // crossing downward). Capture the focused element before the
  // breakpoint state update and restore it after the reorder commits
  // if it is still connected and focus was actually lost.
  const focusRestoreRef = useRef<HTMLElement | null>(null);
  const desktopOverviewRef = useRef(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const sync = () => {
      if (query.matches === desktopOverviewRef.current) return;
      const active = document.activeElement;
      focusRestoreRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      desktopOverviewRef.current = query.matches;
      setDesktopOverview(query.matches);
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    const element = focusRestoreRef.current;
    focusRestoreRef.current = null;
    if (element?.isConnected && document.activeElement !== element) {
      element.focus({ preventScroll: true });
    }
  }, [desktopOverview]);
  const heroStatus = buildTodayHeroStatus(data.work, data.attention, data.sources);
  const heroBlock = initialView === "today" ? <TodayHero key="today-hero" style={heroStyle} eyebrow="Your day. Under control." dateLine={`${new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date(now))} · ${localTime(now, timeZone)}`} greetingLine={<><span className="font-medium text-foreground">{greeting}, {data.viewer.name}.</span>{" "}{attentionCount == null ? "Some attention sources are unavailable. Review the visible items before assuming everything is clear." : attentionCount > 0 ? `${attentionCount} items need attention. Start with the highest-priority action, then keep today's work moving.` : "No unresolved items in the available attention sources. Review today's work and your next commitments."}</>} photo={data.heroPhoto} status={heroStatus} formatCurrency={formatInvoiceCurrency} action={next ? <TodayHeroAction label={next.action} onClick={() => setSelected(next)} /> : <TodayHeroAction label="Review today’s work" href={data.viewer.presentation === "field" ? "/field" : "/dispatch"} />} /> : <div key="today-hero" className="py-4"><Link href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground">← Back to Today</Link><h1 className="mt-5 font-heading text-3xl font-semibold">{initialView === "attention" ? "Needs You" : "Today’s Work"}</h1><p className="mt-2 text-sm text-muted-foreground">{initialView === "attention" ? "Decisions and unresolved actions, ordered by urgency. Passive activity stays out of this queue." : "Scheduled work, assignments, and the next commitment."}</p></div>;
  const navBlock = <nav key="today-view-nav" className="today-view-nav" aria-label="Today views"><Link aria-current={initialView === "today" ? "page" : undefined} href="/dashboard">Overview</Link><Link aria-current={initialView === "attention" ? "page" : undefined} href="/dashboard/needs-you">Needs You <span>{attentionBadge}</span></Link><Link aria-current={initialView === "work" ? "page" : undefined} href="/dashboard/work">Today’s Work</Link><span className="ml-auto hidden text-xs text-muted-foreground sm:block">Snapshot {localTime(data.generatedAt, timeZone)}</span></nav>;
  const athenaBlock = initialView === "today" ? <div key="today-athena" className="today-athena">{data.athenaEnabled ? <AthenaWorkspace key={data.viewer.estimateHandoffIdentity ?? "no-estimate-handoff"} selectedScope={{ page: "/dashboard" }} scopeOptions={buildAthenaScopeOptions(data)} compact composerPlaceholder="Ask Athena about your business or describe work to estimate…" startHere={data.attention.slice(0, 3).map(item => item.action)} canCreateEstimate={canUseUniversalCreate("estimate", data.viewer.role, data.athenaEnabled)} estimateHandoffIdentity={data.viewer.estimateHandoffIdentity} /> : <div className="today-panel p-4 sm:p-5"><p className="text-sm text-muted-foreground">Athena is unavailable for this workspace. Your operational records remain available.</p></div>}</div> : null;
  return <div className={cn("today-experience", initialView === "today" && "today-overview")} aria-busy={pending}>
    <div className="today-page-toolbar"><div className="flex min-w-0 items-center gap-3"><span className="today-eyebrow">Command center</span><span className="today-role"><ShieldCheck size={12} />{roleLabel}</span></div><div className="flex items-center gap-2"><ThemeToggle /><button type="button" className="today-icon-button" disabled={pending || !online} onClick={() => refresh(() => router.refresh())} aria-label="Refresh Today"><RefreshCw size={17} className={pending ? "animate-spin" : ""} /></button></div></div>
    {/* All service notices share one stacking container: at >=1024px the
        overview grid assigns the container (not each notice) to the
        "notice" area, so simultaneous notices stack vertically instead
        of painting over one another in the same grid cell. */}
    <div className="today-service-notices">
    {taskFeedback ? <p role="status" className="today-service-notice"><CheckCheck size={16} />{taskFeedback}</p> : null}
    {!online ? <p role="status" className="today-service-notice"><WifiOff size={16} />Offline. Showing the last loaded records; reconnect before making changes.</p> : stale ? <p role="status" className="today-service-notice">This view may be stale. Refresh to load current records.</p> : null}
    {unavailable.length ? <details className="today-service-notice"><summary className="cursor-pointer">{unavailable.length} sources need a refresh · available records remain usable</summary><ul className="mt-2 space-y-2 text-xs">{unavailable.map(s => <li key={s.id}>{s.label}: {s.message || s.state}</li>)}</ul></details> : null}
    </div>
    {initialView === "today" && !desktopOverview ? [athenaBlock, heroBlock, navBlock] : [heroBlock, navBlock, athenaBlock]}
    {initialView === "today" ? <section aria-label="Operational indicators" className="today-panel today-stats-panel"><div className="today-panel-heading"><div><h2>Operational indicators</h2><p>Active jobs · tasks due · approvals · conflicts</p></div></div><ul className="today-stats">{data.stats.map((stat) => <li key={stat.id}><Link href={stat.href} className="today-stat"><span className="tabular-nums">{stat.value == null ? "—" : stat.value} · {stat.label}</span><span className={cn("today-stat-helper", stat.helperScope && "today-stat-helper-scope")}>{stat.helper}</span><ChevronRight className="ml-auto shrink-0 text-muted-foreground" size={14} /></Link></li>)}</ul></section> : null}
    <div className={cn("today-main-grid", initialView !== "today" && "today-main-grid-expanded", initialView === "attention" && "today-attention-grid")}>
      {initialView !== "work" ? <section id="needs-you-panel" className="today-panel today-attention"><div className="today-panel-heading"><div><h2>Needs You <span className="today-count">{attentionBadge}</span></h2><p>Unresolved actions · loaded records</p></div>{/* One Needs You door (Dec 27 pages audit): the Today view switcher above. No duplicate panel link here, and no global nav entry. */}{initialView === "attention" ? <Filter size={17} className="text-muted-foreground" /> : null}</div>
        {initialView === "attention" ? <div className="today-queue-filters"><label className="today-search"><Search size={16} /><input ref={attentionSearchRef} aria-label="Search attention items" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search work, customer, or action…" /></label><div className="flex flex-wrap gap-2"><div className="today-work-tabs today-queue-sources basis-full" role="group" aria-label="Filter by source">{["all", ...allSources].map((value) => <button key={value} type="button" aria-pressed={source === value} onClick={() => setSource(value)}>{value === "all" ? "All sources" : value} <span aria-hidden="true">({value === "all" ? data.attention.length : attentionSourceCounts.get(value) ?? 0})</span></button>)}</div><select aria-label="Filter by priority" value={priority} onChange={e => setPriority(e.target.value)}><option value="all">All priorities</option><option value="urgent">Urgent</option><option value="high">High</option><option value="medium">Medium</option></select><select aria-label="Filter by assignee" value={assignee} onChange={e => setAssignee(e.target.value)}><option value="all">All assignees</option>{assignees.map(s => <option key={s}>{s}</option>)}</select></div><p className="text-xs text-muted-foreground" role="status">{attention.length} matching loaded records</p></div> : null}
        {attention.length ? (
          <ul>{attention.slice(0, initialView === "today" ? 4 : undefined).map(item => <AttentionRow key={item.id} item={item} onOpen={setSelected} />)}</ul>
        ) : (
          <div className="today-empty">
            <CheckCheck aria-hidden="true" className="mb-3 text-primary" size={24} />
            <p>{hasAttentionFilters ? "No items match these filters." : unavailable.length ? "No attention items loaded from the available sources. Check source status above." : "Nothing is waiting on you in the available sources."}</p>
            {initialView === "attention" && hasAttentionFilters && (
              <Button
                type="button"
                variant="outline"
                className="mt-3 min-h-11 scroll-mb-24 px-4"
                onFocus={event => event.currentTarget.scrollIntoView({ block: "nearest" })}
                onClick={clearQueueFilters}
              >
                All actions
              </Button>
            )}
          </div>
        )}
      </section> : null}
      {initialView !== "attention" ? <section className="today-panel today-work"><div className="today-panel-heading"><div><h2>Today’s Work</h2><p>{data.viewer.presentation === "field" ? "Your assigned field work" : "Jobs, tasks, and site visits"}</p></div><Link href="/dispatch">Schedule <ChevronRight size={14} /></Link></div><div className="today-work-tabs" role="group" aria-label="Filter today's work">{([["all", "All"], ["job", "Jobs"], ...(data.viewer.presentation !== "field" || data.work.some(item => item.kind === "task") ? [["task", "Tasks"]] : []), ...(data.work.some(item => item.kind === "visit") ? [["visit", "Site visits"]] : [])]).map(([value,label]) => <button type="button" aria-pressed={workKind === value} onClick={() => setWorkKind(value)} key={value}>{label}</button>)}</div>{work.length ? <ul>{work.slice(0, initialView === "today" ? 6 : undefined).map(item => <WorkRow key={item.id} item={item} timeZone={timeZone} onOpen={setSelected} />)}</ul> : <p className="today-empty">No {workKind === "all" ? "work" : workKind === "visit" ? "site visits" : `${workKind}s`} loaded for this view.</p>}<Link href={data.viewer.presentation === "field" ? "/field" : "/dispatch?view=all&status=unscheduled"} className="today-panel-footer">{data.viewer.presentation === "field" ? "Open my field day" : "Review unscheduled work"}<ArrowRight size={15} /></Link></section> : null}
      {initialView === "attention" ? <AttentionQueueSummary data={data} /> : null}
    </div>
    {initialView !== "attention" ? <div className="today-timeline-wrap"><Timeline work={work} timeZone={timeZone} onOpen={setSelected} weather={weather} crewGps={crewGps} /></div> : null}
    {initialView !== "attention" && data.upcoming?.length ? <section className="today-panel today-coming mt-4"><div className="today-panel-heading"><div><h2>Coming up</h2><p>Next commitments in the organization week</p></div><Link href="/dispatch?mode=week">View week <ChevronRight size={14} /></Link></div><ul>{data.upcoming.slice(0, 6).map(item => <WorkRow key={item.id} item={item} onOpen={setSelected} timeZone={timeZone} showDate />)}</ul></section> : null}
    {initialView === "today" && data.progress.length ? <section className="today-panel today-progress-panel mt-4"><div className="today-panel-heading"><div><h2>Continue working</h2><p>Normal progression, ready when you are</p></div></div><div className="today-progress">{data.progress.slice(0, 4).map(item => <button type="button" key={item.id} onClick={() => setSelected(item)}><span className="text-xs text-muted-foreground">{item.source}</span><span className="mt-2 block text-sm font-medium">{item.title}</span><span className="mt-3 flex items-center gap-2 text-xs text-accent-foreground">{item.action}<ArrowRight size={14} /></span></button>)}</div></section> : null}

    <section className="today-quick-create" aria-label="Quick create"><p className="today-eyebrow">Start something</p><div className="mt-1 flex flex-wrap items-center">{(["estimate", "job", "customer", "invoice", "task"] as const).filter(kind => canUseUniversalCreate(kind, data.viewer.role, data.athenaEnabled)).map((kind, index) => <span key={kind} className="inline-flex items-center">{index > 0 ? <span aria-hidden="true" className="text-muted-foreground">·</span> : null}<Link className="today-create-link" href={buildUniversalCreateHref(kind, "/dashboard")}>New {kind}</Link></span>)}</div></section>
    {restrictedSources.length ? <details className="mt-5 rounded-lg border border-border p-4 text-xs text-muted-foreground"><summary className="cursor-pointer font-medium">Workspace capabilities and access</summary><ul className="mt-3 space-y-3">{restrictedSources.map(item => <li key={item.id}><span className="font-medium text-foreground">{item.label}. </span>{item.message}</li>)}</ul></details> : null}
    <footer className="today-footer mt-6 flex flex-wrap items-center justify-between gap-3 text-[10px] uppercase tracking-widest text-muted-foreground"><span>Contractor-built. Field-ready.</span><span className="flex items-center gap-2"><Clock3 size={12} />{timeZone} · refreshes every minute</span></footer>
    <ContextWorkspace selected={selected} onClose={() => setSelected(null)} timeZone={timeZone} role={data.viewer.role} online={online} onTaskSaved={status => { setTaskFeedback(`Task saved as ${status.replaceAll("_", " ")}. Refreshing operational records.`); setSelected(null); refresh(() => router.refresh()); }} />
  </div>;
}
function refDialogOpen() { return Boolean(document.querySelector("dialog[open]")); }
