import { CloudSun, Droplets, Wind } from "lucide-react";
import { selectDashboardWeatherJob } from "@/lib/dashboard-weather";
import type { TodayWorkItem } from "@/lib/today-model";
import { getWeatherForCoordinates } from "@/lib/weather";

export async function JobsiteWeather({ work }: { work: TodayWorkItem[] }) {
  const job = selectDashboardWeatherJob(work);
  if (!job) return null;

  const forecast = typeof job.latitude === "number" && typeof job.longitude === "number"
    ? await getWeatherForCoordinates(job.latitude, job.longitude)
    : null;

  return (
    <section aria-labelledby="today-weather-heading" className="m-4 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="today-weather-heading" className="flex items-center gap-2 text-sm font-semibold">
          <CloudSun aria-hidden="true" size={17} className="text-accent-foreground" />
          Jobsite weather
        </h3>
        {forecast?.locationLabel ? <p className="text-xs text-muted-foreground">{forecast.locationLabel}</p> : null}
      </div>
      <p className="mt-1 break-words text-xs text-muted-foreground">{job.title}</p>
      {forecast ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-2xl font-semibold tabular-nums">{forecast.temperature}°{forecast.temperatureUnit}</p>
            <div>
              <p className="text-sm font-medium">{forecast.shortForecast}</p>
              <p className="text-xs text-muted-foreground">{forecast.periodName} forecast</p>
            </div>
          </div>
          <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-2 border-t border-border pt-3 text-xs">
            {forecast.precipitationChance !== null ? (
              <div className="flex items-center gap-1.5">
                <dt className="flex items-center gap-1.5"><Droplets aria-hidden="true" size={14} /> Precipitation</dt>
                <dd className="font-medium">{forecast.precipitationChance}%</dd>
              </div>
            ) : null}
            {forecast.wind ? (
              <div className="flex items-center gap-1.5">
                <dt className="flex items-center gap-1.5"><Wind aria-hidden="true" size={14} /> Wind</dt>
                <dd className="font-medium">{forecast.wind}</dd>
              </div>
            ) : null}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">National Weather Service</p>
        </>
      ) : <p className="mt-3 text-sm text-muted-foreground">Forecast unavailable for this jobsite.</p>}
    </section>
  );
}
