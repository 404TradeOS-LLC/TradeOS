import {
  buildTakeoffSourceKey,
  calculateTakeoffLine,
  calculateTakeoffRevision,
  verifyStoredTakeoffLines,
} from "../modules/project-takeoff/calculation";

describe("S065 takeoff calculation", () => {
  it("calculates rectangular area reproducibly with an inspectable formula", () => {
    const input = {
      key: "kitchen-floor",
      label: "Kitchen floor",
      method: "area_rect" as const,
      inputs: { lengthFt: 12, widthFt: 10, count: 2 },
    };
    const first = calculateTakeoffLine(input);
    const second = calculateTakeoffLine(input);
    expect(first).toEqual(second);
    expect(first.ok && first.line.quantity).toBe(240);
    expect(first.ok && first.line.unit).toBe("SF");
    expect(first.ok && first.line.family).toBe("area");
    expect(first.ok && first.line.formula).toBe("12 ft × 10 ft × 2 = 240 SF");
  });

  it("calculates linear runs, counts, and rectangular volume in CY", () => {
    const linear = calculateTakeoffLine({
      key: "baseboard",
      label: "Baseboard",
      method: "linear_run",
      inputs: { lengthFt: 14.5, runs: 4 },
    });
    expect(linear.ok && linear.line.quantity).toBe(58);
    expect(linear.ok && linear.line.unit).toBe("LF");

    const count = calculateTakeoffLine({
      key: "doors",
      label: "Doors",
      method: "count",
      inputs: { quantity: 6 },
    });
    expect(count.ok && count.line.quantity).toBe(6);
    expect(count.ok && count.line.unit).toBe("EA");

    const volume = calculateTakeoffLine({
      key: "slab",
      label: "Slab",
      method: "volume_rect",
      inputs: { lengthFt: 20, widthFt: 10, depthFt: 0.5 },
    });
    expect(volume.ok && volume.line.quantity).toBe(3.7037);
    expect(volume.ok && volume.line.unit).toBe("CY");
    expect(volume.ok && volume.line.formula).toContain("÷ 27");
  });

  it("accepts direct quantities only in takeoff units, lump sum exactly 1", () => {
    const roofing = calculateTakeoffLine({
      key: "roof",
      label: "Roof",
      method: "direct",
      inputs: { quantity: 18.5, unit: "SQ" },
    });
    expect(roofing.ok && roofing.line.family).toBe("area");

    for (const unit of ["HR", "TON", "GAL", "BOX"]) {
      const rejected = calculateTakeoffLine({
        key: "bad",
        label: "Bad",
        method: "direct",
        inputs: { quantity: 2, unit },
      });
      expect(rejected.ok).toBe(false);
    }

    const lumpSum = calculateTakeoffLine({
      key: "allowance",
      label: "Allowance",
      method: "direct",
      inputs: { quantity: 2, unit: "LS" },
    });
    expect(lumpSum.ok).toBe(false);
  });

  it("rejects missing, non-positive, and overflowing dimensions fail-closed", () => {
    expect(
      calculateTakeoffLine({ key: "a", label: "A", method: "area_rect", inputs: { lengthFt: 10 } }).ok,
    ).toBe(false);
    expect(
      calculateTakeoffLine({ key: "a", label: "A", method: "area_rect", inputs: { lengthFt: -1, widthFt: 2 } }).ok,
    ).toBe(false);
    expect(
      calculateTakeoffLine({
        key: "a",
        label: "A",
        method: "area_rect",
        inputs: { lengthFt: 100000, widthFt: 100000 },
      }).ok,
    ).toBe(false);
    expect(
      calculateTakeoffLine({ key: "a", label: "A", method: "linear_run", inputs: { lengthFt: 10, runs: 1.5 } }).ok,
    ).toBe(false);
  });

  it("calculates a revision all-or-nothing with unique keys", () => {
    const duplicate = calculateTakeoffRevision([
      { key: "same", label: "One", method: "count", inputs: { quantity: 1 } },
      { key: "same", label: "Two", method: "count", inputs: { quantity: 2 } },
    ]);
    expect(duplicate.ok).toBe(false);

    const empty = calculateTakeoffRevision([]);
    expect(empty.ok).toBe(false);

    const good = calculateTakeoffRevision([
      { key: "floor", label: "Floor", method: "area_rect", inputs: { lengthFt: 10, widthFt: 10 } },
      { key: "trim", label: "Trim", method: "linear_run", inputs: { lengthFt: 40 } },
    ]);
    expect(good.ok && good.lines.map((line) => line.quantity)).toEqual([100, 40]);
  });

  it("verifies stored lines against their entered inputs and catches drift", () => {
    const calculated = calculateTakeoffRevision([
      { key: "floor", label: "Floor", method: "area_rect", inputs: { lengthFt: 10, widthFt: 12 } },
    ]);
    if (!calculated.ok) throw new Error("fixture failed");
    expect(verifyStoredTakeoffLines(calculated.lines).ok).toBe(true);

    const drifted = calculated.lines.map((line) => ({ ...line, quantity: 999 }));
    const result = verifyStoredTakeoffLines(drifted);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons[0]).toContain("does not match its entered inputs");
  });

  it("builds provenance sourceKeys naming takeoff, revision, and line", () => {
    expect(buildTakeoffSourceKey("takeoff-1", 3, "kitchen-floor")).toBe(
      "takeoff:takeoff-1:r3:kitchen-floor",
    );
  });
});
