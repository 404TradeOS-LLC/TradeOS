import type { TodayWorkItem } from "./today-model";

type WeatherJob = Pick<TodayWorkItem, "kind" | "start" | "siteAddress">;

/** Select an addressed job from Today’s authorized schedule, in start-time order. */
export function selectDashboardWeatherJob<T extends WeatherJob>(work: readonly T[]): T | null {
  let first: T | null = null;
  let earliest = Infinity;
  for (const item of work) {
    if (item.kind !== "job" || !item.start || !item.siteAddress?.trim()) continue;
    const start = Date.parse(item.start);
    if (!Number.isFinite(start) || start >= earliest) continue;
    first = item;
    earliest = start;
  }
  return first;
}
