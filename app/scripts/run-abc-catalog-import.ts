import "dotenv/config";
import { basePrisma } from "../db/client";
import { AbcCatalogClient } from "../modules/supplier-integration/abcCatalog";
import { loadAbcSupplyAuthConfig } from "../modules/supplier-integration/abcSupply";
import {
  AbcCatalogImportError,
  runDeltaCatalogImport,
  runFullCatalogImport,
  sanitizeErrorMessage,
  type AbcCatalogImportKind,
  type AbcCatalogImportReport,
} from "../modules/supplier-integration/abcCatalogImport";

/**
 * One-shot ABC shared-catalog import: full (Phase 2) or delta
 * (acceptance item 5), issue #735.
 *
 * Sandbox only. Reads the provider catalog with the server
 * `client_credentials` + `product.read` token and writes the shared,
 * org-less reference tables through the Phase 1 ingestion flag. Never
 * requests pricing, never writes `SupplierProduct` / `Material` rows.
 *
 * Usage:
 *   npx ts-node scripts/run-abc-catalog-import.ts [--delta] [--dry-run]
 *     [--max-pages N] [--resume <run-id>] [--correlation-id <id>]
 *     [--db-capacity-bytes N]
 *
 * - `--delta` pages only items modified since the last successful sync
 *   watermark minus a 1 h overlap (`sinceLastModifiedDateTime`, tombstones
 *   included). It fails closed with
 *   `catalog_import_delta_gap_too_large` when the watermark is more than
 *   7 days old — a full-reconciliation reload is required first — and
 *   with `catalog_import_delta_no_baseline` when no sync has succeeded.
 *   Resuming a delta run requires `--delta --resume <run-id>`.
 * - `--dry-run` counts what would change and writes nothing (no run row).
 * - `--max-pages N` bounds the run to N item pages; the run ends `partial`
 *   with a checkpoint and can be resumed.
 * - `--resume <run-id>` continues an interrupted run from its checkpoint.
 * - `--db-capacity-bytes N` (or `ABC_CATALOG_DB_CAPACITY_BYTES`) is the
 *   total database capacity in bytes, recorded by the operator from the
 *   Supabase dashboard; the import refuses to start below ~2 GB free.
 *
 * --db-min-free-bytes N (or ABC_CATALOG_DB_MIN_FREE_BYTES) overrides the
 * default 256 MiB cushion; at least 128 MiB is still required.
 *
 * Stdout carries exactly one JSON report line (counts only — no item
 * content, tokens, or payloads). Progress lines go to stderr. Exit codes:
 * 0 succeeded, 2 partial (bounded stop, capacity pause, or provider drift — resumable),
 * 1 failed.
 */
export function parseArgs(argv: string[]): {
  kind: AbcCatalogImportKind;
  dryRun: boolean;
  maxPages: number;
  resumeRunId?: string;
  correlationId?: string;
  dbCapacityBytes?: number;
  dbMinFreeBytes?: number;
} {
  const args: { kind: AbcCatalogImportKind; dryRun: boolean; maxPages: number } = {
    kind: "full",
    dryRun: false,
    maxPages: 0,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--delta") {
      args.kind = "delta";
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--max-pages") {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 0) throw new Error("invalid_import_arguments");
      args.maxPages = value;
    } else if (arg === "--resume") {
      const value = argv[++i];
      if (!value) throw new Error("invalid_import_arguments");
      (args as { resumeRunId?: string }).resumeRunId = value;
    } else if (arg === "--correlation-id") {
      const value = argv[++i];
      if (!value) throw new Error("invalid_import_arguments");
      (args as { correlationId?: string }).correlationId = value;
    } else if (arg === "--db-capacity-bytes") {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value <= 0) throw new Error("invalid_import_arguments");
      (args as { dbCapacityBytes?: number }).dbCapacityBytes = value;
    } else if (arg === "--db-min-free-bytes") {
      const value = Number(argv[++i]);
      if (!Number.isSafeInteger(value) || value <= 0) throw new Error("invalid_import_arguments");
      (args as { dbMinFreeBytes?: number }).dbMinFreeBytes = value;
    } else {
      throw new Error("invalid_import_arguments");
    }
  }
  return args as {
    kind: AbcCatalogImportKind;
    dryRun: boolean;
    maxPages: number;
    resumeRunId?: string;
    correlationId?: string;
    dbCapacityBytes?: number;
    dbMinFreeBytes?: number;
  };
}

export function classifyImportError(error: unknown): string {
  if (error instanceof AbcCatalogImportError) return error.code;
  const message = error instanceof Error ? error.message : "";
  if (message === "invalid_import_arguments") return "invalid_import_arguments";
  if (message === "missing_sandbox_client_credentials") return "missing_sandbox_client_credentials";
  if (/^ABC catalog provider denied request: HTTP \d{3}$/.test(message)) return "provider_denied";
  if (message === "ABC catalog provider request failed") return "provider_request_failed";
  const unavailable = /^ABC catalog provider unavailable: HTTP (\d{3})$/.exec(message);
  if (unavailable) return "provider_unavailable_http_" + unavailable[1];
  if (message === "Duplicate ABC item number in provider page") return "provider_duplicate_item";
  if (message === "ABC catalog pagination does not match the requested page") return "provider_pagination_mismatch";
  return "import_or_provider_failure";
}

/**
 * The step-log failure line: the generic code first (the workflow
 * reconciliation matches on the `ABC shared-catalog import failed:
 * <code>` prefix), then the underlying cause with its failure context.
 * Previously only the code was printed, so a failed run left no
 * diagnosable cause in the log (run 46478347416 failed in the hierarchy
 * pre-pass with the bare `catalog_import_failed` code and no report).
 * Importer errors were already sanitized at the throw site, so their
 * message is printed as-is; raw provider/transport errors are sanitized
 * here so tokens, credentials, and payload content never reach the log.
 */
export function formatImportFailure(error: unknown): string {
  const code = classifyImportError(error);
  const rawMessage = error instanceof Error ? error.message : "";
  const detail = error instanceof AbcCatalogImportError ? rawMessage : sanitizeErrorMessage(rawMessage);
  if (!detail || detail === code) return `ABC shared-catalog import failed: ${code}`;
  if (detail.startsWith(`${code}:`) || detail.startsWith(`${code} `)) {
    return `ABC shared-catalog import failed: ${detail}`;
  }
  return `ABC shared-catalog import failed: ${code}: ${detail}`;
}

/**
 * Stdout copy of the import report: counts only. The run row in the
 * database keeps the full audit detail (including failed item numbers);
 * the stdout line must never carry failed item numbers, even if a future
 * error path embeds them in `report.error`. The caller's report is
 * returned unchanged when it carries no such segment.
 */
export function sanitizeReportForStdout(report: AbcCatalogImportReport): AbcCatalogImportReport {
  if (typeof report.error !== "string" || !report.error.includes("first item numbers:")) return report;
  const error = report.error
    .replace(/(^|;)\s*first item numbers:[^;]*/g, "$1")
    .replace(/;\s*;/g, ";")
    .replace(/^\s*;\s*|\s*;\s*$/g, "")
    .trim();
  return { ...report, error: error === "" ? null : error };
}

/**
 * Provider request budget for the full catalog import. The ABC sandbox API
 * degrades to 40–160 s per hierarchy page (observed 2026-11-30, runs
 * 46478347416 / 46487898569 / 46499886501); the third run died on seed page
 * 117/182 after both attempts timed out at 120 s. Three attempts at 180 s
 * give a 540 s budget per page while staying inside the client's
 * maxAttempts ≤ 5 guardrail. The 12 s interactive timeout is untouched —
 * this budget applies to the import CLI only.
 */
export const ABC_CATALOG_IMPORT_CLIENT_OPTIONS = {
  requestTimeoutMs: 180_000,
  maxAttempts: 3,
};

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadAbcSupplyAuthConfig();
  if (!config) throw new Error("missing_sandbox_client_credentials");
  // 1000-item pages exceed the 12 s interactive timeout (Phase 0 measured
  // p50 ~21.5 s / p95 ~28.2 s); the import uses ABC_CATALOG_IMPORT_CLIENT_OPTIONS.
  const client = new AbcCatalogClient(
    { clientId: config.clientId, clientSecret: config.clientSecret },
    fetch, Date.now, undefined, ABC_CATALOG_IMPORT_CLIENT_OPTIONS,
  );
  const runImport = args.kind === "delta" ? runDeltaCatalogImport : runFullCatalogImport;
  const report: AbcCatalogImportReport = await runImport(basePrisma, client, {
    dryRun: args.dryRun,
    maxPages: args.maxPages,
    resumeRunId: args.resumeRunId,
    correlationId: args.correlationId,
    dbCapacityBytes: args.dbCapacityBytes,
    dbMinFreeBytes: args.dbMinFreeBytes,
    log: (line) => process.stderr.write(line + "\n"),
  });
  // Counts only. No item numbers, names, descriptions, tokens, or payloads.
  process.stdout.write(JSON.stringify(sanitizeReportForStdout(report)) + "\n");
  return report.status === "succeeded" ? 0 : report.status === "partial" ? 2 : 1;
}

if (require.main === module) {
  void main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      process.stderr.write(formatImportFailure(error) + "\n");
      process.exitCode = 1;
    })
    .finally(async () => {
      await basePrisma.$disconnect();
    });
}
