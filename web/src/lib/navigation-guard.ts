/**
 * Pre-dispatch guard for programmatic (router.push/replace) navigation.
 *
 * Next's App Router exposes no navigation-blocking hook, and it updates
 * its routing state before synchronizing browser history — so wrapping
 * history.pushState/replaceState cannot cancel a router transition
 * already dispatched (#1736): swallowing the history write leaves the
 * editor unmounted and the URL inconsistent with the rendered page.
 *
 * The only point where a programmatic navigation can still be refused
 * is before the caller dispatches it. A page with unsaved state (Brand
 * Studio's dirty draft) registers a guard here while mounted; global
 * shell surfaces that navigate programmatically — the command palette,
 * the guided tour — ask `confirmProgrammaticNavigation(href)` first
 * and dispatch only on `true`.
 *
 * Guards are synchronous and return whether navigation may proceed
 * (typically after a confirm prompt). Same-page targets are the
 * guard's own call: a guard that only protects leaving its page
 * returns true for them without prompting.
 */

export type ProgrammaticNavigationGuard = (href: string) => boolean;

const guards = new Set<ProgrammaticNavigationGuard>();

/** Register a guard; returns the unregister function. */
export function registerProgrammaticNavigationGuard(
  guard: ProgrammaticNavigationGuard,
): () => void {
  guards.add(guard);
  return () => {
    guards.delete(guard);
  };
}

/**
 * Ask every registered guard before dispatching a programmatic
 * navigation. Returns false on the first refusal — the caller must
 * not call router.push/replace in that case.
 */
export function confirmProgrammaticNavigation(href: string): boolean {
  for (const guard of guards) {
    if (!guard(href)) return false;
  }
  return true;
}
