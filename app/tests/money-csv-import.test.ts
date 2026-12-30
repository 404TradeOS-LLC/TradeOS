import {
  isMoneyCsvImportEnabled,
  parseMoneyCsv,
  tokenizeCsv,
} from "../modules/money/csvImport";
import { moneyCsvImportSchema } from "../backend/controllers/money.controller";

describe("money CSV import is dark by default", () => {
  it("only the exact string 'true' enables it", () => {
    for (const env of [{}, { MONEY_CSV_IMPORT_ENABLED: "1" }, { MONEY_CSV_IMPORT_ENABLED: "TRUE" }]) {
      expect(isMoneyCsvImportEnabled(env)).toBe(false);
    }
    expect(isMoneyCsvImportEnabled({ MONEY_CSV_IMPORT_ENABLED: "true" })).toBe(true);
    // Production fence: staging enablement never lights production.
    expect(isMoneyCsvImportEnabled({ MONEY_CSV_IMPORT_ENABLED: "true", TRADEOS_ENVIRONMENT: "production" })).toBe(false);
    expect(isMoneyCsvImportEnabled({ MONEY_CSV_IMPORT_ENABLED: "true", VERCEL_ENV: "production" })).toBe(false);
  });
  it("schema accepts only csvText", () => {
    expect(moneyCsvImportSchema.parse({ csvText: "a,b" })).toEqual({ csvText: "a,b" });
    expect(() => moneyCsvImportSchema.parse({ csvText: "a", orgId: "x" })).toThrow();
    expect(() => moneyCsvImportSchema.parse({})).toThrow();
  });
});

describe("parseMoneyCsv", () => {
  it("parses signed amounts into a review-only draft", () => {
    const preview = parseMoneyCsv([
      "Date,Description,Amount,Category",
      "2026-12-01,ABC Supply,-123.45,material",
      '12/02/2026,"Crowell, Condo #3 payment","$970.00",',
      "2026-12-03,Shell fuel,(45.10),fuel",
    ].join("\n"));
    expect(preview).toMatchObject({
      requiresHumanReview: true, createsExpense: false, writesRecords: false,
      rowCount: 3, expenseCount: 2, expenseTotalCents: 16855,
      incomeCount: 1, incomeTotalCents: 97000, duplicateCount: 0,
    });
    expect(preview.rows[1]).toMatchObject({
      date: "2026-12-02", description: "Crowell, Condo #3 payment",
      amountCents: 97000, direction: "income",
    });
    expect(preview.rows[0].category).toBe("material");
  });

  it("supports debit/credit bank exports", () => {
    const preview = parseMoneyCsv([
      "Posted Date,Payee,Debit,Credit",
      "2026-12-01,Menards,80.00,",
      "2026-12-02,Customer check,,500.00",
    ].join("\n"));
    expect(preview.rows.map((r) => r.amountCents)).toEqual([-8000, 50000]);
    expect(preview.expenseTotalCents).toBe(8000);
  });

  it("flags duplicates and bad rows without dropping them", () => {
    const preview = parseMoneyCsv([
      "date,description,amount",
      "2026-12-01,ABC Supply,-10.00",
      "2026-12-01,ABC  Supply,-10.00",
      "not-a-date,Mystery,1.005",
      "2026-02-30,Impossible,5.00",
    ].join("\n"));
    expect(preview.duplicateCount).toBe(1);
    expect(preview.rows[1].duplicateOfLine).toBe(2);
    expect(preview.rows[2].amountCents).toBeNull(); // fractional cent, never rounded
    expect(preview.rows[2].warnings.length).toBeGreaterThan(0);
    expect(preview.rows[3].date).toBeNull();
    expect(preview.rowCount).toBe(4);
  });

  it("rejects a CSV without recognizable headers", () => {
    expect(() => parseMoneyCsv("foo,bar\n1,2")).toThrow(
      expect.objectContaining({ statusCode: 422 }),
    );
    expect(() => parseMoneyCsv("")).toThrow(expect.objectContaining({ statusCode: 422 }));
  });

  it("tokenizes quoted newlines and escaped quotes", () => {
    expect(tokenizeCsv('a,b\r\n"x\ny","say ""hi"""')).toEqual([
      ["a", "b"], ["x\ny", 'say "hi"'],
    ]);
  });
});

describe("parseMoneyCsv CodeRabbit regressions (PR #1778)", () => {
  it("accepts Chase-style Posting Date headers", () => {
    const preview = parseMoneyCsv("Posting Date,Description,Amount\n12/01/2026,ABC Supply,-10.00");
    expect(preview.rows[0]).toMatchObject({ date: "2026-12-01", amountCents: -1000 });
  });
  it("prefers the Description column over a generic Details column", () => {
    const preview = parseMoneyCsv([
      "Date,Details,Description,Amount",
      "2026-12-01,DEBIT,Shop A,-10.00",
      "2026-12-01,DEBIT,Shop B,-10.00",
    ].join("\n"));
    expect(preview.rows.map((r) => r.description)).toEqual(["Shop A", "Shop B"]);
    expect(preview.duplicateCount).toBe(0);
  });
  it("preserves source line numbers across blank lines", () => {
    const preview = parseMoneyCsv([
      "Date,Description,Amount", "",
      "2026-12-01,ABC Supply,-10.00",
      "2026-12-01,ABC Supply,-10.00",
    ].join("\n"));
    expect(preview.rows.map((r) => r.line)).toEqual([3, 4]);
    expect(preview.rows[1].duplicateOfLine).toBe(3);
  });
});
