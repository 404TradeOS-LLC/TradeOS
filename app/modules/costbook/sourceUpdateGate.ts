import type { CostDataProvenanceStatus } from "./provenance";

/**
 * Source-update approval gate (issue #518, dark).
 *
 * Pure assessment of a proposed external-source update before it may affect
 * installed assembly mappings or estimates. Policy:
 * docs/architecture/ASSEMBLY_CATALOG_SOURCE_PROVENANCE_POLICY.md
 *
 * This module is deliberately not wired to any route, service, or UI yet.
 * Wiring it into the recipe-upgrade and candidate-promotion paths (with
 * persisted, tenant-scoped approval/audit rows) is a follow-up slice.
 * Existing gates stay authoritative in the meantime: recipe upgrades require
 * explicit review before apply, and Costbook candidates require named-human
 * promotion.
 */

/** AIE-003 D2 label for unverified/stale reference data. Exact wording. */
export const D2_UNVERIFIED_LABEL = "unverified — reference data, confirm before quoting";

export type SourceFamily = "odot" | "oes" | "indot-cy2025" | "buildermuse";

/** What the proposed update is trying to do. */
export type SourceUpdateTarget =
  /** Estimator-facing reference display only; no pricing effect. */
  | "reference-display"
  /** Create an unapproved Costbook research candidate. */
  | "research-candidate"
  /** Write a direct cost leg (material cost, labor rate, equipment, bill rate). */
  | "direct-cost-leg"
  /** Change installed assembly mappings or installed recipe composition. */
  | "installed-mappings"
  /** Change pricing on estimates (draft or customer-facing). */
  | "estimates";

export interface SourceUpdateApproval {
  /** Named estimator who approved; anonymous/system approvals never match. */
  approvedBy: string;
  /** ISO timestamp of the approval decision. */
  approvedAt: string;
  /** Exact source identifier assessed (must match the update). */
  sourceIdentifier: string;
  /** Exact source version/release assessed (must match the update). */
  sourceVersion: string;
  /** Scopes this approval covers. */
  scopes: readonly ("installed-mappings" | "estimates")[];
  /** The approver reviewed the diff between old and new evidence. */
  diffReviewed: boolean;
}

export interface SourceUpdateProposal {
  family: SourceFamily;
  sourceIdentifier: string;
  sourceVersion: string;
  /** False until the source is registered with full provenance (ODOT today). */
  sourceRegistered: boolean;
  provenanceStatus: CostDataProvenanceStatus;
  /** True when the evidence is past its freshness window (D1). */
  stale: boolean;
  target: SourceUpdateTarget;
  /** Only meaningful for target "estimates". */
  customerFacing?: boolean;
  /**
   * BuilderMuse only: separately verified provenance (exact source date,
   * local geography, supplier SKU, primary evidence) is attached.
   */
  verifiedProvenanceAttached?: boolean;
  approval?: SourceUpdateApproval | null;
  /** Assessment time; approvals recorded after this do not authorize. */
  now?: Date;
}

export type SourceUpdateDecision = "allow" | "require-approval" | "block";

export interface SourceUpdateAssessment {
  decision: SourceUpdateDecision;
  /** D2 label to render beside the value, or null when not required. */
  label: string | null;
  reasons: string[];
}

/**
 * Benchmark families whose values are composite/statistical evidence and may
 * never be written as a direct cost leg. BuilderMuse material rows are the
 * exception: with verified provenance they may become research candidates
 * (still never a direct cost leg without candidate promotion).
 */
const BENCHMARK_ONLY_FAMILIES: ReadonlySet<SourceFamily> = new Set(["odot", "oes", "indot-cy2025"]);

function approvalMatches(proposal: SourceUpdateProposal, now: Date): boolean {
  const approval = proposal.approval;
  if (!approval) return false;
  if (!approval.approvedBy.trim()) return false;
  if (!approval.diffReviewed) return false;
  if (approval.sourceIdentifier !== proposal.sourceIdentifier) return false;
  if (approval.sourceVersion !== proposal.sourceVersion) return false;
  const approvedAt = Date.parse(approval.approvedAt);
  if (!Number.isFinite(approvedAt) || approvedAt > now.getTime()) return false;
  if (proposal.target === "installed-mappings" || proposal.target === "estimates") {
    return approval.scopes.includes(proposal.target);
  }
  return true;
}

export function assessSourceUpdate(proposal: SourceUpdateProposal): SourceUpdateAssessment {
  const now = proposal.now ?? new Date();
  const reasons: string[] = [];
  const unverified =
    proposal.provenanceStatus !== "documented" || proposal.stale;
  const label = unverified ? D2_UNVERIFIED_LABEL : null;

  if (!proposal.sourceRegistered) {
    reasons.push(
      `Source ${proposal.sourceIdentifier} is not registered with full provenance; register it before any use.`
    );
    return { decision: "block", label, reasons };
  }

  if (proposal.target === "direct-cost-leg") {
    reasons.push(
      BENCHMARK_ONLY_FAMILIES.has(proposal.family)
        ? "Benchmark evidence must not be decomposed into or written as a direct cost leg."
        : "Source data reaches a cost leg only through candidate review and named-human promotion."
    );
    return { decision: "block", label, reasons };
  }

  if (
    proposal.family === "buildermuse" &&
    proposal.target !== "reference-display" &&
    !proposal.verifiedProvenanceAttached
  ) {
    reasons.push(
      "BuilderMuse rows require separately verified provenance (exact source date, local geography, supplier SKU, primary evidence) before candidate creation."
    );
    return { decision: "block", label, reasons };
  }

  const approved = approvalMatches(proposal, now);

  if (proposal.target === "estimates" && proposal.customerFacing && unverified && !approved) {
    reasons.push(
      `Unverified or stale reference data must not enter a customer-facing estimate without estimator review (${D2_UNVERIFIED_LABEL}).`
    );
    return { decision: "block", label, reasons };
  }

  if (
    (proposal.target === "installed-mappings" || proposal.target === "estimates") &&
    !approved
  ) {
    reasons.push(
      "A named estimator must approve this exact source version, with the diff reviewed, before it affects installed mappings or estimates."
    );
    return { decision: "require-approval", label, reasons };
  }

  if (unverified) {
    reasons.push(`Reference data is unverified or stale; render the D2 label: ${D2_UNVERIFIED_LABEL}.`);
  }
  return { decision: "allow", label, reasons };
}
