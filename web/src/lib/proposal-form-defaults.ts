/**
 * New-proposal form defaults (beta fix-list item #11).
 *
 * The estimate select used to open on "Use project intake only" even when
 * the project had a finalized estimate, and the company field defaulted to
 * the organization record name. Both defaults pointed at the wrong thing:
 * a contractor could send a proposal built on the wrong source with the
 * wrong company.
 */

export type ProposalEstimateOption = {
  id: string;
  version: number;
  /** Canonical estimate status ("draft" | "ready" | "sent" | ...). */
  status: string;
  createdAt?: string;
};

/**
 * The estimate the new-proposal form preselects.
 *
 * An explicit estimate from the URL wins — even a draft id, which the form
 * treats as intake because a draft estimate is not submittable. With no
 * explicit estimate, the form defaults to the latest ready version (highest
 * version number, newest first on a tie): a ready estimate is the finalized
 * price the proposal should be built on. When no estimate is ready, the
 * form keeps its intake default ("").
 */
export function resolveInitialProposalEstimateId(
  estimates: ProposalEstimateOption[],
  initialEstimateId?: string,
): string {
  if (initialEstimateId) return initialEstimateId;
  const ready = estimates
    .filter((estimate) => estimate.status === "ready")
    .sort((a, b) => {
      if (b.version !== a.version) return b.version - a.version;
      const aCreated = a.createdAt ? Date.parse(a.createdAt) : Number.NaN;
      const bCreated = b.createdAt ? Date.parse(b.createdAt) : Number.NaN;
      if (Number.isFinite(aCreated) && Number.isFinite(bCreated)) return bCreated - aCreated;
      return 0;
    });
  return ready[0]?.id ?? "";
}
