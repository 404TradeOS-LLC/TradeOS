"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  CalendarPlus,
  ChevronRight,
  Clock3,
  ClipboardList,
  ClipboardPlus,
  ListChecks,
  FileText,
  LayoutGrid,
  MoreHorizontal,
  Palette,
  Plus,
  Receipt,
  Settings,
  ShieldAlert,
  Sparkles,
  UserPlus,
  Users,
} from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import { CommandPaletteTrigger } from "@/components/shared/global-command-palette";
import { KeyboardShortcutsOverlay } from "@/components/shared/keyboard-shortcuts-overlay";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { WorkspaceSwitcher } from "@/components/shared/workspace-switcher";
import type { WorkspaceMembership } from "@/lib/api";
import { MetalLogo } from "@/components/entry/metal-logo";
import { WhatsNewPopover } from "@/components/shared/whats-new-popover";
import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { clientFetch } from "@/lib/clientApi";
import { buildUniversalCreateHref, type UniversalCreateKind } from "@/lib/universal-create";
import { canUseUniversalCreate } from "@/lib/universal-create-access";
import { cn } from "@/lib/utils";

interface NavLink {
  href: string;
  label: string;
  icon: typeof LayoutGrid;
  shortLabel: string;
}

const PRIMARY_NAV_LINKS: NavLink[] = [
  { href: "/dashboard", label: "Today", shortLabel: "Today", icon: LayoutGrid },
  // One entry for the customer job (Dec 27 pages audit §8): the CRM landing
  // now embeds the customer directory, so there is no second "Customers"
  // secondary entry with the same icon. /customers redirects to /crm.
  { href: "/crm", label: "Customers", shortLabel: "Customers", icon: Users },
  { href: "/dispatch", label: "Schedule", shortLabel: "Schedule", icon: CalendarDays },
  { href: "/projects", label: "Projects", shortLabel: "Projects", icon: BriefcaseBusiness },
  { href: "/estimates", label: "Estimates", shortLabel: "Estimates", icon: FileText },
];

// Needs You deliberately has no entry here (Dec 27 pages audit): it is a
// Today subview, and its one door is the Today view switcher
// (today-experience.tsx). A second global entry here — plus the old
// "View all" panel link — made three doors to the same queue.
const SECONDARY_NAV_LINKS: NavLink[] = [
  { href: "/invoices", label: "Invoices", shortLabel: "Invoices", icon: Receipt },
  { href: "/costbook", label: "Costbook", shortLabel: "Costbook", icon: BookOpen },
  { href: "/brand-studio", label: "Brand Studio", shortLabel: "Brand", icon: Palette },
  { href: "/settings", label: "Settings", shortLabel: "Settings", icon: Settings },
];

// The field workspace (/field) had no nav entry at all (Dec 27 pages
// audit) — reachable only from Today cards and deep links. It is
// role-gated in the page itself to technician/owner/admin/dispatcher
// (manager and unknown roles get a denial state), so the entry is
// only rendered for those roles: never advertise a door that opens
// onto "not available for your account".
const FIELD_NAV_LINK: NavLink = {
  href: "/field",
  label: "Field",
  shortLabel: "Field",
  icon: ClipboardList,
};

const FIELD_NAV_ROLES = ["technician", "owner", "admin", "dispatcher"];

const TEAM_TIME_NAV_LINK: NavLink = {
  href: "/team-time",
  label: "Team & Time",
  shortLabel: "Team",
  icon: Clock3,
};

// Read-only release intelligence; direct server route continues to enforce
// the authenticated owner/admin role. Never render this for unknown/field roles.
const BETA_READINESS_NAV_LINK: NavLink = {
  href: "/beta-readiness",
  label: "Beta readiness",
  shortLabel: "Beta",
  icon: ShieldAlert,
};

const ATHENA_NAV_LINK: NavLink = {
  href: "/athena",
  label: "Athena",
  shortLabel: "Athena",
  icon: Sparkles,
};

const CREATE_LINK = { label: "Create" };

const CREATE_OPTIONS: Array<{
  kind: UniversalCreateKind;
  label: string;
  helper: string;
  icon: typeof FileText;
  featured: boolean;
}> = [
  { kind: "estimate", label: "New Estimate", helper: "Start with a plain-language scope and turn it into priced work.", icon: FileText, featured: true },
  { kind: "job", label: "New Job", helper: "Choose the Project this field Job belongs to.", icon: ClipboardPlus, featured: false },
  { kind: "customer", label: "New Customer", helper: "Add a customer and keep the relationship in one place.", icon: UserPlus, featured: false },
  { kind: "invoice", label: "New Invoice", helper: "Choose the Project that is ready to bill.", icon: Receipt, featured: false },
  { kind: "task", label: "New Task", helper: "Choose the Project and add a task, assignment, and due date.", icon: ListChecks, featured: false },
  { kind: "change-order", label: "Change Order", helper: "Choose the Project whose scope is changing.", icon: ClipboardPlus, featured: false },
  { kind: "schedule", label: "Schedule", helper: "Open real unscheduled work and place it on the schedule.", icon: CalendarPlus, featured: false },
  { kind: "athena", label: "Ask Athena", helper: "Open Athena with the current TradeOS page and Project context attached.", icon: Sparkles, featured: false },
];

// The 404TradeOS Control Dock keeps five thumb-reachable slots on mobile:
// Today, Schedule, Create, Work, and More (everything else, unchanged routes).
// It is the only primary navigation below 1900px — the header Primary nav
// only renders at min-[1900px] — so the dock hides exactly there
// (min-[1900px]:hidden on the <nav> below), never at md: hiding it at md
// would strand 768–1899px widths with no primary navigation at all.
// Walkthrough P3 (Dec 9, 2026): the dock rendered at 1920px desktop width.
const DOCK_LEFT_LINKS: NavLink[] = [
  { href: "/dashboard", label: "Today", shortLabel: "Today", icon: LayoutGrid },
  { href: "/dispatch", label: "Schedule", shortLabel: "Schedule", icon: CalendarDays },
];
const DOCK_RIGHT_LINK: NavLink = { href: "/projects", label: "Work", shortLabel: "Work", icon: BriefcaseBusiness };
// One bounded client retry for a transient capability failure. 5000ms,
// matching the layout's advisory budgets: the 1500ms retry aborted on
// the same slow production API that aborted the server lookup
// (2026-11-25), so the retry never got its chance to recover Athena.
const ATHENA_CAPABILITY_RETRY_TIMEOUT_MS = 5000;

function isActive(pathname: string, href: string) {
  if (href === "/dashboard") return pathname === href;
  // Customer detail/create still live under /customers/*; keep the merged
  // Customers entry lit there instead of showing no active nav.
  if (href === "/crm") return pathname.startsWith("/crm") || pathname.startsWith("/customers");
  return pathname.startsWith(href);
}

function formatBadgeCount(count: number) {
  return count > 9 ? "9+" : String(count);
}

/**
 * Small attention badge - real counts only (the Dispatch needsAttention
 * total the Dispatch page itself already surfaces), never a decorative dot.
 * The subtle pulse ring is the Control Dock's one "expand when something
 * needs attention" moment from the design brief; it's inert under
 * prefers-reduced-motion via the existing global override in globals.css.
 */
function NavBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="absolute -top-1 -right-1 flex" aria-hidden="true">
      <span className="absolute inline-flex size-full animate-pulse rounded-full bg-warning/60" />
      <span className="relative inline-flex min-w-3.5 items-center justify-center rounded-full bg-warning px-1 py-0.5 text-[9px] leading-none font-semibold text-warning-foreground">
        {formatBadgeCount(count)}
      </span>
    </span>
  );
}

function NavPill({
  link,
  pathname,
  onNavigate,
  badgeCount = 0,
}: {
  link: NavLink;
  pathname: string;
  onNavigate?: () => void;
  badgeCount?: number;
}) {
  const active = isActive(pathname, link.href);
  const Icon = link.icon;

  return (
    <Link
      href={link.href}
      aria-current={active ? "page" : undefined}
      aria-label={badgeCount > 0 ? `${link.label} — ${badgeCount} need attention` : undefined}
      onClick={onNavigate}
      className={cn(
        "inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring active:scale-[0.97]",
        active
          ? "border-primary/20 bg-primary/10 text-foreground shadow-[inset_0_1px_0_0_color-mix(in_oklch,var(--primary)_25%,transparent)]"
          : "border-transparent text-muted-foreground hover:border-border/80 hover:bg-background hover:text-foreground"
      )}
    >
      <span className="relative flex">
        <Icon className={cn("size-4", active ? "text-accent-foreground" : "text-muted-foreground")} aria-hidden="true" />
        <NavBadge count={badgeCount} />
      </span>
      <span>{link.label}</span>
    </Link>
  );
}

/** Render navigation for the current role and enabled capabilities. */
export function AppNav({
  email,
  currentRole = null,
  currentOrgId = null,
  workspaceMemberships = [],
  betaReadinessVisible = false,
  athenaEnabled = false,
  athenaCapabilityRetryKey = null,
  teamTimeEnabled = false,
  dispatchAttentionCount = null,
}: {
  email?: string | null;
  currentRole?: string | null;
  currentOrgId?: string | null;
  workspaceMemberships?: WorkspaceMembership[];
  // Server-resolved operator-organization eligibility (see (app)/layout.tsx).
  // The client must never decide this from role alone: a customer owner/admin
  // would otherwise see a link whose route always 404s for their org.
  betaReadinessVisible?: boolean;
  athenaEnabled?: boolean;
  athenaCapabilityRetryKey?: string | null;
  teamTimeEnabled?: boolean;
  dispatchAttentionCount?: number | null;
}) {
  const pathname = usePathname();
  // Field offline (dark): purge cached field days (customer
  // names/addresses) from this device before sign-out completes.
  // Queued photos stay count-only for their account. Bounded wait so
  // a wedged IndexedDB can never block signing out.
  const purgeFieldCacheThenSignOut = (event: FormEvent<HTMLFormElement>) => {
    const form = event.currentTarget;
    if (form.dataset.fieldCachePurged === "true") return;
    event.preventDefault();
    form.dataset.fieldCachePurged = "true";
    const purge = import("@/lib/field-photo-queue")
      .then((mod) => mod.purgeAllFieldDayCachesIfPresent())
      .catch(() => undefined);
    void Promise.race([
      purge,
      new Promise((resolve) => setTimeout(resolve, 800)),
    ]).then(() => form.requestSubmit());
  };
  const [mobileOpen, setMobileOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  // Which More button opened the sheet ("dock" below 1900px, "header" at
  // >=1900px where the dock is hidden), so focus returns to the opener.
  const [moreSheetOpener, setMoreSheetOpener] = useState<"dock" | "header">("dock");
  // The dispatch-attention badge refreshes from the dispatch summary
  // (Fluid plan 2.3): a cached query with the plan's 30 s staleTime
  // instead of an uncached mount fetch with cache: "no-store" — the old
  // fetch bypassed the proxy's browser cache too. AppNav sits OUTSIDE the
  // tenant provider (above the workspace-keyed boundary), so its QueryClient
  // is the root one that survives workspace switches: the key MUST carry
  // the orgId (unlike the tenant-provider keys, which are safe org-less
  // only because that client is discarded on switch). The badge is
  // advisory — the Dispatch page remains the source of truth — so a failed
  // refresh keeps the server-rendered count.
  const dispatchSummaryQuery = useQuery({
    queryKey: ["dispatch-summary-attention", currentOrgId ?? "unknown"],
    queryFn: () => clientFetch<{ needsAttention?: unknown }>("/jobs/dispatch-summary"),
    staleTime: 30_000,
  });
  const clientDispatchAttentionCount =
    typeof dispatchSummaryQuery.data?.needsAttention === "number"
      ? Math.max(dispatchSummaryQuery.data.needsAttention, 0)
      : null;
  const [clientAthenaCapability, setClientAthenaCapability] = useState<{ key: string; enabled: boolean } | null>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const dockMoreButtonRef = useRef<HTMLButtonElement>(null);
  const headerMoreButtonRef = useRef<HTMLButtonElement>(null);
  // Which More button opened the sheet, so focus returns to the visible
  // one: at >=1900px the dock (and its More button) is hidden and the
  // header More button is the only opener.
  const effectiveDispatchAttentionCount = clientDispatchAttentionCount ?? dispatchAttentionCount;
  const dispatchBadgeCount = Math.max(effectiveDispatchAttentionCount ?? 0, 0);
  const secondaryLinks = [
    ...(currentRole != null && FIELD_NAV_ROLES.includes(currentRole)
      ? [FIELD_NAV_LINK]
      : []),
    ...SECONDARY_NAV_LINKS,
    ...(teamTimeEnabled ? [TEAM_TIME_NAV_LINK] : []),
    ...(betaReadinessVisible ? [BETA_READINESS_NAV_LINK] : []),
  ];

  const effectiveAthenaEnabled = athenaCapabilityRetryKey
    ? clientAthenaCapability?.key === athenaCapabilityRetryKey && clientAthenaCapability.enabled
    : athenaEnabled;
  const primaryLinks = effectiveAthenaEnabled ? [...PRIMARY_NAV_LINKS, ATHENA_NAV_LINK] : PRIMARY_NAV_LINKS;
  const createOptions = CREATE_OPTIONS
    .filter((option) => canUseUniversalCreate(option.kind, currentRole, Boolean(effectiveAthenaEnabled)))
    .map((option) => ({ ...option, href: buildUniversalCreateHref(option.kind, pathname) }));

  useEffect(() => {
    if (!athenaCapabilityRetryKey) return;

    let cancelled = false;
    const retryKey = athenaCapabilityRetryKey;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      ATHENA_CAPABILITY_RETRY_TIMEOUT_MS
    );
    void clientFetch<{ kernelEnabled?: unknown }>("/api/v1/athena/capabilities", {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((capabilities) => {
        if (!cancelled) {
          setClientAthenaCapability({ key: retryKey, enabled: capabilities.kernelEnabled === true });
        }
      })
      .catch(() => {
        // Initial discovery already failed closed. One bounded client retry is
        // enough; direct /athena navigation still enforces the backend gate.
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [athenaCapabilityRetryKey]);

  useEffect(() => {
    const closeSheetOnHistoryNavigation = () => {
      setMobileOpen(false);
      setCreateOpen(false);
    };
    window.addEventListener("popstate", closeSheetOnHistoryNavigation);
    return () => window.removeEventListener("popstate", closeSheetOnHistoryNavigation);
  }, []);

  return (
    <>
    <header className="sticky top-0 z-40 border-b border-border/80 bg-background/85 backdrop-blur-xl supports-[backdrop-filter]:bg-background/75">
      <div className="mx-auto flex w-full max-w-[96rem] flex-col px-4 sm:px-6 lg:px-8">
        <div className="flex min-h-16 items-center justify-between gap-3 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/dashboard" className="flex min-w-0 items-center gap-3 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#222426] p-2 shadow-(--elev-1)">
                <MetalLogo variant="mark" className="size-full" />
              </span>
              <div className="min-w-0">
                <div className="truncate font-heading text-[1rem] font-semibold leading-none text-foreground">TradeOS</div>
                <div className="mt-1 truncate text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Contractor command center</div>
              </div>
            </Link>

            <nav className="hidden items-center gap-1.5 min-[1900px]:flex" aria-label="Primary">
              {primaryLinks.map((link) => (
                <NavPill
                  key={link.href}
                  link={link}
                  pathname={pathname}
                  badgeCount={link.href === "/dispatch" ? dispatchBadgeCount : 0}
                />
              ))}
              <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
              {/* Desktop More control (review P2 on this PR): hiding the
                  dock at >=1900px also hides its More button, the only
                  opener for the More sheet (secondary nav: Brand Studio,
                  Team & Time, Beta readiness). The header Primary nav only
                  renders primaryLinks, so without this button those
                  destinations would be unreachable by navigation at
                  desktop widths. Mirrors the dock More button: same sheet,
                  same toggle, focus returns to this button on close. */}
              <button
                ref={headerMoreButtonRef}
                type="button"
                aria-label={mobileOpen ? "Close more menu" : "Open more menu"}
                aria-haspopup="dialog"
                aria-expanded={mobileOpen}
                onClick={() => { setCreateOpen(false); setMoreSheetOpener("header"); setMobileOpen((value) => !value); }}
                className={cn(
                  "inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring active:scale-[0.97]",
                  mobileOpen
                    ? "border-primary/20 bg-primary/10 text-foreground shadow-[inset_0_1px_0_0_color-mix(in_oklch,var(--primary)_25%,transparent)]"
                    : "border-transparent text-muted-foreground hover:border-border/80 hover:bg-background hover:text-foreground"
                )}
              >
                <MoreHorizontal className={cn("size-4", mobileOpen ? "text-accent-foreground" : "text-muted-foreground")} aria-hidden="true" />
                <span>More</span>
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {effectiveAthenaEnabled ? (
              <Link
                href={buildUniversalCreateHref("athena", pathname)}
                aria-label="Ask Athena"
                aria-current={pathname === "/athena" ? "page" : undefined}
                title="Ask Athena"
                className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-2.5 text-foreground outline-none transition-colors hover:bg-primary/10 focus-visible:ring-3 focus-visible:ring-ring sm:px-3"
              >
                <Sparkles size={19} className="text-accent-foreground" aria-hidden="true" />
                <span className="hidden text-sm font-semibold sm:inline">Ask Athena</span>
              </Link>
            ) : null}
            <div className="hidden 2xl:block">
              <WhatsNewPopover />
            </div>

            <div className="hidden 2xl:block">
              <ThemeToggle />
            </div>

            <div className="hidden 2xl:block">
              <CommandPaletteTrigger />
            </div>

            <div className="hidden min-w-0 rounded-lg border border-border/70 bg-card/80 px-3 py-2 2xl:block">
              <div className="max-w-[14rem] truncate text-sm font-medium text-foreground">{email ?? "Signed in"}</div>
              {workspaceMemberships.length > 1 ? (
                <WorkspaceSwitcher memberships={workspaceMemberships} currentOrgId={currentOrgId} />
              ) : (
                <div className="text-xs text-muted-foreground">Secure workspace</div>
              )}
            </div>

            <form action={logoutAction} onSubmit={purgeFieldCacheThenSignOut} className="hidden 2xl:block">
              <Button type="submit" variant="outline" size="sm">
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </div>
    </header>

    {createOpen ? (
      <BottomSheet
        label="Create"
        closeLabel="Close create menu"
        onClose={() => setCreateOpen(false)}
        panelClassName="sm:left-1/2 sm:right-auto sm:w-[min(42rem,calc(100%_-_2rem))] sm:-translate-x-1/2"
        returnFocusRef={createButtonRef}
      >
        <div className="mb-4 flex items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent-foreground">Create</p>
            <h2 className="mt-1 text-xl font-semibold text-foreground">What are you starting?</h2>
          </div>
          <button type="button" onClick={() => setCreateOpen(false)} className="min-h-11 rounded-lg px-3 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring">
            Close
          </button>
        </div>
        {createOptions.length === 0 ? (
          <p role="status" className="mb-4 text-sm text-muted-foreground">
            {currentRole
              ? "No creation workflows are available for your workspace access."
              : "Could not confirm your workspace access. Reload to try again."}
          </p>
        ) : null}
        <nav aria-label="Create options" className="grid gap-2">
          {createOptions.map((option) => {
            const Icon = option.icon;
            return (
              <Link
                key={option.label}
                href={option.href}
                onClick={() => setCreateOpen(false)}
                className={cn(
                  "group flex min-h-14 items-center gap-3 rounded-xl border px-3 py-3 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring",
                  option.featured
                    ? "border-primary/40 bg-primary/10 text-foreground hover:bg-primary/15"
                    : "border-border/70 bg-background/70 text-foreground hover:bg-muted"
                )}
              >
                <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", option.featured ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{option.label}</span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{option.helper}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            );
          })}
        </nav>
      </BottomSheet>
    ) : null}

    {mobileOpen ? (
      <BottomSheet
        label="More navigation"
        closeLabel="Close more menu"
        onClose={() => setMobileOpen(false)}
        panelClassName="max-h-[75dvh] sm:left-1/2 sm:right-auto sm:w-[min(42rem,calc(100%_-_2rem))] sm:-translate-x-1/2"
        returnFocusRef={moreSheetOpener === "header" ? headerMoreButtonRef : dockMoreButtonRef}
      >
        <div className="grid gap-4">
          <CommandPaletteTrigger onBeforeOpen={() => setMobileOpen(false)} />

          <div className="grid gap-2">
            <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Workspace</div>
            <nav className="grid gap-2" aria-label="More: workspace">
              {primaryLinks.map((link) => (
                <NavPill
                  key={link.href}
                  link={link}
                  pathname={pathname}
                  onNavigate={() => setMobileOpen(false)}
                  badgeCount={link.href === "/dispatch" ? dispatchBadgeCount : 0}
                />
              ))}
            </nav>
          </div>

          <div className="grid gap-2">
            <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Tools & admin</div>
            <nav className="grid gap-2" aria-label="More: tools and administration">
              {secondaryLinks.map((link) => (
                <NavPill key={link.href} link={link} pathname={pathname} onNavigate={() => setMobileOpen(false)} />
              ))}
            </nav>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-card/80 px-3 py-3">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-foreground">{email ?? "Signed in"}</div>
              {workspaceMemberships.length > 1 ? (
                <WorkspaceSwitcher memberships={workspaceMemberships} currentOrgId={currentOrgId} />
              ) : (
                <div className="text-xs text-muted-foreground">Secure workspace</div>
              )}
            </div>
            <WhatsNewPopover />
            <ThemeToggle />
            <form action={logoutAction} onSubmit={purgeFieldCacheThenSignOut}>
              <Button type="submit" variant="outline" size="sm">
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </BottomSheet>
    ) : null}

    <nav
      aria-label="404TradeOS Control Dock"
      className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] min-[1900px]:hidden"
    >
      <div className="flex items-center gap-1 rounded-2xl border border-border/70 bg-card/95 p-1.5 shadow-(--elev-3) backdrop-blur-xl supports-[backdrop-filter]:bg-card/85">
        {DOCK_LEFT_LINKS.map((link) => (
          <DockLink
            key={link.href}
            link={link}
            pathname={pathname}
            badgeCount={link.href === "/dispatch" ? dispatchBadgeCount : 0}
          />
        ))}

        <button
          ref={createButtonRef}
          type="button"
          aria-label={CREATE_LINK.label}
          aria-haspopup="dialog"
          aria-expanded={createOpen}
          onClick={() => { setMobileOpen(false); setCreateOpen(true); }}
          className="mx-1 flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-(--elev-1) outline-none transition-transform focus-visible:ring-3 focus-visible:ring-ring active:scale-95"
        >
          <Plus className="size-5" aria-hidden="true" />
        </button>

        <DockLink link={DOCK_RIGHT_LINK} pathname={pathname} />

        <button
          ref={dockMoreButtonRef}
          type="button"
          aria-label={mobileOpen ? "Close more menu" : "Open more menu"}
          aria-haspopup="dialog"
          aria-expanded={mobileOpen}
          onClick={() => { setCreateOpen(false); setMoreSheetOpener("dock"); setMobileOpen((value) => !value); }}
          className={cn(
            "flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 text-[11px] font-medium transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring active:scale-95",
            mobileOpen ? "bg-primary/10 text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          <MoreHorizontal className={cn("size-5", mobileOpen ? "text-accent-foreground" : "text-muted-foreground")} aria-hidden="true" />
          <span>More</span>
        </button>
      </div>
    </nav>

    <KeyboardShortcutsOverlay />
    </>
  );
}

function DockLink({ link, pathname, badgeCount = 0 }: { link: NavLink; pathname: string; badgeCount?: number }) {
  const active = isActive(pathname, link.href);
  const Icon = link.icon;

  return (
    <Link
      href={link.href}
      aria-current={active ? "page" : undefined}
      aria-label={badgeCount > 0 ? `${link.shortLabel} — ${badgeCount} need attention` : undefined}
      className={cn(
        "flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 text-[11px] font-medium transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring active:scale-95",
        // text-accent-foreground, not copper-as-text: copper itself
        // is only 3.74:1 as text on this surface (fails WCAG AA's 4.5:1) -
        // accent-foreground is a darker copper shade chosen to pass as text
        // while staying in the same brand-copper family. bg-primary/10 stays
        // as-is since a 10%-opacity fill isn't a text-contrast concern.
        active ? "bg-primary/10 text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      <span className="relative flex">
        <Icon className={cn("size-5", active ? "text-accent-foreground" : "text-muted-foreground")} aria-hidden="true" />
        <NavBadge count={badgeCount} />
      </span>
      <span>{link.shortLabel}</span>
    </Link>
  );
}
