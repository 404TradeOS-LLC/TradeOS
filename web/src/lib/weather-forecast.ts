export interface ForecastPeriodCandidate {
  name?: string;
  startTime?: string;
  endTime?: string;
  temperature?: number;
  temperatureUnit?: string;
  shortForecast?: string;
  probabilityOfPrecipitation?: { value?: number | null };
  windSpeed?: string;
  windDirection?: string;
}

export function selectRelevantForecastPeriod(periods: ForecastPeriodCandidate[] | undefined, now = new Date()) {
  if (!Array.isArray(periods)) return null;
  const candidates = periods.flatMap((period) => {
    if (
      !period ||
      typeof period.name !== "string" || !period.name.trim() ||
      typeof period.temperature !== "number" || !Number.isFinite(period.temperature) ||
      typeof period.shortForecast !== "string" || !period.shortForecast.trim()
    ) return [];
    const start = Date.parse(period.startTime ?? "");
    const end = Date.parse(period.endTime ?? "");
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end <= now.getTime()) return [];
    return [{ period: { ...period, name: period.name, temperature: period.temperature, shortForecast: period.shortForecast }, start }];
  });
  return candidates.sort((a, b) => a.start - b.start)[0]?.period ?? null;
}
