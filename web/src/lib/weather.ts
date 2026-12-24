import "server-only";
import { type ForecastPeriodCandidate, selectRelevantForecastPeriod } from "@/lib/weather-forecast";

const USER_AGENT = "TradeOS (https://app.404tradeos.com, support@404tradeos.com)";
const REVALIDATE_SECONDS = 1800;
// S094: 2.5s total deadline for both sequential NWS fetches (one shared
// AbortSignal). Weather is fail-soft decoration inside a Suspense
// boundary, but the pending stream still delays the document load event
// the rendered-Today budget measures; 10s let a slow NWS hold it open.
// A timeout renders the existing "Forecast unavailable" state.
const TOTAL_TIMEOUT_MS = 2_500;

interface NwsPointsResponse {
  properties?: {
    forecast?: string;
    relativeLocation?: { properties?: { city?: string; state?: string } };
  };
}

interface NwsForecastResponse {
  properties?: {
    periods?: ForecastPeriodCandidate[];
  };
}

/** Reuses the Day Map’s geocode. Only rounded coordinates go to NWS. */
export async function getWeatherForCoordinates(lat: number, lon: number) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  try {
    const options = {
      signal: AbortSignal.timeout(TOTAL_TIMEOUT_MS),
      redirect: "error" as const,
      headers: { "User-Agent": USER_AGENT, Accept: "application/geo+json" },
      next: { revalidate: REVALIDATE_SECONDS },
    };

    const pointsResponse = await fetch(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`, options);
    if (!pointsResponse.ok) return null;
    const points = (await pointsResponse.json()) as NwsPointsResponse;
    const forecastUrl = points.properties?.forecast;
    if (typeof forecastUrl !== "string" || !/^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast$/.test(forecastUrl)) return null;

    const forecastResponse = await fetch(forecastUrl, options);
    if (!forecastResponse.ok) return null;
    const forecast = (await forecastResponse.json()) as NwsForecastResponse;
    const period = selectRelevantForecastPeriod(forecast.properties?.periods);
    if (!period) return null;

    const location = points.properties?.relativeLocation?.properties;
    const locationLabel = typeof location?.city === "string" && typeof location.state === "string"
      ? `${location.city}, ${location.state}`
      : null;
    const chance = period.probabilityOfPrecipitation?.value;
    const wind = [period.windSpeed, period.windDirection]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .join(" ");

    return {
      locationLabel,
      periodName: period.name,
      shortForecast: period.shortForecast,
      temperature: period.temperature,
      temperatureUnit: period.temperatureUnit === "C" ? "C" : "F",
      precipitationChance: typeof chance === "number" && chance >= 0 && chance <= 100 ? chance : null,
      wind: wind || null,
    };
  } catch {
    return null;
  }
}
