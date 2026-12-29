import {
  TalkthroughSession, isTalkthroughEnabled, TALKTHROUGH_FLAG,
  type TalkthroughReview, type TalkthroughWritePlan,
} from "./session";
import { isManualDiscountEnabled } from "../estimate-engine/manualDiscount";

/**
 * Athena workspace wiring for talk-through (Dec 26, 2026): the
 * dictation/composer in the Athena workspace posts the contractor's
 * turns here; the session is replayed deterministically server-side
 * per request, so no new table/migration and no client-trusted money
 * state — the client cannot forge a discount, a rate provenance, or a
 * total, it can only replay its own utterances. Durable conversation
 * persistence (ATHENA_CONVERSATIONS_ENABLED) is a separate dark slice;
 * this surface honestly does not claim it.
 *
 * Gates, both default OFF, exact "true" only:
 * - ATHENA_TALKTHROUGH_ESTIMATE_ENABLED off -> 404 (dark, same posture
 *   as voice/conversations; the workspace affordance is capability-
 *   gated so it never renders while dark).
 * - ESTIMATE_MANUAL_DISCOUNT_ENABLED is enforced inside the session on
 *   the chat discount path, exactly like the builder API — "make it
 *   $800" from chat is refused while dark, total unchanged. There is
 *   no bypass: confirm() also refuses to hand off a discounted write
 *   plan while that flag is off.
 *
 * Nothing here writes or sends: confirm returns a builder write plan;
 * persistence and the contractor-only send gate stay with the existing
 * estimate/proposal services.
 */

export type TalkthroughTurn =
  | { kind: "scope"; text: string }
  | { kind: "adjust"; text: string }
  | { kind: "blockers"; customerName?: string; address?: string; ratePerHour?: number }
  | { kind: "confirm" };

export type TalkthroughReplayResult =
  | { ok: true; review: TalkthroughReview; writePlan: TalkthroughWritePlan | null;
      flags: { talkthroughEnabled: true; manualDiscountEnabled: boolean } }
  | { ok: false; status: 400 | 404; message: string };

export function replayTalkthrough(
  turns: TalkthroughTurn[],
  env: NodeJS.ProcessEnv = process.env,
): TalkthroughReplayResult {
  if (!isTalkthroughEnabled(env)) {
    return { ok: false, status: 404, message: `Route not found: talk-through estimate is not enabled (${TALKTHROUGH_FLAG})` };
  }
  if (turns.length === 0 || turns[0].kind !== "scope") {
    return { ok: false, status: 400, message: "A talk-through starts with one scope dump." };
  }
  const confirmIndex = turns.findIndex((t) => t.kind === "confirm");
  if (confirmIndex !== -1 && confirmIndex !== turns.length - 1) {
    return { ok: false, status: 400, message: "Confirm is the final talk-through turn." };
  }
  if (turns.slice(1).some((t) => t.kind === "scope")) {
    return { ok: false, status: 400, message: "One scope dump per talk-through; use adjustment turns after it." };
  }

  // No client-supplied defaults: history/org rate defaults must come
  // from server-side records when that slice lands, never from the
  // request body, or provenance labels would be forgeable.
  const session = new TalkthroughSession({}, { env });
  let review: TalkthroughReview | null = null;
  let writePlan: TalkthroughWritePlan | null = null;
  for (const turn of turns) {
    if (turn.kind === "scope") review = session.scopeDump(turn.text);
    else if (turn.kind === "adjust") review = session.adjust(turn.text);
    else if (turn.kind === "blockers") review = session.answerBlockers(turn);
    else {
      const done = session.confirm();
      review = done;
      writePlan = done.writePlan;
    }
  }
  return {
    ok: true,
    review: review!,
    writePlan,
    flags: { talkthroughEnabled: true, manualDiscountEnabled: isManualDiscountEnabled(env) },
  };
}
