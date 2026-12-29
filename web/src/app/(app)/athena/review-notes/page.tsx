import type { Metadata } from "next";
import { AthenaReviewNotes } from "@/components/athena/athena-review-notes";
import { getAthenaEstimateHandoffAuth } from "@/lib/athena-estimate-handoff-auth";
export const metadata: Metadata = { title: "Review notes | Athena | TradeOS", description: "Review contractor-authored Athena notes before starting an estimate." };
export default async function AthenaReviewNotesPage() {
  const handoff = await getAthenaEstimateHandoffAuth();
  return <AthenaReviewNotes canCreateEstimate={handoff.canCreateEstimate} identity={handoff.identity} />;
}
