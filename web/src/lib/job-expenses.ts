// Pure money helpers for job expenses. Amounts are integer cents end to
// end; the only conversion is the jobsite form's dollar input to cents,
// rounded once to the nearest cent so $19.99 can never become 1998 cents.

export function formatCentsUsd(amountCents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(amountCents / 100);
}

export function dollarsToCents(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const cents = Math.round(Number(trimmed) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  return cents;
}

export const JOB_EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  labor: "Labor",
  material: "Materials",
  equipment: "Equipment",
  disposal: "Disposal",
  subcontractor: "Subcontractor",
  other: "Other",
};

export function expenseCategoryLabel(category: string): string {
  return JOB_EXPENSE_CATEGORY_LABELS[category] ?? category;
}

const EXPENSE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Where an expense mutation returns the user. The Field page is the
// default (its original mount point); the project workspace passes its
// project id so office entry stays in project context. Only a UUID
// project id is honored — never an arbitrary caller-supplied path.
export function expenseReturnPath(jobId: string, returnProjectId?: string | null): string {
  if (returnProjectId && EXPENSE_UUID.test(returnProjectId)) {
    return `/projects/${returnProjectId}?tab=expenses&updated=1`;
  }
  return `/field?job=${encodeURIComponent(jobId)}&updated=1`;
}

// Default "incurred on" date (YYYY-MM-DD) for the expense form, in the
// organization's timezone. The settings API only length-checks the stored
// timezone, so a nonempty invalid value must fall back to UTC instead of
// throwing a RangeError that takes down the whole page (same guard as
// formatScheduleInZone / getSafeTimeZone elsewhere in the app).
export function resolveExpenseDefaultIncurredOn(
  timezone: string | null | undefined,
  now: Date = new Date(),
): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone?.trim() || "UTC",
    }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(now);
  }
}
