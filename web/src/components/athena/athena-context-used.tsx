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

type ContextUsedResult = Pick<AthenaKernelResult, "contextUsed">;

function sortedProviders(result?: ContextUsedResult) {
  return [...(result?.contextUsed ?? [])].sort(
    (left, right) => providerRank(left.providerId) - providerRank(right.providerId),
  );
}

export function AthenaContextUsed({
  result,
  excludeWithheld = false,
  bordered = true,
}: {
  result?: ContextUsedResult;
  /** The left rail separates Context used from the scope rows above it
   *  with a top border; as the trust rail's first section it does not. */
  bordered?: boolean;
  /** Trust-rail mode: budget-withheld providers move to the rail's
   *  "Not in this response" section instead of listing as used. The
   *  legacy left-rail rendering (flag off) keeps them inline. */
  excludeWithheld?: boolean;
}) {
  const providers = sortedProviders(result).filter(
    (provider) => !excludeWithheld || provider.modelInput !== "withheld-budget",
  );

  return (
    <div className={bordered ? "border-t border-border/70 pt-3" : undefined}>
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

const CLAIM_STATES = ["verified", "unverified", "stale", "conflicting", "unknown"] as const;
type ClaimState = (typeof CLAIM_STATES)[number];

/**
 * Trust counts for the rail, from response metadata only: the draft
 * evidence summary when the kernel sent one, otherwise the per-provider
 * claim states riding on contextUsed (AIE-005 Slice 4). Returns no rows
 * when the response carries neither — the section then hides rather
 * than implying a trust verdict the server never made.
 */
function trustRows(
  result?: Pick<AthenaKernelResult, "contextUsed" | "draftEvidence">,
): Array<{ state: ClaimState; count: number }> {
  const counts = new Map<ClaimState, number>();
  const add = (state: ClaimState, count: unknown) => {
    if (typeof count === "number" && Number.isSafeInteger(count) && count > 0) {
      counts.set(state, (counts.get(state) ?? 0) + count);
    }
  };
  if (result?.draftEvidence) {
    add("verified", result.draftEvidence.verified);
    add("unverified", result.draftEvidence.unverified);
    add("stale", result.draftEvidence.stale);
  } else {
    for (const provider of result?.contextUsed ?? []) {
      for (const claim of provider.claims ?? []) {
        if ((CLAIM_STATES as readonly string[]).includes(claim.state)) {
          add(claim.state, 1);
        }
      }
    }
  }
  return CLAIM_STATES.flatMap((state) => {
    const count = counts.get(state);
    return count ? [{ state, count }] : [];
  });
}

/**
 * Canonical Athena Workspace right rail (Figma 289:2): CONTEXT USED /
 * TRUST / NOT IN THIS RESPONSE. Dark behind ATHENA_TRUST_RAIL_ENABLED
 * (the workspace only renders this while the capability is on) and
 * metadata-only: every row comes from the latest response envelope.
 * The canonical frame's example exclusions (Inventory, Live location)
 * and its authority line have no server metadata behind them, so they
 * are deliberately not rendered — "Not in this response" lists only
 * providers the kernel actually withheld from model input, and Trust
 * hides entirely when the response carries no claim evidence.
 */
export function AthenaTrustRail({
  result,
}: {
  result?: Pick<AthenaKernelResult, "contextUsed" | "draftEvidence">;
}) {
  const trust = trustRows(result);
  const withheld = sortedProviders(result).filter(
    (provider) => provider.modelInput === "withheld-budget",
  );

  return (
    <div className="grid content-start gap-4">
      <AthenaContextUsed result={result} excludeWithheld bordered={false} />
      {trust.length > 0 ? (
        <div className="border-t border-border/70 pt-3">
          <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Trust</h3>
          <ul className="mt-2 grid gap-2">
            {trust.map(({ state, count }) => (
              <li key={state} className="text-sm text-foreground">
                {count} {state}{" "}
                <span className="text-xs text-muted-foreground">
                  {count === 1 ? "claim" : "claims"} checked in this response
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {withheld.length > 0 ? (
        <div className="border-t border-border/70 pt-3">
          <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Not in this response
          </h3>
          <ul className="mt-2 grid gap-2">
            {withheld.map(({ providerId, label }) => (
              <li key={providerId} className="text-sm text-foreground">
                {label}{" "}
                <span className="text-xs text-muted-foreground">
                  · Omitted from model input to fit the context budget
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
