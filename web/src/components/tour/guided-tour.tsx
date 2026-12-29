"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { X } from "lucide-react";
import {
  completeTourAction,
  dismissTourAction,
  getTourStateAction,
  saveTourProgressAction,
  skipTourAction,
} from "@/app/actions/tour";
import {
  TOUR_ACTIVE_SESSION_KEY,
  TOUR_RELAUNCH_EVENT,
  activeTourSteps,
  tourProgressLabel,
  tourStepIndex,
  type TourState,
} from "@/lib/tour";
import { cn } from "@/lib/utils";
import { confirmProgrammaticNavigation } from "@/lib/navigation-guard";

/**
 * S101 guided first-run tour (look mode).
 *
 * - Offer: a non-blocking banner on /dashboard only (D1), shown when the
 *   server-computed offer is "start" or "resume". Never a modal wall,
 *   never auto-starts, and terminal users are never re-offered (D4).
 * - Overlay: a coach-mark card anchored to the step's real surface via
 *   its `data-tour` element (highlight ring + scroll into view). A
 *   missing anchor degrades to the same card without a spotlight —
 *   never a broken highlight, never a dead end.
 * - Zero mutations: navigation + the user's own tour-state row only.
 *   The proposal-send step explains the real gated send; the tour never
 *   presses Send, creates a record, or sends email.
 * - Skip is permanent; the ✕ (and Esc) pauses and leaves a resumable
 *   step. Reloading mid-tour shows the resume banner, not an overlay:
 *   the overlay only opens in the session where Start/Resume/Relaunch
 *   was pressed.
 * - Accessibility: labelled dialog, live-region step announcements,
 *   focus moves to the card on step change and returns on exit, Tab is
 *   trapped in the card while open, Esc pauses, touch targets >= 44px,
 *   reduced motion disables scroll animation.
 */
export function GuidedTour() {
  const pathname = usePathname();
  const router = useRouter();
  const [state, setState] = useState<TourState | null>(null);
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [bannerHidden, setBannerHidden] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const steps = activeTourSteps();
  const step = steps[stepIndex];

  const refresh = useCallback(async () => {
    const next = await getTourStateAction();
    setState(next);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = await getTourStateAction();
      if (cancelled || !next) return;
      setState(next);
      // Re-open only in the session that started/resumed/relaunched.
      let sessionActive = false;
      try {
        sessionActive = window.sessionStorage.getItem(TOUR_ACTIVE_SESSION_KEY) === "1";
      } catch {
        sessionActive = false;
      }
      if (sessionActive && next.status === "in_progress") {
        setStepIndex(tourStepIndex(next.currentStep));
        setOpen(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Settings -> Help relaunch (D5) dispatches this after resetting state.
  useEffect(() => {
    const onRelaunch = () => {
      void (async () => {
        const next = await refresh();
        if (!next) return;
        try {
          window.sessionStorage.setItem(TOUR_ACTIVE_SESSION_KEY, "1");
        } catch {
          // Session flag is best-effort; the overlay still opens now.
        }
        setStepIndex(0);
        setBannerHidden(false);
        setOpen(true);
      })();
    };
    window.addEventListener(TOUR_RELAUNCH_EVENT, onRelaunch);
    return () => window.removeEventListener(TOUR_RELAUNCH_EVENT, onRelaunch);
  }, [refresh]);

  const closeOverlay = useCallback(() => {
    setOpen(false);
    try {
      window.sessionStorage.removeItem(TOUR_ACTIVE_SESSION_KEY);
    } catch {
      // Nothing to clean up if storage is unavailable.
    }
    returnFocusRef.current?.focus?.();
  }, []);

  const goToStep = useCallback(
    (index: number) => {
      const target = steps[index];
      if (!target) return;
      // Pre-dispatch unsaved-changes guard (#1736): refuse before
      // advancing the step or dispatching router.push.
      if (pathname !== target.route && !confirmProgrammaticNavigation(target.route)) return;
      setStepIndex(index);
      void saveTourProgressAction(target.id);
      if (pathname !== target.route) router.push(target.route);
    },
    [pathname, router, steps],
  );

  // Navigate to the step's real surface when the overlay opens or the
  // route drifts (for example after a relaunch from Settings).
  useEffect(() => {
    if (!open || !step || pathname === step.route) return;
    // Pre-dispatch guard (#1736): if the current page refuses to leave
    // (dirty Brand Studio draft), do not dispatch a navigation that
    // would discard the draft; the overlay stays until the user closes
    // it or the draft is saved.
    if (!confirmProgrammaticNavigation(step.route)) return;
    router.push(step.route);
  }, [open, step, pathname, router]);

  // Anchor highlight + focus management per step.
  useEffect(() => {
    if (!open || !step) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let anchor: HTMLElement | null = null;
    let previousOutline = "";
    let previousOffset = "";
    const timer = window.setTimeout(() => {
      // ~= word-list match: one doorway surface (the projects list) can
      // anchor several steps via data-tour="tour-project tour-proposal-send …".
      anchor = document.querySelector<HTMLElement>(`[data-tour~="${step.anchor}"]`);
      // An anchor taller than the viewport (whole-page wrappers on
      // dashboard/Athena) gets no spotlight ring — the card degrades to
      // its centered/bottom-sheet form instead of outlining the page.
      if (anchor && anchor.getBoundingClientRect().height > window.innerHeight * 1.5) {
        anchor = null;
      }
      if (anchor) {
        previousOutline = anchor.style.outline;
        previousOffset = anchor.style.outlineOffset;
        anchor.style.outline = "2px solid var(--primary)";
        anchor.style.outlineOffset = "4px";
        anchor.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
      }
      cardRef.current?.focus();
    }, 60);
    return () => {
      window.clearTimeout(timer);
      if (anchor) {
        anchor.style.outline = previousOutline;
        anchor.style.outlineOffset = previousOffset;
      }
    };
  }, [open, step, pathname]);

  const pause = useCallback(() => {
    // Pause keeps in_progress + current step server-side (resumable) and
    // re-surfaces the quiet resume banner on the dashboard.
    if (step) void saveTourProgressAction(step.id);
    setBannerHidden(false);
    closeOverlay();
    void refresh();
  }, [closeOverlay, refresh, step]);

  // Esc pauses; Tab stays inside the card while it is open.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        pause();
        return;
      }
      if (event.key !== "Tab" || !cardRef.current) return;
      const focusable = cardRef.current.querySelectorAll<HTMLElement>(
        "button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])",
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, pause]);

  const startTour = (fromStepId: string | null) => {
    const index = tourStepIndex(fromStepId);
    // Pre-dispatch unsaved-changes guard (#1736).
    if (pathname !== steps[index].route && !confirmProgrammaticNavigation(steps[index].route)) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    try {
      window.sessionStorage.setItem(TOUR_ACTIVE_SESSION_KEY, "1");
    } catch {
      // Overlay still opens for this page view.
    }
    setBannerHidden(true);
    setStepIndex(index);
    setOpen(true);
    void saveTourProgressAction(steps[index].id);
    if (pathname !== steps[index].route) router.push(steps[index].route);
  };

  const finishTour = (kind: "skip" | "complete" | "dismiss") => {
    setBannerHidden(true);
    closeOverlay();
    const action =
      kind === "skip" ? skipTourAction : kind === "complete" ? completeTourAction : dismissTourAction;
    void action().then(() => refresh());
  };

  const showBanner =
    !open &&
    !bannerHidden &&
    pathname === "/dashboard" &&
    state?.offer != null;

  return (
    <>
      {showBanner ? (
        <section
          aria-label="Guided tour offer"
          className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-(--elev-1)"
        >
          <p className="min-w-0 flex-1 text-sm text-foreground">
            {state.offer === "resume" ? (
              <>
                <span className="font-medium">Resume the tour</span>{" "}
                <span className="text-muted-foreground">
                  (step {tourProgressLabel(tourStepIndex(state.currentStep))}) — pick up where you left off.
                </span>
              </>
            ) : (
              <>
                <span className="font-medium">New here?</span>{" "}
                <span className="text-muted-foreground">
                  A 90-second tour of the loop: estimate → proposal → invoice → job. Look only — nothing gets created or sent.
                </span>
              </>
            )}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => startTour(state.offer === "resume" ? state.currentStep : null)}
              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              {state.offer === "resume" ? "Resume" : "Start tour"}
            </button>
            <button
              type="button"
              onClick={() => finishTour(state.offer === "resume" ? "skip" : "dismiss")}
              className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              {state.offer === "resume" ? "Skip tour" : "No thanks"}
            </button>
          </div>
        </section>
      ) : null}

      {open && step ? (
        <div
          ref={cardRef}
          role="dialog"
          aria-modal="false"
          aria-labelledby="tour-step-title"
          aria-describedby="tour-step-body"
          tabIndex={-1}
          className={cn(
            "fixed inset-x-3 bottom-3 z-50 rounded-2xl border border-border bg-card p-5 shadow-(--elev-4) outline-none",
            "sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-[26rem]",
          )}
        >
          <p aria-live="polite" className="sr-only">
            Step {tourProgressLabel(stepIndex)}: {step.title}
          </p>
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Tour · {tourProgressLabel(stepIndex)}
            </p>
            <button
              type="button"
              onClick={pause}
              aria-label="Pause tour"
              className="-mt-1 -mr-1 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
          <h2 id="tour-step-title" className="mt-1 text-lg font-semibold text-foreground">
            {step.title}
          </h2>
          <p id="tour-step-body" className="mt-2 text-sm leading-6 text-muted-foreground">
            {step.body}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => goToStep(stepIndex - 1)}
              disabled={stepIndex === 0}
              className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => finishTour("skip")}
              className="inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              Skip tour
            </button>
            <span className="flex-1" />
            {stepIndex < steps.length - 1 ? (
              <button
                type="button"
                onClick={() => goToStep(stepIndex + 1)}
                className="inline-flex min-h-11 items-center rounded-lg bg-primary px-5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring"
              >
                Next
              </button>
            ) : (
              <button
                type="button"
                onClick={() => finishTour("complete")}
                className="inline-flex min-h-11 items-center rounded-lg bg-primary px-5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring"
              >
                Finish
              </button>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
