import { createHash } from "node:crypto";
import { ApiError } from "../../backend/middleware/errorHandler";
import type { MoneyCsvImportPreviewDTO, MoneyCsvRowDraft } from "./types";

/**
 * Manual CSV import preview (Money, dark). The no-provider alternative to
 * bank sync: the caller pastes/uploads CSV text they exported themselves,
 * and this returns a human-review draft. It writes nothing, creates no
 * expense, and moves no money — committing reviewed rows is a separate,
 * later surface. Dark behind MONEY_CSV_IMPORT_ENABLED (exact "true").
 */

type Env = Record<string, string | undefined>;
export const isMoneyCsvImportEnabled = (env: Env = process.env) =>
  env.MONEY_CSV_IMPORT_ENABLED === "true" &&
  env.VERCEL_ENV !== "production" &&
  env.TRADEOS_ENVIRONMENT !== "production";

export const MAX_CSV_CHARS = 500_000;
export const MAX_CSV_ROWS = 2_000;

const DATE_HEADERS = ["date", "transaction date", "posted date", "posted", "incurred on"];
const DESCRIPTION_HEADERS = ["description", "payee", "vendor", "memo", "name", "details"];
const AMOUNT_HEADERS = ["amount", "total", "value"];
const DEBIT_HEADERS = ["debit", "withdrawal", "money out"];
const CREDIT_HEADERS = ["credit", "deposit", "money in"];
const CATEGORY_HEADERS = ["category"];

/** RFC 4180-style tokenizer: quotes, escaped "", CRLF, embedded newlines. */
export function tokenizeCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field); field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function parseAmountCents(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/[$,\s]/g, "");
  if (s.startsWith("-")) { negative = !negative; s = s.slice(1); }
  else if (s.startsWith("+")) s = s.slice(1);
  // Cent-exact only: a fractional cent is a row error, never rounded.
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [dollars, cents = ""] = s.split(".");
  const total = Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
  if (!Number.isSafeInteger(total)) return null;
  return negative ? -total : total;
}

function parseDate(raw: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (us) [m, d, y] = [Number(us[1]), Number(us[2]), Number(us[3])];
  else return null;
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m - 1 ||
      parsed.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const columnIndex = (headers: string[], aliases: string[]) =>
  headers.findIndex((h) => aliases.includes(h));

export function parseMoneyCsv(text: string): MoneyCsvImportPreviewDTO {
  if (text.length > MAX_CSV_CHARS) {
    throw new ApiError(413, `CSV exceeds ${MAX_CSV_CHARS} characters`);
  }
  const table = tokenizeCsv(text.replace(/^﻿/, ""));
  if (table.length === 0) throw new ApiError(422, "CSV is empty");
  const headers = table[0].map((h) => h.trim().toLowerCase());
  const dateCol = columnIndex(headers, DATE_HEADERS);
  const descCol = columnIndex(headers, DESCRIPTION_HEADERS);
  const amountCol = columnIndex(headers, AMOUNT_HEADERS);
  const debitCol = columnIndex(headers, DEBIT_HEADERS);
  const creditCol = columnIndex(headers, CREDIT_HEADERS);
  const categoryCol = columnIndex(headers, CATEGORY_HEADERS);
  if (dateCol < 0 || descCol < 0 || (amountCol < 0 && debitCol < 0 && creditCol < 0)) {
    throw new ApiError(
      422,
      "CSV needs a header row with date, description, and amount (or debit/credit) columns",
    );
  }

  const dataRows = table.slice(1);
  const truncated = dataRows.length > MAX_CSV_ROWS;
  const seen = new Map<string, number>();
  const rows: MoneyCsvRowDraft[] = dataRows.slice(0, MAX_CSV_ROWS).map((cells, i) => {
    const warnings: string[] = [];
    const date = parseDate(cells[dateCol] ?? "");
    if (!date) warnings.push("Unrecognized date; enter it manually.");
    const description = (cells[descCol] ?? "").trim().slice(0, 200);
    if (!description) warnings.push("Missing description.");

    let amountCents: number | null = null;
    if (amountCol >= 0) {
      amountCents = parseAmountCents(cells[amountCol] ?? "");
    } else {
      // Bank-export convention: debit is money out, credit is money in.
      const debit = debitCol >= 0 ? parseAmountCents(cells[debitCol] ?? "") : null;
      const credit = creditCol >= 0 ? parseAmountCents(cells[creditCol] ?? "") : null;
      if (debit !== null && credit !== null && debit !== 0 && credit !== 0) {
        warnings.push("Both debit and credit are set; verify which applies.");
      } else if (debit !== null && debit !== 0) amountCents = -Math.abs(debit);
      else if (credit !== null && credit !== 0) amountCents = Math.abs(credit);
    }
    if (amountCents === null) warnings.push("Unrecognized amount; enter it manually.");
    if (amountCents === 0) warnings.push("Zero amount.");

    const dedupeKey = createHash("sha256")
      .update(`${date ?? ""}|${description.toLowerCase().replace(/\s+/g, " ")}|${amountCents ?? ""}`)
      .digest("hex");
    const duplicateOfLine = seen.get(dedupeKey) ?? null;
    if (duplicateOfLine !== null) warnings.push(`Looks like a duplicate of line ${duplicateOfLine}.`);
    else seen.set(dedupeKey, i + 2);

    return {
      line: i + 2,
      date,
      description,
      amountCents,
      direction: amountCents === null || amountCents === 0
        ? null
        : amountCents < 0 ? "expense" : "income",
      category: categoryCol >= 0 ? (cells[categoryCol] ?? "").trim().slice(0, 80) || null : null,
      dedupeKey,
      duplicateOfLine,
      warnings,
    };
  });

  const usable = rows.filter((r) => r.date && r.amountCents !== null && r.amountCents !== 0);
  return {
    requiresHumanReview: true,
    createsExpense: false,
    writesRecords: false,
    rowCount: rows.length,
    truncated,
    expenseCount: usable.filter((r) => r.direction === "expense").length,
    expenseTotalCents: usable
      .filter((r) => r.direction === "expense")
      .reduce((sum, r) => sum - (r.amountCents ?? 0), 0),
    incomeCount: usable.filter((r) => r.direction === "income").length,
    incomeTotalCents: usable
      .filter((r) => r.direction === "income")
      .reduce((sum, r) => sum + (r.amountCents ?? 0), 0),
    duplicateCount: rows.filter((r) => r.duplicateOfLine !== null).length,
    warningCount: rows.filter((r) => r.warnings.length > 0).length,
    rows,
  };
}
