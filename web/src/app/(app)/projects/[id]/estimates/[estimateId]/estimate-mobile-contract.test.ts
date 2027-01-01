import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function readSource(path: string): Promise<string> {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("estimate uses one responsive workflow without a duplicate desktop editor", async () => {
  const builder = await readSource("./builder.tsx");
  assert.match(builder, /<section className="space-y-4" aria-label="Estimate workflow"/);
  assert.match(builder, /lg:grid-cols-\[minmax\(0,1fr\)_minmax\(280px,0.42fr\)\]/);
  assert.equal((builder.match(/<EstimateScopeEditor/g) ?? []).length, 1);
  assert.equal((builder.match(/<LineItemPicker/g) ?? []).length, 1);
  for (const stage of ["scope", "items", "price", "review"]) {
    assert.ok(builder.includes(`hidden={activeStage !== "${stage}"}`), "inactive forms retain unsaved state without exposing controls");
  }
  assert.match(builder, /if \(!active\) return;/);
});

test("mobile estimate keeps the canonical four-stage workflow", async () => {
  const builder = await readSource("./builder.tsx");

  assert.match(builder, /type EstimateStage = "scope" \| "items" \| "price" \| "review"/);
  assert.match(builder, /label: "Scope"/);
  assert.match(builder, /label: "Items"/);
  assert.match(builder, /label: "Price"/);
  assert.match(builder, /label: "Review"/);
  assert.match(builder, /Continue to items/);
  assert.match(builder, /Continue to price/);
  assert.match(builder, /Continue to review/);
  // The sticky shell with safe-area clearance now lives in the shared
  // StickyTaskAction (DES-10-F6 convergence, following the #1031 Site Visit
  // precedent): the builder pins the usage, and the shared component's own
  // contract test pins the shell classes.
  assert.match(builder, /<StickyTaskAction/);
  assert.doesNotMatch(builder, /function EstimateStageAction/);
});


test("mobile stages expose native sequential step navigation instead of an incomplete tab widget", async () => {
  const builder = await readSource("./builder.tsx");
  const navigation = builder.slice(
    builder.indexOf('<nav aria-label="Estimate stages">'),
    builder.indexOf('<div hidden={activeStage !== "scope"}')
  );
  assert.ok(navigation.startsWith('<nav aria-label="Estimate stages">'), "stage navigation must be present");
  assert.match(navigation, /<ol className="grid grid-cols-4/);
  assert.match(navigation, /<li key=\{stage.id\} className="min-w-0">/);
  assert.match(navigation, /type="button"/);
  assert.match(navigation, /aria-current=\{activeStage === stage.id \? "step" : undefined\}/);
  assert.match(navigation, /<span className="sr-only">Step \{index \+ 1\} of \{stages.length\}: <\/span>/);
  assert.match(navigation, /focus-visible:outline/);
  assert.doesNotMatch(navigation, /role="tablist"|role="tab"|aria-selected=/);
  // Native buttons support Tab focus and Enter/Space activation; unlike ARIA tabs
  // they do not promise roving focus or ArrowLeft/ArrowRight handling.
});

test("stage navigation preserves fail-closed asynchronous scope-save transitions", async () => {
  const builder = await readSource("./builder.tsx");
  assert.match(builder, /if \(stage === activeStage \|\| scopeSavePending \|\| clarificationBusy\) return;/);
  assert.match(builder, /if \(activeStage === "scope" && isDraft && scopeDirty\)/);
  assert.match(builder, /const saved = await onSaveScope\(\);\s*if \(!saved\) return;\s*\}\s*focusOnStageChange\.current = true;\s*onStageChange\(stage\);/);
  assert.match(builder, /if \(!focusOnStageChange\.current\) return;/);
  assert.match(builder, /stageHeadingRefs\.current\[activeStage\]\?\.focus\(\)/);
  assert.match(builder, /tabIndex=\{-1\}/);
  assert.match(builder, /onClick=\{\(\) => void goToStage\(stage.id\)\}/);
  assert.match(builder, /disabled=\{\(scopeSavePending \|\| clarificationBusy\) && activeStage === "scope" && stage.id !== "scope"\}/);
  assert.match(builder, /min-h-11 w-full/);
  assert.match(builder, /<section className="space-y-4" aria-label="Estimate workflow">/);
});

test("estimate Scope persists through the existing partial Project update contract", async () => {
  const builder = await readSource("./builder.tsx");

  assert.match(builder, /projects\/.*projectId/);
  assert.match(builder, /method: "PATCH"/);
  assert.match(builder, /simpleScope: scope/);
  assert.match(builder, /const \[persistedScope, setPersistedScope\] = useState\(simpleScope \?\? ""\)/);
  assert.match(builder, /onSuccess: \(_data, savedScope\) => setPersistedScope\(savedScope\)/);
  assert.match(builder, /await saveScope\.mutateAsync\(scopeDraft\.trim\(\)\)/);
  assert.match(builder, /scopeDirty=\{scopeDraft\.trim\(\) !== persistedScope\.trim\(\)\}/);
  assert.match(builder, /activeStage === "scope" && isDraft && scopeDirty/);
  assert.match(builder, /const saved = await onSaveScope\(\);[\s\S]*if \(!saved\) return;[\s\S]*onStageChange\(stage\)/);
  assert.match(builder, /aria-label="Estimate scope"/);
  assert.match(builder, /Save scope/);
  assert.match(builder, /scopeOfWork=\{simpleScope\}/);
  assert.match(builder, /Nothing is added automatically; open Athena review for deeper scope analysis\./);
  assert.doesNotMatch(builder, /one-question clarification loop is not yet a production capability/i);
});

test("mobile Items reuse the authoritative edit and delete path while exposing only persisted source identity", async () => {
  const builder = await readSource("./builder.tsx");

  assert.match(builder, /costItemId: string \| null/);
  assert.match(builder, /assemblyId: string \| null/);
  assert.match(builder, /activeStage !== "items"/);
  assert.match(builder, /<EditableLineItem/);
  assert.match(builder, /onRemove=\{\(\) => onRemoveLineItem\(lineItem\.id\)\}/);
  assert.match(builder, /line-items\/\$\{lineItem\.id\}/);
  assert.match(builder, /method: "PATCH"/);
  assert.match(builder, /method: "DELETE"/);
  assert.match(builder, /Assembly source/);
  assert.match(builder, /Costbook source/);
  assert.match(builder, /Custom item/);
});

test("embedded assembly picker previews installed assemblies and gates unmapped starters", async () => {
  const builder = await readSource("./builder.tsx");

  assert.match(builder, /\/assemblies\/starter-catalog/);
  assert.match(builder, /kind: "costItem" \| "assembly" \| "starterAssembly"/);
  assert.match(builder, /\/assemblies\/\$\{selectedAssemblyId\}\/unit-cost/);
  assert.match(builder, /\/assemblies\/\$\{selectedAssemblyId\}\/items\?limit=6&sort=sortOrder&order=asc/);
  assert.match(builder, /Costbook recipe\. Estimate Engine captures the pricing snapshot \(with price date and freshness label\) and assembly source when you explicitly add it\./);
  assert.match(builder, /Estimated job cost for/);
  assert.match(builder, /Source: organization Costbook assembly with stored resolved component costs, not a live supplier quote/);
  assert.match(builder, /Setup required before this assembly can be priced or added\./);
  assert.match(builder, /Map each starter recipe slot to an active, compatible Costbook item/);
  assert.match(builder, /TradeOS will not invent those mappings or a price/);
  assert.match(builder, /\[item\.kind === "costItem" \? "costItemId" : "assemblyId"\]/);
  assert.match(builder, /onSuccess: \(_data, _variables, context\) => \{[\s\S]*onAdded\(/);
});

test("starter assembly resolve screen requires install before estimate add", async () => {
  const builder = await readSource("./builder.tsx");

  assert.match(builder, /assessCostItemMapping/);
  assert.match(builder, /StarterAssemblySetup/);
  assert.match(builder, /StarterComponentMappingPicker/);
  assert.match(builder, /MappingResolveChecklist/);
  assert.match(builder, /aria-label="Resolve required assembly mapping"/);
  assert.match(builder, /Resolve Cost item mappings/);
  assert.match(builder, /Keep draft unchanged/);
  assert.match(builder, /onKeepDraft/);
  assert.match(builder, /\/costbook\/cost-items\/search\?q=/);
  assert.match(builder, /\/costbook\/cost-items\/\$\{item\.id\}\/unit-cost/);
  assert.match(builder, /\/assemblies\/starter-catalog\/install/);
  assert.match(builder, /componentMappings: template\.components\.map/);
  assert.match(builder, /Use a different Costbook item for each recipe slot/);
  assert.match(builder, /Installation creates the tenant assembly only\. Review its resolved cost, then use the separate Add action to write the estimate line\./);
  assert.match(builder, /onInstalled=\{\(assembly\) => \{[\s\S]*setSelected\(\{ \.\.\.assembly, kind: "assembly" \}\)/);
  assert.match(builder, /disabled=\{!canAddReviewedLine\}/);
  assert.match(builder, /disabled=\{install\.isPending \|\| evidenceBlocked \|\| !mappingComplete \|\| duplicateMapping \|\| Boolean\(incompatibleComponent\) \|\| !previewReady\}/);
  assert.match(builder, /const resultsId = useId\(\)/);
  const starterSetupStart = builder.indexOf("function StarterAssemblySetup");
  const previewErrorStart = builder.indexOf("Cost preview unavailable.", starterSetupStart);
  const retryButtonStart = builder.indexOf("<Button", previewErrorStart);
  const retryButtonEnd = builder.indexOf("</Button>", retryButtonStart);
  assert.notEqual(starterSetupStart, -1);
  assert.notEqual(previewErrorStart, -1);
  assert.notEqual(retryButtonStart, -1);
  assert.notEqual(retryButtonEnd, -1);
  const retryButton = builder.slice(retryButtonStart, retryButtonEnd);
  assert.match(retryButton, /className="min-h-11 sm:min-h-7"/);
  assert.match(retryButton, /aria-label=\{preview\.isFetching \? "Retrying Costbook cost preview" : "Retry Costbook cost preview"\}/);
  assert.match(retryButton, /disabled=\{preview\.isFetching \|\| install\.isPending\}/);
  assert.match(retryButton, /onClick=\{\(\) => void preview\.refetch\(\)\}/);
  assert.match(retryButton, /preview\.isFetching \? "Retrying…" : "Retry preview"/);
  assert.match(builder, /<p className="sr-only" role="status" aria-live="polite" aria-atomic="true">\s*\{preview\.isFetching \? "Refreshing Costbook cost preview…" : ""\}\s*<\/p>/);
  assert.doesNotMatch(builder, /Math\.random\(\)/);
});

test("Costbook picker selects on Enter, never inserts an unreviewed search highlight", async () => {
  const builder = await readSource("./builder.tsx");
  const search = builder.slice(builder.indexOf('id="item-search"'), builder.indexOf('<Label htmlFor="costbook-section">'));
  assert.match(search, /setSelected\(activeResult\)/);
  assert.doesNotMatch(search, /commitLineItem\(/);
  assert.match(builder, /const target = item \?\? selected;/);
  assert.match(builder, /disabled=\{!canAddReviewedLine\}/);
  assert.match(builder, /onClick=\{\(\) => commitLineItem\(\)\}/);
  assert.match(builder, /Review the selected item's stored Costbook cost before adding/);
});

test("selected Costbook items resolve source cost for review before a persisted Add", async () => {
  const builder = await readSource("./builder.tsx");
  assert.match(builder, /\/costbook\/cost-items\/\$\{selectedCostItemId\}\/unit-cost/);
  assert.match(builder, /costItemPreview\.totalUnitCost/);
  assert.match(builder, /canAddReviewedEstimateCatalogItem/);
  assert.match(builder, /stored Costbook cost, not a live supplier quote/);
  assert.match(builder, /const previewReady = !preview\.isLoading && !preview\.isFetching && !preview\.isError/);
  assert.match(builder, /if \(!previewReady\) throw new Error/);
});


test("Price groups only persisted line costs and keeps customer sell total separate", async () => {
  const builder = await readSource("./builder.tsx");
  assert.equal(builder.split("<EstimateDirectCostBreakdown lineItems={estimate.lineItems} />").length - 1, 1);
  assert.match(builder, /aria-label="Internal direct cost breakdown"/);
  assert.match(builder, /groupSavedDirectCosts\(lineItems\)/);
  assert.match(builder, /excluding markup, overhead and tax\. Not a customer proposal/);
  assert.match(builder, /formatCurrency\(runningTotals\.totalPrice\)/);
  assert.match(builder, /Internal estimate review/);
  assert.doesNotMatch(builder, /Customer-facing review/);
});

test("Review readiness checklist gates Finalize until exclusions and price sources are reviewed", async () => {
  const builder = await readSource("./builder.tsx");
  assert.match(builder, /aria-label="Review readiness checklist"/);
  assert.match(builder, /Before finalizing/);
  assert.match(builder, /Exclusions reviewed/);
  assert.match(builder, /Confirm the exclusions that will appear on the customer proposal have been reviewed/);
  assert.match(builder, /Price sources reviewed/);
  assert.match(builder, /Confirm each line&apos;s Costbook price source was reviewed in Items before adding/);
  assert.match(builder, /Finalizing stays blocked until exclusions and price sources have been reviewed/);
  // Persisted through the existing draft-update path: each toggle PATCHes
  // the estimate and the checked state renders from the stored
  // timestamps, so a completed checklist survives a reload.
  assert.match(builder, /checklistMutation\("exclusionsReviewedAt", "exclusionsReviewed", setExclusionsError\)/);
  assert.match(builder, /checklistMutation\("priceSourcesReviewedAt", "priceSourcesReviewed", setPriceSourcesError\)/);
  // Issue #1392: the tick writes into the query cache optimistically
  // (per field) so the box and Finalize reflect the tap immediately;
  // the PATCH response confirms the stored timestamp and a failed
  // save rolls that field back. Behavior is pinned in
  // src/lib/estimate-builder-save-state.test.ts.
  assert.match(builder, /applyChecklistAttestation\(old, field, reviewed, new Date\(\)\.toISOString\(\)\)/);
  assert.match(builder, /applyChecklistValue\(old, field, saved\[field\]\)/);
  assert.match(builder, /applyChecklistValue\(old, field, context\?\.previous \?\? null\)/);
  // Line adds keep one idempotency key per intent (issue #1392): the
  // catalog add no longer mints a fresh sourceKey per click and the
  // custom add now sends one, so a double-submit during a slow save
  // dedupes on the backend (estimateId, sourceKey) unique instead of
  // duplicating the line. Intents clear on success only.
  assert.match(builder, /resolveLineIntent\(\s*catalogLineIntentRef\.current,/);
  assert.match(builder, /resolveLineIntent\(\s*customLineIntentRef\.current,/);
  assert.match(builder, /catalogLineIntentRef\.current = null;/);
  assert.match(builder, /customLineIntentRef\.current = null;/);
  assert.match(builder, /if \(catalogLineAddInFlightRef\.current\) return;/);
  assert.match(builder, /if \(customLineAddInFlightRef\.current\) return;/);
  assert.doesNotMatch(builder, /sourceKey: `builder:\$\{crypto\.randomUUID\(\)\}`/);
  assert.match(builder, /checked=\{exclusionsReviewedAt != null\}/);
  assert.match(builder, /checked=\{priceSourcesReviewedAt != null\}/);
  assert.match(builder, /reviewChecklistComplete = estimate\.exclusionsReviewedAt != null && estimate\.priceSourcesReviewedAt != null/);
  // Finalize stays blocked until the checklist is complete. There is
  // no line-count gate: decision 22-B (Billy's word 2026-11-23) allows
  // finalizing a $0 estimate, so an empty line list must not disable it.
  assert.match(builder, /disabled=\{finalizePending \|\| !reviewChecklistComplete\}/);
  assert.match(builder, /Checklist complete — Finalize estimate is available/);
  // Beta item #13 (Dec 1, 2026): each attestation saves independently.
  // The two boxes shared one mutation and both were disabled while
  // either save was pending, so a fast tap on the second box was
  // silently swallowed. Each box is now disabled only while its own
  // save is pending, with a per-item "Saving…" status, so a tick on
  // either box registers and shows as saved without a reload (proven
  // at runtime by tests/components/estimate-finalize-checklist.spec.ts).
  const checklist = builder.slice(builder.indexOf("function EstimateReviewChecklist"));
  assert.match(checklist, /const saveExclusions = useMutation/);
  assert.match(checklist, /const savePriceSources = useMutation/);
  assert.match(checklist, /disabled=\{saveExclusions\.isPending\}/);
  assert.match(checklist, /disabled=\{savePriceSources\.isPending\}/);
  assert.doesNotMatch(checklist, /saveReview\.isPending/);
  assert.match(checklist, /saveExclusions\.isPending \? <p role="status"[^>]*>Saving…<\/p>/);
  assert.match(checklist, /savePriceSources\.isPending \? <p role="status"[^>]*>Saving…<\/p>/);
});

test("failed finalization preserves the saved estimate and offers a retry without inventing success", async () => {
  const builder = await readSource("./builder.tsx");
  assert.match(builder, /method: "POST"/);
  assert.match(builder, /\/estimates\/\$\{estimateId\}\/finalize/);
  assert.match(builder, /finalizeError=\{finalize\.isError/);
  assert.match(builder, /finalizeError: string \| null/);
  assert.match(builder, /EstimateFinalizationError message=\{finalizeError\}/);
  assert.match(builder, /Finalization failed\. \{message\}/);
  assert.match(builder, /ref=\{noticeRef\}/);
  assert.match(builder, /notice\.focus\(\{ preventScroll: true \}\)/);
  assert.match(builder, /notice\.scrollIntoView\(\{ block: "center", behavior: "instant" \}\)/);
  assert.match(builder, /getClientRects\(\)\.length === 0/);
  assert.match(builder, /tabIndex=\{-1\}/);
  assert.match(builder, /finalize\.error instanceof Error/);
  assert.match(builder, /Retry finalization/);
  assert.match(builder, /Your saved draft remains available/);
  assert.match(builder, /role="alert"/);
});

test("proposal handoff follows backend-finalized state and does not send on review", async () => {
  const builder = await readSource("./builder.tsx");
  const proposalForm = await readSource("../../proposals/new/form.tsx");
  assert.match(builder, /isDraft \? \(/);
  assert.match(builder, /Finalizing locks this reviewed estimate version/);
  assert.match(builder, /Nothing is sent to the customer by finalizing/);
  assert.match(builder, /Review proposal draft/);
  assert.match(builder, /proposals\/new\?estimateId=/);
  assert.match(proposalForm, /state\?\.error/);
  assert.match(proposalForm, /isPending \? "Creating…" : "Create proposal"/);
});
test("Athena stays review-first and Review preserves finalize-before-proposal lifecycle", async () => {
  const builder = await readSource("./builder.tsx");
  const assistPage = await readSource("./assist/page.tsx");
  const assist = await readSource("../../../../../../components/estimate-assist/ai-estimate-assist.tsx");
  const contextualAthena = await readSource("../../../../../../components/estimate-assist/contextual-athena-panel.tsx");

  assert.match(builder, /Athena review/);
  assert.match(assistPage, /Athena Estimate Review/);
  assert.doesNotMatch(assistPage, />AI Estimate Assist</);
  assert.doesNotMatch(assist, /AI Estimate Assist/);
  assert.match(assist, /Athena review pipeline/);
  assert.match(builder, /Finalizing locks this reviewed estimate version\. The next step is creating the customer proposal\./);
  assert.match(builder, /Finalize estimate/);
  assert.match(builder, /Create proposal/);
  assert.doesNotMatch(builder, />Send proposal</);
  const contextualPanelBlocks = builder.split("<ContextualAthenaPanel").slice(1).map((block) => block.slice(0, 420));
  assert.equal(contextualPanelBlocks.length, 1);
  assert.ok(contextualPanelBlocks.every((block) => block.includes("isDraft={isDraft}")));
  assert.ok(contextualAthena.includes("isDraft: boolean"));
  // Lane F: the builder aside adds nothing itself — it launches the
  // single structured review, where accept/edit/reject gates every line.
  assert.ok(!contextualAthena.includes("clientFetch"));
  assert.ok(contextualAthena.includes("Open Athena Estimate Review"));
});


test("desktop and mobile share a labeled scope editor with retained failure input", async () => {
  const builder = await readSource("./builder.tsx");
  assert.equal((builder.match(/<EstimateScopeEditor/g) ?? []).length, 1);
  assert.match(builder, /value=\{simpleScope\}[\s\S]*onChange=\{onScopeChange\}/);
  assert.match(builder, /htmlFor=\{inputId\}/);
  assert.match(builder, /aria-busy=\{pending\}/);
  assert.match(builder, /Your scope is still in the editor/);
  assert.match(builder, /Item removal was not confirmed/);
});


test("estimate builder header shows customer and job-description identity lines from existing data only (DES-10-F5)", async () => {
  const builder = await readSource("./builder.tsx");
  const page = await readSource("./page.tsx");

  // The server page passes the customer name and job type it already loads
  // via getProject (project.customer is embedded in that response); the
  // builder takes no new fetch for identity data.
  assert.match(page, /customerName=\{project\.customer\?\.name \?\? null\}/);
  assert.match(page, /jobType=\{project\.jobType\}/);
  assert.match(builder, /customerName\?: string \| null/);
  assert.match(builder, /jobType\?: string \| null/);

  // Identity block sits directly under the header: customer line, then the
  // saved scope as the job-description line with the project job type as
  // fallback. Either line renders nothing when its source data is absent.
  assert.match(builder, /aria-label="Estimate identity"/);
  assert.match(builder, /const jobDescription = persistedScope\.trim\(\) \|\| jobType\?\.trim\(\) \|\| null;/);
  assert.match(builder, /\{customerName \|\| jobDescription \? \(/);
  assert.match(builder, /className="min-w-0 truncate text-sm font-medium text-foreground">\{customerName\}/);
  assert.match(builder, /className="line-clamp-2 text-sm text-muted-foreground">\{jobDescription\}/);

  // F5-A (Billy's decision 2026-11-26): the version identifier displays as
  // `ESTIMATE #<per-project version>` — the number shown IS the existing
  // per-project version, so no sequential number is invented and no
  // new-series (EST-####) format is used.
  assert.match(builder, /title=\{`ESTIMATE #\$\{estimate\.version\}`\}/);
  assert.match(builder, /<StatusBadge status=\{estimate\.status\} \/>/);
  assert.match(builder, /ESTIMATE #\$\{estimate\.version\}/);
  assert.doesNotMatch(builder, /EST-\d+/);
});

test("review navigation waits for a pending clarification save (DES-10-F1 CodeRabbit)", async () => {
  const builder = await readSource("./builder.tsx");

  // The clarification busy flag is owned by the builder, not the stage
  // flow, so both review entrypoints see it: the header action and the
  // contextual review action both go through openFullReview.
  assert.match(builder, /const \[clarificationBusy, setClarificationBusy\] = useState\(false\);/);
  assert.match(builder, /if \(saveScope\.isPending \|\| clarificationBusy\) return;/);
  assert.match(builder, /disabled=\{reviewNavigationPending \|\| saveScope\.isPending \|\| clarificationBusy\}/);
  assert.match(builder, /fullReviewPending=\{reviewNavigationPending \|\| saveScope\.isPending \|\| clarificationBusy\}/);
  assert.match(builder, /clarificationBusy=\{clarificationBusy\}/);
  assert.match(builder, /onClarificationBusyChange=\{setClarificationBusy\}/);
  // No second local copy: the stage flow must not own its own flag.
  assert.equal((builder.match(/const \[clarificationBusy, setClarificationBusy\] = useState\(false\);/g) ?? []).length, 1);
});

test("returning from a finalized clarification refreshes estimate state before closing", async () => {
  const builder = await readSource("./builder.tsx");
  const form = await readSource("../../../../../../components/estimate-assist/estimate-scope-clarification.tsx");

  assert.match(builder, /onRefreshFinalizedEstimate=\{async \(\) => \{\s+const fresh = await clientFetch<EstimateDetail>\([^\n]+cache: "no-store"[^\n]+\n\s+if \(fresh\.status === "draft"\) throw new Error\([^\n]+\n\s+await queryClient\.cancelQueries\([^\n]+\n\s+queryClient\.setQueryData\(estimateKey, fresh\);/);
  assert.match(builder, /onFinalizedBack=\{async \(\) => \{\s+await onRefreshFinalizedEstimate\(\);\s+setOpenClarification\(null\);\s+requestAnimationFrame\(\(\) => stageHeadingRefs\.current\.scope\?\.focus\(\)\);/);
  assert.match(form, /if \(isFinalized\) \{[\s\S]*?finalizedBackButton\.current\?\.focus\(\)/);
  assert.match(form, /await onFinalizedBack\(\);\s+\} catch \{\s+setError\("Could not reload the finalized estimate/);
});

test("materials checklist does not render above the builder stage track", async () => {
  const page = await readSource("./page.tsx");
  const builder = await readSource("./builder.tsx");
  // Dec 31 stage check: the duplicate panel in page.tsx pushed the stage
  // track from y192 to y511 at 1440 and hid the stage on load at 390.
  assert.doesNotMatch(page, /<EstimateMaterialsPanel/);
  // Feature preserved inside the builder, below the stage navigation.
  assert.equal((builder.match(/<EstimateMaterialsPanel/g) ?? []).length, 2);
  assert.ok(
    builder.indexOf('<nav aria-label="Estimate stages">') <
      builder.indexOf("<EstimateMaterialsPanel"),
    "stage track renders before the materials checklist"
  );
});
