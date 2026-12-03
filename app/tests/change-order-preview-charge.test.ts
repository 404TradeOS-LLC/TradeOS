import { changeOrderPreviewCharge } from "../domain/changeOrderBilling";

// The one rule for a change-order charge on an invoice (PR #1222): scale
// the APPROVED amount by the invoice's progress share, cap at the amount
// still unbilled, round to cents. The backend service and the New invoice
// form preview both call this function, so these cases pin the shared
// contract — the reviewer's example ($100 CO, $50 billed, 50% progress
// shows $50, not $25) is the first case.
describe("changeOrderPreviewCharge", () => {
  it("scales the approved amount, not the remainder, on a progress invoice", () => {
    // $100 approved, $50 already billed, 50% progress: min(50, 100 × 0.5).
    expect(changeOrderPreviewCharge(100, 50, 0.5)).toBe(50);
  });

  it("caps the charge at the remaining amount when the scaled share exceeds it", () => {
    // $100 approved, $90 already billed, 50% progress: min(10, 100 × 0.5).
    expect(changeOrderPreviewCharge(100, 10, 0.5)).toBe(10);
  });

  it("bills the full remaining amount on a full invoice", () => {
    expect(changeOrderPreviewCharge(65, 65, 1)).toBe(65);
    expect(changeOrderPreviewCharge(65, 32.5, 1)).toBe(32.5);
  });

  it("rounds the scaled share to cents so progress shares cannot over-bill", () => {
    // A $0.03 approval at 50% rounds to $0.02; two naive shares would bill
    // $0.04 for a $0.03 approval, so the second share must settle at the
    // remaining $0.01.
    expect(changeOrderPreviewCharge(0.03, 0.03, 0.5)).toBe(0.02);
    expect(changeOrderPreviewCharge(0.03, 0.01, 0.5)).toBe(0.01);
  });

  it("yields nothing billable for a fully-billed change order", () => {
    expect(changeOrderPreviewCharge(100, 0, 0.5)).toBe(0);
    expect(changeOrderPreviewCharge(100, 0, 1)).toBe(0);
  });
});
