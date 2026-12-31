import { ApiError } from "../backend/middleware/errorHandler";
import { moneyCsvCommitSchema } from "../backend/controllers/money.controller";
import type { CreateJobExpenseInput, JobExpenseDTO } from "../modules/expenses/types";
import {
  commitMoneyCsv,
  dedupeKeyToIdempotencyUuid,
  isMoneyCsvCommitEnabled,
} from "../modules/money/csvCommit";
import { parseMoneyCsv } from "../modules/money/csvImport";

const ORG = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const ACTOR = "33333333-3333-4333-8333-333333333333";

function fakeCreator() {
  const calls: CreateJobExpenseInput[] = [];
  const byKey = new Map<string, JobExpenseDTO>();
  const createExpense = async (input: CreateJobExpenseInput): Promise<JobExpenseDTO> => {
    calls.push(input);
    const key = `${input.orgId}|${input.jobId}|${input.idempotencyKey}`;
    const existing = byKey.get(key);
    if (existing) return existing;
    const dto: JobExpenseDTO = {
      id: `expense-${byKey.size + 1}`,
      jobId: input.jobId,
      orgId: input.orgId,
      amountCents: input.amountCents,
      currency: "USD",
      description: input.description ?? "",
      paymentResponsibility: input.paymentResponsibility ?? "contractor",
      category: input.category,
      vendor: input.vendor ?? "",
      receiptNote: input.receiptNote ?? "",
      receiptStoragePath: null,
      receiptFileName: null,
      receiptContentType: null,
      receiptSizeBytes: null,
      incurredOn: input.incurredOn.toISOString().slice(0, 10),
      quantity: null, unitRateCents: null, unit: "", changeOrderId: null,
      createdById: input.actorUserId,
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:00.000Z",
      voidedAt: null,
      voidedById: null,
      voidReason: "",
    };
    byKey.set(key, dto);
    return dto;
  };
  return { calls, createExpense };
}

const commit = (csvText: string, deps = fakeCreator(), extra = {}) =>
  commitMoneyCsv(
    { orgId: ORG, jobId: JOB, actorUserId: ACTOR, csvText, ...extra },
    { createExpense: deps.createExpense },
  );

describe("money CSV commit is dark by default", () => {
  it("only exact 'true' enables it, fenced out of production", () => {
    for (const env of [{}, { MONEY_CSV_COMMIT_ENABLED: "1" }, { MONEY_CSV_COMMIT_ENABLED: "TRUE" }]) {
      expect(isMoneyCsvCommitEnabled(env)).toBe(false);
    }
    expect(isMoneyCsvCommitEnabled({ MONEY_CSV_COMMIT_ENABLED: "true" })).toBe(true);
    expect(isMoneyCsvCommitEnabled({ MONEY_CSV_COMMIT_ENABLED: "true", TRADEOS_ENVIRONMENT: "production" })).toBe(false);
    expect(isMoneyCsvCommitEnabled({ MONEY_CSV_COMMIT_ENABLED: "true", VERCEL_ENV: "production" })).toBe(false);
    // Preview flag alone never enables writes.
    expect(isMoneyCsvCommitEnabled({ MONEY_CSV_IMPORT_ENABLED: "true" })).toBe(false);
  });

  it("schema requires csvText + jobId and rejects unknown fields", () => {
    expect(moneyCsvCommitSchema.parse({ csvText: "a,b", jobId: JOB }))
      .toEqual({ csvText: "a,b", jobId: JOB });
    expect(() => moneyCsvCommitSchema.parse({ csvText: "a" })).toThrow();
    expect(() => moneyCsvCommitSchema.parse({ csvText: "a", jobId: JOB, orgId: ORG })).toThrow();
    expect(() => moneyCsvCommitSchema.parse({ csvText: "a", jobId: "not-a-uuid" })).toThrow();
    expect(() => moneyCsvCommitSchema.parse({ csvText: "a", jobId: JOB, category: "fuel" })).toThrow();
  });
});

describe("dedupeKeyToIdempotencyUuid", () => {
  it("is stable, UUID-shaped, and distinct per row", () => {
    const preview = parseMoneyCsv([
      "date,description,amount",
      "2026-12-01,ABC Supply,-10.00",
      "2026-12-02,ABC Supply,-10.00",
    ].join("\n"));
    const [a, b] = preview.rows.map((r) => dedupeKeyToIdempotencyUuid(r.dedupeKey));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(dedupeKeyToIdempotencyUuid(preview.rows[0].dedupeKey)).toBe(a);
    expect(b).not.toBe(a);
    expect(() => dedupeKeyToIdempotencyUuid("nope")).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
  });
});

describe("commitMoneyCsv", () => {
  it("records expense rows on the chosen job and skips income", async () => {
    const deps = fakeCreator();
    const result = await commit([
      "Date,Description,Amount,Category",
      "2026-12-01,ABC Supply,-123.45,material",
      "2026-12-02,Customer payment,970.00,",
      "2026-12-03,Shell fuel,-45.10,fuel",
    ].join("\n"), deps, { category: "equipment" });
    expect(result).toMatchObject({
      jobId: JOB, writesRecords: true, createsExpense: true,
      recordedCount: 2, recordedTotalCents: 16855, skippedCount: 1,
    });
    expect(result.skipped).toEqual([{ line: 3, reason: "income_row" }]);
    // Row category wins when real; unknown row category falls to batch.
    expect(deps.calls.map((c) => c.category)).toEqual(["material", "equipment"]);
    expect(deps.calls[0]).toMatchObject({
      orgId: ORG, jobId: JOB, actorUserId: ACTOR, amountCents: 12345,
      vendor: "ABC Supply", paymentResponsibility: "contractor",
    });
    expect(deps.calls[0].incurredOn.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(deps.calls[0].idempotencyKey).toBe(
      dedupeKeyToIdempotencyUuid(parseMoneyCsv(
        "Date,Description,Amount,Category\n2026-12-01,ABC Supply,-123.45,material",
      ).rows[0].dedupeKey),
    );
  });

  it("defaults category to other and honors paymentResponsibility", async () => {
    const deps = fakeCreator();
    await commit("date,description,amount\n2026-12-01,Menards,-80.00", deps,
      { paymentResponsibility: "customer" });
    expect(deps.calls[0]).toMatchObject({
      category: "other", paymentResponsibility: "customer", amountCents: 8000,
    });
  });

  it("skips duplicates and unusable rows without guessing", async () => {
    const deps = fakeCreator();
    const result = await commit([
      "date,description,amount",
      "2026-12-01,ABC Supply,-10.00",
      "2026-12-01,ABC Supply,-10.00",
      "not-a-date,Mystery,-5.00",
      "2026-12-04,,-5.00",
      "2026-12-05,Zero,0.00",
      "2026-12-06,Bad amount,1.005",
    ].join("\n"), deps);
    expect(result.recordedCount).toBe(1);
    expect(result.skipped.map((s) => s.reason)).toEqual([
      "duplicate_in_file", "missing_date", "missing_description",
      "missing_or_zero_amount", "missing_or_zero_amount",
    ]);
    expect(deps.calls).toHaveLength(1);
  });

  it("re-importing the same file replays idempotently", async () => {
    const deps = fakeCreator();
    const csv = "date,description,amount\n2026-12-01,ABC Supply,-10.00";
    const first = await commit(csv, deps);
    const second = await commit(csv, deps);
    expect(second.recorded[0].expenseId).toBe(first.recorded[0].expenseId);
    expect(deps.calls).toHaveLength(2);
    expect(deps.calls[0].idempotencyKey).toBe(deps.calls[1].idempotencyKey);
  });

  it("captures row conflicts but aborts on job/org failures", async () => {
    const conflict = {
      createExpense: async () => {
        throw new ApiError(409, "Idempotency key already belongs to a different expense");
      },
    };
    const result = await commitMoneyCsv(
      { orgId: ORG, jobId: JOB, actorUserId: ACTOR, csvText: "date,description,amount\n2026-12-01,ABC,-10.00" },
      conflict,
    );
    expect(result.recordedCount).toBe(0);
    expect(result.skipped[0]).toMatchObject({ reason: "conflict_or_invalid" });

    const missingJob = {
      createExpense: async () => { throw new ApiError(404, `Job ${JOB} not found`); },
    };
    await expect(commitMoneyCsv(
      { orgId: ORG, jobId: JOB, actorUserId: ACTOR, csvText: "date,description,amount\n2026-12-01,ABC,-10.00" },
      missingJob,
    )).rejects.toMatchObject({ statusCode: 404 });
  });
});
