import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { athenaOperationsViewHref } from "@/lib/athena-operator-nav";

export const metadata: Metadata = {
  title: "Athena Operations | TradeOS",
  description: "Events & DLQ is a view inside the Athena Operations tab.",
};

/** Legacy route: Events & DLQ moved into the Operations tab (Dec 27 cleanup,
 *  seven operator tabs to four). Bookmarks land on the same view, window
 *  preserved. The section itself lives in
 *  @/components/athena/athena-events-section. */
export default async function AthenaLegacyEventsDLQPage({
  searchParams,
}: {
  searchParams: Promise<{ window?: string }>;
}) {
  const query = await searchParams;
  redirect(athenaOperationsViewHref("events", query.window));
}
