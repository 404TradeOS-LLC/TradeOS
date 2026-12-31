import { randomUUID, createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "../../generated/prisma/client";
import type {
  AbcCatalogClient,
  AbcCatalogRawItem,
} from "./abcCatalog";
import { resolveAbcEnvironment } from "./abcEnvironment";

/**
 * ABC shared-catalog import: full (Phase 2) and delta (acceptance
 * item 5), issue #735.
 *
 * Delta mode (`runDeltaCatalogImport`) pages
 * `GET items?sinceLastModifiedDateTime=<since>` where `since` is the
 * last successful sync watermark minus a small overlap
 * (`ABC_CATALOG_DELTA_OVERLAP_MS`); the provider only accepts a `since`
 * within the last 7 days and returns `Inactive` tombstones in the delta
 * set. Delta invariants, on top of the full-import ones below:
 * - Fail closed before any provider call when there is no successful
 *   baseline, the baseline is in the future, or `since` would fall
 *   outside the provider's 7-day window
 *   (`catalog_import_delta_gap_too_large`): a gap over 7 days requires a
 *   full-reconciliation reload, never a wider delta guess.
 * - The watermark written on success (`sync_state.last_delta_at`) is the
 *   run's start instant, not its finish: an item modified mid-run after
 *   its page was fetched has a modified time after the start, so the
 *   next delta's `since` (start minus overlap) still catches it. A
 *   resumed run keeps its original start as the watermark for the same
 *   reason, and a resume is refused when a later sync already advanced
 *   the baseline past that start (the page set no longer matches).
 * - `last_delta_at` moves only on a fully succeeded delta. A partial,
 *   failed, bounded, short-page, or per-item-failure delta leaves the
 *   watermark untouched, so the next delta re-fetches the same window
 *   (hash-idempotent) instead of skipping items it never stored. Unlike
 *   the full import, a delta never tolerates the documented final-page
 *   drift and never succeeds with failed items: either would advance
 *   the watermark past a change that was not stored.
 * - An empty delta (0 items) is a legitimate success, not the
 *   empty-provider failure the full import guards against.
 * - Delta totals are reconciled before success (#1731): totals that
 *   exceed the 1000-item page contract (e.g. 1001 items / 1 page)
 *   fail as partial, and the cumulative itemsSeen must equal
 *   providerTotalItems — otherwise the watermark would advance past
 *   changed items that were never stored.
 * - Tombstones are upserts, never deletes: an `Active -> Inactive`
 *   item is stored with `is_displayable = false` (browse already filters
 *   on that plus `status`), so tenant mappings/snapshots referencing it
 *   are untouched, and a later reactivation is a hash update. Items the
 *   provider does not return are never fabricated into tombstones.
 * - No hierarchy seed: the full import seeded it, and delta item
 *   payloads upsert their own hierarchy paths in-page like full pages.
 * - Delta totals are delta-set totals: success updates `last_delta_at`
 *   and `last_successful_run_id` only, never `last_seen_total_*` (those
 *   describe the full catalog) and never `last_full_sync_at`.
 *
 * Reuses `AbcCatalogClient.listRaw` (the only read path that returns
 * `Inactive` items — `list()` filters them out, and the importer must store
 * them with `is_displayable = false` so a later reactivation is a hash
 * update, not a re-insert). Pages the full catalog at itemsPerPage=1000 in
 * page order with the client's retry/backoff and 125 ms spacing.
 *
 * Invariants (scope §4):
 * - Checkpoint-after-commit: each page is upserted in one transaction and
 *   the run row's `checkpoint_page` + counts are persisted only after that
 *   transaction commits. Re-running continues from `checkpoint_page + 1`.
 * - Hierarchy seed runs before the first item page and checkpoints like
 *   the item phase: each committed seed page advances
 *   `hierarchy_checkpoint_page` (with the seed totals pinned for the drift
 *   guard), so a stall mid-seed resumes at the next seed page instead of
 *   re-seeding from page 1 (fresh run 49282504286 died on hierarchy page
 *   161/183; the provider degrades in the 143-161 zone). A resume whose
 *   item checkpoint is past page 0 — or whose hierarchy checkpoint covers
 *   every seed page — proves the seed already committed and skips it
 *   entirely (run 49243603358 died on hierarchy page 143/183 with item
 *   checkpoint 219, never reaching item pages 220-259).
 * - Content-hash upsert keyed on `item_number`: SHA-256 over the
 *   canonicalized stored fields. Hash-identical rows are touched
 *   (`last_seen_at`) only, so a second identical run is 0 adds / 0 updates.
 * - Per-item failures are captured in the run report and never abort the
 *   sync; a database transaction failure aborts the run, not the item.
 * - Bounded page validation: page/items-per-page echo and duplicate item
 *   numbers are enforced by the client; `totalItems`/`totalPages` drift
 *   mid-run aborts as `partial` with the checkpoint preserved.
 * - Never erase on an empty provider response: a 0-item first page fails
 *   the run closed and retains all stored data.
 * - No prices are ever stored: the mapper is an explicit field allowlist
 *   and the canonical hash input is scanned for price-like keys.
 * - No `SupplierProduct` / `Material` rows are created: this module has no
 *   access to those models — adoption stays a tenant action (scope §5).
 *
 * Writes run under the transaction-local `app.abc_catalog_ingestion` flag
 * (the Phase 1 RLS model): the flag is set inside every write transaction,
 * exactly like `app.codes_ingestion` in `modules/costbook/codes/store.ts`.
 * The service never sets org/user session state and never touches tenant
 * tables. All ABC hosts are the sandbox constants in `abcCatalog.ts`.
 */

export const ABC_CATALOG_IMPORT_ITEMS_PER_PAGE = 1000;
export const ABC_CATALOG_IMPORT_HIERARCHY_PER_PAGE = 50;
/** Default free-space reserve checked before each write batch. */
export const ABC_CATALOG_IMPORT_MIN_FREE_BYTES = 256 * 1024 * 1024;
/** A nonzero buffer for a page transaction, indexes, and the run checkpoint. */
const ABSOLUTE_MIN_FREE_BYTES = 128 * 1024 * 1024;
/**
 * Documented provider drift (issue #735): the sandbox listing holds
 * 258,491 items while the provider reports totalItems 258,494 — three
 * items short on the final page, deterministically (tail-probe run
 * 45976808769, 2026-11-27: page 259 returned 491 of 494; the full import
 * failed the same way twice). Accepted by the founder 2026-11-30 as
 * documented provider drift. A final-page shortfall up to this many items
 * is tolerated and recorded on the run report; anything larger — or any
 * shortfall on a non-final page — still fails the run.
 */
export const ABC_CATALOG_DOCUMENTED_PROVIDER_DRIFT_ITEMS = 3;
/**
 * Provider delta window (issue #735 acceptance item 5):
 * `sinceLastModifiedDateTime` must be within the last 7 days. A baseline
 * whose overlap-adjusted `since` falls outside this window fails closed
 * naming a full-reconciliation reload — the provider cannot answer for
 * the gap, and guessing would silently drop tombstones.
 */
export const ABC_CATALOG_DELTA_MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Overlap subtracted from the watermark to form `since`, so an item
 * modified at the watermark instant (or under small clock skew between
 * the provider and this host) is re-fetched and hash-compared instead
 * of skipped. One hour against a daily delta re-reads at most an hour
 * of changes; the upsert is idempotent.
 */
export const ABC_CATALOG_DELTA_OVERLAP_MS = 60 * 60 * 1000;

export type AbcCatalogImportKind = "full" | "delta";

const HIERARCHY_KEYS = [
  "productGroup",
  "category",
  "productType",
  "materialComposition",
  "warranty",
  "brandLine",
] as const;

export type AbcCatalogImportStatus = "succeeded" | "failed" | "partial";

export interface AbcCatalogImportReport {
  runId: string | null;
  kind: AbcCatalogImportKind;
  status: AbcCatalogImportStatus;
  dryRun: boolean;
  correlationId: string;
  /** Delta only: the `sinceLastModifiedDateTime` sent to the provider (ISO-8601 UTC). Null on full runs. */
  deltaSince: string | null;
  /**
   * Delta only: the watermark this run writes to `last_delta_at` on
   * success — the run's original start instant (ISO-8601 UTC). Null on
   * full runs. On a partial/failed delta nothing is written; the field
   * still names what would have been written.
   */
  deltaWatermarkAt: string | null;
  providerTotalItems: number | null;
  providerTotalPages: number | null;
  pagesProcessed: number;
  itemsSeen: number;
  /** Final-page items short of the provider total, within the documented drift (#735). 0 when the listing reconciles exactly. */
  providerDriftItems: number;
  itemsAdded: number;
  itemsUpdated: number;
  itemsDeactivated: number;
  itemsFailed: number;
  hierarchyPathsSeen: number;
  hierarchyAdded: number;
  hierarchyUpdated: number;
  hierarchySkipped: number;
  checkpointPage: number;
  hierarchyCheckpointPage: number;
  hierarchyTotalItems: number | null;
  hierarchyTotalPages: number | null;
  databaseUsedBytes: number | null;
  databaseFreeBytes: number | null;
  error: string | null;
}

export interface AbcCatalogImportOptions {
  dryRun?: boolean;
  /** Bound the run to this many item pages (operator proof slice). 0/unset = all pages. */
  maxPages?: number;
  /** Resume a previous run instead of starting a new one. */
  resumeRunId?: string;
  correlationId?: string;
  /**
   * Total database capacity in bytes, recorded by the operator from the
   * Supabase dashboard (Settings → Database → disk usage vs plan) or, for
   * a disposable database, the host's known capacity. Required: without it
   * the pre-flight gate fails closed — the importer never guesses headroom.
   * Falls back to `ABC_CATALOG_DB_CAPACITY_BYTES`.
   */
  dbCapacityBytes?: number;
  /** Free bytes to reserve before each batch; falls back to ABC_CATALOG_DB_MIN_FREE_BYTES. */
  dbMinFreeBytes?: number;
  now?: () => Date;
  log?: (line: string) => void;
}

export type AbcCatalogImportCatalog = Pick<
  AbcCatalogClient,
  "listRaw" | "listHierarchyRaw"
>;

export class AbcCatalogImportError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "AbcCatalogImportError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

/** Deterministic JSON: object keys sorted recursively, so the hash is stable. */
export function canonicalizeForHash(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(canonicalizeForHash).join(",") + "]";
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).sort().map((key) =>
    JSON.stringify(key) + ":" + canonicalizeForHash(record[key]),
  ).join(",") + "}";
}

/**
 * True when any key at any depth of the value is price-like. No depth cap:
 * the payload comes from JSON.parse (acyclic by construction) and the
 * stored value is traversed without a limit by `canonicalizeForHash`, so a
 * capped scan would let a deeply nested price key through while the hash
 * still covers it.
 */
function containsPriceKey(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((entry) => containsPriceKey(entry));
  const record = value as Record<string, unknown>;
  return Object.keys(record).some(
    (key) => /price/i.test(key) || containsPriceKey(record[key]),
  );
}

export interface MappedCatalogItem {
  itemNumber: string;
  description: string | null;
  marketingDescription: string | null;
  manufacturer: string | null;
  familyId: string | null;
  familyName: string | null;
  status: string;
  isDimensional: boolean;
  uoms: unknown[];
  dimensions: unknown | null;
  color: unknown | null;
  finish: unknown | null;
  weights: unknown[];
  variations: unknown[];
  prop65Warnings: unknown[];
  /** Six-level path as stored; null when the item carries no hierarchy object. */
  hierarchyPath: Array<{ level: string; code: string; label: string; name: string | null }> | null;
  isDisplayable: boolean;
  contentHash: string;
}

export interface MappedHierarchyPath {
  pathKey: string;
  levels: Array<{ level: string; code: string; label: string; name: string | null }>;
}

/**
 * Map one raw provider item onto exactly the stored fields (allowlist).
 * Throws `catalog_import_price_key_found` if any stored value carries a
 * price-like key, and `catalog_import_invalid_item` when the item number
 * is missing. Hierarchy levels that are present but missing code/label
 * are preserved with empty strings (Phase 1 decision); a level node that
 * is absent ends the path (a partial path, not a failure).
 */
export function mapCatalogItem(raw: AbcCatalogRawItem): MappedCatalogItem {
  const record = raw as unknown as Record<string, unknown>;
  const itemNumber = typeof raw.itemNumber === "string" ? raw.itemNumber : "";
  if (!itemNumber.trim()) throw new AbcCatalogImportError("catalog_import_invalid_item");
  const status = nonEmptyString(raw.status) ?? "Active";
  const dimensions = isRecord(record.dimensions) ? record.dimensions : null;
  const rawVariations = asArray(record.variations);
  const dimensionVariations = dimensions ? asArray(dimensions.variations) : [];
  const hierarchyPath = mapHierarchyLevels(record.hierarchy);
  const stored = {
    itemNumber,
    description: nonEmptyString(raw.itemDescription),
    marketingDescription: nonEmptyString(record.marketingDescription),
    manufacturer: nonEmptyString(raw.supplierName),
    familyId: nonEmptyString(raw.familyId),
    familyName: nonEmptyString(raw.familyName),
    status,
    isDimensional: raw.isDimensional === true,
    uoms: asArray(record.uoms),
    dimensions,
    color: isRecord(record.color) ? record.color : null,
    finish: isRecord(record.finish) ? record.finish : null,
    weights: asArray(record.weights),
    variations: rawVariations.length > 0 ? rawVariations : dimensionVariations,
    prop65Warnings: asArray(record.prop65Warnings),
    hierarchyPath,
  };
  if (containsPriceKey(stored)) {
    throw new AbcCatalogImportError("catalog_import_price_key_found");
  }
  return {
    ...stored,
    isDisplayable: status.toLowerCase() === "active",
    contentHash: createHash("sha256").update(canonicalizeForHash(stored)).digest("hex"),
  };
}

/**
 * Map a provider hierarchy object onto the stored six-level path. Returns
 * null when there is no hierarchy object (or no `productGroup` at all):
 * the caller treats that as "no path", never as a failure. A level node
 * that is present but malformed keeps its level with empty code/label so
 * the path is stored as returned.
 */
export function mapHierarchyLevels(hierarchy: unknown): MappedCatalogItem["hierarchyPath"] {
  if (!isRecord(hierarchy)) return null;
  let current: unknown = hierarchy;
  const levels: Array<{ level: string; code: string; label: string; name: string | null }> = [];
  for (const level of HIERARCHY_KEYS) {
    if (!isRecord(current)) break;
    const node = current[level];
    if (node === undefined) break;
    if (!isRecord(node)) {
      levels.push({ level, code: "", label: "", name: null });
      break;
    }
    levels.push({
      level,
      code: typeof node.code === "string" ? node.code : "",
      label: typeof node.label === "string" ? node.label : "",
      name: nonEmptyString(node.name),
    });
    current = node;
  }
  return levels.length > 0 ? levels : null;
}

export function hierarchyPathKey(
  levels: Array<{ code: string }>,
): string {
  const codes = HIERARCHY_KEYS.map((_, index) => levels[index]?.code ?? "");
  return codes.join("/");
}

function toHierarchyRow(path: MappedHierarchyPath): {
  pathKey: string;
  level1Code: string | null;
  level1Label: string | null;
  level1Name: string | null;
  level2Code: string | null;
  level2Label: string | null;
  level2Name: string | null;
  level3Code: string | null;
  level3Label: string | null;
  level3Name: string | null;
  level4Code: string | null;
  level4Label: string | null;
  level4Name: string | null;
  level5Code: string | null;
  level5Label: string | null;
  level5Name: string | null;
  level6Code: string | null;
  level6Label: string | null;
  level6Name: string | null;
  levels: Prisma.InputJsonValue;
} {
  const at = (index: number) => path.levels[index] ?? null;
  const code = (index: number) => (at(index)?.code ?? "") || null;
  const label = (index: number) => (at(index)?.label ?? "") || null;
  return {
    pathKey: path.pathKey,
    level1Code: code(0), level1Label: label(0), level1Name: at(0)?.name ?? null,
    level2Code: code(1), level2Label: label(1), level2Name: at(1)?.name ?? null,
    level3Code: code(2), level3Label: label(2), level3Name: at(2)?.name ?? null,
    level4Code: code(3), level4Label: label(3), level4Name: at(3)?.name ?? null,
    level5Code: code(4), level5Label: label(4), level5Name: at(4)?.name ?? null,
    level6Code: code(5), level6Label: label(5), level6Name: at(5)?.name ?? null,
    levels: path.levels as unknown as Prisma.InputJsonValue,
  };
}

/**
 * Expected item count for a page, from the provider's own totals under the
 * 1000-item page contract. Returns null when the totals do not fit that
 * contract at all (e.g. a 3-item catalog reported as 2 pages): with no
 * baseline the count check is skipped and the existing drift/empty checks
 * still apply. A truncated page against consistent totals is a partial,
 * never a silent skip — the checkpoint must not advance past missing items.
 */
export function expectedPageItemCount(
  pageNumber: number,
  totalItems: number,
  totalPages: number,
): number | null {
  const perPage = ABC_CATALOG_IMPORT_ITEMS_PER_PAGE;
  if (pageNumber < 1 || pageNumber > totalPages) return null;
  const remaining = totalItems - (pageNumber - 1) * perPage;
  if (remaining < 1) return null;
  const expected = Math.min(perPage, remaining);
  // A non-final page must be full; if the totals say otherwise the
  // baseline is inconsistent with the page contract and the check is skipped.
  if (pageNumber < totalPages && expected !== perPage) return null;
  return expected;
}

/**
 * Delta pagination totals must be possible under the page contract
 * (#1731 late-bot P2): the client enforces at most
 * ABC_CATALOG_IMPORT_ITEMS_PER_PAGE items per page, so a delta
 * reporting more items than its pages can hold (e.g. totalItems=1001
 * with totalPages=1) can never deliver every changed item —
 * expectedPageItemCount caps the final page at 1000 and the missing
 * item would fall behind the advanced watermark. Totals claiming
 * MORE pages than the minimum (smaller provider pages) stay allowed;
 * the cumulative itemsSeen reconciliation before success is the
 * second bar for those. An empty delta (0 items, 0–1 pages) is
 * consistent.
 */
export function isDeltaPaginationConsistent(totalItems: number, totalPages: number): boolean {
  if (!Number.isInteger(totalItems) || !Number.isInteger(totalPages)) return false;
  if (totalItems === 0) return totalPages === 0 || totalPages === 1;
  if (totalItems < 0 || totalPages < 1) return false;
  return totalItems <= totalPages * ABC_CATALOG_IMPORT_ITEMS_PER_PAGE;
}

/**
 * Tolerated shortfall for a page that returns fewer items than the
 * provider's own totals expect. Returns the tolerated shortfall (0 when
 * the page is complete) or null when the shortfall must fail the run:
 * only the final page may be short, and only up to the documented
 * provider drift.
 */
export function toleratedFinalPageDrift(
  pageNumber: number,
  totalPages: number,
  expectedCount: number,
  actualCount: number,
): number | null {
  if (actualCount === expectedCount) return 0;
  const shortfall = expectedCount - actualCount;
  if (shortfall <= 0) return null;
  if (pageNumber !== totalPages) return null;
  if (shortfall > ABC_CATALOG_DOCUMENTED_PROVIDER_DRIFT_ITEMS) return null;
  return shortfall;
}

export interface AbcCatalogDeltaBaselineState {
  lastFullSyncAt: Date | null;
  lastDeltaAt: Date | null;
  lastSuccessfulRunId: string | null;
}

export interface AbcCatalogDeltaBaselineRun {
  id: string;
  kind: string;
  startedAt: Date;
}

/**
 * Resolve a delta run's baseline watermark and provider `since` instant
 * from the sync state, failing closed (issue #735 acceptance item 5):
 * - No successful full or delta baseline: there is nothing to delta
 *   against — a full import must land first.
 * - Baseline in the future (beyond the overlap): clock/state corruption;
 *   querying a future `since` would return an empty delta and advance
 *   the watermark past real changes.
 * - Overlap-adjusted `since` older than the provider's 7-day window:
 *   the gap cannot be answered by delta; a full-reconciliation reload
 *   is required. Exactly 7 days is still inside the window.
 *
 * The baseline is the later of the last delta watermark and the last
 * full sync. For the full sync the run's *start* is used when the last
 * successful run is that full import: items modified during the
 * multi-hour full import, after their page was fetched, carry modified
 * times after the start, so the first delta still catches them; the
 * finish instant recorded in `last_full_sync_at` would skip them. (A
 * delta watermark is already a run start by construction.)
 */
export function resolveDeltaSince(
  state: AbcCatalogDeltaBaselineState | null,
  lastSuccessfulRun: AbcCatalogDeltaBaselineRun | null,
  now: Date,
): { baselineAt: Date; since: Date } {
  const fullBaseline = state?.lastFullSyncAt
    ? (lastSuccessfulRun && state.lastSuccessfulRunId === lastSuccessfulRun.id &&
        lastSuccessfulRun.kind === "full"
        ? lastSuccessfulRun.startedAt
        : state.lastFullSyncAt)
    : null;
  const candidates = [state?.lastDeltaAt ?? null, fullBaseline]
    .filter((value): value is Date => value !== null && !Number.isNaN(value.getTime()));
  if (candidates.length === 0) {
    throw new AbcCatalogImportError(
      "catalog_import_delta_no_baseline",
      "catalog_import_delta_no_baseline: no successful full or delta sync to delta against; run a full catalog import first",
    );
  }
  const baselineAt = new Date(Math.max(...candidates.map((value) => value.getTime())));
  const since = new Date(baselineAt.getTime() - ABC_CATALOG_DELTA_OVERLAP_MS);
  if (since.getTime() > now.getTime()) {
    throw new AbcCatalogImportError(
      "catalog_import_delta_baseline_in_future",
      `catalog_import_delta_baseline_in_future: sync watermark ${baselineAt.toISOString()} is ahead of the current time ${now.toISOString()}; refusing to delta against a future baseline`,
    );
  }
  if (now.getTime() - since.getTime() > ABC_CATALOG_DELTA_MAX_WINDOW_MS) {
    throw new AbcCatalogImportError(
      "catalog_import_delta_gap_too_large",
      `catalog_import_delta_gap_too_large: last successful sync watermark ${baselineAt.toISOString()} is more than 7 days old; the provider delta window cannot cover the gap — a full-reconciliation reload is required before delta sync resumes`,
    );
  }
  return { baselineAt, since };
}

type ImportTx = Prisma.TransactionClient;

async function setIngestionFlag(tx: ImportTx): Promise<void> {
  await tx.$queryRaw(Prisma.sql`select set_config('app.abc_catalog_ingestion', 'true', true)`);
}

/**
 * Read the sync state (and the last successful run, for the full-sync
 * start baseline) under the ingestion flag and resolve the delta
 * `since`. Read-only: a refused delta (no baseline, future baseline,
 * >7-day gap) creates no run row and writes nothing.
 */
async function loadDeltaSince(
  db: PrismaClient,
  at: Date,
): Promise<{ baselineAt: Date; since: Date }> {
  const { state, lastRun } = await db.$transaction(async (tx) => {
    await setIngestionFlag(tx);
    const stateRow = await tx.abcCatalogSyncState.findUnique({
      where: { id: "abc-catalog" },
    });
    const runRow = stateRow?.lastSuccessfulRunId
      ? await tx.abcCatalogSyncRun.findUnique({
          where: { id: stateRow.lastSuccessfulRunId },
          select: { id: true, kind: true, startedAt: true },
        })
      : null;
    return { state: stateRow, lastRun: runRow };
  });
  return resolveDeltaSince(state, lastRun, at);
}


/**
 * Serialize run-ownership claims (key 735001 = issue #735): two concurrent
 * CLI invocations must not both pass the already-running guard. The lock is
 * transaction-scoped, so the guard + create (or load + mark-running) in the
 * same transaction is atomic — the second claim sees the first run's row.
 * It does not hold across the page loop: two operators resuming the same
 * run id concurrently is an operator error, and the workflow's concurrency
 * group is the guard for workflow runs.
 */
async function takeImportOwnershipLock(tx: ImportTx): Promise<void> {
  // $executeRaw, not $queryRaw: pg_advisory_xact_lock returns void and
  // Prisma cannot deserialize a void column (P2010).
  await tx.$executeRaw(Prisma.sql`select pg_advisory_xact_lock(735001)`);
}

async function readDatabaseUsedBytes(db: PrismaClient): Promise<number> {
  const rows = await db.$queryRaw<Array<{ size: bigint | number | string }>>(
    Prisma.sql`select pg_database_size(current_database()) as size`,
  );
  const size = rows[0]?.size;
  const parsed = size == null || size === "" ? NaN : Number(size);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new AbcCatalogImportError("catalog_import_headroom_unreadable");
  }
  return parsed;
}

function resolveHeadroom(options: Pick<AbcCatalogImportOptions, "dbCapacityBytes" | "dbMinFreeBytes">) {
  const capacity = options.dbCapacityBytes ?? Number(process.env.ABC_CATALOG_DB_CAPACITY_BYTES);
  if (!Number.isSafeInteger(capacity) || capacity <= 0) {
    throw new AbcCatalogImportError(
      "catalog_import_headroom_unconfigured",
      "catalog_import_headroom_unconfigured: set ABC_CATALOG_DB_CAPACITY_BYTES to the verified database quota",
    );
  }
  const configuredReserve = process.env.ABC_CATALOG_DB_MIN_FREE_BYTES;
  const reserve = options.dbMinFreeBytes ??
    (configuredReserve === undefined ? ABC_CATALOG_IMPORT_MIN_FREE_BYTES : Number(configuredReserve));
  if (!Number.isSafeInteger(reserve) || reserve < ABSOLUTE_MIN_FREE_BYTES) {
    throw new AbcCatalogImportError(
      "catalog_import_invalid_headroom_reserve",
      "catalog_import_invalid_headroom_reserve: free-space reserve must be at least 128 MiB",
    );
  }
  return { capacity, reserve };
}

async function checkHeadroom(
  db: PrismaClient,
  report: AbcCatalogImportReport,
  { capacity, reserve }: ReturnType<typeof resolveHeadroom>,
  code: "catalog_import_insufficient_headroom" | "catalog_import_capacity_pause",
): Promise<void> {
  const used = await readDatabaseUsedBytes(db);
  const free = capacity - used;
  report.databaseUsedBytes = used;
  report.databaseFreeBytes = free;
  if (free < reserve) {
    const mib = (bytes: number) => (bytes / 1048576).toFixed(1);
    throw new AbcCatalogImportError(code,
      `${code}: ${mib(used)} MiB used of ${mib(capacity)} MiB capacity; ${mib(free)} MiB free, ${mib(reserve)} MiB reserve required`);
  }
}

interface RunState {
  id: string;
  status: string;
  checkpointPage: number;
  providerTotalItems: number | null;
  providerTotalPages: number | null;
}

export async function runFullCatalogImport(
  db: PrismaClient,
  catalog: AbcCatalogImportCatalog,
  options: AbcCatalogImportOptions = {},
): Promise<AbcCatalogImportReport> {
  return runCatalogImport("full", db, catalog, options);
}

/**
 * Delta import (issue #735 acceptance item 5): page only the items
 * modified since the last successful sync watermark minus the overlap,
 * tombstones included. See the module header for the delta invariants;
 * the page/checkpoint machinery is shared with the full import.
 */
export async function runDeltaCatalogImport(
  db: PrismaClient,
  catalog: AbcCatalogImportCatalog,
  options: AbcCatalogImportOptions = {},
): Promise<AbcCatalogImportReport> {
  return runCatalogImport("delta", db, catalog, options);
}

async function runCatalogImport(
  kind: AbcCatalogImportKind,
  db: PrismaClient,
  catalog: AbcCatalogImportCatalog,
  options: AbcCatalogImportOptions = {},
): Promise<AbcCatalogImportReport> {
  // Fail closed before any run row, dry count, or provider read (#719).
  resolveAbcEnvironment();
  const dryRun = options.dryRun === true;
  const maxPages = options.maxPages ?? 0;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? (() => undefined);
  const correlationId = options.correlationId ?? randomUUID();
  if (!Number.isInteger(maxPages) || maxPages < 0) {
    throw new AbcCatalogImportError("catalog_import_invalid_bounds");
  }
  const isDelta = kind === "delta";
  // Captured once: a fresh delta's watermark is its start instant (see
  // the module header). A resumed delta replaces this with the original
  // run's startedAt once the run row is loaded.
  let deltaWatermarkAt: Date | null = isDelta ? now() : null;
  let deltaSince: Date | null = null;
  let deltaBaselineAt: Date | null = null;

  const report: AbcCatalogImportReport = {
    runId: null,
    kind,
    status: "succeeded",
    dryRun,
    correlationId,
    deltaSince: null,
    deltaWatermarkAt: deltaWatermarkAt?.toISOString() ?? null,
    providerTotalItems: null,
    providerTotalPages: null,
    pagesProcessed: 0,
    itemsSeen: 0,
    providerDriftItems: 0,
    itemsAdded: 0,
    itemsUpdated: 0,
    itemsDeactivated: 0,
    itemsFailed: 0,
    hierarchyPathsSeen: 0,
    hierarchyAdded: 0,
    hierarchyUpdated: 0,
    hierarchySkipped: 0,
    checkpointPage: 0,
    hierarchyCheckpointPage: 0,
    hierarchyTotalItems: null,
    hierarchyTotalPages: null,
    databaseUsedBytes: null,
    databaseFreeBytes: null,
    error: null,
  };
  const failedItemNumbers: string[] = [];
  const recordFailedItem = (itemNumber: string): void => {
    report.itemsFailed += 1;
    if (failedItemNumbers.length < 50) failedItemNumbers.push(itemNumber);
  };

  // Delta baseline first, before any provider call or run row: a
  // missing/future/>7-day baseline fails closed naming the full reload,
  // and a dry delta is refused on the same terms as a write delta. The
  // read is not atomic with the claim below, and does not need to be: a
  // sync completing in between only makes this delta re-fetch an
  // overlap window (hash-idempotent), never skip one.
  if (isDelta) {
    const resolved = await loadDeltaSince(db, deltaWatermarkAt!);
    deltaSince = resolved.since;
    deltaBaselineAt = resolved.baselineAt;
    report.deltaSince = deltaSince.toISOString();
    log(`[abc-catalog-import] delta since ${report.deltaSince} (watermark ${resolved.baselineAt.toISOString()} minus ${ABC_CATALOG_DELTA_OVERLAP_MS} ms overlap)`);
  }

  // Dry-run is counts only: no run row, no writes of any kind. The counts
  // are computed against live reads and returned, never persisted.
  if (dryRun) {
    return runDryCount(db, catalog, report, {
      maxPages,
      now,
      log,
      recordFailedItem,
      headroom: resolveHeadroom(options),
      deltaSince: deltaSince?.toISOString() ?? null,
    });
  }

  let run: RunState | null = null;
  // Failure context for the catch below: the phase and page in flight
  // when the run aborts. A failed run used to leave only the bare
  // `catalog_import_failed` code in the step log (run 46478347416 died in
  // the hierarchy pre-pass with no diagnosable cause); the catch appends
  // this context — counts only, never item content — to the stored error
  // and the rethrown error so the CLI can print it.
  let failurePhase = "startup";
  let failurePage: number | null = null;
  const finishRun = async (
    status: AbcCatalogImportStatus,
    error: string | null,
    // The run row keeps the full audit detail; the stdout report carries
    // counts only (see the failure note below) — never item numbers.
    reportError: string | null = error,
  ): Promise<void> => {
    if (!run) return;
    report.status = status;
    report.error = reportError;
    await db.$transaction(async (tx) => {
      await setIngestionFlag(tx);
      await tx.abcCatalogSyncRun.update({
        where: { id: run!.id },
        data: {
          status,
          finishedAt: now(),
          providerTotalItems: report.providerTotalItems,
          providerTotalPages: report.providerTotalPages,
          pagesProcessed: report.pagesProcessed,
          itemsSeen: report.itemsSeen,
          itemsAdded: report.itemsAdded,
          itemsUpdated: report.itemsUpdated,
          itemsDeactivated: report.itemsDeactivated,
          itemsFailed: report.itemsFailed,
          checkpointPage: report.checkpointPage,
          hierarchyCheckpointPage: report.hierarchyCheckpointPage,
          hierarchyTotalItems: report.hierarchyTotalItems,
          hierarchyTotalPages: report.hierarchyTotalPages,
          hierarchyPathsSeen: report.hierarchyPathsSeen,
          hierarchyAdded: report.hierarchyAdded,
          hierarchyUpdated: report.hierarchyUpdated,
          hierarchySkipped: report.hierarchySkipped,
          error,
        },
      });
      if (status === "succeeded") {
        if (isDelta) {
          // Watermark only, and only on success: the run's start
          // instant (original start on a resume). Delta totals describe
          // the delta set, so lastSeenTotal_* (full-catalog totals) and
          // lastFullSyncAt are deliberately untouched. The state row
          // must already exist — a delta without a baseline was refused
          // before the run row was created — so create is unreachable
          // in practice and carries the same watermark fields.
          await tx.abcCatalogSyncState.upsert({
            where: { id: "abc-catalog" },
            create: {
              id: "abc-catalog",
              lastDeltaAt: deltaWatermarkAt,
              lastSuccessfulRunId: run!.id,
            },
            update: {
              lastDeltaAt: deltaWatermarkAt,
              lastSuccessfulRunId: run!.id,
            },
          });
        } else {
          await tx.abcCatalogSyncState.upsert({
            where: { id: "abc-catalog" },
            create: {
              id: "abc-catalog",
              lastFullSyncAt: now(),
              lastSeenTotalItems: report.providerTotalItems,
              lastSeenTotalPages: report.providerTotalPages,
              lastSuccessfulRunId: run!.id,
            },
            update: {
              lastFullSyncAt: now(),
              lastSeenTotalItems: report.providerTotalItems,
              lastSeenTotalPages: report.providerTotalPages,
              lastSuccessfulRunId: run!.id,
            },
          });
        }
      }
    });
  };

  try {
    // Resume: continue an interrupted run from its checkpoint. A second
    // trigger while a run is live is refused — one catalog sync at a time.
    // The load + mark-running happen in one locked transaction so two
    // concurrent resumes cannot both claim the run.
    if (options.resumeRunId) {
      const existing = await db.$transaction(async (tx) => {
        await setIngestionFlag(tx);
        await takeImportOwnershipLock(tx);
        const row = await tx.abcCatalogSyncRun.findUnique({ where: { id: options.resumeRunId } });
        if (!row) throw new AbcCatalogImportError("catalog_import_unknown_run");
        if (row.kind !== kind) throw new AbcCatalogImportError("catalog_import_wrong_run_kind");
        if (row.status === "succeeded") throw new AbcCatalogImportError("catalog_import_run_already_succeeded");
        if (!["running", "partial", "failed"].includes(row.status)) {
          throw new AbcCatalogImportError("catalog_import_run_not_resumable");
        }
        if (isDelta && deltaBaselineAt && deltaBaselineAt.getTime() > row.startedAt.getTime()) {
          // A later sync succeeded after this delta started, so the
          // baseline (and therefore `since` and the page set) moved
          // under the checkpoint. Resuming would page a different set
          // than the checkpoint counts describe; start a fresh delta.
          throw new AbcCatalogImportError(
            "catalog_import_delta_baseline_moved",
            `catalog_import_delta_baseline_moved: sync watermark ${deltaBaselineAt.toISOString()} advanced past this delta run's start ${row.startedAt.toISOString()}; do not resume run ${row.id}, start a fresh delta`,
          );
        }
        await tx.abcCatalogSyncRun.update({
          where: { id: row.id },
          data: { status: "running", finishedAt: null, error: null },
        });
        return row;
      });
      const committedPages = existing.checkpointPage ?? 0;
      // A run with no committed page has no trustworthy baseline: a failed
      // first page may have persisted empty totals (0 items / 0 pages),
      // which would skip every item page and succeed vacuously. Restart it
      // under the same run id with fresh totals and zeroed counts; only a
      // run with committed pages keeps its baseline and cumulative counts.
      const keepBaseline = committedPages > 0;
      run = {
        id: existing.id,
        status: "running",
        checkpointPage: committedPages,
        providerTotalItems: keepBaseline ? existing.providerTotalItems : null,
        providerTotalPages: keepBaseline ? existing.providerTotalPages : null,
      };
      report.runId = run.id;
      if (isDelta) {
        // The watermark stays the original start, not the resume
        // instant: items modified during the interruption on pages
        // already fetched must fall inside the next delta's window.
        deltaWatermarkAt = existing.startedAt;
        report.deltaWatermarkAt = deltaWatermarkAt.toISOString();
      }
      // The run row is the audit trail for the whole run, so a resume
      // carries the previous attempt's cumulative counts forward; only the
      // remaining pages add to them.
      report.checkpointPage = run.checkpointPage;
      report.providerTotalItems = run.providerTotalItems;
      report.providerTotalPages = run.providerTotalPages;
      report.pagesProcessed = keepBaseline ? existing.pagesProcessed : 0;
      report.itemsSeen = keepBaseline ? existing.itemsSeen : 0;
      report.itemsAdded = keepBaseline ? existing.itemsAdded : 0;
      report.itemsUpdated = keepBaseline ? existing.itemsUpdated : 0;
      report.itemsDeactivated = keepBaseline ? existing.itemsDeactivated : 0;
      report.itemsFailed = keepBaseline ? existing.itemsFailed : 0;
      // Hierarchy progress survives even when the item baseline does not:
      // a run that stalled mid-seed has item checkpoint 0 but committed
      // seed pages, and the resume continues the seed from its checkpoint
      // under the pinned totals instead of re-seeding from page 1.
      report.hierarchyCheckpointPage = existing.hierarchyCheckpointPage ?? 0;
      report.hierarchyTotalItems = existing.hierarchyTotalItems ?? null;
      report.hierarchyTotalPages = existing.hierarchyTotalPages ?? null;
      report.hierarchyPathsSeen = existing.hierarchyPathsSeen ?? 0;
      report.hierarchyAdded = existing.hierarchyAdded ?? 0;
      report.hierarchyUpdated = existing.hierarchyUpdated ?? 0;
      report.hierarchySkipped = existing.hierarchySkipped ?? 0;
      // A run interrupted after the final page committed but before the
      // success update leaves checkpoint == totalPages with the drift
      // unrecorded (no run-row column carries it) and the page loop never
      // re-runs to recover it. Reconstruct it from the restored counts:
      // every committed page passed the short-page check, so a shortfall
      // here can only be the documented drift.
      if (
        !isDelta &&
        keepBaseline &&
        existing.providerTotalPages !== null &&
        existing.providerTotalItems !== null &&
        committedPages >= existing.providerTotalPages
      ) {
        const restoredShortfall = existing.providerTotalItems - existing.itemsSeen;
        if (
          restoredShortfall > 0 &&
          restoredShortfall <= ABC_CATALOG_DOCUMENTED_PROVIDER_DRIFT_ITEMS
        ) {
          report.providerDriftItems = restoredShortfall;
        }
      }
    } else {
      // Guard + create in one locked transaction: without the lock, two
      // concurrent invocations can both read "no running run" and both
      // start, importing the same items twice under two run ids.
      const created = await db.$transaction(async (tx) => {
        await setIngestionFlag(tx);
        await takeImportOwnershipLock(tx);
        // One catalog sync at a time, either kind: a delta paging
        // against a baseline while a full import rewrites the catalog
        // (or vice versa) would interleave checkpoints and watermarks.
        const live = await tx.abcCatalogSyncRun.findFirst({
          where: { status: "running" },
          orderBy: { startedAt: "desc" },
        });
        if (live) {
          throw new AbcCatalogImportError(
            "catalog_import_already_running",
            `catalog_import_already_running: run ${live.id} (${live.kind}) is still running; resume it instead of starting a new import`,
          );
        }
        return tx.abcCatalogSyncRun.create({
          data: {
            kind,
            status: "running",
            checkpointPage: 0,
            correlationId,
            // Explicit start instant: a delta's watermark and a full
            // run's first-delta baseline both read startedAt, so it
            // must be the importer's captured start, not a DB default
            // that can drift from it.
            startedAt: isDelta ? deltaWatermarkAt! : now(),
          },
        });
      });
      run = {
        id: created.id,
        status: "running",
        checkpointPage: 0,
        providerTotalItems: null,
        providerTotalPages: null,
      };
      report.runId = run.id;
    }

    // Check the verified quota at startup and before every write batch.
    const headroom = resolveHeadroom(options);
    await checkHeadroom(db, report, headroom, "catalog_import_insufficient_headroom");
    const checkBatchHeadroom = () => checkHeadroom(db, report, headroom, "catalog_import_capacity_pause");
    log(`[abc-catalog-import] run ${run.id} headroom ok: ${report.databaseFreeBytes} bytes free`);

    // Hierarchy seed (idempotent upsert, checkpointed per page). It runs
    // before the first item page, so on a resume with a committed item
    // checkpoint — or a hierarchy checkpoint covering every seed page —
    // the seed is already done: re-running it in full burned ~90 min of
    // provider time before the resume reached its checkpoint, and a stall
    // in the re-seed (run 49243603358, hierarchy page 143/183, item
    // checkpoint 219) left the remaining item pages unreached. A resume
    // that stalled mid-seed continues at hierarchyCheckpointPage + 1 under
    // the pinned totals (fresh run 49282504286 died on hierarchy page
    // 161/183 with no seed checkpoint to resume from). Remaining item
    // pages still upsert their own payload hierarchy paths in-page.
    const hierarchySeedComplete =
      report.hierarchyTotalPages !== null &&
      report.hierarchyCheckpointPage > 0 &&
      report.hierarchyCheckpointPage >= report.hierarchyTotalPages;
    if (isDelta) {
      // No hierarchy seed on a delta: the full import seeded it and a
      // delta baseline proves one succeeded. Item payloads still upsert
      // their hierarchy paths in-page, so a changed item carrying a new
      // path lands it without re-paging the hierarchy endpoint daily.
      log(`[abc-catalog-import] run ${run.id} delta since ${report.deltaSince}: skipping hierarchy seed, starting at item page ${report.checkpointPage + 1}`);
    } else if (options.resumeRunId && report.checkpointPage > 0) {
      log(`[abc-catalog-import] run ${run.id} resume checkpoint ${report.checkpointPage}: hierarchy seed already committed before item pages; skipping re-seed, starting at item page ${report.checkpointPage + 1}`);
    } else if (options.resumeRunId && hierarchySeedComplete) {
      log(`[abc-catalog-import] run ${run.id} resume hierarchy checkpoint ${report.hierarchyCheckpointPage}/${report.hierarchyTotalPages}: hierarchy seed already committed; skipping re-seed, starting at item page ${report.checkpointPage + 1}`);
    } else {
      failurePhase = "hierarchy seed";
      if (options.resumeRunId && report.hierarchyCheckpointPage > 0) {
        log(`[abc-catalog-import] run ${run.id} resume hierarchy checkpoint ${report.hierarchyCheckpointPage}/${report.hierarchyTotalPages ?? "?"}: continuing hierarchy seed at page ${report.hierarchyCheckpointPage + 1}`);
      }
      await seedHierarchy(db, catalog, report, {
        now,
        log,
        onPage: async (page) => {
          failurePage = page;
          await checkBatchHeadroom();
        },
        // Checkpoint-after-commit, mirroring the item phase: the seed
        // page transaction has committed, only now does the run row
        // advance. If this update fails the page stays committed and the
        // resume re-processes it idempotently (hash compare).
        onPageCommitted: async () => {
          await db.$transaction(async (tx) => {
            await setIngestionFlag(tx);
            await tx.abcCatalogSyncRun.update({
              where: { id: run!.id },
              data: {
                hierarchyCheckpointPage: report.hierarchyCheckpointPage,
                hierarchyTotalItems: report.hierarchyTotalItems,
                hierarchyTotalPages: report.hierarchyTotalPages,
                hierarchyPathsSeen: report.hierarchyPathsSeen,
                hierarchyAdded: report.hierarchyAdded,
                hierarchyUpdated: report.hierarchyUpdated,
                hierarchySkipped: report.hierarchySkipped,
              },
            });
          });
        },
      });
    }

    // Item pages from the checkpoint.
    failurePhase = "item pages";
    const startPage = report.checkpointPage + 1;
    let pageNumber = startPage;
    for (;;) {
      if (report.providerTotalPages !== null && pageNumber > report.providerTotalPages) break;
      if (maxPages > 0 && report.pagesProcessed >= maxPages) {
        await finishRun(
          "partial",
          `catalog_import_bounded_stop: stopped after ${report.pagesProcessed} page(s) at checkpoint ${report.checkpointPage}; resume with ${isDelta ? "--delta " : ""}--resume ${run.id}`,
        );
        return report;
      }
      failurePage = pageNumber;
      await checkBatchHeadroom();
      const page = await catalog.listRaw({
        pageNumber,
        itemsPerPage: ABC_CATALOG_IMPORT_ITEMS_PER_PAGE,
        ...(isDelta ? { sinceLastModifiedDateTime: report.deltaSince! } : {}),
      });
      const pagination = page.pagination;
      if (report.providerTotalItems === null) {
        report.providerTotalItems = pagination.totalItems;
        report.providerTotalPages = pagination.totalPages;
        if (isDelta && pagination.totalItems === 0 && page.items.length === 0 &&
            pagination.totalPages <= 1) {
          // An empty delta is a legitimate success (nothing changed in
          // the window), not the empty-provider failure below: stored
          // data is retained and the watermark still advances.
          log(`[abc-catalog-import] run ${run.id} delta since ${report.deltaSince}: provider returned 0 changed items; empty delta`);
          break;
        }
        if (isDelta && (pagination.totalItems < 1 || pagination.totalPages < 1)) {
          await finishRun(
            "partial",
            `catalog_import_pagination_drift: provider delta totals ${pagination.totalItems}/${pagination.totalPages} do not match ${page.items.length} returned item(s) on page ${pageNumber}; checkpoint ${report.checkpointPage} preserved, watermark not advanced`,
          );
          return report;
        }
        if (!isDelta && (pagination.totalItems < 1 || pagination.totalPages < 1 || page.items.length < 1)) {
          const stored = await db.$transaction(async (tx) => {
            await setIngestionFlag(tx);
            return tx.abcCatalogItem.count();
          });
          throw new AbcCatalogImportError(
            "catalog_import_empty_provider_response",
            `catalog_import_empty_provider_response: provider returned 0 items on page 1 with ${stored} stored item(s); failing closed, stored data retained`,
          );
        }
      } else if (pagination.totalItems !== report.providerTotalItems ||
        pagination.totalPages !== report.providerTotalPages) {
        await finishRun(
          "partial",
          `catalog_import_pagination_drift: provider totals changed ${report.providerTotalItems}/${report.providerTotalPages} -> ${pagination.totalItems}/${pagination.totalPages} on page ${pageNumber}; checkpoint ${report.checkpointPage} preserved`,
        );
        return report;
      }
      if (isDelta && !isDeltaPaginationConsistent(
        report.providerTotalItems ?? pagination.totalItems,
        report.providerTotalPages ?? pagination.totalPages,
      )) {
        // Impossible totals (more items than the pages can hold at
        // 1000/page): paging to the end would still miss changed
        // items, and succeeding would advance the watermark past
        // them. Partial before storing this page; a fresh delta
        // re-fetches the same window once totals are sane.
        await finishRun(
          "partial",
          `catalog_import_pagination_drift: provider delta totals ${report.providerTotalItems}/${report.providerTotalPages} exceed the ${ABC_CATALOG_IMPORT_ITEMS_PER_PAGE}-item page contract on page ${pageNumber}; checkpoint ${report.checkpointPage} preserved, watermark not advanced`,
        );
        return report;
      }
      if (page.items.length < 1) {
        await finishRun(
          "partial",
          `catalog_import_pagination_drift: provider returned an empty page ${pageNumber} of ${report.providerTotalPages}; checkpoint ${report.checkpointPage} preserved`,
        );
        return report;
      }
      // A truncated page against consistent totals is a partial, never a
      // silent skip: the checkpoint must not advance past missing items.
      // (When the totals do not fit the 1000-item page contract at all,
      // there is no baseline and the check is skipped.) The one exception
      // is the documented provider drift (#735): a final page short by at
      // most ABC_CATALOG_DOCUMENTED_PROVIDER_DRIFT_ITEMS is tolerated and
      // recorded, not failed. A delta never takes that exception: a
      // short delta page is a changed item (possibly a tombstone) that
      // was not stored, and succeeding would advance the watermark past
      // its modified time so no later delta would re-fetch it.
      const expectedCount = expectedPageItemCount(
        pageNumber,
        report.providerTotalItems ?? pagination.totalItems,
        report.providerTotalPages ?? pagination.totalPages,
      );
      if (expectedCount !== null) {
        const drift = isDelta
          ? (page.items.length === expectedCount ? 0 : null)
          : toleratedFinalPageDrift(
              pageNumber,
              report.providerTotalPages ?? pagination.totalPages,
              expectedCount,
              page.items.length,
            );
        if (drift === null) {
          await finishRun(
            "partial",
            `catalog_import_short_page: provider returned ${page.items.length} items on page ${pageNumber}, expected ${expectedCount} (totals ${report.providerTotalItems}/${report.providerTotalPages}); checkpoint ${report.checkpointPage} preserved`,
          );
          return report;
        }
        if (drift > 0) {
          report.providerDriftItems = drift;
          log(`[abc-catalog-import] run ${run.id} page ${pageNumber}/${report.providerTotalPages}: final page short by ${drift} item(s) — within documented provider drift (#735); continuing`);
        }
      }

      const mapped: MappedCatalogItem[] = [];
      for (const rawItem of page.items) {
        try {
          mapped.push(mapCatalogItem(rawItem));
        } catch (error) {
          const itemNumber = typeof rawItem.itemNumber === "string" ? rawItem.itemNumber : "(unknown)";
          recordFailedItem(itemNumber);
          log(`[abc-catalog-import] run ${run.id} page ${pageNumber}: item ${itemNumber} failed: ${error instanceof Error ? error.message : "unknown"}`);
        }
      }

      // One transaction per page: flag, upserts, hierarchy upserts. A
      // failure here aborts the run, not the item — the page is not
      // half-written and the checkpoint does not advance past it. Prisma 6
      // defaults interactive transactions to a 5 s timeout; a 1000-item
      // page (1000 sequential upserts + distinct-path hierarchy upserts)
      // exceeds that against a remote database, so the page gets an
      // explicit 120 s budget. Hierarchy paths are batched per page (one
      // read for all distinct paths, one write per path) instead of a
      // read + write per item.
      const pageCounts = await db.$transaction(async (tx) => {
        await setIngestionFlag(tx);
        const existing = await tx.abcCatalogItem.findMany({
          where: { itemNumber: { in: mapped.map((item) => item.itemNumber) } },
          select: { itemNumber: true, contentHash: true, isDisplayable: true },
        });
        const byNumber = new Map(existing.map((row) => [row.itemNumber, row]));
        let added = 0;
        let updated = 0;
        let deactivated = 0;
        for (const item of mapped) {
          const previous = byNumber.get(item.itemNumber);
          if (previous && previous.contentHash === item.contentHash) {
            await tx.abcCatalogItem.update({
              where: { itemNumber: item.itemNumber },
              data: { lastSeenAt: now() },
            });
            continue;
          }
          await tx.abcCatalogItem.upsert({
            where: { itemNumber: item.itemNumber },
            create: itemRow(item, now()),
            update: itemUpdate(item, now()),
          });
          if (!previous) {
            added += 1;
            if (!item.isDisplayable) deactivated += 1;
          } else {
            updated += 1;
            if (previous.isDisplayable && !item.isDisplayable) deactivated += 1;
          }
        }
        // Item-payload hierarchies land in the same page transaction.
        const hierarchyCounts = await upsertHierarchyPaths(
          tx,
          mapped
            .filter((item) => item.hierarchyPath)
            .map((item) => ({
              pathKey: hierarchyPathKey(item.hierarchyPath!),
              levels: item.hierarchyPath!,
            })),
          now(),
        );
        // Hierarchy counts ride back with the page counts and land on
        // the report only after commit, like the seed phase: applying
        // them inside the transaction callback would persist an
        // uncommitted page's counts via finishRun("failed") and
        // double-count them on resume.
        return { added, updated, deactivated, hierarchyCounts };
      }, { timeout: 120_000, maxWait: 10_000 });

      report.hierarchyAdded += pageCounts.hierarchyCounts.added;
      report.hierarchyUpdated += pageCounts.hierarchyCounts.updated;
      report.hierarchySkipped += pageCounts.hierarchyCounts.skipped;
      report.pagesProcessed += 1;
      report.itemsSeen += page.items.length;
      report.itemsAdded += pageCounts.added;
      report.itemsUpdated += pageCounts.updated;
      report.itemsDeactivated += pageCounts.deactivated;

      // Checkpoint-after-commit: only now, with the page committed, does
      // the run row advance. If this update fails the page stays committed
      // and the resume re-processes it idempotently (hash compare).
      report.checkpointPage = pageNumber;
      await db.$transaction(async (tx) => {
        await setIngestionFlag(tx);
        await tx.abcCatalogSyncRun.update({
          where: { id: run!.id },
          data: {
            providerTotalItems: report.providerTotalItems,
            providerTotalPages: report.providerTotalPages,
            pagesProcessed: report.pagesProcessed,
            itemsSeen: report.itemsSeen,
            itemsAdded: report.itemsAdded,
            itemsUpdated: report.itemsUpdated,
            itemsDeactivated: report.itemsDeactivated,
            itemsFailed: report.itemsFailed,
            checkpointPage: report.checkpointPage,
          },
        });
      });
      log(`[abc-catalog-import] run ${run.id} page ${pageNumber}/${report.providerTotalPages} committed: seen ${report.itemsSeen}, +${report.itemsAdded}/~${report.itemsUpdated}`);
      pageNumber += 1;
    }

    // The run row keeps the failing item numbers for the operator audit
    // trail; the stdout report carries counts only — never item numbers.
    const failureNote = failedItemNumbers.length > 0
      ? `failed_items: ${report.itemsFailed}; first item numbers: ${failedItemNumbers.join(",")}`
      : null;
    const failureNoteForReport = report.itemsFailed > 0
      ? `failed_items: ${report.itemsFailed}`
      : null;
    const hierarchyNote = report.hierarchySkipped > 0
      ? `hierarchy_skipped: ${report.hierarchySkipped}`
      : null;
    const driftNote = report.providerDriftItems > 0
      ? `provider_drift: ${report.providerDriftItems} item(s) short of provider totalItems (documented, #735)`
      : null;
    if (isDelta && report.itemsSeen !== report.providerTotalItems) {
      // Cumulative reconciliation (#1731 late-bot P2): per-page checks
      // skip totals that do not fit the 1000-item contract (smaller
      // provider pages), and a resumed run whose checkpoint already
      // covers every page never re-enters the page loop — either way
      // a short/over cumulative count means changed items were not
      // stored, and succeeding would advance the watermark past
      // them. Partial, watermark untouched; resuming cannot help
      // (all pages are committed), a fresh delta re-fetches the window.
      await finishRun(
        "partial",
        `catalog_import_delta_total_mismatch: saw ${report.itemsSeen} item(s) against provider totalItems ${report.providerTotalItems} (totalPages ${report.providerTotalPages}); watermark not advanced — start a fresh delta (do not resume run ${run.id})`,
      );
      return report;
    }
    if (isDelta && report.itemsFailed > 0) {
      // A delta with unstored items must not advance the watermark:
      // the failed change (possibly a tombstone) would fall behind
      // the next `since` and never be re-fetched. Partial, watermark
      // untouched; after the cause is fixed a fresh delta re-fetches
      // the same window. Resuming this run cannot help — its pages
      // are all committed and the failed items are not re-read.
      await finishRun(
        "partial",
        `catalog_import_delta_items_failed: ${report.itemsFailed} item(s) failed to store; watermark not advanced — fix the cause, then start a fresh delta (do not resume run ${run.id})${failureNote ? `; ${failureNote}` : ""}`,
        `catalog_import_delta_items_failed: ${report.itemsFailed} item(s) failed to store; watermark not advanced`,
      );
      return report;
    }
    await finishRun(
      "succeeded",
      [failureNote, hierarchyNote, driftNote].filter(Boolean).join("; ") || null,
      [failureNoteForReport, hierarchyNote, driftNote].filter(Boolean).join("; ") || null,
    );
    return report;
  } catch (error) {
    const code = error instanceof AbcCatalogImportError ? error.code : "catalog_import_failed";
    const message = error instanceof Error ? error.message : code;
    // Keep the generic code intact for workflow reconciliation, but never
    // drop the underlying cause: append the failing phase/page and the
    // checkpoint to the stored error and the rethrown error. The message
    // is sanitized first (no tokens, credentials, or payload content) and
    // the context carries counts only.
    const detail = message.startsWith(code) ? message : `${code}: ${sanitizeErrorMessage(message)}`;
    const contextParts = [`phase: ${failurePhase}`];
    if (failurePage !== null) contextParts.push(`page ${failurePage}`);
    contextParts.push(`checkpoint ${report.checkpointPage}`);
    contextParts.push(`hierarchy checkpoint ${report.hierarchyCheckpointPage}`);
    contextParts.push(`hierarchy paths seen ${report.hierarchyPathsSeen}`);
    const failureDetail = `${detail} (${contextParts.join("; ")})`;
    if (run && code === "catalog_import_capacity_pause") {
      await finishRun("partial", `${failureDetail}; free space, then resume with ${isDelta ? "--delta " : ""}--resume ${run.id}`);
      return report;
    }
    // A drift/partial finish already persisted its own status; anything
    // else fails the run with the checkpoint preserved.
    if (run && report.status === "succeeded") {
      try {
        await finishRun("failed", failureDetail);
      } catch {
        // The run row itself could not be updated; the thrown error still
        // carries the code and the checkpoint on disk is untouched.
      }
      report.status = "failed";
      report.error = failureDetail;
    }
    throw new AbcCatalogImportError(code, report.error ?? failureDetail);
  }
}

export function sanitizeErrorMessage(message: string): string {
  // Run-report errors carry codes and counts only — never provider payload
  // content, tokens, or connection strings.
  return message
    .replace(/:\/\/[^@\s]+@/g, "://***@")
    .replace(/Bearer\s+\S+/gi, "Bearer ***")
    .slice(0, 500);
}

function itemRow(item: MappedCatalogItem, at: Date) {
  return {
    itemNumber: item.itemNumber,
    description: item.description,
    marketingDescription: item.marketingDescription,
    manufacturer: item.manufacturer,
    familyId: item.familyId,
    familyName: item.familyName,
    status: item.status,
    isDimensional: item.isDimensional,
    uoms: item.uoms as unknown as Prisma.InputJsonValue,
    dimensions: (item.dimensions ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
    color: (item.color ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
    finish: (item.finish ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
    weights: item.weights as unknown as Prisma.InputJsonValue,
    variations: item.variations as unknown as Prisma.InputJsonValue,
    prop65Warnings: item.prop65Warnings as unknown as Prisma.InputJsonValue,
    hierarchyPath: (item.hierarchyPath ?? Prisma.JsonNull) as unknown as Prisma.InputJsonValue,
    contentHash: item.contentHash,
    firstSeenAt: at,
    lastSeenAt: at,
    lastSyncedAt: at,
    isDisplayable: item.isDisplayable,
  };
}

function itemUpdate(item: MappedCatalogItem, at: Date) {
  const row = itemRow(item, at);
  const { itemNumber: _itemNumber, firstSeenAt: _firstSeenAt, ...rest } = row;
  return { ...rest, lastSeenAt: at, lastSyncedAt: at };
}

/**
 * Upsert a batch of hierarchy paths: one read for all distinct paths, one
 * write per path. A single failing path counts as skipped without aborting
 * the batch — the page transaction's own failure still aborts the run.
 */
async function upsertHierarchyPaths(
  tx: ImportTx,
  paths: MappedHierarchyPath[],
  at: Date,
): Promise<{ added: number; updated: number; skipped: number }> {
  const distinct = new Map(paths.map((path) => [path.pathKey, path]));
  if (distinct.size === 0) return { added: 0, updated: 0, skipped: 0 };
  const existing = await tx.abcCatalogHierarchy.findMany({
    where: { pathKey: { in: [...distinct.keys()] } },
    select: { pathKey: true, levels: true },
  });
  const byKey = new Map(existing.map((row) => [row.pathKey, row]));
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const path of distinct.values()) {
    try {
      const previous = byKey.get(path.pathKey);
      const row = toHierarchyRow(path);
      if (previous && canonicalizeForHash(previous.levels) === canonicalizeForHash(path.levels)) {
        await tx.abcCatalogHierarchy.update({
          where: { pathKey: path.pathKey },
          data: { lastSeenAt: at },
        });
        continue;
      }
      await tx.abcCatalogHierarchy.upsert({
        where: { pathKey: path.pathKey },
        create: { ...row, firstSeenAt: at, lastSeenAt: at },
        update: { ...row, lastSeenAt: at },
      });
      if (previous) updated += 1;
      else added += 1;
    } catch {
      skipped += 1;
    }
  }
  return { added, updated, skipped };
}

async function seedHierarchy(
  db: PrismaClient,
  catalog: AbcCatalogImportCatalog,
  report: AbcCatalogImportReport,
  deps: {
    now: () => Date;
    log: (line: string) => void;
    onPage?: (pageNumber: number) => Promise<void>;
    onPageCommitted?: (pageNumber: number) => Promise<void>;
  },
): Promise<void> {
  // Resume state rides on the report: a mid-seed resume starts after the
  // last committed seed page and pins the first attempt's totals, so the
  // drift guard below compares every fetched page against them.
  let pageNumber = report.hierarchyCheckpointPage + 1;
  let providerTotalItems: number | null = report.hierarchyTotalItems;
  let providerTotalPages: number | null = report.hierarchyTotalPages;
  for (;;) {
    if (providerTotalPages !== null && pageNumber > providerTotalPages) break;
    await deps.onPage?.(pageNumber);
    const page = await catalog.listHierarchyRaw(pageNumber, ABC_CATALOG_IMPORT_HIERARCHY_PER_PAGE);
    const pagination = page.pagination;
    if (providerTotalItems === null) {
      providerTotalItems = pagination.totalItems;
      providerTotalPages = pagination.totalPages;
      report.hierarchyTotalItems = providerTotalItems;
      report.hierarchyTotalPages = providerTotalPages;
    } else if (pagination.totalItems !== providerTotalItems ||
      pagination.totalPages !== providerTotalPages) {
      throw new AbcCatalogImportError(
        "catalog_import_hierarchy_drift",
        `catalog_import_hierarchy_drift: hierarchy totals changed ${providerTotalItems}/${providerTotalPages} -> ${pagination.totalItems}/${pagination.totalPages} on page ${pageNumber}; hierarchy checkpoint ${report.hierarchyCheckpointPage} preserved`,
      );
    }
    // Page-local counter deltas, applied to the report only after the
    // page transaction commits. Incrementing the report up front let a
    // failed page's counts ride into finishRun("failed") beside the
    // previous page's checkpoint; the resume restored them and then
    // re-processed the uncommitted page, double-counting it.
    const paths: MappedHierarchyPath[] = [];
    let pagePathsSeen = 0;
    let pageSkipped = 0;
    for (const entry of page.hierarchies) {
      const levels = mapHierarchyLevels(entry);
      if (!levels) {
        pageSkipped += 1;
        continue;
      }
      paths.push({ pathKey: hierarchyPathKey(levels), levels });
      pagePathsSeen += 1;
    }
    // One transaction per seed page, with the same explicit budget as the
    // item pages: Prisma defaults interactive transactions to a 5 s
    // timeout, and a slow seed page against the remote database exceeds
    // it (live run 47599876745 failed on page 7 with "Transaction not
    // found" while pages 1-6 committed).
    const counts = await db.$transaction(async (tx) => {
      await setIngestionFlag(tx);
      return upsertHierarchyPaths(tx, paths, deps.now());
    }, { timeout: 120_000, maxWait: 10_000 });
    report.hierarchyPathsSeen += pagePathsSeen;
    report.hierarchyAdded += counts.added;
    report.hierarchyUpdated += counts.updated;
    report.hierarchySkipped += pageSkipped + counts.skipped;
    report.hierarchyCheckpointPage = pageNumber;
    await deps.onPageCommitted?.(pageNumber);
    deps.log(`[abc-catalog-import] hierarchy page ${pageNumber}/${providerTotalPages ?? "?"} committed: ${report.hierarchyPathsSeen} paths seen`);
    pageNumber += 1;
  }
}

async function runDryCount(
  db: PrismaClient,
  catalog: AbcCatalogImportCatalog,
  report: AbcCatalogImportReport,
  deps: {
    maxPages: number;
    now: () => Date;
    log: (line: string) => void;
    recordFailedItem: (itemNumber: string) => void;
    headroom: ReturnType<typeof resolveHeadroom>;
    /** Delta `since` (ISO-8601 UTC); null on a full dry run. */
    deltaSince: string | null;
  },
): Promise<AbcCatalogImportReport> {
  const isDelta = deps.deltaSince !== null;
  // Read-only dry runs use the same startup quota validation.
  await checkHeadroom(db, report, deps.headroom, "catalog_import_insufficient_headroom");
  // Dry runs were silent: no per-page lines at all, so a stall (run
  // 45926477998, ~113 min with no output) left no signal about where it
  // stopped. Log progress like the write path does — counts only.
  deps.log(`[abc-catalog-import] dry run headroom ok: ${report.databaseFreeBytes} bytes free`);

  let providerTotalItems: number | null = null;
  let providerTotalPages: number | null = null;
  const countHierarchyDry = async (): Promise<void> => {
    let pageNumber = 1;
    let totals: { totalItems: number; totalPages: number } | null = null;
    for (;;) {
      if (totals && pageNumber > totals.totalPages) break;
      const page = await catalog.listHierarchyRaw(pageNumber, ABC_CATALOG_IMPORT_HIERARCHY_PER_PAGE);
      if (!totals) totals = { totalItems: page.pagination.totalItems, totalPages: page.pagination.totalPages };
      else if (page.pagination.totalItems !== totals.totalItems ||
        page.pagination.totalPages !== totals.totalPages) {
        throw new AbcCatalogImportError("catalog_import_hierarchy_drift");
      }
      const paths: MappedHierarchyPath[] = [];
      for (const entry of page.hierarchies) {
        const levels = mapHierarchyLevels(entry);
        if (!levels) {
          report.hierarchySkipped += 1;
          continue;
        }
        paths.push({ pathKey: hierarchyPathKey(levels), levels });
        report.hierarchyPathsSeen += 1;
      }
      const existingPaths = await db.$transaction(async (tx) => {
        await setIngestionFlag(tx);
        return tx.abcCatalogHierarchy.findMany({
          where: { pathKey: { in: paths.map((path) => path.pathKey) } },
          select: { pathKey: true, levels: true },
        });
      });
      const byKey = new Map(existingPaths.map((row) => [row.pathKey, row]));
      for (const path of paths) {
        const previous = byKey.get(path.pathKey);
        if (!previous) report.hierarchyAdded += 1;
        else if (canonicalizeForHash(previous.levels) !== canonicalizeForHash(path.levels)) {
          report.hierarchyUpdated += 1;
        }
      }
      deps.log(`[abc-catalog-import] hierarchy page ${pageNumber}/${totals.totalPages} counted (dry run): ${report.hierarchyPathsSeen} paths seen`);
      pageNumber += 1;
    }
  };
  // A delta dry run mirrors the write delta: no hierarchy seed count.
  if (!isDelta) await countHierarchyDry();

  let pageNumber = 1;
  for (;;) {
    if (providerTotalPages !== null && pageNumber > providerTotalPages) break;
    if (deps.maxPages > 0 && report.pagesProcessed >= deps.maxPages) break;
    const page = await catalog.listRaw({
      pageNumber,
      itemsPerPage: ABC_CATALOG_IMPORT_ITEMS_PER_PAGE,
      ...(isDelta ? { sinceLastModifiedDateTime: deps.deltaSince! } : {}),
    });
    const pagination = page.pagination;
    if (providerTotalItems === null) {
      providerTotalItems = pagination.totalItems;
      providerTotalPages = pagination.totalPages;
      report.providerTotalItems = providerTotalItems;
      report.providerTotalPages = providerTotalPages;
      if (isDelta && pagination.totalItems === 0 && page.items.length === 0 &&
          pagination.totalPages <= 1) {
        // Empty delta: a legitimate 0-change success, as on the write path.
        deps.log(`[abc-catalog-import] delta since ${deps.deltaSince}: provider returned 0 changed items (dry run); empty delta`);
        break;
      }
      if (isDelta && (pagination.totalItems < 1 || pagination.totalPages < 1)) {
        report.status = "partial";
        report.error = `catalog_import_pagination_drift: provider delta totals ${pagination.totalItems}/${pagination.totalPages} do not match ${page.items.length} returned item(s) on page ${pageNumber}; no writes performed`;
        return report;
      }
      if (!isDelta && (pagination.totalItems < 1 || pagination.totalPages < 1 || page.items.length < 1)) {
        const stored = await db.$transaction(async (tx) => {
          await setIngestionFlag(tx);
          return tx.abcCatalogItem.count();
        });
        throw new AbcCatalogImportError(
          "catalog_import_empty_provider_response",
          `catalog_import_empty_provider_response: provider returned 0 items on page 1 with ${stored} stored item(s); failing closed, stored data retained`,
        );
      }
    } else if (pagination.totalItems !== providerTotalItems ||
      pagination.totalPages !== providerTotalPages) {
      report.status = "partial";
      report.error = `catalog_import_pagination_drift: provider totals changed ${providerTotalItems}/${providerTotalPages} -> ${pagination.totalItems}/${pagination.totalPages} on page ${pageNumber}; no writes performed`;
      return report;
    }
    if (isDelta && !isDeltaPaginationConsistent(providerTotalItems, providerTotalPages)) {
      // Mirror the write delta: impossible totals can never deliver
      // every changed item, so the dry count must not read as success.
      report.status = "partial";
      report.error = `catalog_import_pagination_drift: provider delta totals ${providerTotalItems}/${providerTotalPages} exceed the ${ABC_CATALOG_IMPORT_ITEMS_PER_PAGE}-item page contract on page ${pageNumber}; no writes performed`;
      return report;
    }
    if (page.items.length < 1) {
      report.status = "partial";
      report.error = `catalog_import_pagination_drift: provider returned an empty page ${pageNumber} of ${providerTotalPages}; no writes performed`;
      return report;
    }
    // Same truncated-page rule as the write path: a short page against
    // consistent totals is a partial, never a silent skip — except the
    // documented provider drift (#735), which is tolerated on the final
    // page and recorded on the report. A delta dry run takes no drift
    // exception, mirroring the write delta.
    const expectedCount = expectedPageItemCount(pageNumber, providerTotalItems, providerTotalPages);
    if (expectedCount !== null) {
      const drift = isDelta
        ? (page.items.length === expectedCount ? 0 : null)
        : toleratedFinalPageDrift(pageNumber, providerTotalPages, expectedCount, page.items.length);
      if (drift === null) {
        report.status = "partial";
        report.error = `catalog_import_short_page: provider returned ${page.items.length} items on page ${pageNumber}, expected ${expectedCount} (totals ${providerTotalItems}/${providerTotalPages}); no writes performed`;
        return report;
      }
      if (drift > 0) {
        report.providerDriftItems = drift;
        deps.log(`[abc-catalog-import] page ${pageNumber}/${providerTotalPages} counted (dry run): final page short by ${drift} item(s) — within documented provider drift (#735)`);
      }
    }
    const mapped: MappedCatalogItem[] = [];
    for (const rawItem of page.items) {
      try {
        mapped.push(mapCatalogItem(rawItem));
      } catch {
        deps.recordFailedItem(typeof rawItem.itemNumber === "string" ? rawItem.itemNumber : "(unknown)");
      }
    }
    const existing = await db.$transaction(async (tx) => {
      await setIngestionFlag(tx);
      return tx.abcCatalogItem.findMany({
        where: { itemNumber: { in: mapped.map((item) => item.itemNumber) } },
        select: { itemNumber: true, contentHash: true, isDisplayable: true },
      });
    });
    const byNumber = new Map(existing.map((row) => [row.itemNumber, row]));
    for (const item of mapped) {
      const previous = byNumber.get(item.itemNumber);
      if (!previous) {
        report.itemsAdded += 1;
        if (!item.isDisplayable) report.itemsDeactivated += 1;
      } else if (previous.contentHash !== item.contentHash) {
        report.itemsUpdated += 1;
        if (previous.isDisplayable && !item.isDisplayable) report.itemsDeactivated += 1;
      }
    }
    report.pagesProcessed += 1;
    report.itemsSeen += page.items.length;
    deps.log(`[abc-catalog-import] page ${pageNumber}/${providerTotalPages ?? "?"} counted (dry run): seen ${report.itemsSeen}, +${report.itemsAdded}/~${report.itemsUpdated}`);
    pageNumber += 1;
  }
  // A bounded dry run is a partial count, not a completed one: the report
  // must not claim success with items_seen below the provider total, or
  // the workflow's reconciliation rejects it.
  if (deps.maxPages > 0 && report.pagesProcessed >= deps.maxPages &&
    providerTotalPages !== null && pageNumber <= providerTotalPages) {
    report.status = "partial";
    report.error = `catalog_import_bounded_stop: counted ${report.pagesProcessed} page(s) of ${providerTotalPages}; dry run, no writes performed`;
    return report;
  }
  if (isDelta && report.itemsSeen !== providerTotalItems) {
    // Cumulative reconciliation, mirroring the write delta: a dry
    // count short of (or over) the provider total is not a success.
    report.status = "partial";
    report.error = `catalog_import_delta_total_mismatch: saw ${report.itemsSeen} item(s) against provider totalItems ${providerTotalItems} (totalPages ${providerTotalPages}); dry run, no writes performed`;
    return report;
  }
  report.status = "succeeded";
  return report;
}
