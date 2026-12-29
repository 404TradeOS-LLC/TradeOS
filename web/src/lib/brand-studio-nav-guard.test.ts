import assert from "node:assert/strict";
import test from "node:test";

import {
  BRAND_STUDIO_LEAVE_MESSAGE,
  createBrandStudioNavGuard,
  type BrandStudioNavGuardEnv,
} from "./brand-studio-nav-guard.ts";
import { confirmProgrammaticNavigation } from "./navigation-guard.ts";

// Minimal browser-history fake: a stack of {state, url} entries, a mutable
// location, listener registries, and manual timers. back() moves the index
// and fires popstate synchronously, like the guard observes it.
function createFakeBrowser(startUrl = "https://tradeos.example/brand-studio") {
  const entries: { state: unknown; url: string }[] = [
    { state: null, url: "https://tradeos.example/dashboard" },
    { state: { __NA: true }, url: startUrl },
  ];
  let index = 1;
  let now = 1_000_000;
  let confirmAnswer = false;
  const confirmMessages: string[] = [];
  const windowListeners = new Map<string, Set<(event: never) => void>>();
  const clickListeners = new Set<(event: MouseEvent) => void>();
  const timers = new Map<number, () => void>();
  let timerSequence = 0;

  const location = {
    get href() { return entries[index].url; },
    get origin() { return new URL(entries[index].url).origin; },
    get pathname() { return new URL(entries[index].url).pathname; },
    get search() { return new URL(entries[index].url).search; },
  };

  function firePopState() {
    const event = { state: entries[index].state } as PopStateEvent;
    for (const listener of [...(windowListeners.get("popstate") ?? [])]) {
      (listener as (e: PopStateEvent) => void)(event);
    }
  }

  const history = {
    get state() { return entries[index].state; },
    pushState(data: unknown, _unused: string, url?: string | URL | null) {
      entries.splice(index + 1);
      entries.push({ state: data, url: url ? new URL(String(url), entries[index].url).href : entries[index].url });
      index += 1;
    },
    replaceState(data: unknown, _unused: string, url?: string | URL | null) {
      entries[index] = { state: data, url: url ? new URL(String(url), entries[index].url).href : entries[index].url };
    },
    back() {
      if (index === 0) return;
      index -= 1;
      firePopState();
    },
    forward() {
      if (index >= entries.length - 1) return;
      index += 1;
      firePopState();
    },
  };

  const env: BrandStudioNavGuardEnv = {
    location,
    history,
    confirm(message) {
      confirmMessages.push(message);
      return confirmAnswer;
    },
    addWindowListener(type, listener) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type)!.add(listener);
    },
    removeWindowListener(type, listener) {
      windowListeners.get(type)?.delete(listener);
    },
    addDocumentClickListener(listener) { clickListeners.add(listener); },
    removeDocumentClickListener(listener) { clickListeners.delete(listener); },
    now: () => now,
    setTimeout(callback) {
      const id = ++timerSequence;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(handle) { timers.delete(handle as number); },
  };

  return {
    env,
    history,
    entries,
    confirmMessages,
    get index() { return index; },
    get pathname() { return location.pathname; },
    setConfirm(answer: boolean) { confirmAnswer = answer; },
    advance(ms: number) { now += ms; },
    runTimers() {
      const pending = [...timers.values()];
      timers.clear();
      for (const callback of pending) callback();
    },
    clickAnchor(href: string) {
      let prevented = false;
      let stopped = false;
      const anchor = {
        href,
        target: "",
        hasAttribute: () => false,
        closest: () => anchor,
      };
      // The guard checks `event.target instanceof Element`; stand in a
      // minimal Element global for the node test runtime.
      class FakeElement {}
      (globalThis as Record<string, unknown>).Element = FakeElement;
      const target = Object.assign(new FakeElement(), { closest: () => anchor });
      const event = {
        defaultPrevented: false,
        button: 0,
        metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
        target,
        preventDefault() { prevented = true; },
        stopPropagation() { stopped = true; },
      } as unknown as MouseEvent;
      for (const listener of [...clickListeners]) listener(event);
      return { prevented, stopped };
    },
    beforeUnload() {
      let prevented = false;
      const event = {
        preventDefault() { prevented = true; },
        returnValue: undefined as string | undefined,
      };
      for (const listener of [...(windowListeners.get("beforeunload") ?? [])]) {
        (listener as (e: typeof event) => void)(event);
      }
      return prevented;
    },
  };
}

test("dirty guard: history back prompts, cancel keeps the draft on the page", () => {
  const browser = createFakeBrowser();
  const guard = createBrandStudioNavGuard(browser.env);
  guard.install();
  // Sentinel sits above the guarded entry, same URL, Next state preserved.
  assert.equal(browser.pathname, "/brand-studio");
  assert.equal((browser.history.state as Record<string, unknown>).__NA, true);

  browser.setConfirm(false);
  browser.history.back();
  assert.deepEqual(browser.confirmMessages, [BRAND_STUDIO_LEAVE_MESSAGE]);
  // Cancel re-pushed the sentinel: still on Brand Studio, and a second
  // back attempt prompts again instead of slipping through.
  assert.equal(browser.pathname, "/brand-studio");
  browser.history.back();
  assert.equal(browser.confirmMessages.length, 2);
  assert.equal(browser.pathname, "/brand-studio");
  guard.dispose();
});

test("dirty guard: confirming history back leaves to the previous page", () => {
  const browser = createFakeBrowser();
  const guard = createBrandStudioNavGuard(browser.env);
  guard.install();

  browser.setConfirm(true);
  browser.history.back();
  assert.equal(browser.confirmMessages.length, 1);
  assert.equal(browser.pathname, "/dashboard");
  guard.dispose();
});

test("dirty guard: hash entries below the sentinel are stepped through on confirm, never prompt alone", () => {
  const browser = createFakeBrowser();
  // Section hash visited before the draft went dirty.
  browser.history.pushState(null, "", "https://tradeos.example/brand-studio#colors");
  const guard = createBrandStudioNavGuard(browser.env);
  guard.install();

  browser.setConfirm(false);
  browser.history.back(); // lands on the #colors entry below the sentinel
  assert.equal(browser.confirmMessages.length, 1);
  assert.equal(browser.pathname, "/brand-studio");

  browser.setConfirm(true);
  browser.history.back(); // prompt, confirm, step through #colors + guarded entry
  assert.equal(browser.confirmMessages.length, 2);
  assert.equal(browser.pathname, "/dashboard");
  guard.dispose();
});

test("dirty guard: programmatic router push/replace confirm, cancel swallows the navigation", () => {
  const browser = createFakeBrowser();
  const guard = createBrandStudioNavGuard(browser.env);
  guard.install();
  const entriesBefore = browser.entries.length;

  browser.setConfirm(false);
  browser.history.pushState(null, "", "/dashboard");
  assert.equal(browser.confirmMessages.length, 1);
  assert.equal(browser.pathname, "/brand-studio");
  assert.equal(browser.entries.length, entriesBefore);

  browser.history.replaceState(null, "", "/projects");
  assert.equal(browser.confirmMessages.length, 2);
  assert.equal(browser.pathname, "/brand-studio");

  browser.setConfirm(true);
  browser.history.pushState(null, "", "/dashboard");
  assert.equal(browser.confirmMessages.length, 3);
  assert.equal(browser.pathname, "/dashboard");
  guard.dispose();
});

test("dirty guard: same-page pushState (hash/scroll/state sync) never prompts", () => {
  const browser = createFakeBrowser();
  const guard = createBrandStudioNavGuard(browser.env);
  guard.install();

  browser.history.pushState(null, "", "/brand-studio#colors");
  browser.history.replaceState({ scroll: 10 }, "", "/brand-studio#colors");
  browser.history.pushState(null, "");
  assert.equal(browser.confirmMessages.length, 0);
  guard.dispose();
});

test("dirty guard: in-app anchor click cancel blocks, confirm allows and does not double-ask on pushState", () => {
  const browser = createFakeBrowser();
  const guard = createBrandStudioNavGuard(browser.env);
  guard.install();

  browser.setConfirm(false);
  const cancelled = browser.clickAnchor("https://tradeos.example/dashboard");
  assert.equal(cancelled.prevented, true);
  assert.equal(cancelled.stopped, true);
  assert.equal(browser.pathname, "/brand-studio");

  // Hash-only section anchor is exempt.
  const hash = browser.clickAnchor("https://tradeos.example/brand-studio#colors");
  assert.equal(hash.prevented, false);
  assert.equal(browser.confirmMessages.length, 1);

  browser.setConfirm(true);
  const allowed = browser.clickAnchor("https://tradeos.example/dashboard");
  assert.equal(allowed.prevented, false);
  // Next's Link handler then pushStates the same navigation: no second ask.
  browser.history.pushState(null, "", "/dashboard");
  assert.equal(browser.confirmMessages.length, 2);
  assert.equal(browser.pathname, "/dashboard");
  guard.dispose();
});

test("dirty guard: beforeunload prompts only while installed and not after a confirmed leave", () => {
  const browser = createFakeBrowser();
  const guard = createBrandStudioNavGuard(browser.env);
  guard.install();
  assert.equal(browser.beforeUnload(), true);

  browser.setConfirm(true);
  browser.clickAnchor("https://tradeos.example/dashboard");
  assert.equal(browser.beforeUnload(), false);
  guard.dispose();
});

test("clean state: dispose removes the sentinel and restores unguarded navigation", () => {
  const browser = createFakeBrowser();
  const guard = createBrandStudioNavGuard(browser.env);
  guard.install();
  const guardedPush = browser.history.pushState;

  guard.dispose();
  assert.notEqual(browser.history.pushState, guardedPush);
  // Stepped off the sentinel back onto the guarded entry; no prompt fired.
  assert.equal(browser.pathname, "/brand-studio");
  assert.equal(browser.confirmMessages.length, 0);
  assert.equal(browser.beforeUnload(), false);

  browser.history.pushState(null, "", "/dashboard");
  assert.equal(browser.pathname, "/dashboard");
  assert.equal(browser.confirmMessages.length, 0);
  browser.history.back();
  assert.equal(browser.pathname, "/brand-studio");
  assert.equal(browser.confirmMessages.length, 0);
});

test("dirty guard: programmatic navigation is refused pre-dispatch via the registry (#1736)", () => {
  const browser = createFakeBrowser();
  const guard = createBrandStudioNavGuard(browser.env);
  guard.install();
  const entriesBefore = browser.entries.length;

  // Command-palette style navigation: the caller asks before
  // router.push, so a cancel means no transition is ever dispatched —
  // history is untouched and the draft stays mounted.
  browser.setConfirm(false);
  assert.equal(confirmProgrammaticNavigation("/dashboard"), false);
  assert.deepEqual(browser.confirmMessages, [BRAND_STUDIO_LEAVE_MESSAGE]);
  assert.equal(browser.pathname, "/brand-studio");
  assert.equal(browser.entries.length, entriesBefore);

  // Same-page programmatic targets never prompt.
  assert.equal(confirmProgrammaticNavigation("/brand-studio#colors"), true);
  assert.equal(browser.confirmMessages.length, 1);

  // Confirming allows the caller to dispatch.
  browser.setConfirm(true);
  assert.equal(confirmProgrammaticNavigation("/dashboard"), true);
  assert.equal(browser.confirmMessages.length, 2);

  // Dispose unregisters: later programmatic navigation is unguarded.
  guard.dispose();
  browser.setConfirm(false);
  assert.equal(confirmProgrammaticNavigation("/projects"), true);
  assert.equal(browser.confirmMessages.length, 2);
});
