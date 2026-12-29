import { requireOrgAccess, requireOrgAdmin, requireRoles } from "../backend/requestContext";

describe("requestContext org guards", () => {
  it("rejects cross-organization member management", () => {
    const req = {
      auth: {
        userId: "user-1",
        orgId: "org-1",
        role: "owner",
      },
    };

    expect(() => requireOrgAccess(req as never, "org-2")).toThrow("Cross-organization access is not allowed");
  });

  it("allows access within the authenticated organization", () => {
    const req = {
      auth: {
        userId: "user-1",
        orgId: "org-1",
        role: "admin",
      },
    };

    expect(requireOrgAccess(req as never, "org-1")).toMatchObject({
      userId: "user-1",
      orgId: "org-1",
      role: "admin",
    });
  });

  it("blocks dispatcher/technician from admin-only routes (scheduler-only)", () => {
    const dispatcherReq = {
      auth: {
        userId: "user-2",
        orgId: "org-1",
        role: "dispatcher",
      },
    };
    const technicianReq = {
      auth: {
        userId: "user-3",
        orgId: "org-1",
        role: "technician",
      },
    };

    expect(() => requireOrgAdmin(dispatcherReq as never)).toThrow("Admin access required");
    expect(() => requireOrgAdmin(technicianReq as never)).toThrow("Admin access required");
    expect(requireRoles(technicianReq as never, ["owner", "dispatcher", "technician"])).toMatchObject({ role: "technician" });
  });
});
