import {
  assessSourceUpdate,
  D2_UNVERIFIED_LABEL,
  type SourceUpdateProposal,
} from "../modules/costbook/sourceUpdateGate";

const NOW = new Date("2026-12-24T12:00:00.000Z");

function proposal(overrides: Partial<SourceUpdateProposal> = {}): SourceUpdateProposal {
  return {
    family: "indot-cy2025",
    sourceIdentifier: "INDOT-CY2025-UNIT-PRICES",
    sourceVersion: "CY2025",
    sourceRegistered: true,
    provenanceStatus: "documented",
    stale: false,
    target: "reference-display",
    now: NOW,
    ...overrides,
  };
}

const approval = {
  approvedBy: "Estimator Example",
  approvedAt: "2026-12-24T11:00:00.000Z",
  sourceIdentifier: "INDOT-CY2025-UNIT-PRICES",
  sourceVersion: "CY2025",
  scopes: ["installed-mappings", "estimates"] as const,
  diffReviewed: true,
};

describe("source-update approval gate (#518, dark)", () => {
  it("blocks unregistered sources outright (ODOT today)", () => {
    const result = assessSourceUpdate(
      proposal({ family: "odot", sourceIdentifier: "ODOT-UNIT-PRICES", sourceRegistered: false })
    );
    expect(result.decision).toBe("block");
    expect(result.reasons.join(" ")).toMatch(/not registered/);
  });

  it("blocks benchmark evidence aimed at a direct cost leg", () => {
    for (const family of ["oes", "indot-cy2025"] as const) {
      const result = assessSourceUpdate(proposal({ family, target: "direct-cost-leg" }));
      expect(result.decision).toBe("block");
    }
  });

  it("blocks BuilderMuse candidate creation without verified provenance", () => {
    const result = assessSourceUpdate(
      proposal({ family: "buildermuse", target: "research-candidate" })
    );
    expect(result.decision).toBe("block");
    const verified = assessSourceUpdate(
      proposal({
        family: "buildermuse",
        target: "research-candidate",
        verifiedProvenanceAttached: true,
      })
    );
    expect(verified.decision).toBe("allow");
  });

  it("requires named approval before affecting installed mappings or estimates", () => {
    expect(assessSourceUpdate(proposal({ target: "installed-mappings" })).decision).toBe(
      "require-approval"
    );
    expect(assessSourceUpdate(proposal({ target: "estimates" })).decision).toBe(
      "require-approval"
    );
    expect(
      assessSourceUpdate(proposal({ target: "installed-mappings", approval })).decision
    ).toBe("allow");
  });

  it("rejects approvals for a different version, scope, or future timestamp", () => {
    const base = { target: "estimates" as const };
    expect(
      assessSourceUpdate(proposal({ ...base, approval: { ...approval, sourceVersion: "CY2026" } }))
        .decision
    ).toBe("require-approval");
    expect(
      assessSourceUpdate(
        proposal({ ...base, approval: { ...approval, scopes: ["installed-mappings"] } })
      ).decision
    ).toBe("require-approval");
    expect(
      assessSourceUpdate(
        proposal({ ...base, approval: { ...approval, approvedAt: "2026-12-25T00:00:00.000Z" } })
      ).decision
    ).toBe("require-approval");
    expect(
      assessSourceUpdate(proposal({ ...base, approval: { ...approval, diffReviewed: false } }))
        .decision
    ).toBe("require-approval");
  });

  it("labels unverified/stale data with the exact D2 label and blocks customer-facing use unreviewed", () => {
    const stale = assessSourceUpdate(proposal({ stale: true }));
    expect(stale.decision).toBe("allow");
    expect(stale.label).toBe(D2_UNVERIFIED_LABEL);
    expect(D2_UNVERIFIED_LABEL).toBe("unverified — reference data, confirm before quoting");

    const customer = assessSourceUpdate(
      proposal({ stale: true, target: "estimates", customerFacing: true })
    );
    expect(customer.decision).toBe("block");
    expect(customer.label).toBe(D2_UNVERIFIED_LABEL);

    const reviewed = assessSourceUpdate(
      proposal({ stale: true, target: "estimates", customerFacing: true, approval })
    );
    expect(reviewed.decision).toBe("allow");
    expect(reviewed.label).toBe(D2_UNVERIFIED_LABEL);
  });

  it("allows documented reference display without a label", () => {
    const result = assessSourceUpdate(proposal());
    expect(result.decision).toBe("allow");
    expect(result.label).toBeNull();
  });
});
