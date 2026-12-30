import type { Metadata } from "next";
import { TodayExperience } from "@/components/dashboard/today-experience";
import { TodayAccessState } from "@/components/dashboard/today-access-state";
import { loadTodayData } from "@/lib/today-data";
import { isNeedsYouFieldIssuesEnabled } from "@/lib/needs-you-field-config";
import { buildNeedsYouFieldIssues } from "@/lib/needs-you-field-issues";
import { NeedsYouFieldIssues } from "@/components/dashboard/needs-you-field-issues";
import { isFieldTargetEnabled } from "@/lib/field-target-config";
import {
  FieldOfficeReview,
  type FieldOfficeReviewFeedItem,
} from "@/components/dashboard/field-office-review";
import { apiFetch } from "@/lib/api";
import { getSessionToken } from "@/lib/session";
export const metadata: Metadata = { title: "Needs You | TradeOS" };
export default async function NeedsYouPage() {
  const data = await loadTodayData(true);
  if (!data) return <TodayAccessState />;
  const fieldIssuesEnabled = isNeedsYouFieldIssuesEnabled();
  // Dark TARGET slice (2026-12-29; server feed 2026-12-30):
  // office-review lane behind its own flag, fed by parked
  // field_sync_records. A failed feed renders an honest unavailable
  // note, never a false empty state.
  const officeReviewEnabled = isFieldTargetEnabled();
  let officeReviewItems: FieldOfficeReviewFeedItem[] = [];
  let officeReviewUnavailable = false;
  if (officeReviewEnabled) {
    const token = await getSessionToken();
    if (token) {
      try {
        officeReviewItems = await apiFetch<FieldOfficeReviewFeedItem[]>(
          "/api/v1/field-sync/office-review",
          { token },
        );
      } catch {
        officeReviewUnavailable = true;
      }
    } else {
      officeReviewUnavailable = true;
    }
  }
  if (!fieldIssuesEnabled && !officeReviewEnabled) {
    return <TodayExperience data={data} initialView="attention" />;
  }
  return (
    <>
      {officeReviewEnabled ? (
        officeReviewUnavailable ? (
          <section aria-label="Field office review" className="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
            <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Field office review
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Parked field items couldn&apos;t load. Nothing was applied or discarded.
            </p>
          </section>
        ) : (
          <FieldOfficeReview items={officeReviewItems} />
        )
      ) : null}
      {fieldIssuesEnabled ? (
        <NeedsYouFieldIssues issues={buildNeedsYouFieldIssues(data.attention)} />
      ) : null}
      <TodayExperience data={data} initialView="attention" />
    </>
  );
}
