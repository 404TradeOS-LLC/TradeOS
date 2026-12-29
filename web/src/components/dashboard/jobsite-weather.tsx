import { CloudSun, Droplets, Wind } from "lucide-react";
import { selectDashboardWeatherJob } from "@/lib/dashboard-weather";
import type { TodayWorkItem } from "@/lib/today-model";
import { getWeatherForCoordinates } from "@/lib/weather";

/**
 * One weather line inside the Today schedule panel (simplified Today):
 * the first jobsite's forecast without repeating the job title, which
 * already renders once as a schedule row or Needs You item.
 */
export async function JobsiteWeather({ work }: { work: TodayWorkItem[] }) {
  const job = selectDashboardWeatherJob(work);
  if (!job) return null;

  const forecast = typeof job.latitude === "number" && typeof job.longitude === "number"
    ? await getWeatherForCoordinates(job.latitude, job.longitude)
    : null;

  if (!forecast) {
    return (
      <p className="today-weather-line">
        <CloudSun aria-hidden="true" size={15} className="text-accent-foreground" />
        Forecast unavailable for this jobsite.
      </p>
    );
  }

  return (
    <p className="today-weather-line" aria-label="Jobsite weather">
      <CloudSun aria-hidden="true" size={15} className="text-accent-foreground" />
      <strong className="tabular-nums">{forecast.temperature}°{forecast.temperatureUnit}</strong>
      <span>{forecast.shortForecast}{forecast.locationLabel ? ` · ${forecast.locationLabel}` : ""}</span>
      {forecast.precipitationChance !== null ? (
        <span className="flex items-center gap-1"><Droplets aria-hidden="true" size={13} /> {forecast.precipitationChance}%</span>
      ) : null}
      {forecast.wind ? (
        <span className="flex items-center gap-1"><Wind aria-hidden="true" size={13} /> {forecast.wind}</span>
      ) : null}
      <span className="text-[10px] uppercase tracking-widest">National Weather Service</span>
    </p>
  );
}
