"use client";

/**
 * ABC Supply sandbox cluster, moved from Settings Pricing to Costbook
 * (Lane F stack 2): supplier connection, account/branch discovery,
 * selected-account sandbox quote, connection test, and supplier workflow
 * IDs live with the catalog they feed. Sandbox only — no price is saved,
 * applied, or trusted from anything here. OAuth returns to /costbook.
 */
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Copy, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SelectField } from "@/components/ui/select-field";
import { clientFetch, ClientApiError } from "@/lib/clientApi";

/**
 * Closed allowlist for the read-only selected-account ABC sandbox quote.
 * The pilot SKUs plus the test SKUs ABC API Support provided 2026-11-24
 * for issue #711 (branch 254 items and the branch 340 priced / $0-price
 * lists). No free-form SKU input: the server enforces the same closed list
 * (selectedQuoteSchema in supplierIntegration.controller.ts).
 */
const ABC_SELECTED_QUOTE_SKUS = [
  { value: "02GASTZ3WW", label: "02GASTZ3WW · ABC documentation sample" },
  { value: "654210", label: "654210 · TradeOS pilot SKU" },
  { value: "17CTRV12FN", label: "17CTRV12FN · ABC test data (branch 254)" },
  { value: "0150013884", label: "0150013884 · ABC test data (branch 254)" },
  { value: "02IKDYARAB", label: "02IKDYARAB · ABC test data (branch 340, priced)" },
  { value: "02IKDYARCA", label: "02IKDYARCA · ABC test data (branch 340, priced)" },
  { value: "0150013846", label: "0150013846 · ABC test data (branch 340, priced)" },
  { value: "0170030023", label: "0170030023 · ABC test data (branch 340, priced)" },
  { value: "0150013902", label: "0150013902 · ABC test data (branch 340, priced)" },
  { value: "02CTL303GG", label: "02CTL303GG · ABC test data (branch 340, priced)" },
  { value: "05CTSRR10", label: "05CTSRR10 · ABC test data (branch 340, priced)" },
  { value: "02GATZ3WW", label: "02GATZ3WW · ABC test data (branch 340, priced)" },
  { value: "04CTPRSTWW", label: "04CTPRSTWW · ABC test data (branch 340, priced)" },
  { value: "01CT25BK", label: "01CT25BK · ABC test data (branch 340, priced)" },
  { value: "14MIDEGBK", label: "14MIDEGBK · ABC test data (branch 340, priced)" },
  { value: "07CS300054", label: "07CS300054 · ABC test data (branch 340, $0 price)" },
  { value: "07GAEGUCGY", label: "07GAEGUCGY · ABC test data (branch 340, $0 price)" },
  { value: "08GAEPADH", label: "08GAEPADH · ABC test data (branch 340, $0 price)" },
  { value: "23CTCI9GG", label: "23CTCI9GG · ABC test data (branch 340, $0 price)" },
  { value: "GGC615VGWH", label: "GGC615VGWH · ABC test data (branch 340, $0 price)" },
] as const;

type AbcSelectedQuoteSku = (typeof ABC_SELECTED_QUOTE_SKUS)[number]["value"];

interface AbcShipToAccountOption {
  number: string;
  name: string;
  status: string;
  branches: Array<{ number: string; name: string; status: string; homeBranch: boolean }>;
}

export function AbcSupplierPanel({
  supplierWorkflowIdentity,
  currentRole,
  initialAbcOAuthResult,
}: {
  supplierWorkflowIdentity: { orgId: string; userId: string } | null;
  currentRole: string;
  initialAbcOAuthResult: "success" | "error" | null;
}) {
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [abcProbe, setAbcProbe] = useState<
    | { state: "idle" | "testing" }
    | { state: "complete"; sku: string; priced: boolean; price: number | null; providerStatus: string; providerStatusMessage: string | null; sourcePurchaseUnit: string; providerStockingUnit: string | null; providerStockingUnitVerified: boolean }
    | { state: "error"; message: string }
  >({ state: "idle" });
  const [abcOAuth, setAbcOAuth] = useState<
    | { state: "idle" | "starting" }
    | { state: "error"; message: string }
  >({ state: "idle" });
  // ABC account numbers remain in component memory only. This is a read-only
  // selection preview; pricing still uses its separate server-governed probe.
  const [abcAccountDiscovery, setAbcAccountDiscovery] = useState<
    | { state: "idle" | "loading" | "needs-authorization" }
    | { state: "ready"; accounts: AbcShipToAccountOption[] }
    | { state: "error" }
  >({ state: "idle" });
  const [selectedAbcShipTo, setSelectedAbcShipTo] = useState("");
  const [selectedAbcBranch, setSelectedAbcBranch] = useState("");
  const [selectedAbcSku, setSelectedAbcSku] = useState<AbcSelectedQuoteSku>("02GASTZ3WW");
  const [abcSelectedQuote, setAbcSelectedQuote] = useState<
    | { state: "idle" | "loading" }
    | { state: "ready"; sku: string; priced: boolean; price: number | null; stockingUnit: string | null; providerStatus: string; providerStatusMessage: string | null }
    | { state: "needs-authorization" | "error" }
  >({ state: "idle" });
  const abcQuoteVersion = useRef(0);
  const abcQuoteAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { abcQuoteAbortRef.current?.abort(); }, []);
  const selectedAbcAccount = abcAccountDiscovery.state === "ready"
    ? abcAccountDiscovery.accounts.find((account) => account.number === selectedAbcShipTo)
    : undefined;

  // Consume the OAuth result flag from the URL after mount so a reload or
  // bookmark never shows a stale message. The flag value itself comes from
  // the server-rendered prop, so server and client agree (no hydration
  // mismatch); this effect only cleans the URL and sets no state.
  useEffect(() => {
    if (!initialAbcOAuthResult) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("abc_oauth")) return;
    params.delete("abc_oauth");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }, [initialAbcOAuthResult]);
  const [abcOAuthResult] = useState(initialAbcOAuthResult);

  function resetAbcSelectedQuote() {
    abcQuoteVersion.current += 1;
    abcQuoteAbortRef.current?.abort();
    abcQuoteAbortRef.current = null;
    setAbcSelectedQuote({ state: "idle" });
  }

  async function discoverAbcShipToAccounts() {
    if (abcAccountDiscovery.state === "loading") return;
    setAbcAccountDiscovery({ state: "loading" });
    setSelectedAbcShipTo("");
    setSelectedAbcBranch("");
    resetAbcSelectedQuote();
    try {
      const result = await clientFetch<{ accounts: AbcShipToAccountOption[] }>(
        "/api/v1/supplier-integrations/abc/accounts",
      );
      if (!Array.isArray(result.accounts)) throw new Error("Invalid ABC account response");
      setAbcAccountDiscovery({ state: "ready", accounts: result.accounts });
    } catch (error) {
      // The backend maps a missing/insufficient account.read grant to HTTP 409.
      // All other failures remain generic to avoid echoing provider data.
      setAbcAccountDiscovery(error instanceof ClientApiError && error.status === 409
        ? { state: "needs-authorization" }
        : { state: "error" });
    }
  }

  async function testSelectedAbcSandboxPrice() {
    if (!selectedAbcAccount || !selectedAbcBranch || abcSelectedQuote.state === "loading") return;
    const version = ++abcQuoteVersion.current;
    const controller = new AbortController();
    abcQuoteAbortRef.current = controller;
    setAbcSelectedQuote({ state: "loading" });
    try {
      const result = await clientFetch<{
        sku: string; priced: boolean; price: number | null; stockingUnit: string | null;
        providerStatus: string; providerStatusMessage: string | null;
        materialCreated: boolean; priceApplied: boolean;
        accountPreferenceSaved: boolean; unitMappingVerified: boolean;
      }>("/api/v1/supplier-integrations/abc/selected-price-probe", {
        method: "POST",
        body: JSON.stringify({
          shipToNumber: selectedAbcAccount.number,
          branchNumber: selectedAbcBranch,
          sku: selectedAbcSku,
        }),
        signal: controller.signal,
      });
      if (version !== abcQuoteVersion.current) return;
      if (result.materialCreated || result.priceApplied || result.accountPreferenceSaved || result.unitMappingVerified) {
        throw new Error("ABC sandbox quote unexpectedly claimed a stored or trusted price");
      }
      setAbcSelectedQuote({
        state: "ready", sku: result.sku, priced: result.priced,
        price: result.price, stockingUnit: result.stockingUnit,
        providerStatus: result.providerStatus,
        providerStatusMessage: result.providerStatusMessage,
      });
    } catch (error) {
      if (version !== abcQuoteVersion.current) return;
      setAbcSelectedQuote(error instanceof ClientApiError && error.status === 409
        ? { state: "needs-authorization" } : { state: "error" });
    } finally {
      if (abcQuoteAbortRef.current === controller) abcQuoteAbortRef.current = null;
    }
  }

  async function testAbcConnection() {
    if (abcProbe.state === "testing") return;
    setAbcProbe({ state: "testing" });
    try {
      const result = await clientFetch<{
        sku: string; priced: boolean; price: number | null; providerStatus: string;
        providerStatusMessage: string | null;
        sourcePurchaseUnit: string; providerStockingUnit: string | null;
        providerStockingUnitVerified: boolean; materialCreated: boolean; priceApplied: boolean;
      }>("/api/v1/supplier-integrations/abc/price-probe", {
        method: "POST",
        body: JSON.stringify({ productKey: "ABC-654210" }),
      });
      if (result.materialCreated || result.priceApplied) {
        throw new Error("The connection test returned an unexpected mutation claim");
      }
      setAbcProbe({ state: "complete", sku: result.sku, priced: result.priced, price: result.price, providerStatus: result.providerStatus, providerStatusMessage: result.providerStatusMessage ?? null, sourcePurchaseUnit: result.sourcePurchaseUnit, providerStockingUnit: result.providerStockingUnit, providerStockingUnitVerified: result.providerStockingUnitVerified });
    } catch (error) {
      setAbcProbe({
        state: "error",
        message: error instanceof Error ? error.message : "The sandbox request did not complete",
      });
    }
  }

  async function connectAbcOAuth() {
    if (abcOAuth.state === "starting") return;
    setAbcOAuth({ state: "starting" });
    try {
      const result = await clientFetch<{ authorizeUrl: string }>(
        "/api/v1/supplier-integrations/abc/oauth/authorize",
        { method: "POST" },
      );
      if (!result.authorizeUrl || !result.authorizeUrl.startsWith("https://")) {
        throw new Error("The ABC authorization URL was invalid");
      }
      window.location.href = result.authorizeUrl;
    } catch (error) {
      setAbcOAuth({
        state: "error",
        message: error instanceof Error ? error.message : "Could not start ABC authorization",
      });
    }
  }

  async function copyWorkflowId(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyStatus(`${label} copied. Paste it into the GitHub supplier seed workflow.`);
    } catch {
      setCopyStatus("Could not copy. Select the UUID below and copy it manually.");
    }
  }


  if (!supplierWorkflowIdentity) {
    return (
      <Card className="rounded-[24px] border-border/70">
        <CardHeader>
          <CardTitle>ABC Supply (sandbox)</CardTitle>
          <CardDescription>
            Supplier connection tools are available to workspace owners and admins. ABC pricing here is sandbox-only and never saved or trusted.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="grid gap-4">
{supplierWorkflowIdentity && ["owner", "admin"].includes(currentRole) ? (
  <Card className="rounded-[24px] border-border/70">
    <CardHeader>
      <CardTitle>Connect / Reauthorize ABC</CardTitle>
      <CardDescription>
        Restore ABC Supply sandbox pricing with a fresh user-authorized connection.
        You will sign in at ABC and approve access; TradeOS stores only the refresh token.
      </CardDescription>
    </CardHeader>
    <CardContent className="space-y-3">
      <Button type="button" disabled={abcOAuth.state === "starting"} onClick={() => void connectAbcOAuth()}>
        {abcOAuth.state === "starting" ? <LoaderCircle className="mr-2 size-4 animate-spin" aria-hidden="true" /> : null}
        {abcOAuth.state === "starting" ? "Opening ABC..." : "Connect / Reauthorize ABC"}
      </Button>
      {abcOAuthResult === "success" ? (
        <p role="status" className="text-sm text-muted-foreground">
          ABC pricing access was reconnected. Use the connection test below to verify it.
        </p>
      ) : null}
      {abcOAuthResult === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          ABC authorization did not complete. Please try again.
        </p>
      ) : null}
      {abcOAuth.state === "error" ? (
        <p role="alert" className="text-sm text-destructive">{abcOAuth.message}</p>
      ) : null}
    </CardContent>
  </Card>
) : null}

{supplierWorkflowIdentity && ["owner", "admin"].includes(currentRole) ? (
  <Card className="rounded-[24px] border-border/70">
    <CardHeader>
      <CardTitle>ABC Supply accounts and branches</CardTitle>
      <CardDescription>
        Discover Ship-To accounts authorized through your ABC sandbox connection.
        Choose an account and branch to inspect the available options.
      </CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      <Button
        type="button"
        variant="outline"
        disabled={abcAccountDiscovery.state === "loading"}
        onClick={() => void discoverAbcShipToAccounts()}
      >
        {abcAccountDiscovery.state === "loading" ? <LoaderCircle className="mr-2 size-4 animate-spin" aria-hidden="true" /> : null}
        {abcAccountDiscovery.state === "loading" ? "Finding ABC accounts..." : "Find ABC accounts"}
      </Button>
      {abcAccountDiscovery.state === "needs-authorization" ? (
        <p role="alert" className="text-sm text-destructive">
          ABC account access needs a fresh authorization with account.read. Use Connect / Reauthorize ABC above, then try again.
        </p>
      ) : null}
      {abcAccountDiscovery.state === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          Account discovery did not complete. Check the sandbox connection and try again.
        </p>
      ) : null}
      {abcAccountDiscovery.state === "ready" && abcAccountDiscovery.accounts.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          ABC returned no eligible Ship-To accounts with branches for this sandbox authorization.
        </p>
      ) : null}
      {abcAccountDiscovery.state === "ready" && abcAccountDiscovery.accounts.length > 0 ? (
        <div className="space-y-4">
          <SelectField
            id="abc-shipto-account"
            label="ABC Ship-To account"
            value={selectedAbcShipTo}
            onChange={(event) => {
              setSelectedAbcShipTo(event.target.value);
              setSelectedAbcBranch("");
              resetAbcSelectedQuote();
            }}
            hint="Showing only accounts returned for your authorized sandbox connection."
            className="h-11 rounded-xl"
          >
            <option value="">Select an account</option>
            {abcAccountDiscovery.accounts.map((account) => (
              <option key={account.number} value={account.number}>
                {account.name} · {account.number} ({account.status})
              </option>
            ))}
          </SelectField>
          <SelectField
            id="abc-branch"
            label="ABC branch"
            value={selectedAbcBranch}
            onChange={(event) => {
              setSelectedAbcBranch(event.target.value);
              resetAbcSelectedQuote();
            }}
            disabled={!selectedAbcAccount}
            hint="Branches are limited to those associated with the selected Ship-To account."
            className="h-11 rounded-xl"
          >
            <option value="">Select a branch</option>
            {selectedAbcAccount?.branches.map((branch) => (
              <option key={branch.number} value={branch.number}>
                {branch.name} · {branch.number} ({branch.status}){branch.homeBranch ? " · Home branch" : ""}
              </option>
            ))}
          </SelectField>
          {selectedAbcAccount && selectedAbcBranch ? (
            <p role="status" className="text-sm text-foreground">
              Selected {selectedAbcAccount.name} and branch {selectedAbcBranch} for this view.
            </p>
          ) : null}
          {selectedAbcAccount && selectedAbcBranch ? (
            <div className="space-y-3 rounded-lg border border-border p-3">
              <SelectField
                id="abc-selected-quote-sku"
                label="Read-only sandbox test item"
                value={selectedAbcSku}
                onChange={(event) => {
                  setSelectedAbcSku(event.target.value as AbcSelectedQuoteSku);
                  resetAbcSelectedQuote();
                }}
              >
                {ABC_SELECTED_QUOTE_SKUS.map((sku) => (
                  <option key={sku.value} value={sku.value}>
                    {sku.label}
                  </option>
                ))}
              </SelectField>
              <Button type="button" variant="outline"
                disabled={abcSelectedQuote.state === "loading"}
                onClick={() => void testSelectedAbcSandboxPrice()}>
                {abcSelectedQuote.state === "loading" ? "Checking sandbox price..." : "Test selected ABC price"}
              </Button>
              {abcSelectedQuote.state === "needs-authorization" ? (
                <p role="alert" className="text-sm text-destructive">Reconnect ABC to authorize account and pricing access, then retry.</p>
              ) : null}
              {abcSelectedQuote.state === "error" ? (
                <p role="alert" className="text-sm text-destructive">Selected-account sandbox pricing did not complete. Check ABC access and try again.</p>
              ) : null}
              {abcSelectedQuote.state === "ready" ? (
                <p role="status" className="text-sm text-foreground">
                  {abcSelectedQuote.priced && abcSelectedQuote.price !== null
                    ? `ABC sandbox returned ${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(abcSelectedQuote.price)} per ${abcSelectedQuote.stockingUnit ?? "unknown unit"} for ${abcSelectedQuote.sku}.`
                    : `ABC did not return an eligible price for ${abcSelectedQuote.sku} (status: ${abcSelectedQuote.providerStatus}).`}
                  {!abcSelectedQuote.priced && abcSelectedQuote.providerStatusMessage
                    ? ` ABC says: ${abcSelectedQuote.providerStatusMessage}${/[.!?]$/.test(abcSelectedQuote.providerStatusMessage) ? "" : "."}` : ""}
                  {" "}No price or account preference was saved; Material unit mapping was not verified.
                </p>
              ) : null}
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">
            Selection is temporary and read-only; the ABC price test still uses its separately configured sandbox account. The selected-account price check revalidates your selection on the server and cannot apply a Material cost.
          </p>
        </div>
      ) : null}
    </CardContent>
  </Card>
) : null}

{supplierWorkflowIdentity ? (
  <Card className="rounded-[24px] border-border/70">
    <CardHeader>
      <CardTitle>ABC Supply connection test</CardTitle>
      <CardDescription>
        Test one verified supplier item against the ABC sandbox using your secure TradeOS connection.
        This checks the provider response without creating a Material or applying a price.
      </CardDescription>
    </CardHeader>
    <CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">Test item: underlayment · ABC SKU 654210</p>
      <Button type="button" disabled={abcProbe.state === "testing"} onClick={() => void testAbcConnection()}>
        {abcProbe.state === "testing" ? <LoaderCircle className="mr-2 size-4 animate-spin" aria-hidden="true" /> : null}
        {abcProbe.state === "testing" ? "Testing ABC sandbox..." : "Test ABC connection"}
      </Button>
      {abcProbe.state === "complete" ? (
        <div role="status" className="rounded-lg border border-border p-3 text-sm">
          {abcProbe.priced && abcProbe.price !== null
            ? `Sandbox returned ${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(abcProbe.price)} for SKU ${abcProbe.sku}.`
            : `No eligible priced line for SKU ${abcProbe.sku} (provider status: ${abcProbe.providerStatus}).`}
          {!abcProbe.priced ? (
            <p className="mt-2 text-muted-foreground">
              {abcProbe.providerStatusMessage
                ? `ABC response: ${abcProbe.providerStatusMessage}`
                : "ABC did not provide a safe item-level explanation. Verify the SKU, sandbox branch and ship-to pricing access."}
            </p>
          ) : null}
          <p className="mt-2 text-muted-foreground">
            {abcProbe.providerStockingUnit
              ? `ABC stocking unit: ${abcProbe.providerStockingUnit}. Source unit: ${abcProbe.sourcePurchaseUnit}. ${abcProbe.providerStockingUnitVerified ? "Units match." : "Unit mismatch — supplier price proposals are blocked. Confirm the provider unit before Material activation."}`
              : "ABC stocking unit was not returned, so supplier price proposals are blocked. Confirm the provider unit before Material activation."} No price was saved or approved.
          </p>
        </div>
      ) : null}
      {abcProbe.state === "error" ? (
        <p role="alert" className="text-sm text-destructive">{abcProbe.message}</p>
      ) : null}
    </CardContent>
  </Card>
) : null}

{supplierWorkflowIdentity ? (
  <Card className="rounded-[24px] border-border/70">
    <CardHeader>
      <CardTitle>Supplier workflow IDs</CardTitle>
      <CardDescription>
        Verified from your active TradeOS owner/admin session. GitHub requires the organization UUID and
        the application user UUID, not a membership ID or Supabase project ID.
      </CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {([
        ["Organization UUID", supplierWorkflowIdentity.orgId],
        ["Owner/admin user UUID", supplierWorkflowIdentity.userId],
      ] as const).map(([label, value]) => (
        <div key={label} className="space-y-2">
          <p className="text-xs font-semibold text-muted-foreground">{label}</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 select-all break-all rounded-lg border border-border bg-muted/40 p-3 text-xs text-foreground">
              {value}
            </code>
            <Button type="button" variant="outline" aria-label={`Copy ${label}`} onClick={() => void copyWorkflowId(label, value)}>
              <Copy className="mr-2 size-4" aria-hidden="true" />
              Copy
            </Button>
          </div>
        </div>
      ))}
      <a
        href="https://github.com/404TradeOS-LLC/TradeOS/actions/workflows/seed-costbook-supplier-prices-47802.yml"
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        Open supplier import workflow <ArrowUpRight className="size-4" aria-hidden="true" />
      </a>
    </CardContent>
  </Card>
) : null}

      {copyStatus ? <p role="status" className="text-sm text-muted-foreground">{copyStatus}</p> : null}
    </div>
  );
}
