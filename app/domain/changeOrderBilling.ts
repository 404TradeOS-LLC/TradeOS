// Shared change-order billing math (PR #1222, Option A ledger).
//
// The charge for one change order on one invoice is a single rule — scale
// the APPROVED amount by the invoice's progress share, then cap at what is
// still unbilled — and it must be the same rule everywhere it is shown or
// billed. The backend service (`app/modules/invoices/service.ts`,
// `resolveBillableChangeOrders`) and the New invoice form
// (`web/.../invoices/new/form.tsx`) both call this function, so the preview
// can never drift from the saved line.
//
// Placement: `app/domain` is the one layer both sides already import from
// (`app/modules/*` imports `app/domain/contracts`; `web/*` imports
// `app/domain/*` — see `web/src/domain/index.ts`). A pure function here
// keeps the rule dependency-free: `web/` never imports from
// `app/modules/*` (those modules carry Prisma/database imports a client
// bundle must not pull in), and the server does not need a new
// percentComplete-aware round-trip just to preview a client-side input.

/**
 * The amount of a change order one invoice may bill: the approved amount
 * scaled by the invoice's progress share (1 for a full invoice), capped at
 * the amount still unbilled, rounded to cents. Scaling applies to the
 * approved amount — not to the remainder: a $100 change order with $50
 * already billed shows $50 on a 50% progress invoice (min(50, 100 × 0.5)),
 * not $25 (50 × 0.5). Callers exclude non-positive charges; a $0 approval
 * or a fully-billed change order yields no line.
 */
export function changeOrderPreviewCharge(approvedAmount: number, remainingAmount: number, scale: number): number {
  return Math.min(remainingAmount, roundToCents(approvedAmount * scale));
}

// Two-decimal rounding, identical to the invoice service's `roundCurrency`
// (`app/modules/invoices/service.ts`): round half away from zero at the
// cent, with Number.EPSILON nudging binary-float values that sit just below
// a cent boundary (e.g. 0.025 stored as 0.024999…) up to the right cent.
function roundToCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
