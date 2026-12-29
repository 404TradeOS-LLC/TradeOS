import { z } from "zod";
import { loadAbcSupplyAuthConfig, SANDBOX_TOKEN_URL } from "./abcSupply";
import { ABC_SANDBOX_API_BASE, resolveAbcEnvironment } from "./abcEnvironment";

/**
 * Provider-backed ABC catalog reads for Third-Party Aggregator apps.
 *
 * Important: ABC API Terms (April 9, 2026) prohibit building databases or
 * permanent copies of API content without express permission. This module
 * does NOT persist, cache, or prefetch catalog content. It never requests
 * customer-specific pricing, uses customer refresh tokens, or writes Materials.
 * It is sandbox-only until ABC grants production TPA access.
 *
 * Contract: https://apidocs.abcsupply.com/get-all-items/
 *           https://apidocs.abcsupply.com/search-items/
 */
// Sandbox hosts from abcEnvironment.ts, beside the production gate (#719).
const ITEMS_URL = `${ABC_SANDBOX_API_BASE}/api/product/v1/items`;
const AVAILABILITY_ITEMS_URL = `${ABC_SANDBOX_API_BASE}/api/product/v1/availability/items`;
const SEARCH_URL = `${ABC_SANDBOX_API_BASE}/api/product/v1/search/items`;
const HIERARCHY_URL = `${ABC_SANDBOX_API_BASE}/api/product/v1/hierarchy`;
const REQUEST_TIMEOUT_MS = 12_000;
const TOKEN_EXPIRY_MARGIN_MS = 60_000;
const MAX_ATTEMPTS = 3;
const MIN_REQUEST_SPACING_MS = 125; // per-instance conservative throttle, not a global quota
/**
 * The exact denial message `callWithRetry` produces for an HTTP 401.
 * A 401 mid-run almost always means the cached server token expired while
 * a long page fetch was in flight (observed 2026-11-30, run 46520022960:
 * 401 on seed page 134/182, ~31 min in). Only this status refreshes the
 * token — other 4xx denials fail immediately.
 */
const UNAUTHORIZED_MESSAGE = "ABC catalog provider denied request: HTTP 401";

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
}).passthrough();

const catalogItemSchema = z.object({
  itemNumber: z.string().trim().min(1),
  itemDescription: z.string().nullable().optional(),
  familyId: z.string().nullable().optional(),
  familyName: z.string().nullable().optional(),
  supplierName: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  isDimensional: z.boolean().nullable().optional(),
  uoms: z.unknown().optional(),
  dimensions: z.unknown().optional(),
  color: z.unknown().optional(),
  finish: z.unknown().optional(),
  prop65Warnings: z.unknown().optional(),
  variations: z.unknown().optional(),
}).passthrough();

const detailSchema = catalogItemSchema.extend({
  status: z.string().trim().min(1),
  marketingDescription: z.string().nullable().optional(),
  hierarchy: z.unknown().optional(),
  familyItems: z.array(z.object({
    itemNumber: z.string().trim().min(1),
    itemDescription: z.string().nullable().optional(),
    color: z.string().nullable().optional(),
  }).passthrough()).nullable().optional(),
}).passthrough();

const pageSchema = z.object({
  pagination: z.object({
    itemsPerPage: z.number().int().min(1).max(1000),
    pageNumber: z.number().int().positive(),
    totalPages: z.number().int().nonnegative(),
    totalItems: z.number().int().nonnegative(),
  }),
  items: z.array(catalogItemSchema).max(1000),
}).passthrough();

export type AbcCatalogItem = {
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
  source: "ABC Supply";
  priceStatus: "unpriced";
};

export type AbcItemAvailability = {
  itemNumber: string;
  branches: Array<{
    branchNumber: string;
    isDimensional: boolean;
    variations: Array<{ size: string; length: string | null }>;
  }>;
  providerBranchCount: number;
  selectedBranch: string | null;
  selectedBranchListed: boolean | null;
  truncated: boolean;
  source: "ABC Supply";
  environment: "sandbox";
  availabilityMeaning: "listed_for_ordering_not_stock_quantity";
  pricing: "not-requested";
  persisted: false;
};

const abcAvailabilitySchema = z.object({
  branches: z.array(z.object({
    number: z.union([z.string().trim().min(1), z.number().int().nonnegative()]),
    isDimensional: z.boolean().optional(),
    variations: z.array(z.unknown()).optional().nullable(),
  }).passthrough()).max(2000),
}).passthrough();

export interface AbcCatalogDetail extends AbcCatalogItem {
  marketingDescription: string | null;
  hierarchyLabels: string[];
  familyItems: Array<{ itemNumber: string; name: string; color: string | null }>;
  environment: "sandbox";
  persisted: false;
  pricing: "not-requested";
  branchAvailability: "not-verified";
}

export interface AbcHierarchyPage {
  paths: Array<Array<{ level: string; code: string; label: string }>>;
  pagination: { itemsPerPage: number; pageNumber: number; totalPages: number; totalItems: number };
  source: "ABC Supply";
  environment: "sandbox";
  pricing: "not-requested";
  persisted: false;
}

/**
 * One hierarchy page exactly as parsed (passthrough hierarchies intact).
 * Probe/diagnostics only: the caller must not persist, display, or price from
 * it. Unlike `listHierarchy()`, this performs no `hierarchyPath` mapping, so
 * a level missing `code`/`label` is returned intact for the probe census
 * instead of aborting the read. `listHierarchy()` remains the only strict
 * mapped read path for product surfaces.
 */
export interface AbcHierarchyRawPage {
  hierarchies: unknown[];
  pagination: { itemsPerPage: number; pageNumber: number; totalPages: number; totalItems: number };
  source: "ABC Supply";
  environment: "sandbox";
  pricing: "not-requested";
  persisted: false;
}

const abcHierarchySchema = z.object({
  pagination: z.object({
    itemsPerPage: z.number().int().min(1).max(1000),
    pageNumber: z.number().int().positive(),
    totalPages: z.number().int().nonnegative(),
    totalItems: z.number().int().nonnegative(),
  }),
  hierarchies: z.array(z.unknown()).max(50),
}).passthrough();

// Follows the actual Get Product Hierarchy response shape, not inferred category mapping.
const HIERARCHY_KEYS = ["productGroup", "category", "productType", "materialComposition", "warranty", "brandLine"] as const;

function hierarchyPath(value: unknown): Array<{ level: string; code: string; label: string }> {
  const path: Array<{ level: string; code: string; label: string }> = [];
  let current: unknown = value;
  for (const level of HIERARCHY_KEYS) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) break;
    const node = (current as Record<string, unknown>)[level];
    if (typeof node !== "object" || node === null || Array.isArray(node)) break;
    const fields = node as Record<string, unknown>;
    if (typeof fields.code !== "string" || !fields.code.trim() ||
        typeof fields.label !== "string" || !fields.label.trim()) {
      throw new Error("ABC hierarchy missing provider code or label");
    }
    path.push({ level, code: fields.code, label: fields.label });
    current = node;
  }
  if (!path.length) throw new Error("ABC hierarchy missing productGroup");
  return path;
}

export type AbcCatalogRawItem = z.infer<typeof catalogItemSchema>;

/**
 * One provider page exactly as parsed (passthrough fields intact: hierarchy,
 * marketingDescription, weights, specifications, images, branches, familyItems).
 * Probe/diagnostics only: the caller must not persist, display, or price from
 * it. `list()` remains the only mapped read path for product surfaces.
 */
export interface AbcCatalogRawPage {
  items: AbcCatalogRawItem[];
  pagination: { itemsPerPage: number; pageNumber: number; totalPages: number; totalItems: number };
  source: "ABC Supply";
  environment: "sandbox";
  pricing: "not-requested";
  persisted: false;
}

export interface AbcCatalogPage {
  items: AbcCatalogItem[];
  pagination: { itemsPerPage: number; pageNumber: number; totalPages: number; totalItems: number };
  source: "ABC Supply";
  environment: "sandbox";
  pricing: "not-requested";
  persisted: false;
}

export interface AbcCatalogQuery {
  pageNumber: number;
  itemsPerPage: number;
  q?: string;
  searchBy?: "itemDescription" | "itemNumber";
  familyId?: string;
  /**
   * Request family items on the list read. Defaults to false (the provider
   * returns familyItems as null otherwise). `list()` never sets it; the
   * Phase 0 probe sets it so its census measures the field, not the default.
   */
  familyItems?: boolean;
  /**
   * Delta read (issue #735 acceptance item 5): only items modified at or
   * after this instant, including `Inactive` tombstones. Sent as the
   * provider's `sinceLastModifiedDateTime` query parameter on the plain
   * GET list read; the provider requires it to be within the last 7 days.
   * ISO-8601 UTC (e.g. `2026-12-24T00:00:00.000Z`) — the exact accepted
   * format is not yet sandbox-probed, so the delta importer stays
   * unscheduled until a bounded live probe confirms it. Never combined
   * with a search read: the search endpoint has no documented delta
   * filter, so that combination is refused instead of silently dropped.
   */
  sinceLastModifiedDateTime?: string;
}

export function isCatalogEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ABC_SUPPLY_CATALOG_BROWSE_ENABLED === "true";
}

function arrayOrEmpty(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function hierarchyLabels(hierarchy: unknown): string[] {
  if (!hierarchy || typeof hierarchy !== "object" || Array.isArray(hierarchy)) return [];
  let node: unknown = (hierarchy as Record<string, unknown>).productGroup;
  const levels = ["category", "productType", "materialComposition", "warranty", "brandLine"];
  const names: string[] = [];
  for (const key of [...levels, null]) {
    if (!node || typeof node !== "object" || Array.isArray(node)) break;
    const row = node as Record<string, unknown>;
    if (typeof row.label === "string" && row.label.trim()) names.push(row.label.trim());
    if (key !== null) node = row[key];
  }
  return names;
}

function dimensionVariations(value: unknown): unknown[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return arrayOrEmpty((value as Record<string, unknown>).variations);
}

function mapItem(item: z.infer<typeof catalogItemSchema>): AbcCatalogItem {
  return {
    itemNumber: item.itemNumber,
    name: item.itemDescription ?? "",
    familyId: item.familyId ?? null,
    familyName: item.familyName ?? null,
    manufacturer: item.supplierName ?? null,
    isDimensional: item.isDimensional === true,
    uoms: arrayOrEmpty(item.uoms),
    dimensions: item.dimensions ?? null,
    color: item.color ?? null,
    finish: item.finish ?? null,
    variations: arrayOrEmpty(item.variations).length > 0
      ? arrayOrEmpty(item.variations) : dimensionVariations(item.dimensions),
    prop65Warnings: arrayOrEmpty(item.prop65Warnings),
    source: "ABC Supply",
    priceStatus: "unpriced",
  };
}

export interface AbcCatalogClientOptions {
  /**
   * Per-request timeout override (default 12_000 ms). Batch diagnostics
   * (Phase 0 probe) use a longer budget because 1000-item pages exceed the
   * interactive timeout; interactive reads keep the default.
   */
  requestTimeoutMs?: number;
  /** Retry attempts override (default 3). */
  maxAttempts?: number;
}

export class AbcCatalogClient {
  private token: { value: string; expiresAt: number } | null = null;
  private nextRequestAt = 0;
  private readonly requestTimeoutMs: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly config: { clientId: string; clientSecret: string },
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    options: AbcCatalogClientOptions = {},
  ) {
    const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;
    if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1 ||
        !Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) {
      throw new Error("Invalid ABC catalog client options");
    }
    this.requestTimeoutMs = requestTimeoutMs;
    this.maxAttempts = maxAttempts;
  }

  private async serverToken(): Promise<string> {
    if (this.token && this.token.expiresAt - TOKEN_EXPIRY_MARGIN_MS > this.now()) return this.token.value;
    const response = await this.callWithRetry(SANDBOX_TOKEN_URL, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: "Basic " + Buffer.from(this.config.clientId + ":" + this.config.clientSecret, "utf8").toString("base64"),
      },
      body: new URLSearchParams({ grant_type: "client_credentials", scope: "product.read" }),
    });
    const parsed = tokenSchema.parse(await response.json());
    this.token = { value: parsed.access_token, expiresAt: this.now() + parsed.expires_in * 1000 };
    return parsed.access_token;
  }

  /**
   * Bearer-token provider request with a single token refresh on HTTP 401.
   *
   * The import runs for hours on one client instance and one cached token;
   * a token minted at run start can expire while a slow page fetch is in
   * flight (observed 2026-11-30, run 46520022960: 401 on seed page 134/182,
   * ~31 min in). On a 401, drop the cached token, re-mint once, and retry
   * the request once. A second 401 (or any other denial) fails immediately
   * so a revoked credential can never spin, and a 401 from the token
   * endpoint itself never reaches this path — `serverToken()` throws it
   * before any page request is attempted.
   */
  private async callWithAuth(url: string, init: RequestInit): Promise<Response> {
    const withToken = (token: string): RequestInit => ({
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        authorization: "Bearer " + token,
      },
    });
    const token = await this.serverToken();
    try {
      return await this.callWithRetry(url, withToken(token));
    } catch (error) {
      if (!(error instanceof Error) || error.message !== UNAUTHORIZED_MESSAGE) throw error;
      this.token = null;
      return await this.callWithRetry(url, withToken(await this.serverToken()));
    }
  }

  private async callWithRetry(url: string, init: RequestInit): Promise<Response> {
    // Every catalog read and the server-token mint funnel through here, so
    // this gate covers cached tokens and long imports alike (#719).
    resolveAbcEnvironment();
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      const until = this.nextRequestAt - this.now();
      if (until > 0) await this.sleep(until);
      this.nextRequestAt = Math.max(this.nextRequestAt, this.now()) + MIN_REQUEST_SPACING_MS;
      try {
        const response = await this.fetchFn(url, {
          ...init,
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });
        if (response.ok) return response;
        if (response.status !== 429 && response.status < 500) {
          throw new Error("ABC catalog provider denied request: HTTP " + response.status);
        }
        if (attempt === this.maxAttempts - 1) {
          throw new Error("ABC catalog provider unavailable: HTTP " + response.status);
        }
        const retryAfter = response.headers?.get("retry-after");
        const retrySeconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : null;
        await this.sleep(retrySeconds === null ? 250 * 2 ** attempt : Math.min(retrySeconds * 1000, 5000));
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        // Authentication errors and explicit provider denials must not be retried.
        if (message.startsWith("ABC catalog provider denied") ||
            message.startsWith("ABC catalog provider unavailable")) throw error;
        if (attempt === this.maxAttempts - 1) throw new Error("ABC catalog provider request failed");
        await this.sleep(250 * 2 ** attempt);
      }
    }
    throw new Error("ABC catalog provider request failed");
  }

  /**
   * Provider-listed branches for order eligibility, not actual stock quantity.
   * A selected branch is an exact filter over the provider response, never a
   * price/account entitlement; no data leaves this request's memory.
   */
  async getItemAvailability(itemNumber: string, branchNumber?: string): Promise<AbcItemAvailability> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(itemNumber) ||
        (branchNumber !== undefined && !/^[0-9]{1,6}$/.test(branchNumber))) {
      throw new Error("Invalid ABC availability lookup");
    }
    const response = await this.callWithAuth(
      AVAILABILITY_ITEMS_URL + "/" + encodeURIComponent(itemNumber) + "/branches",
      { method: "GET" },
    );
    const raw = abcAvailabilitySchema.parse(await response.json());
    const all = raw.branches.map((branch) => {
      const variations = (branch.variations ?? []).slice(0, 100).map((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { size: "", length: null };
        const value = entry as Record<string, unknown>;
        const len = value.length && typeof value.length === "object" && !Array.isArray(value.length)
          ? value.length as Record<string, unknown> : {};
        const length = typeof len.value === "string" ? len.value : null;
        const unit = typeof len.uomCode === "string" ? len.uomCode : "";
        return { size: typeof value.size === "string" ? value.size : "",
          length: length ? [length, unit].filter(Boolean).join(" ") : null };
      });
      return { branchNumber: String(branch.number), isDimensional: branch.isDimensional === true, variations };
    });
    const filtered = branchNumber === undefined ? all : all.filter((entry) => entry.branchNumber === branchNumber);
    return {
      itemNumber,
      branches: filtered.slice(0, 50),
      providerBranchCount: all.length,
      selectedBranch: branchNumber ?? null,
      selectedBranchListed: branchNumber === undefined ? null : filtered.length > 0,
      truncated: filtered.length > 50,
      source: "ABC Supply", environment: "sandbox",
      availabilityMeaning: "listed_for_ordering_not_stock_quantity",
      pricing: "not-requested", persisted: false,
    };
  }

  /** A bounded on-demand product detail read; never a stored Material. */
  async getItem(itemNumber: string): Promise<AbcCatalogDetail> {
    // ABC item numbers are opaque identifiers; retain leading zeroes and case.
    // Restrict path grammar before URL construction (no slashes, hosts or query).
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(itemNumber)) {
      throw new Error("Invalid ABC item number");
    }
    const response = await this.callWithAuth(
      ITEMS_URL + "/" + encodeURIComponent(itemNumber) + "?embed=variations&familyItems=true",
      { method: "GET" },
    );
    const raw = detailSchema.parse(await response.json());
    if (raw.itemNumber !== itemNumber) {
      throw new Error("ABC product identity mismatch");
    }
    if (raw.status.toLowerCase() !== "active") {
      throw new Error("ABC product is not active");
    }
    return {
      ...mapItem(raw),
      marketingDescription: raw.marketingDescription ?? null,
      hierarchyLabels: hierarchyLabels(raw.hierarchy),
      familyItems: (raw.familyItems ?? []).map((family) => ({
        itemNumber: family.itemNumber,
        name: family.itemDescription ?? "",
        color: family.color ?? null,
      })),
      environment: "sandbox",
      persisted: false,
      pricing: "not-requested",
      branchAvailability: "not-verified",
    };
  }

  /** Official Get Product Hierarchy: no storage, no customer quote, no category guesses. */
  async listHierarchy(pageNumber: number, itemsPerPage = 25): Promise<AbcHierarchyPage> {
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 100_000 ||
        !Number.isInteger(itemsPerPage) || itemsPerPage < 1 || itemsPerPage > 50) {
      throw new Error("Invalid ABC hierarchy pagination");
    }
    const params = new URLSearchParams({ itemsPerPage: String(itemsPerPage), pageNumber: String(pageNumber) });
    const response = await this.callWithAuth(HIERARCHY_URL + "?" + params.toString(), {
      method: "GET",
    });
    const parsed = abcHierarchySchema.parse(await response.json());
    if (parsed.pagination.pageNumber !== pageNumber ||
        parsed.pagination.itemsPerPage !== itemsPerPage ||
        parsed.hierarchies.length > itemsPerPage ||
        (parsed.pagination.totalPages > 0 && pageNumber > parsed.pagination.totalPages)) {
      throw new Error("ABC hierarchy pagination mismatch");
    }
    return {
      paths: parsed.hierarchies.map(hierarchyPath),
      pagination: parsed.pagination,
      source: "ABC Supply", environment: "sandbox", pricing: "not-requested", persisted: false,
    };
  }

  /** Raw hierarchy page for the Phase 0 (#735) probe census. No persistence, no pricing. */
  async listHierarchyRaw(pageNumber: number, itemsPerPage = 50): Promise<AbcHierarchyRawPage> {
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 100_000 ||
        !Number.isInteger(itemsPerPage) || itemsPerPage < 1 || itemsPerPage > 50) {
      throw new Error("Invalid ABC hierarchy pagination");
    }
    const params = new URLSearchParams({ itemsPerPage: String(itemsPerPage), pageNumber: String(pageNumber) });
    const response = await this.callWithAuth(HIERARCHY_URL + "?" + params.toString(), {
      method: "GET",
    });
    const parsed = abcHierarchySchema.parse(await response.json());
    if (parsed.pagination.pageNumber !== pageNumber ||
        parsed.pagination.itemsPerPage !== itemsPerPage ||
        parsed.hierarchies.length > itemsPerPage ||
        (parsed.pagination.totalPages > 0 && pageNumber > parsed.pagination.totalPages)) {
      throw new Error("ABC hierarchy pagination mismatch");
    }
    return {
      hierarchies: parsed.hierarchies,
      pagination: parsed.pagination,
      source: "ABC Supply", environment: "sandbox", pricing: "not-requested", persisted: false,
    };
  }

  async list(query: AbcCatalogQuery): Promise<AbcCatalogPage> {
    const raw = await this.fetchRawPage(query);
    return {
      items: raw.items.filter((item) => item.status?.toLowerCase() !== "inactive").map(mapItem),
      pagination: raw.pagination,
      source: "ABC Supply",
      environment: "sandbox",
      pricing: "not-requested",
      persisted: false,
    };
  }

  /** Raw provider page for the Phase 0 (#735) probe census. No persistence, no pricing. */
  async listRaw(query: AbcCatalogQuery): Promise<AbcCatalogRawPage> {
    const raw = await this.fetchRawPage(query);
    return {
      items: raw.items,
      pagination: raw.pagination,
      source: "ABC Supply",
      environment: "sandbox",
      pricing: "not-requested",
      persisted: false,
    };
  }

  private async fetchRawPage(query: AbcCatalogQuery): Promise<AbcCatalogRawPage> {
    if (!Number.isInteger(query.pageNumber) || query.pageNumber < 1 ||
        !Number.isInteger(query.itemsPerPage) || query.itemsPerPage < 1 || query.itemsPerPage > 1000) {
      throw new Error("Invalid ABC catalog pagination");
    }
    const search = Boolean(query.q || query.familyId);
    if (query.sinceLastModifiedDateTime !== undefined) {
      // Fail closed on a malformed or search-combined delta filter: a
      // silently dropped `since` would page the full catalog and the
      // caller would record it as a delta.
      const since = query.sinceLastModifiedDateTime;
      if (search || typeof since !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(since) ||
          Number.isNaN(Date.parse(since))) {
        throw new Error("Invalid ABC catalog delta filter");
      }
    }
    let url = ITEMS_URL;
    let init: RequestInit = { method: "GET" };

    if (search) {
      url = SEARCH_URL;
      const filters: Array<{ key: string; condition: string; values: string[]; joinCondition: string | null }> = [];
      if (query.q) filters.push({
        key: query.searchBy ?? "itemDescription", condition: "contains", values: [query.q], joinCondition: null,
      });
      if (query.familyId) filters.push({
        key: "productFamilyId", condition: "equals", values: [query.familyId],
        joinCondition: filters.length ? "and" : null,
      });
      init = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filters, pagination: { pageNumber: query.pageNumber, itemsPerPage: query.itemsPerPage } }),
      };
    } else {
      const params = new URLSearchParams({
        pageNumber: String(query.pageNumber), itemsPerPage: String(query.itemsPerPage),
        familyItems: query.familyItems === true ? "true" : "false",
      });
      if (query.sinceLastModifiedDateTime !== undefined) {
        params.set("sinceLastModifiedDateTime", query.sinceLastModifiedDateTime);
      }
      url += "?" + params.toString();
    }

    const response = await this.callWithAuth(url, init);
    const parsed = pageSchema.parse(await response.json());
    if (parsed.pagination.pageNumber !== query.pageNumber ||
        parsed.pagination.itemsPerPage !== query.itemsPerPage ||
        (parsed.pagination.totalPages > 0 && parsed.pagination.pageNumber > parsed.pagination.totalPages) ||
        parsed.items.length > query.itemsPerPage) {
      throw new Error("ABC catalog pagination does not match the requested page");
    }
    const seen = new Set<string>();
    for (const item of parsed.items) {
      if (seen.has(item.itemNumber)) throw new Error("Duplicate ABC item number in provider page");
      seen.add(item.itemNumber);
    }
    return {
      items: parsed.items,
      pagination: parsed.pagination,
      source: "ABC Supply",
      environment: "sandbox",
      pricing: "not-requested",
      persisted: false,
    };
  }
}

let sandboxCatalogClient: AbcCatalogClient | null = null;

/** Reuses TradeOS's existing sandbox TPA client ID/secret, NOT its customer refresh token. */
export function getSandboxAbcCatalogClient(): AbcCatalogClient | null {
  const auth = loadAbcSupplyAuthConfig();
  if (!auth) return null;
  if (!sandboxCatalogClient) sandboxCatalogClient = new AbcCatalogClient(auth);
  return sandboxCatalogClient;
}
