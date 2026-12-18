import {
  TRADEOS_ASSEMBLIES,
  getTradeosAssembly,
  searchTradeosAssemblies,
  tradeosAssembliesByTrade,
} from '../modules/costbook/tradeosAssemblies';
import {
  TRADEOS_ASSEMBLY_SOURCES,
  getTradeosAssemblySource,
} from '../modules/costbook/tradeosAssemblySources';

describe('TradeOS assembly library', () => {
  it('carries 88 assemblies across three batches', () => {
    expect(TRADEOS_ASSEMBLIES).toHaveLength(88);
    const batches = new Set(TRADEOS_ASSEMBLIES.map((a) => a.batch));
    expect(batches).toEqual(new Set(['pass1', 'pass2', 'batch2']));
  });

  it('has unique IDs and valid components throughout', () => {
    const ids = TRADEOS_ASSEMBLIES.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of TRADEOS_ASSEMBLIES) {
      expect(a.components.length).toBeGreaterThan(0);
      for (const c of a.components) {
        expect(c.quantityPerUnit).toBeGreaterThan(0);
        expect(c.key).toBeTruthy();
      }
      expect(a.productionHoursPerUnit).toBeGreaterThan(0);
    }
  });

  it('supports lookup by ID', () => {
    const a = getTradeosAssembly('framing-roof-truss-erection-24oc');
    expect(a?.name).toMatch(/truss/i);
    expect(a?.unitOfMeasure).toBe('SF');
    expect(getTradeosAssembly('nope')).toBeUndefined();
  });

  it('supports keyword search', () => {
    const hits = searchTradeosAssemblies('drywall');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) =>
      h.name.toLowerCase().includes('drywall') ||
      h.description.toLowerCase().includes('drywall') ||
      h.searchTerms.some((t) => t.toLowerCase().includes('drywall'))
    )).toBe(true);
  });

  it('filters by trade', () => {
    const roofing = tradeosAssembliesByTrade('Roofing');
    expect(roofing.length).toBeGreaterThan(0);
    expect(roofing.every((a) => a.trade === 'Roofing')).toBe(true);
  });

  it('carries original sources and new kitchen installation guidance with unique IDs', () => {
    expect(TRADEOS_ASSEMBLY_SOURCES).toHaveLength(72);
    expect(new Set(TRADEOS_ASSEMBLY_SOURCES.map((row) => row.sourceId)).size).toBe(72);
    expect(getTradeosAssemblySource('SRC-0050')?.sourceOrganization)
      .toBe('National Kitchen & Bath Association (NKBA)');
    expect(getTradeosAssemblySource('SRC-0069')?.sourceOrganization).toBe('The Home Depot');
    expect(getTradeosAssemblySource('SRC-0070')?.sourceOrganization).toBe('Formica Group');
    expect(getTradeosAssemblySource('SRC-0071')?.sourceOrganization).toBe('JELD-WEN');
    expect(getTradeosAssemblySource('SRC-0071')?.sourceDocumentTitle)
      .toMatch(/Vinyl Windows with Integral Nailing Fin.*JII001/);
    expect(getTradeosAssemblySource('SRC-0072')?.sourceOrganization).toBe('Clopay Corporation');
    expect(getTradeosAssemblySource('SRC-0073')?.sourceOrganization).toBe('GE Appliances');
    expect(getTradeosAssemblySource('SRC-0001')?.sourceName).toMatch(/OSHA/i);
    expect(getTradeosAssemblySource('SRC-9999')).toBeUndefined();
  });

  it('embeds no hardcoded selling prices', () => {
    const text = JSON.stringify(TRADEOS_ASSEMBLIES);
    // Dollar amounts like $12.99 would indicate embedded pricing
    expect(text).not.toMatch(/\$\d+\.\d{2}/);
  });

  it('requires a cabinet tier on every cabinet assembly (M9#38)', () => {
    const tiers = ['stock', 'quick-ship', 'semi-custom'] as const;
    const cabinetAssemblies = TRADEOS_ASSEMBLIES.filter((a) =>
      a.id.startsWith('cabinet-')
    );
    expect(cabinetAssemblies.length).toBeGreaterThan(0);
    for (const a of cabinetAssemblies) {
      expect(tiers).toContain(a.cabinetTier);
    }
    // Non-cabinet assemblies must not carry a tier.
    for (const a of TRADEOS_ASSEMBLIES.filter(
      (a) => !a.id.startsWith('cabinet-')
    )) {
      expect(a.cabinetTier).toBeUndefined();
    }
  });

  it('tiers the prehab base-cabinet assembly as stock (recommended default)', () => {
    expect(getTradeosAssembly('cabinet-base-kitchen-prehab')?.cabinetTier).toBe(
      'stock'
    );
  });
});
