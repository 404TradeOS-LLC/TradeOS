/**
 * Today hero style — a per-user display preference, persisted like the
 * theme preference (web/src/lib/theme.ts): localStorage on the device,
 * no backend contract, no org-wide effect. Billy directed 2026-12-23
 * that the hero options live in Settings; the default stays "plain",
 * the canonical-frame hero (Figma 1245:2446 / 1245:2492), so nobody
 * who doesn't opt in sees a change.
 *
 * The storage key is scoped to the authenticated user (their app user
 * id, supplied by the server-rendered Settings/Today surfaces) so a
 * second account signing in on the same browser never inherits the
 * first account's choice. Without a user scope the bare key is used
 * only as a last resort; both real surfaces always pass the scope.
 */
export const TODAY_HERO_STYLE_STORAGE_KEY = "tradeos-today-hero-style";

export function todayHeroStyleStorageKey(userScope?: string | null): string {
  const scope = userScope?.trim();
  return scope ? `${TODAY_HERO_STYLE_STORAGE_KEY}:${scope}` : TODAY_HERO_STYLE_STORAGE_KEY;
}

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

/**
 * Session snapshot, keyed by storage key. Set on every explicit
 * choice so the selection survives even when the localStorage write
 * fails (private mode, quota) instead of reverting on the next
 * reread. Cleared when another tab writes the same key (the storage
 * event), so cross-tab changes still win over this tab's snapshot.
 */
const sessionSnapshot = new Map<string, TodayHeroStyle>();

export function clearTodayHeroStyleSessionSnapshot(userScope?: string | null): void {
  sessionSnapshot.delete(todayHeroStyleStorageKey(userScope));
}

export function getStoredTodayHeroStyle(userScope?: string | null): TodayHeroStyle {
  const key = todayHeroStyleStorageKey(userScope);
  const session = sessionSnapshot.get(key);
  if (session) return session;
  try {
    return parseTodayHeroStyle(window.localStorage.getItem(key));
  } catch {
    return "plain";
  }
}

export const TODAY_HERO_STYLE_CHANGE_EVENT = "tradeos-today-hero-style-change";

export function setStoredTodayHeroStyle(style: TodayHeroStyle, userScope?: string | null): void {
  const key = todayHeroStyleStorageKey(userScope);
  sessionSnapshot.set(key, style);
  try {
    window.localStorage.setItem(key, style);
  } catch {
    // Storage can be unavailable (private mode, quota). The session
    // snapshot above keeps the choice applied for this session.
  }
  // Same-tab listeners need this; the native "storage" event only fires
  // in other tabs (same reasoning as THEME_CHANGE_EVENT).
  window.dispatchEvent(new CustomEvent(TODAY_HERO_STYLE_CHANGE_EVENT, { detail: style }));
}

/**
 * Which hero actually renders. Photo styles need a real, loadable job
 * photo; without one they fall back to plain — never a stock image
 * presented as the user's work.
 */
export function resolveTodayHeroStyle(
  preferred: TodayHeroStyle,
  hasJobPhoto: boolean,
): TodayHeroStyle {
  if ((preferred === "job-photo" || preferred === "photo-strip") && !hasJobPhoto) return "plain";
  return preferred;
}
