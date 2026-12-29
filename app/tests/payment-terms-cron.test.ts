/**
 * S102 fixed-date cron route: dark by default (flag off = disabled, no
 * sweep), CRON_SECRET required, counts only when enabled.
 */
import { handlePaymentTermsFixedDateCron, paymentTermsFixedDateCronEnabled } from "../backend/routes/paymentTermsCron.routes";

function fakeRes() {
  const res: Record<string, unknown> = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res as { status: jest.Mock; json: jest.Mock };
}

describe("payment-terms fixed-date cron (dark)", () => {
  it("is disabled unless the flag is exactly true", () => {
    expect(paymentTermsFixedDateCronEnabled({})).toBe(false);
    expect(paymentTermsFixedDateCronEnabled({ PAYMENT_TERMS_FIXED_DATE_CRON_ENABLED: "1" })).toBe(false);
    expect(paymentTermsFixedDateCronEnabled({ PAYMENT_TERMS_FIXED_DATE_CRON_ENABLED: "true" })).toBe(true);
  });

  it("reports disabled and never sweeps while dark", async () => {
    const sweep = jest.fn(async () => ({ stampedDue: 3, stampedInvoiced: 1 }));
    const res = fakeRes();
    await handlePaymentTermsFixedDateCron({} as never, res as never, { sweepFixedDateMilestones: sweep }, { CRON_SECRET: "x" });
    expect(sweep).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ status: "disabled", stampedDue: 0, stampedInvoiced: 0 });
  });

  it("503s without CRON_SECRET and sweeps counts-only when enabled", async () => {
    const sweep = jest.fn(async () => ({ stampedDue: 2, stampedInvoiced: 1 }));
    const missing = fakeRes();
    await handlePaymentTermsFixedDateCron({} as never, missing as never, { sweepFixedDateMilestones: sweep }, {});
    expect(missing.status).toHaveBeenCalledWith(503);
    expect(sweep).not.toHaveBeenCalled();

    const res = fakeRes();
    const sessionSpecs: Array<{ orgId: string; userId: string }> = [];
    await handlePaymentTermsFixedDateCron(
      {} as never,
      res as never,
      { sweepFixedDateMilestones: sweep },
      {
        CRON_SECRET: "x",
        PAYMENT_TERMS_FIXED_DATE_CRON_ENABLED: "true",
        PAYMENT_TERMS_FIXED_DATE_CRON_JOBS: "org-1:user-1",
      },
      async (spec, operation) => {
        sessionSpecs.push(spec);
        return operation();
      },
    );
    expect(sessionSpecs).toEqual([{ orgId: "org-1", userId: "user-1" }]);
    expect(sweep).toHaveBeenCalledWith(expect.any(Date), 500, "org-1");
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith({ status: "ok", stampedDue: 2, stampedInvoiced: 1 });
  });

  it("503s when enabled without tenant job specs instead of false zero-count success", async () => {
    const sweep = jest.fn(async () => ({ stampedDue: 0, stampedInvoiced: 0 }));
    const res = fakeRes();
    await handlePaymentTermsFixedDateCron(
      {} as never,
      res as never,
      { sweepFixedDateMilestones: sweep },
      { CRON_SECRET: "x", PAYMENT_TERMS_FIXED_DATE_CRON_ENABLED: "true" },
      async (_spec, operation) => operation(),
    );
    expect(res.status).toHaveBeenCalledWith(503);
    expect(sweep).not.toHaveBeenCalled();
  });
});
