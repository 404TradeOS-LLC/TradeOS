import type { AthenaKernelResult } from "@/lib/athena-client";

// Match the job rail's relative order for Job (Mobile Field), Customer, and
// Estimate. Project and Change order are selected scope, not providers.
const PROVIDER_ORDER = [
  "tradeos.athena.context.mobile-field",
  "tradeos.athena.context.customers",
  "tradeos.athena.context.estimates",
  "tradeos.athena.context.dispatch",
  "tradeos.athena.context.knowledge-engine",
  "tradeos.athena.context.memory",
  "tradeos.athena.context.costbook",
];

function providerRank(providerId: string): number {
  const rank = PROVIDER_ORDER.indexOf(providerId);
  return rank === -1 ? PROVIDER_ORDER.length : rank;
}

export function AthenaContextUsed({ result }: { result?: Pick<AthenaKernelResult, "contextUsed"> }) {
  const providers = [...(result?.contextUsed ?? [])].sort(
    (left, right) => providerRank(left.providerId) - providerRank(right.providerId),
  );

  return (
    <div className="border-t border-border/70 pt-3">
      <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Context used</h3>
      {providers.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No additional context used</p>
      ) : (
        <ul className="mt-2 grid gap-2">
          {providers.map(({ providerId, label, itemCount, modelInput }) => (
            <li key={providerId} className="text-sm text-foreground">
              {label}{" "}
              <span className="text-xs text-muted-foreground">
                · {modelInput === "withheld-budget"
                  ? "Omitted from model input to fit the context budget"
                  : `${itemCount} ${itemCount === 1 ? "item" : "items"}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
