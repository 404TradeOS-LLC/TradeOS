import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { getAthenaPersonalMemory } from "@/lib/api";
import { getSessionToken } from "@/lib/session";

export const metadata: Metadata = { title: "Personal Athena Memory | TradeOS" };

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

export default async function AthenaPersonalMemoryPage() {
  const token = await getSessionToken();
  if (!token) redirect("/login");

  const result = await getAthenaPersonalMemory(token, AbortSignal.timeout(3000)).catch(() => null);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <Link href="/settings" className={buttonVariants({ variant: "outline", className: "w-fit" })}>
        Back to Settings
      </Link>
      <PageHeader title="Personal memory" description="Active memories Athena has saved for you in this workspace." />
      {!result ? (
        <EmptyState title="We couldn't load your saved memories" description="Reload this page to try again." />
      ) : result.memories.length === 0 ? (
        <EmptyState title="No personal memories saved" description="Saved memories will appear here for this workspace." />
      ) : (
        <>
          {result.hasMore ? <p className="text-sm text-muted-foreground">Showing the 50 most recently saved memories.</p> : null}
          <ul className="grid gap-3">
            {result.memories.map((memory) => (
              <li key={memory.id} className="min-w-0 space-y-3 rounded-xl border border-border bg-card px-4 py-4 sm:px-5">
                <h2 className="break-words text-sm font-semibold text-foreground">{memory.kind.replace(/[._]/g, " ")}</h2>
                <p className="whitespace-pre-wrap break-words text-sm text-foreground">
                  {typeof memory.value === "string" ? memory.value : JSON.stringify(memory.value, null, 2)}
                </p>
                <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                  <div><dt className="inline font-medium">Source </dt><dd className="inline">{memory.sourceKind.replaceAll("_", " ")}</dd></div>
                  <div><dt className="inline font-medium">Updated </dt><dd className="inline"><time dateTime={memory.updatedAt}>{dateFormat.format(new Date(memory.updatedAt))}</time></dd></div>
                  {memory.expiresAt ? (
                    <div><dt className="inline font-medium">Expires </dt><dd className="inline"><time dateTime={memory.expiresAt}>{dateFormat.format(new Date(memory.expiresAt))}</time></dd></div>
                  ) : null}
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
