import { FileText } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ConfirmableInvoiceAction } from "./terminal-actions";

/**
 * DES-7 (a): the draft detail page's Send + Open PDF actions sit below the
 * Billing card, line items, and activity on mobile, so on a 390px screen a
 * contractor has to scroll past the whole invoice to send it or open the
 * PDF. This row puts both actions near the top on mobile only (`xl:hidden`);
 * at desktop widths the aside's Next action / Document cards remain the
 * single home for them, and the aside copies are hidden below `xl` so the
 * actions are never rendered twice on the same screen.
 *
 * Send is confirm-before-send and rendered only for billing.write
 * roles (`canSend`, audit Dec 27 §5.3/§5.4): a thumb landing on the
 * top-of-page button can no longer email the customer in one tap, and
 * roles the backend would 403 never see the control.
 */
export function InvoiceTopActions({
  isDraft,
  canSend,
  projectId,
  invoiceId,
  invoiceNumber,
  customerEmail,
  balanceLabel,
}: {
  isDraft: boolean;
  canSend: boolean;
  projectId: string;
  invoiceId: string;
  invoiceNumber: number;
  customerEmail: string | null;
  balanceLabel: string;
}) {
  return (
    <section aria-label="Invoice actions" className="grid gap-2 sm:grid-cols-2 xl:hidden">
      {isDraft && canSend ? (
        <ConfirmableInvoiceAction
          kind="send"
          projectId={projectId}
          invoiceId={invoiceId}
          label="Send invoice"
          confirmLabel="Confirm send"
          pendingLabel="Sending…"
          confirmBody={`Send invoice #${invoiceNumber} (${balanceLabel}) to ${customerEmail ?? "the customer"}? The customer will be able to view and pay it from the portal.`}
          className="h-11 w-full"
        />
      ) : null}
      <a
        href={`/api/documents/invoices/${invoiceId}/pdf`}
        target="_blank"
        rel="noreferrer"
        className={buttonVariants({ variant: "outline", className: "flex h-11 w-full items-center justify-center" })}
      >
        <FileText className="size-4" aria-hidden="true" />
        Open PDF
      </a>
    </section>
  );
}
