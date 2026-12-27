import type { SendSnapshot } from "../proposals/sendClaims";
import type { CopperlineCoverImageRef } from "../documents/pdf-copperline";

export interface ProposalAcceptance {
  signerName: string | null;
  signerEmail: string | null;
  signatureDataUrl: string | null;
  signedAt: Date | null;
}

export interface GenerateProposalInput {
  estimateId: string;
  orgId?: string;
  companyName?: string;
  showLineItemDetail?: boolean;
  /** Cover page (Billy Dec 26: keep, option to leave out). Default ON. */
  includeCover?: boolean;
  coverImage?: Buffer | null;
  coverImageRef?: CopperlineCoverImageRef | null;
  termsAndConditions?: string;
  scopeOfWork?: string;
  assumptions?: string;
  exclusions?: string;
  timeline?: string;
  priceLow?: number | null;
  priceHigh?: number | null;
  finalPrice?: number | null;
  paymentScheduleJson?: unknown;
  paymentTermsNote?: string | null;
  acceptance?: ProposalAcceptance;
  /**
   * Send-path design §2: the frozen verified amounts + labels from the
   * proposal's last gated transition. When present the PDF renders the
   * frozen lines/total, not the live estimate lines. Absent for drafts
   * and legacy sent proposals (live render).
   */
  verifiedSnapshot?: SendSnapshot;
}

export interface GenerateProjectProposalInput {
  proposalId: string;
  orgId?: string;
  verifiedSnapshot?: SendSnapshot;
  /**
   * S102 frozen customer schedule override. Undefined = live/legacy terms;
   * an empty array = the frozen package had no schedule and none renders.
   */
  paymentScheduleJson?: unknown;
  /** Frozen (or live legacy) payment-terms note rendered with the schedule. */
  paymentTermsNote?: string | null;
  includeCover?: boolean;
  coverImage?: Buffer | null;
  coverImageRef?: CopperlineCoverImageRef | null;
}

export interface ProposalDocument {
  buffer: Buffer;
  filename: string;
  contentType: string;
}
