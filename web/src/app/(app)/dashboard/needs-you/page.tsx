import type { Metadata } from "next";
import { TodayExperience } from "@/components/dashboard/today-experience";
import { TodayAccessState } from "@/components/dashboard/today-access-state";
import { loadTodayData } from "@/lib/today-data";
import { isNeedsYouFieldIssuesEnabled } from "@/lib/needs-you-field-config";
import { buildNeedsYouFieldIssues } from "@/lib/needs-you-field-issues";
import { NeedsYouFieldIssues } from "@/components/dashboard/needs-you-field-issues";
import { isFieldTargetEnabled } from "@/lib/field-target-config";
import { buildFieldOfficeReview } from "@/lib/field-sync-model";
import { FieldOfficeReview } from "@/components/dashboard/field-office-review";
export const metadata: Metadata = { title: "Needs You | TradeOS" };
export default async function NeedsYouPage() {
  const data = await loadTodayData(true);
  if (!data) return <TodayAccessState />;
  const fieldIssuesEnabled = isNeedsYouFieldIssuesEnabled();
  // Dark TARGET slice (2026-12-29): office-review lane behind its own
  // flag. Parked-record server feed lands with the photo-queue slice,
  // so the lane honestly renders empty until then.
  const officeReviewEnabled = isFieldTargetEnabled();
  if (!fieldIssuesEnabled && !officeReviewEnabled) {
    return <TodayExperience data={data} initialView="attention" />;
  }
  return (
    <>
      {officeReviewEnabled ? (
        <FieldOfficeReview items={buildFieldOfficeReview([])} />
      ) : null}
      {fieldIssuesEnabled ? (
        <NeedsYouFieldIssues issues={buildNeedsYouFieldIssues(data.attention)} />
      ) : null}
      <TodayExperience data={data} initialView="attention" />
    </>
  );
}
