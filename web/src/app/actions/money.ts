"use server";

import {
  parseReceiptOcr,
  commitMoneyCsvImport,
  previewMoneyCsvImport,
  type MoneyCsvCommitResult,
  type MoneyCsvImportPreview,
  type ReceiptIntakeDraft,
} from "@/lib/api";
import { getSessionToken } from "@/lib/session";
import { logActionError } from "@/lib/action-errors";
import {
  isMoneyCsvCommitUiEnabled,
  isMoneyCsvImportUiEnabled,
  isReceiptOcrUiEnabled,
} from "@/lib/money-config";

/**
 * Money preview actions (dark). Both are read-only parses: CSV preview
 * writes no record and receipt intake creates no expense. Gates are
 * re-checked server-side before any API call, and the backend
 * re-checks its own flags + billing.write permission.
 */

export interface MoneyCsvActionState {
  preview?: MoneyCsvImportPreview;
  error?: string;
}

export async function previewMoneyCsvAction(
  _prev: MoneyCsvActionState,
  formData: FormData,
): Promise<MoneyCsvActionState> {
  if (!isMoneyCsvImportUiEnabled()) return { error: "CSV import preview is not enabled." };
  const csvText = String(formData.get("csvText") ?? "");
  if (!csvText.trim()) return { error: "Paste CSV text or choose a .csv file first." };
  if (csvText.length > 500_000) return { error: "That CSV is too large (500 KB max). Export a shorter date range." };
  const token = await getSessionToken();
  if (!token) return { error: "Sign in again and retry." };
  try {
    return { preview: await previewMoneyCsvImport(token, csvText) };
  } catch (err) {
    logActionError(err, { action: "previewMoneyCsvAction" });
    return { error: "That CSV could not be previewed. Check it has date, description, and amount (or debit/credit) columns." };
  }
}

export interface ReceiptOcrActionState {
  draft?: ReceiptIntakeDraft;
  error?: string;
}

export async function parseReceiptOcrAction(
  _prev: ReceiptOcrActionState,
  formData: FormData,
): Promise<ReceiptOcrActionState> {
  if (!isReceiptOcrUiEnabled()) return { error: "Receipt OCR intake is not enabled." };
  const ocrText = String(formData.get("ocrText") ?? "");
  if (!ocrText.trim()) return { error: "Paste the receipt text first." };
  if (ocrText.length > 20_000) return { error: "That receipt text is too long." };
  const token = await getSessionToken();
  if (!token) return { error: "Sign in again and retry." };
  try {
    return { draft: await parseReceiptOcr(token, ocrText) };
  } catch (err) {
    logActionError(err, { action: "parseReceiptOcrAction" });
    return { error: "That receipt text could not be parsed. Try again." };
  }
}

export interface MoneyCsvCommitActionState { result?: MoneyCsvCommitResult; error?: string; }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function commitMoneyCsvAction(
  _prev: MoneyCsvCommitActionState, formData: FormData,
): Promise<MoneyCsvCommitActionState> {
  if (!isMoneyCsvCommitUiEnabled()) return { error: "CSV import commit is not enabled." };
  const csvText = String(formData.get("csvText") ?? "");
  const jobId = String(formData.get("jobId") ?? "");
  if (!csvText.trim()) return { error: "Preview a CSV first, then commit it." };
  if (csvText.length > 500_000) return { error: "That CSV is too large (500 KB max)." };
  if (!UUID_RE.test(jobId)) return { error: "Choose the job these expenses belong to." };
  const token = await getSessionToken();
  if (!token) return { error: "Sign in again and retry." };
  try {
    return { result: await commitMoneyCsvImport(token, csvText, jobId) };
  } catch (err) {
    logActionError(err, { action: "commitMoneyCsvAction" });
    return { error: "That CSV could not be committed. Check the job and your billing permission, then retry — re-committing the same file to the same job will not duplicate rows." };
  }
}
