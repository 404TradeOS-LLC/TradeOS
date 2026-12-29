// Unsaved-changes navigation guard for Brand Studio, scoped to the console
// while its draft is dirty. There is no app-wide router guard in TradeOS,
// and Next's App Router exposes no navigation-blocking hook, so this covers
// every leave path reachable from inside the page:
//
// - Full-page leaves (reload, tab close, external same-tab): beforeunload.
// - In-app links: capture-phase document click interception, which runs
//   before Next's Link handler; cancelling stops the navigation.
// - Browser history (back/forward, router.back()): a same-URL sentinel
//   history entry is pushed while dirty, so the first back lands on the
//   guarded page's own entry (same pathname) instead of leaving. The guard
//   then confirms: cancel re-pushes the sentinel (draft intact), confirm
//   steps back again until the pathname actually changes (hash entries
//   below the sentinel are stepped through the same way).
// - Programmatic navigation (router.push/replace): guarded BEFORE
//   dispatch via lib/navigation-guard.ts (#1736). Next updates its
//   routing state before synchronizing browser history, so swallowing
//   a history.pushState/replaceState write cannot cancel a transition
//   the router already started — the editor would unmount anyway. The
//   global shell surfaces that navigate programmatically (command
//   palette, guided tour) therefore ask confirmProgrammaticNavigation
//   first; this guard registers its confirm there while dirty. The
//   history wrap below remains only as a backstop for same-page state
//   sync and non-router history writes; it is not the cancellation
//   mechanism for router transitions. Same-page calls (hash, scroll
//   and state sync, refresh) pass through untouched, as do the guard's
//   own sentinel pushes.
//
// Residual, by construction: a programmatic caller that does not ask
// the navigation guard first cannot be intercepted from inside the
// page; that would need an app-wide router guard. Direct
// location.assign/href leaves are full-page unloads, so beforeunload
// covers them.

import { registerProgrammaticNavigationGuard } from "./navigation-guard.ts";

export const BRAND_STUDIO_LEAVE_MESSAGE = "Leave Brand Studio and discard unsaved changes?";

const SENTINEL_KEY = "__brandStudioNavGuard";
// A confirmed leave suppresses the beforeunload / pushState prompts for the
// same navigation so the user is never asked twice for one leave.
const CONFIRMED_LEAVE_WINDOW_MS = 2000;
// After a confirmed history leave, if no popstate arrives (history was
// exhausted and back() was a no-op), re-arm instead of staying unguarded.
const LEAVE_REARM_MS = 500;

export interface BrandStudioNavGuardHistory {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  back(): void;
}

export interface BrandStudioNavGuardEnv {
  location: { href: string; origin: string; pathname: string; search: string };
  history: BrandStudioNavGuardHistory;
  confirm(message: string): boolean;
  addWindowListener(type: string, listener: (event: never) => void): void;
  removeWindowListener(type: string, listener: (event: never) => void): void;
  addDocumentClickListener(listener: (event: MouseEvent) => void): void;
  removeDocumentClickListener(listener: (event: MouseEvent) => void): void;
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

function sentinelIdOf(state: unknown): string | null {
  if (typeof state !== "object" || state === null) return null;
  const value = (state as Record<string, unknown>)[SENTINEL_KEY];
  return typeof value === "string" ? value : null;
}

let guardSequence = 0;

export function createBrandStudioNavGuard(env: BrandStudioNavGuardEnv) {
  const sentinelId = `brand-studio-${++guardSequence}`;
  const guardedPath = `${env.location.pathname}${env.location.search}`;
  const originalPushState = env.history.pushState.bind(env.history);
  const originalReplaceState = env.history.replaceState.bind(env.history);

  let installed = false;
  let unregisterNavigationGuard: (() => void) | null = null;
  let leaving = false;
  let confirmedLeaveAt = 0;
  let rearmTimer: unknown = null;

  const recentlyConfirmed = () => env.now() - confirmedLeaveAt < CONFIRMED_LEAVE_WINDOW_MS;

  function pushSentinel() {
    const state = typeof env.history.state === "object" && env.history.state !== null
      ? { ...(env.history.state as Record<string, unknown>), [SENTINEL_KEY]: sentinelId }
      : { [SENTINEL_KEY]: sentinelId };
    originalPushState(state, "", env.location.href);
  }

  function clearRearm() {
    if (rearmTimer !== null) {
      env.clearTimeout(rearmTimer);
      rearmTimer = null;
    }
  }

  // Confirm a leave the user has not already confirmed. Returns true when
  // navigation may proceed.
  function confirmLeave(): boolean {
    if (recentlyConfirmed()) return true;
    if (!env.confirm(BRAND_STUDIO_LEAVE_MESSAGE)) return false;
    confirmedLeaveAt = env.now();
    return true;
  }

  function stepBackForLeave() {
    clearRearm();
    rearmTimer = env.setTimeout(() => {
      rearmTimer = null;
      if (!installed || !leaving) return;
      // back() never produced a popstate: history is exhausted and we are
      // still on the guarded page, dirty. Re-arm rather than stay exposed.
      leaving = false;
      pushSentinel();
    }, LEAVE_REARM_MS);
    env.history.back();
  }

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (recentlyConfirmed()) return;
    event.preventDefault();
    event.returnValue = "";
  };

  const onDocumentClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!(event.target instanceof Element)) return;
    const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
    if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
    let url: URL;
    try {
      url = new URL(anchor.href, env.location.href);
    } catch {
      return;
    }
    // External same-tab leaves still hit beforeunload; hash-only section
    // anchors stay on the page and keep the draft mounted.
    if (url.origin !== env.location.origin) return;
    if (`${url.pathname}${url.search}` === guardedPath) return;
    if (confirmLeave()) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onPopState = (event: PopStateEvent) => {
    if (!installed) return;
    const onGuardedPage = `${env.location.pathname}${env.location.search}` === guardedPath;
    if (leaving) {
      // Confirmed leave in progress: step through any same-page (hash)
      // entries below the sentinel until the pathname actually changes.
      if (onGuardedPage) stepBackForLeave();
      else clearRearm();
      return;
    }
    // Landing on the sentinel itself (back from a hash entry, or forward
    // back onto it) changes nothing visible; the next back is the leave.
    if (sentinelIdOf(event.state) === sentinelId) return;
    if (!onGuardedPage) {
      // Already off the guarded page without passing the sentinel (should
      // not happen while installed): Next is transitioning and a prompt
      // here could not cancel it, so do not pretend otherwise.
      return;
    }
    // Back landed on the guarded page's own entry below the sentinel: this
    // is the leave attempt. Cancel restores the sentinel, draft intact.
    if (confirmLeave()) {
      leaving = true;
      stepBackForLeave();
    } else {
      pushSentinel();
    }
  };

  function wrapHistoryMethod(
    original: BrandStudioNavGuardHistory["pushState"],
  ): BrandStudioNavGuardHistory["pushState"] {
    return (data, unused, url) => {
      if (!installed || leaving || url === undefined || url === null) {
        original(data, unused, url);
        return;
      }
      let target: URL;
      try {
        target = new URL(String(url), env.location.href);
      } catch {
        original(data, unused, url);
        return;
      }
      if (target.origin !== env.location.origin) {
        original(data, unused, url);
        return;
      }
      if (`${target.pathname}${target.search}` === guardedPath) {
        original(data, unused, url);
        return;
      }
      // Programmatic cross-page navigation (router.push/replace). Cancel
      // swallows the call so the transition never starts.
      if (confirmLeave()) original(data, unused, url);
    };
  }

  // Pre-dispatch programmatic-navigation guard (#1736): global shell
  // callers (command palette, guided tour) ask before router.push, so
  // cancelling here means the transition is never dispatched and the
  // draft stays mounted. Same-page targets never prompt.
  const confirmProgrammaticLeave = (href: string): boolean => {
    if (!installed || leaving) return true;
    let target: URL;
    try {
      target = new URL(href, env.location.href);
    } catch {
      return true;
    }
    if (target.origin === env.location.origin && `${target.pathname}${target.search}` === guardedPath) {
      return true;
    }
    return confirmLeave();
  };

  const wrappedPushState = wrapHistoryMethod(originalPushState);
  const wrappedReplaceState = wrapHistoryMethod(originalReplaceState);

  return {
    install() {
      if (installed) return;
      installed = true;
      unregisterNavigationGuard = registerProgrammaticNavigationGuard(confirmProgrammaticLeave);
      pushSentinel();
      env.history.pushState = wrappedPushState;
      env.history.replaceState = wrappedReplaceState;
      env.addWindowListener("beforeunload", onBeforeUnload as (event: never) => void);
      env.addWindowListener("popstate", onPopState as (event: never) => void);
      env.addDocumentClickListener(onDocumentClick);
    },
    dispose() {
      if (!installed) return;
      installed = false;
      unregisterNavigationGuard?.();
      unregisterNavigationGuard = null;
      clearRearm();
      env.removeWindowListener("beforeunload", onBeforeUnload as (event: never) => void);
      env.removeWindowListener("popstate", onPopState as (event: never) => void);
      env.removeDocumentClickListener(onDocumentClick);
      // Restore only if nobody else wrapped over us meanwhile; a stale
      // wrapper left in place passes through because installed is false.
      if (env.history.pushState === wrappedPushState) env.history.pushState = originalPushState;
      if (env.history.replaceState === wrappedReplaceState) env.history.replaceState = originalReplaceState;
      // Draft became clean (saved) while the sentinel is still on top:
      // step off it so back does not land on a dead same-URL entry. When
      // unmounting after a confirmed leave, the current entry is the new
      // page (not the sentinel) and history is left alone.
      if (!leaving && sentinelIdOf(env.history.state) === sentinelId) {
        env.history.back();
      }
    },
  };
}
