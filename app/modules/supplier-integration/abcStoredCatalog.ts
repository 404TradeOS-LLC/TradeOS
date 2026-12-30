import { Pool, type PoolClient } from "pg";
import { Prisma } from "../../generated/prisma/client";
import { basePrisma } from "../../db/client";
import { getCurrentDatabaseSessionActor, getRequestDatabaseClient, runInDatabaseTransaction } from "../../db/requestSession";
import { logError } from "../../backend/logging";
import { resolveAbcEnvironment } from "./abcEnvironment";

/**
 * Server-only ABC catalog read service (issue #735, design
 * docs/architecture/ABC_CATALOG_LAYERBASE_DESIGN.md §2–§4).
 *
 * Owns the Layerbase connection and all stored-catalog Costbook reads:
 * search, detail, hierarchy and exact item-number lookup. Controllers use
 * this service; browsers never connect to Layerbase. The stored catalog
 * holds org-less reference data only — NO PRICES. Prices come from the
 * requesting org's own Supabase `supplier_price_observations` rows
 * (model `SupplierPriceObservation`, @@map to the physical table), joined in
 * application memory (see enrichStoredCatalogItems). Historical
 * observations are not live quotes.
 *
 * Staging-only: the service is disabled unless the explicit staging switch
 * is on (see isStoredCatalogReadEnabled) and a valid reader URL is placed
 * in the staging backend environment (`ABC_CATALOG_READ_DATABASE_URL`).
 * Production is unchanged; the sandbox API browse in abcCatalog.ts stays
 * as-is and is a separate read path.
 *
 * Connections: one module-scoped, lazy `pg` pool per warm API instance,
 * capped at 1 connection. Certificate- and hostname-verified TLS
 * (sslmode=verify-full, rejectUnauthorized). No keepalive queries. No
 * transaction is ever held open across the two databases: the Layerbase
 * read completes (and its client is released) before the Supabase
 * enrichment query runs.
 *
 * Sleep/wake: one 8 s deadline covers the whole Layerbase phase of a
 * catalog request (up to 6 s to connect, the remainder shared by the
 * count + page statements — never a fresh timeout per statement).
 * BEGIN/COMMIT are raced against the same remaining budget, so a
 * stalled transaction-control statement cannot hold the sole catalog
 * connection past the deadline either. The eligibility and
 * price-enrichment Supabase work runs in separate short
 * org-scoped sessions outside that deadline. On timeout or outage
 * the service throws AbcStoredCatalogUnavailableError (retryable) — never
 * a successful empty page. If the catalog answers but the Supabase
 * enrichment fails, reference results are returned labelled
 * pricing-unavailable.
 */

export const STORED_CATALOG_REQUEST_BUDGET_MS = 8_000;
export const STORED_CATALOG_CONNECT_BUDGET_MS = 6_000;
export const STORED_CATALOG_POOL_MAX_CONNECTIONS = 1;
export const STORED_CATALOG_POOL_IDLE_TIMEOUT_MS = 10_000;
const MIN_QUERY_BUDGET_MS = 250;
const SEARCH_SIMILARITY_THRESHOLD = 0.3;
// The trigram GIN index (bootstrap abc_catalog_items_search_trgm_idx)
// covers exactly this expression; the search filter and the rank order
// must use it verbatim or the planner cannot use the index.
const SEARCH_HAYSTACK =
  "coalesce(description, '') || ' ' || coalesce(manufacturer, '') || ' ' || coalesce(family_name, '')";

const STORED_CATALOG_HIERARCHY_LEVELS = [
  "productGroup",
  "category",
  "productType",
  "materialComposition",
  "warranty",
  "brandLine",
] as const;

export class AbcStoredCatalogUnavailableError extends Error {
  readonly retryable = true;
  readonly code = "abc_stored_catalog_unavailable";
  constructor(reason: string) {
    super("ABC stored catalog is unavailable: " + reason);
    this.name = "AbcStoredCatalogUnavailableError";
  }
}

export class AbcStoredCatalogDisabledError extends Error {
  readonly code = "abc_stored_catalog_disabled";
  constructor() {
    super("ABC stored catalog reads are not enabled");
    this.name = "AbcStoredCatalogDisabledError";
  }
}

export class AbcStoredCatalogNotFoundError extends Error {
  readonly code = "abc_stored_catalog_item_not_found";
  constructor(itemNumber: string) {
    super("ABC stored catalog item not found: " + itemNumber);
    this.name = "AbcStoredCatalogNotFoundError";
  }
}

export class AbcCustomerEligibilityError extends Error {
  readonly code = "abc_customer_eligibility_required";
  constructor() {
    super("This workspace is not an ABC customer workspace");
    this.name = "AbcCustomerEligibilityError";
  }
}

export interface StoredCatalogEnrichedPrice {
  price: number;
  currency: string;
  purchaseUnit: string | null;
  observedAt: string;
  source: string | null;
  sourceConfidence: string | null;
}

export type StoredCatalogPriceStatus = "priced" | "unpriced" | "pricing-unavailable";

export interface StoredCatalogItem {
  itemNumber: string;
  name: string;
  familyId: string | null;
  familyName: string | null;
  manufacturer: string | null;
  isDimensional: boolean;
  uoms: unknown[];
  dimensions: unknown | null;
  color: unknown | null;
  finish: unknown | null;
  variations: unknown[];
  prop65Warnings: unknown[];
  hierarchyLabels: string[];
  source: "ABC Supply";
  environment: "sandbox";
  store: "stored-catalog";
  persisted: true;
  priceStatus: StoredCatalogPriceStatus;
  pricing: StoredCatalogEnrichedPrice | null;
}

export interface StoredCatalogDetail extends StoredCatalogItem {
  marketingDescription: string | null;
  hierarchyPath: Array<{ level: string; code: string; label: string }>;
}

export interface StoredCatalogPage {
  items: StoredCatalogItem[];
  pagination: { itemsPerPage: number; pageNumber: number; totalPages: number; totalItems: number };
  source: "ABC Supply";
  environment: "sandbox";
  store: "stored-catalog";
  persisted: true;
  /** "tenant-observation": prices are the requesting org's own historical observations, not live quotes. */
  pricing: "tenant-observation";
  pricingStatus: "ok" | "pricing-unavailable";
}

export interface StoredHierarchyPage {
  paths: Array<Array<{ level: string; code: string; label: string }>>;
  pagination: { itemsPerPage: number; pageNumber: number; totalPages: number; totalItems: number };
  source: "ABC Supply";
  environment: "sandbox";
  store: "stored-catalog";
  persisted: true;
}

export interface StoredCatalogQuery {
  pageNumber: number;
  itemsPerPage: number;
  q?: string;
  searchBy?: "itemDescription" | "itemNumber";
  familyId?: string;
}

/**
 * Staging-only switch. The stored-catalog read path requires the explicit
 * flag AND a non-production deployment. Mirrors the VERCEL_ENV guard in
 * app/domain/stagingAuth.ts: Vercel sets NODE_ENV=production on Preview
 * deployments too, so VERCEL_ENV is the discriminator. The reader URL
 * itself is only ever placed in the staging backend environment, so a
 * missing URL fails closed independently of this switch.
 */
export function isStoredCatalogReadEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ABC_CATALOG_STORED_READ_ENABLED !== "true") return false;
  const vercelEnv = env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv === "production") return false;
  const appEnv = env.APP_ENVIRONMENT?.trim().toLowerCase();
  if (appEnv === "production" || appEnv === "prod") return false;
  return true;
}

export type ReaderUrlValidation =
  | { ok: true; url: string }
  | { ok: false; reason: string };

/**
 * Validates a Layerbase catalog connection string WITHOUT echoing it. The
 * connection must be a certificate- and hostname-verified TLS endpoint:
 * postgres scheme, sslmode=verify-full, a Layerbase host, never a
 * Supabase host, and never the application's own DATABASE_URL. A failure
 * here is a configuration error, not a secret.
 *
 * The reader uses the direct endpoint only (design §2): the pooler needs
 * its own validation of roles, transaction semantics and role
 * synchronization before the reader may switch to it. The writer uses the
 * pooler (validateWriterUrl).
 */
function validateCatalogUrl(
  rawUrl: string | undefined,
  appDatabaseUrl: string | undefined,
  allowPooler: boolean,
): ReaderUrlValidation {
  if (!rawUrl || !rawUrl.trim()) return { ok: false, reason: "catalog url is not set" };
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "catalog url is not a valid URL" };
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    return { ok: false, reason: "catalog url must use the postgres scheme" };
  }
  if (!parsed.hostname.toLowerCase().endsWith(".layerbase.dev")) {
    return { ok: false, reason: "catalog url must point at the Layerbase catalog host" };
  }
  if (parsed.hostname.toLowerCase().includes("supabase")) {
    return { ok: false, reason: "catalog url must not point at Supabase" };
  }
  if (!allowPooler && parsed.hostname.toLowerCase().includes("-pooler.")) {
    return { ok: false, reason: "reader url must use the direct endpoint, not the pooler" };
  }
  // A URL with duplicate sslmode values is ambiguous: this validator
  // reads the first value, but pg-connection-string reads the last, so
  // `sslmode=verify-full&sslmode=disable` would pass the check and then
  // connect without TLS. Require exactly one sslmode, verify-full.
  const sslmodes = parsed.searchParams.getAll("sslmode");
  if (sslmodes.length !== 1 || sslmodes[0] !== "verify-full") {
    return { ok: false, reason: "catalog url must include exactly one sslmode=verify-full" };
  }
  // pg-connection-string lets a `host` query value override the URL
  // authority host, so a URL that passes the host checks above could
  // still connect elsewhere. Reject the override before the URL is stored.
  if (parsed.searchParams.has("host")) {
    return { ok: false, reason: "catalog url must not override the host with a host option" };
  }
  if (appDatabaseUrl) {
    try {
      const appUrl = new URL(appDatabaseUrl);
      if (appUrl.hostname.toLowerCase() === parsed.hostname.toLowerCase()) {
        return { ok: false, reason: "catalog url must not be the application database" };
      }
    } catch {
      // An unparseable app URL cannot prove a collision; the host checks
      // above already rule out Supabase hosts.
    }
  }
  return { ok: true, url: rawUrl.trim() };
}

export function validateReaderUrl(
  rawUrl: string | undefined,
  appDatabaseUrl?: string,
): ReaderUrlValidation {
  return validateCatalogUrl(rawUrl, appDatabaseUrl, false);
}

export function validateWriterUrl(
  rawUrl: string | undefined,
  appDatabaseUrl?: string,
): ReaderUrlValidation {
  return validateCatalogUrl(rawUrl, appDatabaseUrl, true);
}

function asStringArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asBoolean(value: unknown): boolean {
  return value === true;
}

/** Escape LIKE wildcards in a user query so ILIKE patterns cannot widen the match. */
export function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

interface StoredItemRow {
  item_number: string;
  description: string | null;
  marketing_description: string | null;
  manufacturer: string | null;
  family_id: string | null;
  family_name: string | null;
  status: string;
  is_dimensional: boolean;
  uoms: unknown;
  dimensions: unknown;
  color: unknown;
  finish: unknown;
  variations: unknown;
  prop65_warnings: unknown;
  hierarchy_path: unknown;
}

function hierarchyLabelsFromPath(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const labels: string[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const label = (entry as Record<string, unknown>).label;
    if (typeof label === "string" && label.trim()) labels.push(label.trim());
  }
  return labels;
}

function hierarchyPathFromLevels(value: unknown): Array<{ level: string; code: string; label: string }> {
  if (!Array.isArray(value)) return [];
  const path: Array<{ level: string; code: string; label: string }> = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    if (typeof row.level !== "string" || typeof row.code !== "string" || typeof row.label !== "string") continue;
    // Stored paths preserve empty level nodes (Phase 0 finding); the
    // mapped path omits them, matching the provider hierarchy reader.
    if (!row.code.trim() || !row.label.trim()) continue;
    path.push({ level: row.level, code: row.code, label: row.label });
  }
  return path;
}

function mapStoredItemRow(row: StoredItemRow): StoredCatalogItem {
  return {
    itemNumber: row.item_number,
    name: row.description ?? "",
    familyId: asNullableString(row.family_id),
    familyName: asNullableString(row.family_name),
    manufacturer: asNullableString(row.manufacturer),
    isDimensional: asBoolean(row.is_dimensional),
    uoms: asStringArray(row.uoms),
    dimensions: row.dimensions ?? null,
    color: row.color ?? null,
    finish: row.finish ?? null,
    variations: asStringArray(row.variations),
    prop65Warnings: asStringArray(row.prop65_warnings),
    hierarchyLabels: hierarchyLabelsFromPath(row.hierarchy_path),
    source: "ABC Supply",
    environment: "sandbox",
    store: "stored-catalog",
    persisted: true,
    priceStatus: "unpriced",
    pricing: null,
  };
}

function mapStoredDetailRow(row: StoredItemRow): StoredCatalogDetail {
  return {
    ...mapStoredItemRow(row),
    marketingDescription: asNullableString(row.marketing_description),
    hierarchyPath: hierarchyPathFromLevels(row.hierarchy_path),
  };
}

interface HierarchyRow {
  level1_code: string | null;
  level1_label: string | null;
  level2_code: string | null;
  level2_label: string | null;
  level3_code: string | null;
  level3_label: string | null;
  level4_code: string | null;
  level4_label: string | null;
  level5_code: string | null;
  level5_label: string | null;
  level6_code: string | null;
  level6_label: string | null;
}

function mapHierarchyRow(row: HierarchyRow): Array<{ level: string; code: string; label: string }> {
  const codes = [row.level1_code, row.level2_code, row.level3_code, row.level4_code, row.level5_code, row.level6_code];
  const labels = [row.level1_label, row.level2_label, row.level3_label, row.level4_label, row.level5_label, row.level6_label];
  const path: Array<{ level: string; code: string; label: string }> = [];
  for (let index = 0; index < STORED_CATALOG_HIERARCHY_LEVELS.length; index += 1) {
    const code = codes[index];
    const label = labels[index];
    if (typeof code !== "string" || !code.trim() || typeof label !== "string" || !label.trim()) continue;
    path.push({ level: STORED_CATALOG_HIERARCHY_LEVELS[index], code, label: label.trim() });
  }
  return path;
}

/** Narrow store interface the enrichment join needs from Supabase. The real adapter is PrismaStoredCatalogPricingStore. */
export interface StoredCatalogPricingStore {
  findAbcSupplierIds(orgId: string): Promise<string[]>;
  findProductsBySku(
    orgId: string,
    supplierIds: string[],
    skus: string[],
  ): Promise<Array<{ id: string; sku: string | null; purchaseUnit: string | null }>>;
  findLatestObservations(
    orgId: string,
    productIds: string[],
  ): Promise<Array<{
    supplierProductId: string;
    priceStatus: string;
    regularPrice: number | null;
    salePrice: number | null;
    rebatePrice: number | null;
    effectivePrice: number | null;
    normalizedUnitPrice: number | null;
    normalizedUnit: string | null;
    purchaseUnit: string | null;
    observedAt: Date;
    sourceUrl: string | null;
    sourceFile: string | null;
    currency: string;
    sourceConfidence: string | null;
  }>>;
}

function decimalToNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  // Prisma Decimal.
  if (typeof value === "object" && "toNumber" in (value as Record<string, unknown>)) {
    const numeric = (value as { toNumber(): number }).toNumber();
    return Number.isFinite(numeric) ? numeric : null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

/**
 * Runs one Supabase store query in a short org-scoped RLS session. Inside
 * the request-scoped database session it reuses that transaction;
 * outside it — the stored-catalog routes run before databaseSession so no
 * Supabase transaction is held across the Layerbase wait — it opens a
 * short session from the validated actor the controller established.
 * Fails closed with no actor and no request transaction: the store never
 * runs Supabase queries outside an org-scoped session.
 */
async function withOrgSession<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  if (!getRequestDatabaseClient() && !getCurrentDatabaseSessionActor()) {
    throw new Error("stored catalog pricing store requires a validated session actor");
  }
  return runInDatabaseTransaction(basePrisma, operation);
}

/** Prisma-backed pricing store. All queries are org-scoped and run in
 * short RLS sessions (see withOrgSession): the request transaction when
 * one is active, otherwise a short session from the validated actor the
 * controller established — never held open across the Layerbase wait. */
export class PrismaStoredCatalogPricingStore implements StoredCatalogPricingStore {
  async findAbcSupplierIds(orgId: string): Promise<string[]> {
    const rows = await withOrgSession((tx) =>
      tx.supplier.findMany({
        where: { orgId, apiIntegrationKey: "ABC_SUPPLY" },
        select: { id: true },
      }),
    );
    return rows.map((row) => row.id);
  }

  async findProductsBySku(orgId: string, supplierIds: string[], skus: string[]) {
    // The supplier IDs were captured at the eligibility check, before
    // the Layerbase wait. Re-check the supplier's CURRENT integration
    // key here: if an org manager changed its only ABC supplier to
    // another integration mid-wait, the captured IDs alone would still
    // attach that supplier's prices to the catalog item.
    const rows = await withOrgSession((tx) =>
      tx.supplierProduct.findMany({
        where: {
          orgId,
          supplierId: { in: supplierIds },
          supplier: { apiIntegrationKey: "ABC_SUPPLY" },
          sku: { in: skus },
        },
        select: { id: true, sku: true, purchaseUnit: true },
      }),
    );
    return rows.map((row) => ({ id: row.id, sku: row.sku, purchaseUnit: row.purchaseUnit }));
  }

  async findLatestObservations(orgId: string, productIds: string[]) {
    if (productIds.length === 0) return [];
    // One latest row per product, selected in the database with
    // DISTINCT ON: Prisma `distinct` is emulated in memory when the
    // generator does not enable nativeDistinct, so the findMany form
    // transferred every matching observation row on each pricing read.
    // The org filter is kept in SQL (defense in depth with the RLS
    // session), and product IDs are bound as parameters. Bound IDs are
    // cast to uuid: Prisma sends string parameters as text and Postgres
    // rejects `uuid = text`, which would fail every priced read closed
    // as pricing-unavailable (PR #1331, CodeRabbit re-review). The
    // final `id DESC` tie-breaker is documented and unique: a regional
    // import can insert two observations for the same product with
    // identical observed_at and created_at in one transaction, so
    // without it DISTINCT ON could pick either row and the price would
    // be undefined for that batch. Timestamp precedence is preserved —
    // the id tie-breaker applies only when both timestamps tie.
    const rows = await withOrgSession((tx) =>
      tx.$queryRaw<
        Array<{
          supplierProductId: string;
          priceStatus: string;
          regularPrice: number | null;
          salePrice: number | null;
          rebatePrice: number | null;
          effectivePrice: number | null;
          normalizedUnitPrice: number | null;
          normalizedUnit: string | null;
          purchaseUnit: string | null;
          observedAt: Date;
          sourceUrl: string | null;
          sourceFile: string | null;
          currency: string;
          sourceConfidence: string | null;
        }>
      >(Prisma.sql`
        SELECT DISTINCT ON (supplier_product_id)
          supplier_product_id AS "supplierProductId",
          price_status AS "priceStatus",
          regular_price AS "regularPrice",
          sale_price AS "salePrice",
          rebate_price AS "rebatePrice",
          effective_price AS "effectivePrice",
          normalized_unit_price AS "normalizedUnitPrice",
          normalized_unit AS "normalizedUnit",
          purchase_unit AS "purchaseUnit",
          observed_at AS "observedAt",
          source_url AS "sourceUrl",
          source_file AS "sourceFile",
          currency AS "currency",
          source_confidence AS "sourceConfidence"
        FROM supplier_price_observations
        WHERE org_id = ${orgId}::uuid
          AND supplier_product_id IN (${Prisma.join(productIds.map((productId) => Prisma.sql`${productId}::uuid`))})
        ORDER BY supplier_product_id, observed_at DESC, created_at DESC, id DESC
      `),
    );
    return rows.map((row) => ({
      supplierProductId: row.supplierProductId,
      priceStatus: row.priceStatus,
      regularPrice: decimalToNumber(row.regularPrice),
      salePrice: decimalToNumber(row.salePrice),
      rebatePrice: decimalToNumber(row.rebatePrice),
      effectivePrice: decimalToNumber(row.effectivePrice),
      normalizedUnitPrice: decimalToNumber(row.normalizedUnitPrice),
      normalizedUnit: row.normalizedUnit,
      purchaseUnit: row.purchaseUnit,
      observedAt: row.observedAt,
      sourceUrl: row.sourceUrl,
      sourceFile: row.sourceFile,
      currency: row.currency,
      sourceConfidence: row.sourceConfidence,
    }));
  }
}

export interface AbcStoredCatalogServiceDeps {
  env?: NodeJS.ProcessEnv;
  /** Injected pool for tests; otherwise created lazily from the reader URL. */
  pool?: Pool | null;
  pricingStore?: StoredCatalogPricingStore;
  now?: () => number;
}

/**
 * Transient connection failures: the store could not be reached, or the
 * connection died mid-request. These are retryable outages, not
 * application errors — the eligibility gate and the Layerbase path both
 * map them to a retryable 503. Anything else (auth, validation, a
 * missing session actor) keeps its own error so a server bug is never
 * masked as an outage.
 */
function isTransientConnectionError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "57014") return true;
  if (typeof code === "string" && /^(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ECONNRESET)$/.test(code)) {
    return true;
  }
  const message = error instanceof Error ? error.message : "";
  if (/timeout acquiring a client/i.test(message)) return true;
  if (/connection terminated|connection ended/i.test(message)) return true;
  // Prisma cannot-reach-server / timeout failures (P1001/P1002).
  if (typeof code === "string" && /^P100[12]$/.test(code)) return true;
  if (/can't reach database server/i.test(message)) return true;
  return false;
}

type PoolLike = Pick<Pool, "connect" | "on" | "end">;

const ITEM_COLUMNS =
  "item_number, description, marketing_description, manufacturer, family_id, family_name, status, " +
  "is_dimensional, uoms, dimensions, color, finish, variations, prop65_warnings, hierarchy_path";

export class AbcStoredCatalogService {
  private readonly env: NodeJS.ProcessEnv;
  private readonly pricingStore: StoredCatalogPricingStore;
  private readonly now: () => number;
  private pool: PoolLike | null;
  private poolFailed: Error | null = null;

  constructor(deps: AbcStoredCatalogServiceDeps = {}) {
    this.env = deps.env ?? process.env;
    this.pricingStore = deps.pricingStore ?? new PrismaStoredCatalogPricingStore();
    this.now = deps.now ?? Date.now;
    this.pool = deps.pool ?? null;
  }

  isEnabled(): boolean {
    return isStoredCatalogReadEnabled(this.env);
  }

  private getReaderUrl(): ReaderUrlValidation {
    return validateReaderUrl(this.env.ABC_CATALOG_READ_DATABASE_URL, this.env.DATABASE_URL);
  }

  private getPool(): PoolLike {
    if (this.pool) return this.pool;
    if (this.poolFailed) throw this.poolFailed;
    const validation = this.getReaderUrl();
    if (!validation.ok) {
      this.poolFailed = new AbcStoredCatalogUnavailableError(validation.reason);
      throw this.poolFailed;
    }
    const pool = new Pool({
      connectionString: validation.url,
      max: STORED_CATALOG_POOL_MAX_CONNECTIONS,
      connectionTimeoutMillis: STORED_CATALOG_CONNECT_BUDGET_MS,
      idleTimeoutMillis: STORED_CATALOG_POOL_IDLE_TIMEOUT_MS,
      // Hard backstop per statement; the per-request SET LOCAL
      // statement_timeout below is the precise budget.
      query_timeout: STORED_CATALOG_REQUEST_BUDGET_MS,
      allowExitOnIdle: true,
      keepAlive: false,
      ssl: { rejectUnauthorized: true },
    });
    // An idle client error must not crash the process; the failure
    // surfaces as unavailable on the next use.
    pool.on("error", () => undefined);
    this.pool = pool;
    return pool;
  }

  /**
   * Mutual-ABC-customer eligibility gate. The requesting org must own at
   * least one Supplier with apiIntegrationKey ABC_SUPPLY — i.e. the org
   * does business with ABC. Runs before any Layerbase query; ineligible
   * requests are denied at the API boundary, never served unpriced.
   */
  private async assertAbcCustomerEligible(orgId: string): Promise<string[]> {
    let supplierIds: string[];
    try {
      supplierIds = await this.pricingStore.findAbcSupplierIds(orgId);
    } catch (error) {
      // A transient eligibility-store outage is a retryable 503, like a
      // Layerbase outage later in the request — not a generic 500. A
      // successful lookup that returns no ABC suppliers still denies
      // with 403 below, and a non-connection store failure rethrows so
      // a server bug is never masked as an outage.
      if (isTransientConnectionError(error)) {
        throw new AbcStoredCatalogUnavailableError("eligibility store connection failed");
      }
      throw error;
    }
    if (supplierIds.length === 0) throw new AbcCustomerEligibilityError();
    return supplierIds;
  }

  private toUnavailable(error: unknown): AbcStoredCatalogUnavailableError {
    if (error instanceof AbcStoredCatalogUnavailableError) return error;
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "57014") return new AbcStoredCatalogUnavailableError("query timed out");
    if (!isTransientConnectionError(error)) {
      return new AbcStoredCatalogUnavailableError("request failed");
    }
    const message = error instanceof Error ? error.message : "";
    if (/timeout acquiring a client/i.test(message)) {
      return new AbcStoredCatalogUnavailableError("connection timed out");
    }
    return new AbcStoredCatalogUnavailableError("connection failed");
  }

  /**
   * Runs one bounded catalog read inside a single short transaction under
   * one absolute deadline. COUNT + page SELECT share a REPEATABLE READ,
   * READ ONLY snapshot, and the remaining budget is recomputed before
   * every statement — the two statements never each receive a fresh
   * timeout. BEGIN and COMMIT are raced against the remaining budget
   * too: the pool's per-statement query_timeout alone would let a
   * stalled BEGIN hold the sole catalog connection past the deadline.
   * The client is released before any Supabase query runs: no
   * transaction is ever held open across the two databases. If the
   * rollback cannot be confirmed, the connection is discarded instead
   * of returning a possibly mid-transaction client to the pool.
   */
  private async withCatalogConnection<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const deadline = this.now() + STORED_CATALOG_REQUEST_BUDGET_MS;
    let client: PoolClient;
    try {
      client = await this.getPool().connect();
    } catch (error) {
      throw this.toUnavailable(error);
    }
    let released = false;
    const release = (error?: Error): void => {
      if (released) return;
      released = true;
      if (error) client.release(error);
      else client.release();
    };
    try {
      const remaining = deadline - this.now();
      if (!Number.isSafeInteger(remaining) || remaining < MIN_QUERY_BUDGET_MS) {
        throw new AbcStoredCatalogUnavailableError("budget exhausted before query");
      }
      try {
        // Transaction-control statements run outside the per-statement
        // budget: the pool's 8 s query_timeout is only a backstop, so
        // after a slow connect a stalled BEGIN could hold the sole
        // catalog connection ~14 s. Race each against the remaining
        // request budget; on expiry the client is discarded by the
        // catch below (an unconfirmed transaction is never plain-
        // released back to the pool).
        const runWithinRemainingBudget = async (text: string, remainingMs: number): Promise<void> => {
          if (!Number.isSafeInteger(remainingMs) || remainingMs < MIN_QUERY_BUDGET_MS) {
            throw new AbcStoredCatalogUnavailableError("catalog request budget exhausted");
          }
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              client.query(text),
              new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                  () => reject(new AbcStoredCatalogUnavailableError("catalog request budget exhausted")),
                  remainingMs,
                );
                timer.unref?.();
              }),
            ]);
          } finally {
            if (timer !== undefined) clearTimeout(timer);
          }
        };
        // One snapshot for the whole read: COUNT + page SELECT see the
        // same catalog state even if a commit lands between them.
        // `remaining` was computed immediately above with no await in
        // between, so it is the budget left at BEGIN.
        await runWithinRemainingBudget("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", remaining);
        const budgetedQuery = async <R>(text: string, values?: unknown[]): Promise<{ rows: R[] }> => {
          const remainingMs = deadline - this.now();
          if (!Number.isSafeInteger(remainingMs) || remainingMs < MIN_QUERY_BUDGET_MS) {
            throw new AbcStoredCatalogUnavailableError("catalog request budget exhausted");
          }
          await client.query(`SET LOCAL statement_timeout = '${remainingMs}ms'`);
          return client.query(text, values) as unknown as Promise<{ rows: R[] }>;
        };
        const scopedClient = { query: budgetedQuery } as unknown as PoolClient;
        const result = await run(scopedClient);
        await runWithinRemainingBudget("COMMIT", deadline - this.now());
        // COMMIT is bounded by the race above, so this check is only a
        // belt-and-braces guard: the transaction is read-only, so
        // failing here discards only the result already read — and
        // keeps every successful return inside the budget.
        if (this.now() >= deadline) {
          throw new AbcStoredCatalogUnavailableError("catalog request budget exhausted");
        }
        return result;
      } catch (error) {
        let rollbackConfirmed = false;
        // ROLLBACK inherits the last SET LOCAL timeout, which was sized
        // for the statement before it — not for the time left now. Race
        // it against the remaining budget so a stalled rollback cannot
        // push the retryable response past the 8 s deadline; a
        // transaction that already ended (COMMIT path) resolves at once.
        // Skipped entirely once the budget is gone — the client is
        // discarded below instead of returning possibly mid-transaction.
        const rollbackBudgetMs = deadline - this.now();
        if (rollbackBudgetMs > 0) {
          let rollbackTimer: ReturnType<typeof setTimeout> | undefined;
          try {
            const rollbackTimeout = new Promise<never>((_resolve, reject) => {
              rollbackTimer = setTimeout(() => reject(new Error("rollback budget exhausted")), rollbackBudgetMs);
              rollbackTimer.unref?.();
            });
            await Promise.race([client.query("ROLLBACK"), rollbackTimeout]);
            rollbackConfirmed = true;
          } catch {
            // Rollback could not be confirmed; discarded below if expired.
          } finally {
            if (rollbackTimer !== undefined) clearTimeout(rollbackTimer);
          }
        }
        // Discard the client whenever rollback cannot be confirmed —
        // even when time remains. The deadline-expiry safeguard does
        // not cover this branch: a ROLLBACK that rejects (or is skipped
        // once the budget is gone) with budget left would otherwise
        // plain-release a possibly mid-transaction client back to the
        // pool. Plain release is only for a confirmed rollback.
        if (!rollbackConfirmed) {
          release(new AbcStoredCatalogUnavailableError("rollback unconfirmed; discarding client"));
        }
        throw this.toUnavailable(error);
      }
    } finally {
      release();
    }
  }

  private buildSearchWhere(query: StoredCatalogQuery): { text: string; values: unknown[] } {
    const values: unknown[] = [];
    const conditions: string[] = ["is_displayable", "lower(status) = 'active'"];
    if (query.q) {
      if (query.searchBy === "itemNumber") {
        values.push("%" + escapeLikePattern(query.q) + "%");
        conditions.push(`item_number ILIKE $${values.length}`);
      } else {
        values.push(query.q);
        const placeholder = `$${values.length}`;
        // The `%` operator is the arm the trigram GIN index serves
        // (bootstrap abc_catalog_items_search_trgm_idx covers this exact
        // expression); a bare similarity() comparison cannot use it and
        // forces a sequential scan. The similarity() filter stays so the
        // strict cutoff is preserved: `%` at the session threshold is
        // `>=`, the filter keeps `>`.
        // The haystack MUST be parenthesized before `%`: `%` binds
        // tighter than `||`, so without parens the operator applies
        // only to the last coalesce() and its boolean result is
        // concatenated onto the preceding text — the whole condition
        // then fails with a SQL type error and every default text
        // search returns catalog-unavailable. Parentheses do not
        // change the indexed expression, so the GIN index still serves
        // this arm.
        conditions.push(
          `((${SEARCH_HAYSTACK}) % ${placeholder} AND similarity(${SEARCH_HAYSTACK}, ${placeholder}) > ${SEARCH_SIMILARITY_THRESHOLD} OR item_number = ${placeholder})`,
        );
      }
    }
    if (query.familyId) {
      values.push(query.familyId);
      conditions.push(`family_id = $${values.length}`);
    }
    return { text: conditions.join(" AND "), values };
  }

  private searchOrderBy(query: StoredCatalogQuery): string {
    if (query.q && query.searchBy !== "itemNumber") {
      // Exact item-number matches rank first, then trigram rank, then a
      // stable item-number tiebreak so paging is deterministic.
      return `ORDER BY (item_number = $1) DESC, similarity(${SEARCH_HAYSTACK}, $1) DESC, item_number ASC`;
    }
    return "ORDER BY item_number ASC";
  }

  async search(orgId: string, query: StoredCatalogQuery): Promise<StoredCatalogPage> {
    // Stored rows are sandbox data; never serve them under a production
    // flag set before ABC approval (#719).
    resolveAbcEnvironment(this.env);
    if (!this.isEnabled()) throw new AbcStoredCatalogDisabledError();
    const supplierIds = await this.assertAbcCustomerEligible(orgId);
    const where = this.buildSearchWhere(query);
    const limit = query.itemsPerPage;
    const offset = (query.pageNumber - 1) * limit;
    const page = await this.withCatalogConnection(async (client) => {
      // The `%` operator reads pg_trgm.similarity_threshold from the
      // session; pin it to the documented cutoff inside this
      // transaction so the description arm is index-eligible.
      await client.query(`SET LOCAL pg_trgm.similarity_threshold = '${SEARCH_SIMILARITY_THRESHOLD}'`);
      const totalResult = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM public.abc_catalog_items WHERE ${where.text}`,
        where.values,
      );
      const totalItems = Number(totalResult.rows[0]?.count ?? 0);
      const values = [...where.values, limit, offset];
      const rowsResult = await client.query<StoredItemRow>(
        `SELECT ${ITEM_COLUMNS} FROM public.abc_catalog_items WHERE ${where.text} ${this.searchOrderBy(query)} LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      );
      return { totalItems, rows: rowsResult.rows };
    });
    const items = page.rows.map(mapStoredItemRow);
    const enriched = await this.enrichItems(orgId, supplierIds, items);
    return {
      items: enriched.items,
      pagination: {
        itemsPerPage: limit,
        pageNumber: query.pageNumber,
        totalPages: page.totalItems === 0 ? 0 : Math.ceil(page.totalItems / limit),
        totalItems: page.totalItems,
      },
      source: "ABC Supply",
      environment: "sandbox",
      store: "stored-catalog",
      persisted: true,
      pricing: "tenant-observation",
      pricingStatus: enriched.pricingStatus,
    };
  }

  async getItem(orgId: string, itemNumber: string): Promise<StoredCatalogDetail> {
    // Stored rows are sandbox data; never serve them under a production
    // flag set before ABC approval (#719).
    resolveAbcEnvironment(this.env);
    if (!this.isEnabled()) throw new AbcStoredCatalogDisabledError();
    const supplierIds = await this.assertAbcCustomerEligible(orgId);
    const row = await this.withCatalogConnection(async (client) => {
      const result = await client.query<StoredItemRow>(
        `SELECT ${ITEM_COLUMNS} FROM public.abc_catalog_items WHERE item_number = $1 AND is_displayable AND lower(status) = 'active'`,
        [itemNumber],
      );
      return result.rows[0] ?? null;
    });
    if (!row) throw new AbcStoredCatalogNotFoundError(itemNumber);
    const detail = mapStoredDetailRow(row);
    const enriched = await this.enrichItems(orgId, supplierIds, [detail]);
    return enriched.items[0] as StoredCatalogDetail;
  }

  async listHierarchy(orgId: string, pageNumber: number, itemsPerPage: number): Promise<StoredHierarchyPage> {
    // Stored rows are sandbox data; never serve them under a production
    // flag set before ABC approval (#719).
    resolveAbcEnvironment(this.env);
    if (!this.isEnabled()) throw new AbcStoredCatalogDisabledError();
    await this.assertAbcCustomerEligible(orgId);
    const offset = (pageNumber - 1) * itemsPerPage;
    const page = await this.withCatalogConnection(async (client) => {
      const totalResult = await client.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM public.abc_catalog_hierarchy",
      );
      const totalItems = Number(totalResult.rows[0]?.count ?? 0);
      const rowsResult = await client.query<HierarchyRow>(
        "SELECT level1_code, level1_label, level2_code, level2_label, level3_code, level3_label, " +
          "level4_code, level4_label, level5_code, level5_label, level6_code, level6_label " +
          "FROM public.abc_catalog_hierarchy ORDER BY path_key ASC LIMIT $1 OFFSET $2",
        [itemsPerPage, offset],
      );
      return { totalItems, rows: rowsResult.rows };
    });
    return {
      paths: page.rows.map(mapHierarchyRow),
      pagination: {
        itemsPerPage,
        pageNumber,
        totalPages: page.totalItems === 0 ? 0 : Math.ceil(page.totalItems / itemsPerPage),
        totalItems: page.totalItems,
      },
      source: "ABC Supply",
      environment: "sandbox",
      store: "stored-catalog",
      persisted: true,
    };
  }

  /**
   * Application-level join (design §2). The Layerbase page is already
   * read; now resolve the requesting org's verified ABC mappings in one
   * batched Supabase query each for products and observations, and join
   * back in memory on the exact, opaque `item_number` string.
   *
   * A `sku` counts as verified only when exactly one SupplierProduct
   * under the org's ABC suppliers carries it. Zero matches is unmapped,
   * more than one is ambiguous — both leave the item unpriced. Leading
   * zeros are preserved: skus are compared as exact text, never
   * numerically normalized, and never matched by name or internal key.
   *
   * Only the latest observation per product (observedAt desc) can price
   * an item, and only when it is priced with a value. Source, date and
   * unit are preserved on eligible observations. Observations from any
   * other org can never reach this join: the store queries are org-scoped
   * and the request RLS session enforces the same boundary.
   *
   * On any enrichment failure the caller still gets the reference items,
   * labelled pricing-unavailable (design §4) — never a throw that would
   * hide the catalog read.
   */
  async enrichItems(
    orgId: string,
    supplierIds: string[],
    items: StoredCatalogItem[],
  ): Promise<{ items: StoredCatalogItem[]; pricingStatus: "ok" | "pricing-unavailable" }> {
    if (items.length === 0) return { items, pricingStatus: "ok" };
    try {
      const itemNumbers = items.map((item) => item.itemNumber);
      const products = await this.pricingStore.findProductsBySku(orgId, supplierIds, itemNumbers);
      const bySku = new Map<string, { id: string; purchaseUnit: string | null }>();
      const ambiguous = new Set<string>();
      for (const product of products) {
        if (product.sku === null) continue;
        if (bySku.has(product.sku)) {
          ambiguous.add(product.sku);
          bySku.delete(product.sku);
          continue;
        }
        if (!ambiguous.has(product.sku)) bySku.set(product.sku, { id: product.id, purchaseUnit: product.purchaseUnit });
      }
      const productIds = [...bySku.values()].map((product) => product.id);
      const observations = productIds.length > 0
        ? await this.pricingStore.findLatestObservations(orgId, productIds)
        : [];
      const latestByProduct = new Map<string, (typeof observations)[number]>();
      for (const observation of observations) {
        if (!latestByProduct.has(observation.supplierProductId)) {
          latestByProduct.set(observation.supplierProductId, observation);
        }
      }
      const enriched = items.map((item) => {
        const product = bySku.get(item.itemNumber);
        if (!product) return item;
        const observation = latestByProduct.get(product.id);
        if (!observation || observation.priceStatus !== "priced") return item;
        // Same precedence as the Costbook resolver
        // (app/modules/costbook/pricing.ts): an observed sale price
        // beats the regular price when no effective price exists.
        const price = observation.effectivePrice ?? observation.salePrice ?? observation.regularPrice ?? observation.normalizedUnitPrice;
        if (price === null) return item;
        // A normalized-unit fallback names the unit it describes: when no
        // explicit effective/regular/sale price exists, label the price
        // with its normalized unit. A normalized price without a
        // normalized unit carries no unit label — never borrow the
        // purchase unit, which would claim the amount is per purchase
        // unit (the costbook pricing path likewise requires the
        // normalized pair before it uses a normalized price).
        const usesNormalizedFallback =
          observation.effectivePrice === null && observation.regularPrice === null && observation.salePrice === null;
        const purchaseUnit = usesNormalizedFallback
          ? observation.normalizedUnit ?? null
          : observation.purchaseUnit ?? product.purchaseUnit;
        return {
          ...item,
          priceStatus: "priced" as const,
          pricing: {
            price,
            currency: observation.currency || "USD",
            purchaseUnit,
            observedAt: observation.observedAt.toISOString(),
            source: observation.sourceFile ?? observation.sourceUrl,
            sourceConfidence: observation.sourceConfidence,
          },
        };
      });
      return { items: enriched, pricingStatus: "ok" };
    } catch (error) {
      // Audit finding 11: log the cause server-side; return shape unchanged
      // and no price is ever invented — gaps stay gaps.
      logError("abc_stored_catalog.pricing_enrichment_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
        errorMessage: error instanceof Error ? error.message : String(error),
        itemCount: items.length,
      });
      return {
        items: items.map((item) => ({ ...item, priceStatus: "pricing-unavailable" as const, pricing: null })),
        pricingStatus: "pricing-unavailable",
      };
    }
  }

  /** Test/operator hook: close the lazy pool. Safe to call when no pool exists. */
  async close(): Promise<void> {
    if (this.pool && "end" in this.pool) {
      const pool = this.pool;
      this.pool = null;
      await (pool as Pool).end().catch(() => undefined);
    }
  }
}

let singleton: AbcStoredCatalogService | null = null;

/** Module-scoped singleton for controllers. The pool inside stays lazy until the first read. */
export function getStoredCatalogService(): AbcStoredCatalogService {
  if (!singleton) singleton = new AbcStoredCatalogService();
  return singleton;
}
