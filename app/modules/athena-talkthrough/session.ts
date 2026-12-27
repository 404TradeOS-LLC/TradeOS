import { round2 } from "../estimate-engine/formulas";
import { resolveManualDiscount, DISCOUNT_LABEL } from "../estimate-engine/manualDiscount";

/**
 * Athena talk-through estimate session (Dec 26, 2026 — Billy: "I just
 * should be able to give you scope and then it put estimate out
 * quickly").
 *
 * Speed is the acceptance bar: ONE scope dump -> ONE review screen.
 * At most ONE blocker-question round, and only for facts whose absence
 * would force invention (customer, address, rate/total). Everything
 * else is defaulted with labelled provenance and shown on the review
 * screen for one-tap confirm/edit. No serial interrogation: the
 * existing ask-first quantity questions (ai-estimate-assist/askFirst.ts,
 * max 3) are NOT asked here — underspecified quantities become
 * labelled suggestions on the review screen instead.
 *
 * Honesty rules, unchanged: hours/rate come from the contractor or are
 * labelled suggestions requiring confirm (D2 label verbatim); amounts
 * are never invented ("you pick the price" refuses); "make it $800"
 * goes through Lane A's manual-discount resolver (fixed discount,
 * over-discount refused, §12 stated-total path untouched); remove-
 * entirely scrubs the term from every customer-facing string, while
 * exclude keeps a visible exclusion — the two are distinct. This
 * module writes nothing and sends nothing: confirm() returns a write
 * plan for the existing estimate service / builder handoff, and the
 * contractor still reviews/sends from there.
 *
 * Dark: ATHENA_TALKTHROUGH_ESTIMATE_ENABLED, default OFF, exact
 * "true" only (same posture as the other Athena dark flags).
 */

export const TALKTHROUGH_FLAG = "ATHENA_TALKTHROUGH_ESTIMATE_ENABLED";
export const D2_LABEL = "unverified — reference data, confirm before quoting";

export function isTalkthroughEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[TALKTHROUGH_FLAG] === "true";
}

export type Provenance = "contractor" | "history" | "org-default" | "suggested";

export interface TalkthroughLine {
  description: string;
  hours: number;
  hoursProvenance: Provenance;
  ratePerHour: number;
  amount: number;
}

export interface TalkthroughDefaults {
  /** Contractor's usual labor rate from history/org settings, if known. */
  ratePerHour?: number;
  rateProvenance?: "history" | "org-default";
  customerName?: string;
  address?: string;
}

export interface TalkthroughReview {
  state: "blockers" | "review" | "confirmed";
  /** Contractor turns consumed so far — the time-to-estimate metric. */
  turnCount: number;
  blockers: string[];
  customerName: string | null;
  address: string | null;
  lines: TalkthroughLine[];
  exclusions: string[];
  removedTerms: string[];
  totalHours: number;
  grossTotal: number;
  discountAmount: number;
  manualStatedTotal: number | null;
  /** gross - discount; foots exactly to the customer text. */
  total: number;
  /** total - manualStatedTotal when later edits moved it; else 0. */
  statedVariance: number;
  warnings: string[];
  customerText: string;
  sent: false;
}

/** Deterministic labelled hour suggestions for common demo/cleanout
 *  scope. Suggestions only — provenance "suggested", D2-labelled on
 *  the review screen, and confirm() is the contractor accepting them. */
const HOUR_SUGGESTIONS: Array<[RegExp, number]> = [
  [/contents|furniture|cleanout/i, 8],
  [/carpet/i, 4],
  [/toilet/i, 2],
  [/knee wall/i, 2],
  [/countertop|sink/i, 3],
  [/vanit/i, 3],
  [/appliance/i, 2],
  [/protect.*floor/i, 1],
  [/broom|sweep/i, 2],
  [/wallpaper/i, 3],
];

function cleanClause(raw: string): string {
  return raw.replace(/\s+/g, " ").replace(/^[-•\d.)\s]+/, "").trim().replace(/[.]$/, "");
}

export class TalkthroughSession {
  private turnCount = 0;
  private customerName: string | null;
  private address: string | null;
  private ratePerHour: number | null = null;
  private rateProvenance: Provenance = "contractor";
  private lines: Array<Omit<TalkthroughLine, "ratePerHour" | "amount">> = [];
  private exclusions: string[] = [];
  private removedTerms: string[] = [];
  private discountAmount = 0;
  private manualStatedTotal: number | null = null;
  private confirmed = false;
  private refusal: string | null = null;

  constructor(defaults: TalkthroughDefaults = {}) {
    this.customerName = defaults.customerName ?? null;
    this.address = defaults.address ?? null;
    if (defaults.ratePerHour && defaults.ratePerHour > 0) {
      this.ratePerHour = defaults.ratePerHour;
      this.rateProvenance = defaults.rateProvenance ?? "history";
    }
  }

  /** Turn 1: the scope dump. Returns blockers (one round) or review. */
  scopeDump(text: string): TalkthroughReview {
    this.turnCount += 1;
    this.refusal = null;
    if (/\byou (pick|decide|choose).*(price|total|rate)\b/i.test(text)) {
      this.refusal = "I won't invent a price — give me your rate or a total and I'll build it instantly.";
      return this.review();
    }
    const rate = text.match(/\$\s?(\d+(?:\.\d{1,2})?)\s*(?:\/\s*hr|per hour|an hour)/i);
    if (rate) { this.ratePerHour = Number(rate[1]); this.rateProvenance = "contractor"; }
    const customer = text.match(/\bfor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/);
    if (customer && !this.customerName) this.customerName = customer[1];
    const address = text.match(/\b(\d+\s+[A-Z][\w ]*?(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd)\b[^,;]*)/);
    if (address && !this.address) this.address = address[1].trim();

    // Scope clauses: after the first ':' if present, split on ; or newline.
    const scopePart = text.includes(":") ? text.slice(text.indexOf(":") + 1) : text;
    for (const raw of scopePart.split(/[;\n]+/)) {
      const clause = cleanClause(raw);
      if (clause.length < 4) continue;
      if (/^(demo|cleanout only|labor only|owner.*dumpster|helper)\b/i.test(clause) && !/\d/.test(clause)) continue;
      const stated = clause.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/i);
      const description = clause.replace(/\(?\d+(?:\.\d+)?\s*(?:hours?|hrs?)\)?/i, "").replace(/\s+/g, " ").trim()
        .replace(/^./, (c) => c.toUpperCase());
      if (stated) {
        this.lines.push({ description, hours: Number(stated[1]), hoursProvenance: "contractor" });
      } else {
        const suggestion = HOUR_SUGGESTIONS.find(([re]) => re.test(clause));
        this.lines.push({ description, hours: suggestion ? suggestion[1] : 2, hoursProvenance: "suggested" });
      }
    }
    return this.review();
  }

  /** One blocker round: contractor supplies all missing facts at once. */
  answerBlockers(input: { customerName?: string; address?: string; ratePerHour?: number }): TalkthroughReview {
    this.turnCount += 1;
    if (input.customerName) this.customerName = input.customerName;
    if (input.address) this.address = input.address;
    if (input.ratePerHour && input.ratePerHour > 0) {
      this.ratePerHour = input.ratePerHour; this.rateProvenance = "contractor";
    }
    return this.review();
  }

  /**
   * Adjustment turn — may combine several edits in one utterance, e.g.
   * "Remove wallpaper entirely and make it 800". Also handles
   * "exclude wallpaper", "carpet 5 hours", "make it $800".
   */
  adjust(text: string): TalkthroughReview {
    this.turnCount += 1;
    this.refusal = null;
    const remove = text.match(/remove\s+(.+?)\s+entirely/i) ?? text.match(/take\s+(.+?)\s+out\s+completely/i);
    if (remove) {
      const term = remove[1].trim().toLowerCase();
      this.removedTerms.push(term);
      this.lines = this.lines.filter((l) => !l.description.toLowerCase().includes(term));
      this.exclusions = this.exclusions.filter((e) => !e.toLowerCase().includes(term));
    }
    const exclude = text.match(/exclude\s+([a-z][a-z ]*?)(?:\s+and\b|[.;]|$)/i);
    if (exclude && !remove) {
      const term = exclude[1].trim();
      this.lines = this.lines.filter((l) => !l.description.toLowerCase().includes(term.toLowerCase()));
      if (!this.exclusions.some((e) => e.toLowerCase() === term.toLowerCase())) {
        this.exclusions.push(term.replace(/^./, (c) => c.toUpperCase()));
      }
    }
    const edit = text.match(/([a-z][a-z ]*?)\s+(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/i);
    if (edit && !/make it/i.test(edit[1])) {
      const key = edit[1].trim().toLowerCase().split(" ").pop()!;
      const line = this.lines.find((l) => l.description.toLowerCase().includes(key));
      if (line) { line.hours = Number(edit[2]); line.hoursProvenance = "contractor"; }
    }
    const makeIt = text.match(/make it\s+\$?\s?([\d,]+(?:\.\d{1,2})?)/i);
    if (makeIt) {
      const stated = Number(makeIt[1].replace(/,/g, ""));
      const resolved = resolveManualDiscount({
        grossPreTaxTotalPrice: this.gross(),
        manualStatedTotal: stated,
      });
      if (!resolved.ok) this.refusal = resolved.message;
      else { this.discountAmount = resolved.discountAmount; this.manualStatedTotal = resolved.manualStatedTotal; }
    }
    if (/\byou (pick|decide|choose).*(price|total|rate)\b/i.test(text)) {
      this.refusal = "I won't invent a price — give me your rate or a total and I'll build it instantly.";
    }
    return this.review();
  }

  /** One-tap confirm. Returns the write plan; writes/sends nothing. */
  confirm(): TalkthroughReview & { writePlan: object | null } {
    this.turnCount += 1;
    const review = this.review();
    if (review.state !== "review" || this.refusal) return { ...review, writePlan: null };
    this.confirmed = true;
    const final = this.review();
    return {
      ...final,
      writePlan: {
        customerName: final.customerName,
        address: final.address,
        lines: final.lines.map((l) => ({
          description: l.description, quantity: l.hours, unitOfMeasure: "HR",
          unitCost: l.ratePerHour, costType: "labor", taxable: false,
        })),
        discountAmount: final.discountAmount,
        manualStatedTotal: final.manualStatedTotal,
        total: final.total,
        exclusions: final.exclusions,
        customerText: final.customerText,
        // Handoff only: existing estimate service/builder persists after
        // review; proposal/PDF render from the same footing; no send.
        sent: false,
      },
    };
  }

  private gross(): number {
    const rate = this.ratePerHour ?? 0;
    return round2(this.lines.reduce((sum, l) => sum + round2(l.hours * rate), 0));
  }

  private blockers(): string[] {
    const out: string[] = [];
    if (!this.customerName) out.push("Who is this for? (customer name)");
    if (!this.address) out.push("What address is the job at?");
    if (!this.ratePerHour) out.push("What's your hourly rate (or a total)? I won't invent one.");
    if (this.lines.length === 0) out.push("What work is in scope?");
    return out;
  }

  review(): TalkthroughReview {
    const rate = this.ratePerHour ?? 0;
    const lines: TalkthroughLine[] = this.lines.map((l) => ({
      ...l, ratePerHour: rate, amount: round2(l.hours * rate),
    }));
    const grossTotal = round2(lines.reduce((s, l) => s + l.amount, 0));
    const total = round2(grossTotal - this.discountAmount);
    const blockers = this.blockers();
    const warnings: string[] = [];
    if (this.refusal) warnings.push(this.refusal);
    if (lines.some((l) => l.hoursProvenance === "suggested")) {
      warnings.push(`Suggested hours (${D2_LABEL}) — edit any line, or confirm to accept them as yours.`);
    }
    if (this.ratePerHour && this.rateProvenance !== "contractor") {
      warnings.push(`Rate $${rate}/hr from ${this.rateProvenance === "history" ? "your history" : "org default"} — edit if wrong.`);
    }
    const statedVariance = this.manualStatedTotal === null ? 0 : round2(total - this.manualStatedTotal);
    if (statedVariance !== 0) {
      warnings.push(`Lines changed after your stated total: now $${total.toFixed(2)} vs stated $${this.manualStatedTotal!.toFixed(2)} (discount held at $${this.discountAmount.toFixed(2)}). Say "make it ${this.manualStatedTotal}" to re-derive.`);
    }
    return {
      state: this.confirmed ? "confirmed" : blockers.length ? "blockers" : "review",
      turnCount: this.turnCount,
      blockers,
      customerName: this.customerName,
      address: this.address,
      lines,
      exclusions: [...this.exclusions],
      removedTerms: [...this.removedTerms],
      totalHours: round2(lines.reduce((s, l) => s + l.hours, 0)),
      grossTotal,
      discountAmount: this.discountAmount,
      manualStatedTotal: this.manualStatedTotal,
      total,
      statedVariance,
      warnings,
      customerText: this.customerText(lines, grossTotal, total),
      sent: false,
    };
  }

  private customerText(lines: TalkthroughLine[], gross: number, total: number): string {
    const out: string[] = [];
    if (this.customerName) out.push(this.customerName);
    if (this.address) out.push(this.address);
    out.push("");
    for (const l of lines) out.push(`- ${l.description} (${l.hours} hours) — $${l.amount.toFixed(2)}`);
    if (this.exclusions.length) out.push("", `Not included: ${this.exclusions.join(", ")}.`);
    out.push("", `Subtotal — $${gross.toFixed(2)}`);
    if (this.discountAmount > 0) out.push(`${DISCOUNT_LABEL} — -$${this.discountAmount.toFixed(2)}`);
    out.push(`Total — $${total.toFixed(2)}`);
    let text = out.join("\n");
    // Remove-entirely guarantee: the term appears nowhere customer-facing.
    for (const term of this.removedTerms) {
      text = text.split("\n").filter((row) => !row.toLowerCase().includes(term)).join("\n");
    }
    return text;
  }
}
