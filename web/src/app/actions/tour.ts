"use server";

import {
  completeTour,
  getTourState,
  relaunchTour,
  saveTourProgress,
  skipTour,
} from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { logActionError } from "@/lib/action-errors";
import { activeTourSteps, type TourState } from "@/lib/tour";

/**
 * S101 tour server actions. Fail-open throughout: a tour-state read or
 * write failure must never block the dashboard or any real workflow —
 * the tour simply does not offer, and an in-flight tour keeps its local
 * step. Look mode: these actions only ever touch the caller's own
 * tour-state row.
 */

export async function getTourStateAction(): Promise<TourState | null> {
  const token = await getSessionToken();
  if (!token) return null;
  try {
    return (await getTourState(token)).state;
  } catch (err) {
    logActionError(err, { action: "getTourStateAction" }, { level: "warn", logDomainErrors: true });
    return null;
  }
}

async function run(action: string, fn: (token: string) => Promise<unknown>): Promise<{ ok: boolean }> {
  const token = await getSessionToken();
  if (!token) return { ok: false };
  try {
    await fn(token);
    return { ok: true };
  } catch (err) {
    logActionError(err, { action }, { level: "warn", logDomainErrors: true });
    return { ok: false };
  }
}

/** Start or advance/pause at a step (stable step id, validated again
 *  server-side against the active definition). */
export async function saveTourProgressAction(stepId: string): Promise<{ ok: boolean }> {
  if (!activeTourSteps().some((step) => step.id === stepId)) return { ok: false };
  return run("saveTourProgressAction", (token) =>
    saveTourProgress(token, { status: "in_progress", currentStep: stepId }),
  );
}

/** Banner "No thanks": dismiss permanently, never re-offered (D4). */
export async function dismissTourAction(): Promise<{ ok: boolean }> {
  return run("dismissTourAction", (token) => saveTourProgress(token, { status: "dismissed" }));
}

/** "Skip tour" on any card: permanent, never auto-offered again. */
export async function skipTourAction(): Promise<{ ok: boolean }> {
  return run("skipTourAction", (token) => skipTour(token));
}

export async function completeTourAction(): Promise<{ ok: boolean }> {
  return run("completeTourAction", (token) => completeTour(token));
}

/** Settings -> Help re-launch (D5): reset to step 1 from any status. */
export async function relaunchTourAction(): Promise<{ ok: boolean }> {
  return run("relaunchTourAction", (token) => relaunchTour(token));
}
