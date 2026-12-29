/**
 * Estimate-line recipe snapshot (issue #518).
 *
 * When an assembly-backed estimate line is created, the line already
 * snapshots unitCost/lineCost. This captures WHAT produced that cost:
 * the installed recipe id/version and the component mapping
 * (recipe slot -> Cost Item, quantity per unit) as it stood at line
 * creation. Later recipe upgrades, remapping, or Cost Item edits must
 * not rewrite the provenance of a line already priced — the snapshot is
 * historical, copied verbatim on estimate duplication, and never
 * repriced from.
 *
 * A manually built assembly (no installed recipe) snapshots with null
 * recipe fields and its direct component mapping. Nested child
 * assemblies are recorded as components naming the child and its own
 * installed recipe id/version; their leaves are not flattened here —
 * the child assembly row remains the record of its own mapping, and
 * this snapshot pins which child (and recipe version) was priced.
 */

export interface EstimateLineRecipeSnapshotComponent {
  /** Recipe slot key; null for manually added components. */
  componentKey: string | null;
  costItemId: string | null;
  costItemCode: string | null;
  costItemName: string | null;
  childAssemblyId: string | null;
  childRecipeId: string | null;
  childRecipeVersion: number | null;
  quantityPerUnit: number;
  unitOfMeasure: string | null;
}

export interface EstimateLineRecipeSnapshot {
  assemblyId: string;
  assemblyCode: string;
  assemblyName: string;
  /** Installed starter-catalog recipe id; null for manual assemblies. */
  recipeId: string | null;
  recipeVersion: number | null;
  wasteOverridePct: number | null;
  productionRateFactor: number | null;
  capturedAt: string;
  components: EstimateLineRecipeSnapshotComponent[];
}

export interface RecipeSnapshotAssemblyRow {
  id: string;
  code: string;
  name: string;
  installedRecipeId: string | null;
  installedRecipeVersion: number | null;
  wasteOverridePct: unknown;
  productionRateFactor: unknown;
}

export interface RecipeSnapshotItemRow {
  recipeComponentKey: string | null;
  costItemId: string | null;
  childAssemblyId: string | null;
  quantityPerUnit: unknown;
  costItem: { code: string; name: string; unitOfMeasure: string } | null;
  childAssembly: {
    installedRecipeId: string | null;
    installedRecipeVersion: number | null;
    unitOfMeasure: string;
  } | null;
}

function numberOrNull(value: unknown): number | null {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function buildRecipeSnapshot(
  assembly: RecipeSnapshotAssemblyRow,
  items: readonly RecipeSnapshotItemRow[],
  capturedAt: Date = new Date(),
): EstimateLineRecipeSnapshot {
  return {
    assemblyId: assembly.id,
    assemblyCode: assembly.code,
    assemblyName: assembly.name,
    recipeId: assembly.installedRecipeId,
    recipeVersion: assembly.installedRecipeVersion,
    wasteOverridePct: numberOrNull(assembly.wasteOverridePct),
    productionRateFactor: numberOrNull(assembly.productionRateFactor),
    capturedAt: capturedAt.toISOString(),
    components: items.map((item) => ({
      componentKey: item.recipeComponentKey,
      costItemId: item.costItemId,
      costItemCode: item.costItem?.code ?? null,
      costItemName: item.costItem?.name ?? null,
      childAssemblyId: item.childAssemblyId,
      childRecipeId: item.childAssembly?.installedRecipeId ?? null,
      childRecipeVersion: item.childAssembly?.installedRecipeVersion ?? null,
      quantityPerUnit: Number(item.quantityPerUnit),
      unitOfMeasure: item.costItem?.unitOfMeasure ?? item.childAssembly?.unitOfMeasure ?? null,
    })),
  };
}

/**
 * Defensive read of the persisted JSON: a malformed or legacy value
 * reads as null (no snapshot) rather than failing the estimate read.
 */
export function parseRecipeSnapshot(value: unknown): EstimateLineRecipeSnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.assemblyId !== "string" || !Array.isArray(row.components)) return null;
  const components: EstimateLineRecipeSnapshotComponent[] = [];
  for (const entry of row.components) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const component = entry as Record<string, unknown>;
    const quantityPerUnit = Number(component.quantityPerUnit);
    if (!Number.isFinite(quantityPerUnit)) return null;
    components.push({
      componentKey: stringOrNull(component.componentKey),
      costItemId: stringOrNull(component.costItemId),
      costItemCode: stringOrNull(component.costItemCode),
      costItemName: stringOrNull(component.costItemName),
      childAssemblyId: stringOrNull(component.childAssemblyId),
      childRecipeId: stringOrNull(component.childRecipeId),
      childRecipeVersion: numberOrNull(component.childRecipeVersion),
      quantityPerUnit,
      unitOfMeasure: stringOrNull(component.unitOfMeasure),
    });
  }
  return {
    assemblyId: row.assemblyId,
    assemblyCode: stringOrNull(row.assemblyCode) ?? "",
    assemblyName: stringOrNull(row.assemblyName) ?? "",
    recipeId: stringOrNull(row.recipeId),
    recipeVersion: numberOrNull(row.recipeVersion),
    wasteOverridePct: numberOrNull(row.wasteOverridePct),
    productionRateFactor: numberOrNull(row.productionRateFactor),
    capturedAt: stringOrNull(row.capturedAt) ?? "",
    components,
  };
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}
