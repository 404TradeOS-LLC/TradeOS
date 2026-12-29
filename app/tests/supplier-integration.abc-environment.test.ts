import {
  ABC_PRODUCTION_ENV_NAMES,
  AbcProductionNotApprovedError,
  resolveAbcEnvironment,
} from "../modules/supplier-integration/abcEnvironment";
import {
  AbcSupplyAuth,
  AbcSupplyPricingClient,
  createAbcSupplyFeedFetcher,
  loadAbcSupplyAuthConfig,
  loadAbcSupplyConfig,
} from "../modules/supplier-integration/abcSupply";
import { AbcSupplyAccountClient } from "../modules/supplier-integration/abcAccount";
import {
  AbcCatalogClient,
  getSandboxAbcCatalogClient,
} from "../modules/supplier-integration/abcCatalog";
import {
  ABC_OAUTH_CALLBACK_URL,
  buildAuthorizeUrl,
  consumeAuthorizationState,
  createAuthorizationState,
  exchangeAuthorizationCode,
} from "../modules/supplier-integration/abcOAuth";
import {
  createDefaultSupplierFeedFetcher,
  createDurableAbcAuth,
  priceOneAbcSandboxSku,
} from "../modules/supplier-integration/feed";
import { probeAbcSandboxPricing } from "../modules/supplier-integration/abcPricingProbe";
import { runFullCatalogImport } from "../modules/supplier-integration/abcCatalogImport";
import { AbcStoredCatalogService } from "../modules/supplier-integration/abcStoredCatalog";

const FLAG = "ABC_SUPPLY_PRODUCTION_ENABLED";
const originalFlag = process.env[FLAG];

function setFlag(value: string | undefined) {
  if (value === undefined) delete process.env[FLAG];
  else process.env[FLAG] = value;
}

afterEach(() => setFlag(originalFlag));

const authConfig = {
  clientId: "cid",
  clientSecret: "csecret",
  refreshToken: "rt",
  branchNumber: "579",
  shipToNumber: "1008710",
};

function jsonFetch(handler: (url: string) => unknown) {
  return jest.fn(async (url: string) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => handler(url),
  })) as unknown as typeof fetch & jest.Mock;
}

describe("ABC environment gate (#719)", () => {
  it("defaults to sandbox", () => {
    expect(resolveAbcEnvironment({})).toBe("sandbox");
    expect(
      resolveAbcEnvironment({ ABC_SUPPLY_PRODUCTION_ENABLED: "false" }),
    ).toBe("sandbox");
    expect(
      resolveAbcEnvironment({ ABC_SUPPLY_PRODUCTION_ENABLED: " FALSE " }),
    ).toBe("sandbox");
    expect(
      resolveAbcEnvironment({ ABC_SUPPLY_PRODUCTION_ENABLED: "" }),
    ).toBe("sandbox");
  });

  it("fails closed if production is enabled before ABC approval", () => {
    expect(() =>
      resolveAbcEnvironment({ ABC_SUPPLY_PRODUCTION_ENABLED: "true" }),
    ).toThrow(AbcProductionNotApprovedError);
    expect(() =>
      resolveAbcEnvironment({ ABC_SUPPLY_PRODUCTION_ENABLED: " TRUE " }),
    ).toThrow(/not approved yet/);
  });

  it("pins accepted flag values: unrecognized values fail closed", () => {
    for (const value of ["1", "yes", "enabled", "sandbox"]) {
      expect(() =>
        resolveAbcEnvironment({ ABC_SUPPLY_PRODUCTION_ENABLED: value }),
      ).toThrow(/unrecognized value/);
    }
  });

  it("names production secrets without values", () => {
    expect(ABC_PRODUCTION_ENV_NAMES).toEqual([
      "ABC_SUPPLY_PRODUCTION_CLIENT_ID",
      "ABC_SUPPLY_PRODUCTION_CLIENT_SECRET",
    ]);
  });
});

describe("ABC gate wiring: production flag fails closed at every entry point (#719)", () => {
  beforeEach(() => setFlag("true"));

  it("config loaders refuse before reading credentials", () => {
    const env = {
      ABC_SUPPLY_PRODUCTION_ENABLED: "true",
      ABC_SUPPLY_SANDBOX_CLIENT_ID: "id",
      ABC_SUPPLY_SANDBOX_CLIENT_SECRET: "secret",
      ABC_SUPPLY_BRANCH_NUMBER: "579",
      ABC_SUPPLY_SHIP_TO_NUMBER: "1008710",
    };
    expect(() => loadAbcSupplyAuthConfig(env)).toThrow(/not approved yet/);
    expect(() => loadAbcSupplyConfig(env)).toThrow(/not approved yet/);
    expect(() => getSandboxAbcCatalogClient()).toThrow(/not approved yet/);
  });

  it("token minting refuses for pricing and account scopes without fetching", async () => {
    const fetchFn = jsonFetch(() => ({}));
    const auth = new AbcSupplyAuth(authConfig, fetchFn);
    await expect(auth.getPricingToken()).rejects.toThrow(/not approved yet/);
    await expect(auth.getAccountToken()).rejects.toThrow(/not approved yet/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("a cached sandbox token is not served after the flag is set", async () => {
    setFlag("false");
    const fetchFn = jsonFetch(() => ({ access_token: "tok", expires_in: 1800 }));
    const auth = new AbcSupplyAuth(authConfig, fetchFn);
    await expect(auth.getPricingToken()).resolves.toBe("tok");
    setFlag("true");
    await expect(auth.getPricingToken()).rejects.toThrow(/not approved yet/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("pricing refuses without fetching", async () => {
    const fetchFn = jsonFetch(() => ({}));
    const pricing = new AbcSupplyPricingClient(
      new AbcSupplyAuth(authConfig, fetchFn),
      fetchFn,
    );
    await expect(
      pricing.priceItems(
        [{ id: "l1", itemNumber: "654210", quantity: 1 }],
        { branchNumber: "579", shipToNumber: "1008710" },
      ),
    ).rejects.toThrow(/not approved yet/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("account search refuses without fetching", async () => {
    const fetchFn = jsonFetch(() => ({}));
    const accounts = new AbcSupplyAccountClient(
      new AbcSupplyAuth(authConfig, fetchFn),
      fetchFn,
    );
    await expect(accounts.searchShipToAccounts()).rejects.toThrow(
      /not approved yet/,
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("catalog reads refuse without fetching, including list/search/detail/hierarchy/availability", async () => {
    const fetchFn = jsonFetch(() => ({}));
    const catalog = new AbcCatalogClient(authConfig, fetchFn);
    await expect(catalog.list({ pageNumber: 1, itemsPerPage: 10 })).rejects.toThrow(/not approved yet/);
    await expect(catalog.list({ pageNumber: 1, itemsPerPage: 10, q: "shingle" })).rejects.toThrow(/not approved yet/);
    await expect(catalog.listRaw({ pageNumber: 1, itemsPerPage: 10 })).rejects.toThrow(/not approved yet/);
    await expect(catalog.getItem("654210")).rejects.toThrow(/not approved yet/);
    await expect(catalog.getItemAvailability("654210")).rejects.toThrow(/not approved yet/);
    await expect(catalog.listHierarchy(1)).rejects.toThrow(/not approved yet/);
    await expect(catalog.listHierarchyRaw(1)).rejects.toThrow(/not approved yet/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("OAuth authorize/state/exchange refuse before any provider or state work", async () => {
    expect(() =>
      buildAuthorizeUrl({
        clientId: "cid",
        redirectUri: ABC_OAUTH_CALLBACK_URL,
        state: "state",
        codeChallenge: "challenge",
      }),
    ).toThrow(/not approved yet/);
    await expect(
      createAuthorizationState({
        orgId: "33333333-3333-4333-8333-333333333333",
        userId: "44444444-4444-4444-8444-444444444444",
        supplierId: "11111111-1111-4111-8111-111111111111",
      }),
    ).rejects.toThrow(/not approved yet/);
    // Gate runs before consuming, so the single-use state is not burned.
    await expect(
      consumeAuthorizationState("state", "binding"),
    ).rejects.toThrow(/not approved yet/);
    const fetchFn = jsonFetch(() => ({}));
    await expect(
      exchangeAuthorizationCode({
        code: "code",
        codeVerifier: "verifier",
        redirectUri: ABC_OAUTH_CALLBACK_URL,
        clientId: "cid",
        clientSecret: "csecret",
        fetchFn,
      }),
    ).rejects.toThrow(/not approved yet/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("feed entry points refuse: fetcher, single-SKU quote, durable auth, default routing", async () => {
    await expect(
      createAbcSupplyFeedFetcher({ config: authConfig })("supplier", "org"),
    ).rejects.toThrow(/not approved yet/);
    // Even an unconfigured fetcher fails closed instead of silently
    // returning no quotes under a production flag.
    await expect(
      createAbcSupplyFeedFetcher({ config: null })("supplier", "org"),
    ).rejects.toThrow(/not approved yet/);
    await expect(priceOneAbcSandboxSku("org", "supplier", "654210")).rejects.toThrow(
      /not approved yet/,
    );
    await expect(createDurableAbcAuth(authConfig, "org", "supplier")).rejects.toThrow(
      /not approved yet/,
    );
    process.env.ABC_SUPPLY_SANDBOX_SUPPLIER_ID = "supplier";
    try {
      const fetcher = createDefaultSupplierFeedFetcher({
        abcFetcher: async () => [],
      });
      await expect(fetcher("supplier", "org")).rejects.toThrow(/not approved yet/);
    } finally {
      delete process.env.ABC_SUPPLY_SANDBOX_SUPPLIER_ID;
    }
  });

  it("pricing probe refuses with 503 before database work", async () => {
    await expect(probeAbcSandboxPricing("org", "ABC-654210")).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringMatching(/not approved yet/),
    });
  });

  it("catalog import refuses before any run row or provider read", async () => {
    const catalog = {
      listRaw: jest.fn(),
      listHierarchyRaw: jest.fn(),
      getItem: jest.fn(),
    };
    await expect(
      runFullCatalogImport({} as never, catalog as never, { dryRun: true }),
    ).rejects.toThrow(/not approved yet/);
    expect(catalog.listRaw).not.toHaveBeenCalled();
  });

  it("stored sandbox catalog refuses under a production flag", async () => {
    const pricingStore = {
      findAbcSupplierIds: jest.fn(async () => ["supplier"]),
      findProductsBySku: jest.fn(async () => []),
      findLatestObservations: jest.fn(async () => []),
    };
    const service = new AbcStoredCatalogService({
      env: {
        ABC_SUPPLY_PRODUCTION_ENABLED: "true",
        ABC_CATALOG_STORED_READ_ENABLED: "true",
      } as NodeJS.ProcessEnv,
      pricingStore: pricingStore as never,
    });
    await expect(
      service.search("org", { pageNumber: 1, itemsPerPage: 10 }),
    ).rejects.toThrow(/not approved yet/);
    await expect(service.getItem("org", "654210")).rejects.toThrow(/not approved yet/);
    await expect(service.listHierarchy("org", 1, 10)).rejects.toThrow(/not approved yet/);
    expect(pricingStore.findAbcSupplierIds).not.toHaveBeenCalled();
  });
});

describe("ABC gate wiring: sandbox behavior unchanged when flag is off (#719)", () => {
  beforeEach(() => setFlag("false"));

  it("config loaders return sandbox config", () => {
    expect(
      loadAbcSupplyAuthConfig({
        ABC_SUPPLY_PRODUCTION_ENABLED: "false",
        ABC_SUPPLY_SANDBOX_CLIENT_ID: "id",
        ABC_SUPPLY_SANDBOX_CLIENT_SECRET: "secret",
      }),
    ).toEqual({ clientId: "id", clientSecret: "secret", refreshToken: null });
  });

  it("pricing mints a sandbox token and prices against the sandbox host", async () => {
    const urls: string[] = [];
    const fetchFn = jsonFetch((url) => {
      urls.push(url);
      if (url.includes("/token")) return { access_token: "tok", expires_in: 1800 };
      return {
        lines: [{
          id: "l1",
          itemNumber: "654210",
          unitPrice: 44.85,
          uom: "BD",
          currency: { code: "USD", symbol: "$" },
          status: { code: "OK", message: "Priced" },
        }],
      };
    });
    const pricing = new AbcSupplyPricingClient(
      new AbcSupplyAuth(authConfig, fetchFn),
      fetchFn,
    );
    const lines = await pricing.priceItems(
      [{ id: "l1", itemNumber: "654210", quantity: 1 }],
      { branchNumber: "579", shipToNumber: "1008710" },
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].unitPrice).toBe(44.85);
    expect(urls[0]).toContain("https://sandbox.auth.partners.abcsupply.com/");
    expect(urls[1]).toBe("https://partners-sb.abcsupply.com/api/pricing/v2/prices");
  });

  it("account search lists sandbox ship-tos", async () => {
    const fetchFn = jsonFetch((url) =>
      url.includes("/token")
        ? { access_token: "tok", expires_in: 1800 }
        : {
            pagination: { pageNumber: 1, totalPages: 1 },
            shipTos: [{
              number: "1008710",
              name: "Sandbox Ship-To",
              status: "Active",
              branches: [{ number: "579", name: "Branch", status: "Active", homeBranch: true }],
            }],
          },
    );
    const accounts = new AbcSupplyAccountClient(
      new AbcSupplyAuth(authConfig, fetchFn),
      fetchFn,
    );
    await expect(accounts.searchShipToAccounts()).resolves.toHaveLength(1);
  });

  it("catalog list reads the sandbox host", async () => {
    const urls: string[] = [];
    const fetchFn = jsonFetch((url) => {
      urls.push(url);
      if (url.includes("/token")) return { access_token: "tok", expires_in: 1800 };
      return {
        pagination: { itemsPerPage: 10, pageNumber: 1, totalPages: 1, totalItems: 1 },
        items: [{ itemNumber: "654210", itemDescription: "Shingle", status: "Active" }],
      };
    });
    const catalog = new AbcCatalogClient(authConfig, fetchFn);
    const page = await catalog.list({ pageNumber: 1, itemsPerPage: 10 });
    expect(page.environment).toBe("sandbox");
    expect(page.items).toHaveLength(1);
    expect(urls[1]).toContain("https://partners-sb.abcsupply.com/api/product/v1/items");
  });

  it("authorize URL still targets the sandbox host", () => {
    const url = buildAuthorizeUrl({
      clientId: "cid",
      redirectUri: ABC_OAUTH_CALLBACK_URL,
      state: "state",
      codeChallenge: "challenge",
    });
    expect(url).toContain("https://sandbox.auth.partners.abcsupply.com/");
  });

  it("unconfigured feed fetcher remains a no-op", async () => {
    await expect(
      createAbcSupplyFeedFetcher({ config: null })("supplier", "org"),
    ).resolves.toEqual([]);
  });
});
