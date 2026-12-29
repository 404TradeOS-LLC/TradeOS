"use client";

import { createContext, useActionState, useCallback, useContext, useState, type ReactNode } from "react";
import type { ProposalActionState } from "@/app/actions/proposals";

type ProposalRevisionContextValue = {
  /** The revision token the mounted editor's fields were rendered from. */
  revision: string | undefined;
  reconcileRevision: (nextRevision: string) => void;
};

const ProposalRevisionContext = createContext<ProposalRevisionContextValue | null>(null);

/**
 * Owns the staff editor's optimistic-concurrency token for one proposal
 * detail page. The token is pinned at mount: page revalidation must never
 * silently adopt a newer `proposal.updatedAt` under stale uncontrolled
 * field values, or another writer's edit would be overwritten instead of
 * refused with 409. The token advances only through
 * `useReconcilingProposalAction`, i.e. after this page's own successful
 * save, selection/allowance change, or lifecycle transition
 * (send/resend/decline/accept, #1728) — all are guarded server-side by
 * the pinned token, so the returned revision cannot contain an
 * intervening writer's edit. Fields are never remounted, so unsaved
 * editor text survives a child change.
 */
export function ProposalRevisionProvider({
  initialUpdatedAt,
  children,
}: {
  initialUpdatedAt: string | undefined;
  children: ReactNode;
}) {
  const [revision, setRevision] = useState(initialUpdatedAt);
  const reconcileRevision = useCallback((nextRevision: string) => {
    setRevision(nextRevision);
  }, []);
  return (
    <ProposalRevisionContext.Provider value={{ revision, reconcileRevision }}>
      {children}
    </ProposalRevisionContext.Provider>
  );
}

export function useProposalRevision(): ProposalRevisionContextValue {
  const context = useContext(ProposalRevisionContext);
  if (!context) {
    throw new Error("useProposalRevision must be used inside ProposalRevisionProvider");
  }
  return context;
}

/**
 * Runs a proposal mutation action and, on success, adopts the revision
 * the server returned for that mutation. Reconciling inside the action
 * wrapper (not an effect on the returned state) matters for deletes:
 * revalidation unmounts the deleted row before its state effect could
 * run, but the provider update dispatched here survives the unmount.
 */
export function useReconcilingProposalAction(
  action: (previousState: ProposalActionState, formData: FormData) => Promise<ProposalActionState>,
) {
  const { reconcileRevision } = useProposalRevision();
  return useActionState(async (previousState: ProposalActionState, formData: FormData) => {
    const result = await action(previousState, formData);
    if (result?.proposalUpdatedAt) {
      reconcileRevision(result.proposalUpdatedAt);
    }
    return result;
  }, undefined);
}
