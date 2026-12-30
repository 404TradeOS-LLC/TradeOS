import { cn } from "@/lib/utils";

export interface JobActualComparisonRow {
  label: string;
  /** Caller-formatted values exactly as recorded (caller-formatted). This
   *  component does no money math and invents no variance: a missing
   *  actual renders "Not recorded", never a zero figure. */
  estimateLabel: string | null;
  actualLabel: string | null;
  varianceLabel?: string | null;
  /** Direction is caller-supplied so sign/wording semantics stay with the
   *  data owner; color never carries the meaning alone (the variance
   *  label text does). */
  varianceTone?: "over" | "under" | "even";
}

interface JobActualComparisonProps {
  caption: string;
  rows: JobActualComparisonRow[];
  className?: string;
}

const VARIANCE_CLASS: Record<NonNullable<JobActualComparisonRow["varianceTone"]>, string> = {
  over: "text-warning",
  under: "text-success",
  even: "text-muted-foreground",
};

/**
 * Figma `JobActualComparison` (519:14280) — named code counterpart, built
 * dark 2026-12-29, unused by any surface yet.
 *
 * Estimate-vs-actual comparison belongs to the Athena actuals (Q4) family,
 * which is built dark with its isolation proof still owed; this table is
 * the presentational contract for that surface, to be adopted only with
 * Q4 staging proof + Billy enablement (nothing half-enabled). Real table
 * semantics: caption, column headers, row headers, mono tabular figures.
 */
export function JobActualComparison({ caption, rows, className }: JobActualComparisonProps) {
  return (
    <div data-slot="job-actual-comparison" className={cn("overflow-x-auto", className)}>
      <table className="w-full border-collapse text-sm">
        <caption className="pb-2 text-left font-medium">{caption}</caption>
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th scope="col" className="py-2 pr-3 font-medium">Item</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">Estimate</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">Actual</th>
            <th scope="col" className="py-2 text-right font-medium">Variance</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-b border-border/60">
              <th scope="row" className="py-2 pr-3 text-left font-medium">{row.label}</th>
              <td className="py-2 pr-3 text-right font-mono tabular-nums">
                {row.estimateLabel ?? <span className="font-sans text-muted-foreground">Not recorded</span>}
              </td>
              <td className="py-2 pr-3 text-right font-mono tabular-nums">
                {row.actualLabel ?? <span className="font-sans text-muted-foreground">Not recorded</span>}
              </td>
              <td
                className={cn(
                  "py-2 text-right font-mono tabular-nums",
                  row.varianceTone ? VARIANCE_CLASS[row.varianceTone] : undefined
                )}
              >
                {row.varianceLabel ?? <span className="font-sans text-muted-foreground">—</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
