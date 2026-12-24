import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  TODAY_HERO_STYLES,
  clearTodayHeroStyleSessionSnapshot,
  getStoredTodayHeroStyle,
  isTodayHeroStyle,
  parseTodayHeroStyle,
  resolveTodayHeroStyle,
  setStoredTodayHeroStyle,
  todayHeroStyleStorageKey,
} from "./today-hero-style.ts";

/** Minimal window/localStorage stand-in; `failWrites` simulates
 *  private-mode/quota storage where setItem throws. */
function installWindow({ failWrites = false } = {}) {
  const store = new Map<string, string>();
  const events: string[] = [];
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (failWrites) throw new Error("storage unavailable");
        store.set(key, value);
      },
    },
    dispatchEvent: (event: Event) => { events.push(event.type); return true; },
  };
  return { store, events };
}

describe("today hero style preference", () => {
  it("defaults to plain (canonical frame) for missing or invalid values", () => {
    assert.equal(parseTodayHeroStyle(null), "plain");
    assert.equal(parseTodayHeroStyle(undefined), "plain");
    assert.equal(parseTodayHeroStyle(""), "plain");
    assert.equal(parseTodayHeroStyle("neon-gradient"), "plain");
  });

  it("accepts exactly the four Settings options", () => {
    assert.deepEqual(
      TODAY_HERO_STYLES.map((style) => style.id),
      ["plain", "job-photo", "photo-strip", "status"],
    );
    for (const style of TODAY_HERO_STYLES) assert.equal(isTodayHeroStyle(style.id), true);
    assert.equal(isTodayHeroStyle("PLAIN"), false);
    assert.equal(parseTodayHeroStyle("job-photo"), "job-photo");
    assert.equal(parseTodayHeroStyle("status"), "status");
  });

  it("photo styles fall back to plain without a real job photo", () => {
    assert.equal(resolveTodayHeroStyle("job-photo", false), "plain");
    assert.equal(resolveTodayHeroStyle("photo-strip", false), "plain");
    assert.equal(resolveTodayHeroStyle("job-photo", true), "job-photo");
    assert.equal(resolveTodayHeroStyle("photo-strip", true), "photo-strip");
  });

  it("plain and status never need a photo", () => {
    assert.equal(resolveTodayHeroStyle("plain", false), "plain");
    assert.equal(resolveTodayHeroStyle("status", false), "status");
  });

  it("scopes the storage key to the authenticated user", () => {
    assert.equal(todayHeroStyleStorageKey("user-a"), "tradeos-today-hero-style:user-a");
    assert.equal(todayHeroStyleStorageKey("user-b"), "tradeos-today-hero-style:user-b");
    assert.equal(todayHeroStyleStorageKey(null), "tradeos-today-hero-style");
    assert.equal(todayHeroStyleStorageKey("  "), "tradeos-today-hero-style");
  });

  it("one account's choice never leaks to another on the same browser", () => {
    const { store } = installWindow();
    setStoredTodayHeroStyle("status", "user-a");
    assert.equal(getStoredTodayHeroStyle("user-a"), "status");
    // User B signs in on the same browser: no inherited choice.
    assert.equal(getStoredTodayHeroStyle("user-b"), "plain");
    assert.equal(store.get("tradeos-today-hero-style:user-a"), "status");
    assert.equal(store.has("tradeos-today-hero-style:user-b"), false);
    setStoredTodayHeroStyle("job-photo", "user-b");
    assert.equal(getStoredTodayHeroStyle("user-a"), "status");
    assert.equal(getStoredTodayHeroStyle("user-b"), "job-photo");
  });

  it("retains the selected style for the session when the write fails", () => {
    installWindow({ failWrites: true });
    setStoredTodayHeroStyle("photo-strip", "user-c");
    // Reread (what useSyncExternalStore's snapshot does) must not revert.
    assert.equal(getStoredTodayHeroStyle("user-c"), "photo-strip");
    setStoredTodayHeroStyle("status", "user-c");
    assert.equal(getStoredTodayHeroStyle("user-c"), "status");
  });

  it("cross-tab write clears the session snapshot so storage wins", () => {
    const { store } = installWindow();
    setStoredTodayHeroStyle("status", "user-d");
    assert.equal(getStoredTodayHeroStyle("user-d"), "status");
    // Another tab changes the same scoped key; the storage-event
    // handler clears this tab's snapshot before rereading.
    store.set("tradeos-today-hero-style:user-d", "plain");
    clearTodayHeroStyleSessionSnapshot("user-d");
    assert.equal(getStoredTodayHeroStyle("user-d"), "plain");
  });
});
