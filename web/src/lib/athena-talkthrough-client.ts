/**
 * Talk-through estimate client (Dec 26, 2026): scope in -> estimate
 * out. The workspace posts the contractor's turns (typed or dictated
 * into the composer) and the server replays them through the session;
 * money state is never trusted from the client. Dark behind
 * ATHENA_TALKTHROUGH_ESTIMATE_ENABLED — the affordance is capability-
 * gated and this endpoint 404s while off. Confirm returns a builder
 * write plan only: nothing is saved or sent here, and the send gate
 * stays contractor-only.
 */
export type TalkthroughTurn =
  | { kind: "scope"; text: string }
  | { kind: "adjust"; text: string }
  | { kind: "blockers"; customerName?: string; address?: string; ratePerHour?: number }
  | { kind: "confirm" };

export interface TalkthroughReviewLine {
  description: string;
  hours: number;
  hoursProvenance: "contractor" | "history" | "org-default" | "suggested";
  ratePerHour: number;
  amount: number;
}

export interface TalkthroughReview {
  state: "blockers" | "review" | "confirmed";
  turnCount: number;
  blockers: string[];
  customerName: string | null;
  address: string | null;
  lines: TalkthroughReviewLine[];
  exclusions: string[];
  removedTerms: string[];
  totalHours: number;
  grossTotal: number;
  discountAmount: number;
  manualStatedTotal: number | null;
  total: number;
  statedVariance: number;
  warnings: string[];
  customerText: string;
  sent: false;
}

export interface TalkthroughWritePlan {
  customerName: string | null;
  address: string | null;
  lines: Array<{
    description: string; quantity: number; unitOfMeasure: "HR";
    unitCost: number; costType: "labor"; taxable: false;
  }>;
  discountAmount: number;
  manualStatedTotal: number | null;
  total: number;
  exclusions: string[];
  customerText: string;
  handoff: "estimate-builder-write-plan";
  sendGate: "contractor-only";
  sent: false;
}

export interface TalkthroughResponse {
  review: TalkthroughReview;
  writePlan: TalkthroughWritePlan | null;
  flags: { talkthroughEnabled: true; manualDiscountEnabled: boolean };
}

export class TalkthroughClientError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "TalkthroughClientError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function sendTalkthroughTurns(turns: TalkthroughTurn[]): Promise<TalkthroughResponse> {
  const response = await fetch("/api/proxy/athena/talkthrough/turns", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ turns }),
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    throw new TalkthroughClientError("Invalid talk-through response", response.status);
  }
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string"
      ? body.error
      : response.status === 404
        ? "Talk-through estimates are not enabled in this environment yet."
        : "Talk-through request failed";
    throw new TalkthroughClientError(message, response.status);
  }
  if (!isRecord(body) || !isRecord(body.review) || !Array.isArray(body.review.lines)) {
    throw new TalkthroughClientError("Invalid talk-through response", response.status);
  }
  return body as unknown as TalkthroughResponse;
}
