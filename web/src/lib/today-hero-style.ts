/**
 * Today hero style — a per-user display preference, persisted exactly
 * like the theme preference (web/src/lib/theme.ts): localStorage on the
 * device, no backend contract, no org-wide effect. Billy directed
 * 2026-12-23 that the hero options live in Settings; the default stays
 * "plain", the canonical-frame hero (Figma 1245:2446 / 1245:2492), so
 * nobody who doesn't opt in sees a change.
 */
export const TODAY_HERO_STYLE_STORAGE_KEY = "tradeos-today-hero-style";

export type TodayHeroStyle = "plain" | "job-photo" | "photo-strip" | "status";

export const TODAY_HERO_STYLES: ReadonlyArray<{
  id: TodayHeroStyle;
  label: string;
  description: string;
}> = [
  {
    id: "plain",
    label: "Plain text",
    description: "The approved canonical hero. Athena stays first on your phone.",
  },
  {
    id: "job-photo",
    label: "Today's job photo",
    description:
      "Latest photo from today's active job, tap to open the project. Falls back to plain text when there's no photo.",
  },
  {
    id: "photo-strip",
    label: "Slim photo strip",
    description: "A short photo banner above the headline. Athena stays on the first screen.",
  },
  {
    id: "status",
    label: "Dynamic status",
    description: "Big numbers from your real records: jobs today, amount due, blockers.",
  },
];

export function isTodayHeroStyle(value: unknown): value is TodayHeroStyle {
  return value === "plain" || value === "job-photo" || value === "photo-strip" || value === "status";
}

export function parseTodayHeroStyle(value: string | null | undefined): TodayHeroStyle {
  return isTodayHeroStyle(value) ? value : "plain";
}

export function getStoredTodayHeroStyle(): TodayHeroStyle {
  try {
    return parseTodayHeroStyle(window.localStorage.getItem(TODAY_HERO_STYLE_STORAGE_KEY));
  } catch {
    return "plain";
  }
}

export const TODAY_HERO_STYLE_CHANGE_EVENT = "tradeos-today-hero-style-change";

export function setStoredTodayHeroStyle(style: TodayHeroStyle): void {
  try {
    window.localStorage.setItem(TODAY_HERO_STYLE_STORAGE_KEY, style);
  } catch {
    // Storage can be unavailable (private mode, quota). The choice still
    // applies for this session via the change event below.
  }
  // Same-tab listeners need this; the native "storage" event only fires
  // in other tabs (same reasoning as THEME_CHANGE_EVENT).
  window.dispatchEvent(new CustomEvent(TODAY_HERO_STYLE_CHANGE_EVENT, { detail: style }));
}

/**
 * Which hero actually renders. Photo styles need a real job photo;
 * without one they fall back to plain — never a stock image presented
 * as the user's work.
 */
export function resolveTodayHeroStyle(
  preferred: TodayHeroStyle,
  hasJobPhoto: boolean,
): TodayHeroStyle {
  if ((preferred === "job-photo" || preferred === "photo-strip") && !hasJobPhoto) return "plain";
  return preferred;
}
