"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  TODAY_HERO_STYLE_CHANGE_EVENT,
  clearTodayHeroStyleSessionSnapshot,
  getStoredTodayHeroStyle,
  todayHeroStyleStorageKey,
  type TodayHeroStyle,
} from "./today-hero-style";

/**
 * Stored hero style as an external store, scoped to the authenticated
 * user so accounts sharing a browser don't inherit each other's
 * choice. The server snapshot is always the canonical plain hero, so
 * SSR/hydration match; the stored choice applies right after mount
 * and follows Settings changes and cross-tab storage events (which
 * clear this tab's session snapshot so the other tab's write wins).
 */
export function useTodayHeroStyle(userScope?: string | null): TodayHeroStyle {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const key = todayHeroStyleStorageKey(userScope);
      const onStorage = (event: StorageEvent) => {
        if (event.key === key) {
          clearTodayHeroStyleSessionSnapshot(userScope);
          onStoreChange();
        }
      };
      window.addEventListener(TODAY_HERO_STYLE_CHANGE_EVENT, onStoreChange);
      window.addEventListener("storage", onStorage);
      return () => {
        window.removeEventListener(TODAY_HERO_STYLE_CHANGE_EVENT, onStoreChange);
        window.removeEventListener("storage", onStorage);
      };
    },
    [userScope],
  );
  const getSnapshot = useCallback(() => getStoredTodayHeroStyle(userScope), [userScope]);
  return useSyncExternalStore(subscribe, getSnapshot, () => "plain");
}
