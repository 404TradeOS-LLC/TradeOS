import {
  canTransitionProjectStatus,
  hasAnyPermission,
  hasPermission,
  normalizeEstimateStatus,
  normalizeProjectStatus,
  normalizeProposalStatus,
  canTransitionProposalStatus,
} from "../domain";

describe("Project lifecycle compatibility", () => {
  it("normalizes historical project aliases without changing the canonical vocabulary", () => {
    expect(normalizeProjectStatus("proposal_draft")).toBe("estimating");
    expect(normalizeProjectStatus("proposal_sent")).toBe("estimating");
    expect(normalizeProjectStatus("accepted")).toBe("awarded");
    expect(normalizeProjectStatus("in_production")).toBe("active");
  });

  it("keeps proposal-driven canonical project progression valid", () => {
    expect(canTransitionProjectStatus("lead", "estimating")).toBe(true);
    expect(canTransitionProjectStatus("estimating", "awarded")).toBe(true);
    expect(canTransitionProjectStatus("awarded", "active")).toBe(true);
    expect(canTransitionProjectStatus("lead", "awarded")).toBe(false);
  });

  it("lets an awarded project complete directly (small jobs finish without an active phase)", () => {
    // Dec 11, 2026 defect: demo projects stuck at Awarded with paid invoices
    // could not be set Completed — the transition map only allowed
    // active -> completed, so the API 409 crashed the project page.
    expect(canTransitionProjectStatus("awarded", "completed")).toBe(true);
    expect(canTransitionProjectStatus("active", "completed")).toBe(true);
    // Not-yet-won projects still cannot jump straight to completed.
    expect(canTransitionProjectStatus("lead", "completed")).toBe(false);
    expect(canTransitionProjectStatus("estimating", "completed")).toBe(false);
  });
});

describe("Estimate lifecycle compatibility", () => {
  it("keeps sent canonical instead of collapsing it into ready", () => {
    expect(normalizeEstimateStatus("sent")).toBe("sent");
    expect(normalizeEstimateStatus("rejected")).toBe("declined");
  });
});

describe("Proposal lifecycle compatibility", () => {
  it("normalizes historical rejection while keeping canonical decline transitions", () => {
    expect(normalizeProposalStatus("rejected")).toBe("declined");
    expect(normalizeProposalStatus("declined")).toBe("declined");
    expect(canTransitionProposalStatus("sent", "declined")).toBe(true);
    expect(canTransitionProposalStatus("viewed", "declined")).toBe(true);
  });
});

// This exact permission triple is what backend/requestContext.ts's
// requireOrgAdmin() checks (team.manage / company.manage / settings.manage),
// and it's now also the gate the Brand Studio asset-upload server action
// (web/src/app/actions/settings.ts) mirrors on the frontend before writing to
// Supabase Storage. No test exercised hasAnyPermission with this specific
// triple before this file existed.
const orgAdminPermissions = ["team.manage", "company.manage", "settings.manage"] as const;

describe("hasAnyPermission", () => {
  it("grants owner and admin the team.manage/company.manage/settings.manage triple", () => {
    expect(hasAnyPermission("owner", orgAdminPermissions)).toBe(true);
    expect(hasAnyPermission("admin", orgAdminPermissions)).toBe(true);
  });

  it("denies technician, the least-privileged canonical role, that same triple", () => {
    expect(hasAnyPermission("technician", orgAdminPermissions)).toBe(false);
  });

  it("grants legacy roles that map to one of the permissions (dispatcher, estimator)", () => {
    expect(hasAnyPermission("dispatcher", orgAdminPermissions)).toBe(true);
    expect(hasAnyPermission("estimator", orgAdminPermissions)).toBe(true);
  });

  it("denies the legacy viewer role, which has none of the three permissions", () => {
    expect(hasAnyPermission("viewer", orgAdminPermissions)).toBe(false);
  });

  it("falls back to technician-level access (denied) for an unrecognized role string", () => {
    expect(hasAnyPermission("not-a-real-role", orgAdminPermissions)).toBe(false);
  });

  it("returns true as soon as any single permission in the list is granted", () => {
    // technician only has crm.read/billing.read/notes.write/activity.read,
    // but settings.manage is not one of them -- mixing in a permission it
    // does have (crm.read) should still short-circuit to true.
    expect(hasAnyPermission("technician", ["settings.manage", "crm.read"])).toBe(true);
  });

  it("agrees with hasPermission for each permission in the triple, for every supported role", () => {
    const roles = ["owner", "admin", "dispatcher", "technician", "estimator", "viewer"] as const;
    for (const role of roles) {
      const expected = orgAdminPermissions.some((permission) => hasPermission(role, permission));
      expect(hasAnyPermission(role, orgAdminPermissions)).toBe(expected);
    }
  });
});

describe("Costbook permissions", () => {
  it("grants owner and admin full Costbook access", () => {
    for (const role of ["owner", "admin"] as const) {
      expect(hasPermission(role, "costbook.read")).toBe(true);
      expect(hasPermission(role, "costbook.write")).toBe(true);
      expect(hasPermission(role, "costbook.manage")).toBe(true);
    }
  });

  it("grants dispatcher, technician, and legacy estimator read-only Costbook access", () => {
    for (const role of ["dispatcher", "technician", "estimator"] as const) {
      expect(hasPermission(role, "costbook.read")).toBe(true);
      expect(hasPermission(role, "costbook.write")).toBe(false);
      expect(hasPermission(role, "costbook.manage")).toBe(false);
    }
  });

  it("denies Costbook access to legacy viewers", () => {
    for (const role of ["viewer"] as const) {
      expect(hasPermission(role, "costbook.read")).toBe(false);
      expect(hasPermission(role, "costbook.write")).toBe(false);
      expect(hasPermission(role, "costbook.manage")).toBe(false);
    }
  });
});
