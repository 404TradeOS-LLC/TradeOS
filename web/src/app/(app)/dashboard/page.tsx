import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TodayExperience } from "@/components/dashboard/today-experience";
import { JobsiteWeather } from "@/components/dashboard/jobsite-weather";
import { CrewGpsPanel } from "@/components/dashboard/crew-gps-panel";
import { isTeamTimeEnabled } from "@/lib/team-time-config";
import { TodayAccessState } from "@/components/dashboard/today-access-state";
import { loadTodayData } from "@/lib/today-data";
import { isFirstRunRedirectNeeded } from "@/lib/onboarding-first-run";

export const metadata: Metadata = {
  title: "Today | TradeOS",
  description: "Your work, decisions, and next action. The TradeOS contractor command center.",
};

export default async function DashboardPage() {
  // DES-3: a brand-new organization never lands on the empty Today view —
  // it goes to first-estimate onboarding instead. The check fails open to
  // the dashboard, and completing onboarding clears it by itself (the
  // created draft estimate makes the org non-empty). Signup, login, and
  // auto-provisioning are untouched; the legacy recovery route stays as-is.
  // S094: start both reads together — the first-run gate (settings +
  // project/estimate counts) used to serialize ahead of the whole Today
  // fan-out on every dashboard load. The redirect still wins before any
  // render; only the waiting is overlapped. The catch guard keeps a
  // Today failure from surfacing as an unhandled rejection when the
  // redirect (or a gate failure) decides first — awaiting the promise
  // below still observes the original result.
  const firstRunPromise = isFirstRunRedirectNeeded();
  const dataPromise = loadTodayData();
  void dataPromise.catch(() => {});
  if (await firstRunPromise) redirect("/onboarding");
  const data = await dataPromise;
  if (!data) return <TodayAccessState />;
  return (
    <div data-tour="tour-welcome">
      <TodayExperience
        data={data}
        weather={<Suspense fallback={null}><JobsiteWeather work={data.work} /></Suspense>}
        crewGps={isTeamTimeEnabled() && data.dispatchOrganizationId
          ? <CrewGpsPanel key={data.dispatchOrganizationId} orgId={data.dispatchOrganizationId} timeZone={data.viewer.timeZone} />
          : undefined}
      />
    </div>
  );
}
