"use client";

import { useSyncExternalStore } from "react";
import {
  TODAY_HERO_STYLE_CHANGE_EVENT,
  TODAY_HERO_STYLE_STORAGE_KEY,
  getStoredTodayHeroStyle,
  type TodayHeroStyle,
} from "./today-hero-style";

function subscribe(onStoreChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === TODAY_HERO_STYLE_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener(TODAY_HERO_STYLE_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(TODAY_HERO_STYLE_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Stored hero style as an external store. The server snapshot is
 * always the canonical plain hero, so SSR/hydration match; the stored
 * choice applies right after mount and follows Settings changes and
 * cross-tab storage events.
 */
export function useTodayHeroStyle(): TodayHeroStyle {
  return useSyncExternalStore(subscribe, getStoredTodayHeroStyle, () => "plain");
}
