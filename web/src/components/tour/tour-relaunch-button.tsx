"use client";

import { useRouter } from "next/navigation";
import { relaunchTourAction } from "@/app/actions/tour";
import { TOUR_ACTIVE_SESSION_KEY, TOUR_RELAUNCH_EVENT } from "@/lib/tour";
import { confirmProgrammaticNavigation } from "@/lib/navigation-guard";

/**
 * Settings -> Help re-launch (S101 D5). Resets the caller's tour state to
 * step 1 regardless of status, then opens the look-mode overlay on the
 * dashboard. Fail-open: if the reset write fails, the overlay still opens
 * locally and progress saves resume from the first step change.
 */
export function TourRelaunchButton() {
  const router = useRouter();

  const relaunch = async () => {
    // Pre-dispatch unsaved-changes guard (#1736).
    if (!confirmProgrammaticNavigation("/dashboard")) return;
    await relaunchTourAction();
    try {
      window.sessionStorage.setItem(TOUR_ACTIVE_SESSION_KEY, "1");
    } catch {
      // The relaunch event still opens the overlay for this page view.
    }
    router.push("/dashboard");
    // The GuidedTour shell listens for this; dispatch after navigation is
    // requested so its refresh reads the reset state.
    window.setTimeout(() => window.dispatchEvent(new Event(TOUR_RELAUNCH_EVENT)), 50);
  };

  return (
    <button
      type="button"
      onClick={() => void relaunch()}
      className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring"
    >
      Replay the guided tour
    </button>
  );
}
