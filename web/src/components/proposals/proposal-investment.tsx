import { formatCurrency } from "@/lib/document-workflow";
import { proposalInvestmentLabels, resolveProposalInvestment } from "@/lib/proposal-investment";
import type { ProposalInvestmentSource } from "@/lib/proposal-investment";

// Send-path design §5: the Investment amount the customer reads is the
// frozen verified snapshot's amount, with its D2 labels next to it —
// the same record the proposal PDF renders. Range endpoints carry their
// own labels; the derived total label rides the Investment too (§6).
// Labels use the portal's existing muted-caption treatment under the
// amount, matching the total/allowance labels already rendered here.
export function ProposalInvestment({ proposal }: { proposal: ProposalInvestmentSource }) {
  const display = resolveProposalInvestment(proposal);
  const labels = proposalInvestmentLabels(display);
  return (
    <>
      <div className="font-medium">
        {display.kind === "final"
          ? formatCurrency(display.amount)
          : display.kind === "range"
            ? `${formatCurrency(display.low)} – ${formatCurrency(display.high)}`
            : "Not set"}
      </div>
      {(proposal.sendSnapshot?.discountAmount ?? 0) > 0 ? (
        <div className="mt-1 text-xs text-muted-foreground">
          Includes Discount -{formatCurrency(proposal.sendSnapshot?.discountAmount)}
        </div>
      ) : null}
      {labels.map((label) => (
        <div key={label} className="mt-1 text-xs text-muted-foreground">
          {label}
        </div>
      ))}
    </>
  );
}
