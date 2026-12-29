import type { Metadata } from "next";
import { TodayExperience } from "@/components/dashboard/today-experience";
import { TodayAccessState } from "@/components/dashboard/today-access-state";
import { loadTodayData } from "@/lib/today-data";
import { isNeedsYouFieldIssuesEnabled } from "@/lib/needs-you-field-config";
import { buildNeedsYouFieldIssues } from "@/lib/needs-you-field-issues";
import { NeedsYouFieldIssues } from "@/components/dashboard/needs-you-field-issues";
export const metadata: Metadata = { title: "Needs You | TradeOS" };
export default async function NeedsYouPage() {
  const data = await loadTodayData(true);
  if (!data) return <TodayAccessState />;
  if (!isNeedsYouFieldIssuesEnabled()) {
    return <TodayExperience data={data} initialView="attention" />;
  }
  return (
    <>
      <NeedsYouFieldIssues issues={buildNeedsYouFieldIssues(data.attention)} />
      <TodayExperience data={data} initialView="attention" />
    </>
  );
}
