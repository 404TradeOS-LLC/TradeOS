import { evaluateAthenaPermission } from "../modules/athena-permissions/policy";
import type { AthenaCapabilityRequest } from "../modules/athena-permissions/types";
import type { JobsService } from "../modules/jobs/service";

type FakeJobsService = Pick<JobsService, "getById">;

function fakeJobsService(assignedJobIds: string[], onGetById?: () => void): FakeJobsService {
  return {
    async getById(_orgId, jobId) {
      onGetById?.();
      if (!assignedJobIds.includes(jobId)) {
        throw new Error("not found");
      }
      return { id: jobId } as never;
    },
  };
}

const readCapability: AthenaCapabilityRequest = { kind: "context_provider", id: "test.read", requiredPermissions: ["crm.read"] };
const dispatchManageCapability: AthenaCapabilityRequest = { kind: "context_provider", id: "test.dispatch-read", requiredPermissions: ["dispatch.manage"] };

describe("evaluateAthenaPermission - role/permission matrix", () => {
  it.each(["owner", "admin", "dispatcher", "technician"] as const)("allows %s a capability every canonical role holds (crm.read)", async (rawRole) => {
    const decision = await evaluateAthenaPermission({ rawRole, orgId: "org-1", userId: "user-1", request: readCapability });

    expect(decision.decision).toBe("allow");
    expect(decision.reasonCode).toBe("athena_permission_allowed");
    expect(decision.role).toBe(rawRole);
    expect(decision.permissions).toContain("crm.read");
    expect(decision.deniedFields).toEqual([]);
  });

  it.each(["owner", "admin", "dispatcher"] as const)("allows %s a capability technicians lack (dispatch.manage)", async (rawRole) => {
    const decision = await evaluateAthenaPermission({ rawRole, orgId: "org-1", userId: "user-1", request: dispatchManageCapability });

    expect(decision.decision).toBe("allow");
  });

  it("denies technician a capability requiring dispatch.manage, listing the missing permission", async () => {
    const decision = await evaluateAthenaPermission({ rawRole: "technician", orgId: "org-1", userId: "user-1", request: dispatchManageCapability });

    expect(decision.decision).toBe("deny");
    expect(decision.reasonCode).toBe("athena_permission_denied_missing_permission");
    expect(decision.deniedFields).toEqual(["dispatch.manage"]);
  });

  it("normalizes a legacy role (estimator) to its canonical mapping before evaluating", async () => {
    const decision = await evaluateAthenaPermission({ rawRole: "estimator", orgId: "org-1", userId: "user-1", request: dispatchManageCapability });

    // estimator normalizes to dispatcher (app/domain/contracts.ts), which holds dispatch.manage.
    expect(decision.role).toBe("dispatcher");
    expect(decision.decision).toBe("allow");
  });
});

describe("evaluateAthenaPermission - risk-based approval classification", () => {
  it.each(["owner", "admin", "dispatcher", "technician"] as const)("allows %s a low-risk tool it has permission for", async (rawRole) => {
    const request: AthenaCapabilityRequest = { kind: "tool", id: "tradeos.test.read-tool", requiredPermissions: ["crm.read"], risk: "low" };
    const decision = await evaluateAthenaPermission({ rawRole, orgId: "org-1", userId: "user-1", request });

    expect(decision.decision).toBe("allow");
  });

  it.each(["medium", "high"] as const)("requires approval for a %s-risk tool even when permissions are granted", async (risk) => {
    const request: AthenaCapabilityRequest = { kind: "tool", id: "tradeos.test.risky-tool", requiredPermissions: ["crm.read"], risk };
    const decision = await evaluateAthenaPermission({ rawRole: "owner", orgId: "org-1", userId: "user-1", request });

    expect(decision.decision).toBe("approval_required");
    expect(decision.reasonCode).toBe(`athena_permission_approval_required_risk_${risk}`);
  });

  it("denies before ever reaching risk classification when permissions are missing", async () => {
    const request: AthenaCapabilityRequest = { kind: "tool", id: "tradeos.test.risky-tool", requiredPermissions: ["dispatch.manage"], risk: "high" };
    const decision = await evaluateAthenaPermission({ rawRole: "technician", orgId: "org-1", userId: "user-1", request });

    expect(decision.decision).toBe("deny");
    expect(decision.reasonCode).toBe("athena_permission_denied_missing_permission");
  });

  it("allows a non-tool capability regardless of any risk-shaped data on the request (no risk field exists on that variant)", async () => {
    const request: AthenaCapabilityRequest = { kind: "context_provider", id: "test.read", requiredPermissions: ["crm.read"] };
    const decision = await evaluateAthenaPermission({ rawRole: "owner", orgId: "org-1", userId: "user-1", request });

    expect(decision.decision).toBe("allow");
  });

  it("fails closed (deny) for a tool request missing risk classification from an unsafe/untyped caller, never defaulting to low", async () => {
    // Simulates a caller that bypasses AthenaToolCapabilityRequest's
    // required `risk` field (deserialized/untyped input) - proves the
    // runtime guard behind the type-level fix for a review finding on this
    // PR: an optional risk field previously let a tool request with no risk
    // classification default to "low" and be silently allowed.
    const request = { kind: "tool", id: "tradeos.test.risky-tool", requiredPermissions: ["crm.read"] } as unknown as AthenaCapabilityRequest;
    const decision = await evaluateAthenaPermission({ rawRole: "owner", orgId: "org-1", userId: "user-1", request });

    expect(decision.decision).toBe("deny");
    expect(decision.reasonCode).toBe("athena_permission_missing_risk_classification");
  });

  it("fails closed (deny) for a tool request with an invalid risk value", async () => {
    const request = { kind: "tool", id: "tradeos.test.risky-tool", requiredPermissions: ["crm.read"], risk: "critical" } as unknown as AthenaCapabilityRequest;
    const decision = await evaluateAthenaPermission({ rawRole: "owner", orgId: "org-1", userId: "user-1", request });

    expect(decision.decision).toBe("deny");
    expect(decision.reasonCode).toBe("athena_permission_missing_risk_classification");
  });
});

describe("evaluateAthenaPermission - job object-scope resolution", () => {
  it.each(["owner", "admin", "dispatcher"] as const)("grants %s org-wide 'member' access without calling JobsService.getById", async (rawRole) => {
    let called = false;
    const jobsService = fakeJobsService([], () => { called = true; });
    const request: AthenaCapabilityRequest = { kind: "context_provider", id: "test.dispatch-read", requiredPermissions: [], resourceRequest: { entityType: "job", entityId: "job-1" } };

    const decision = await evaluateAthenaPermission({ rawRole, orgId: "org-1", userId: "user-1", request, jobsService });

    expect(called).toBe(false);
    expect(decision.resourceScope).toEqual({ entityType: "job", entityId: "job-1", relationship: "member" });
    expect(decision.decision).toBe("allow");
  });

  it("grants a technician 'assignee' scope for a job JobsService confirms they can access", async () => {
    const jobsService = fakeJobsService(["job-1"]);
    const request: AthenaCapabilityRequest = { kind: "context_provider", id: "test.dispatch-read", requiredPermissions: [], resourceRequest: { entityType: "job", entityId: "job-1" } };

    const decision = await evaluateAthenaPermission({ rawRole: "technician", orgId: "org-1", userId: "user-1", request, jobsService });

    expect(decision.resourceScope).toEqual({ entityType: "job", entityId: "job-1", relationship: "assignee" });
    expect(decision.decision).toBe("allow");
  });

  it("denies a technician access to a job JobsService.getById rejects (out of scope/RLS-filtered)", async () => {
    const jobsService = fakeJobsService(["job-1"]);
    const request: AthenaCapabilityRequest = { kind: "context_provider", id: "test.dispatch-read", requiredPermissions: [], resourceRequest: { entityType: "job", entityId: "job-9" } };

    const decision = await evaluateAthenaPermission({ rawRole: "technician", orgId: "org-1", userId: "user-1", request, jobsService });

    expect(decision.resourceScope).toEqual({ entityType: "job", entityId: "job-9", relationship: "none" });
    expect(decision.decision).toBe("deny");
    expect(decision.reasonCode).toBe("athena_permission_object_scope_denied");
  });

  it("does not resolve object scope at all when the permission check already denied", async () => {
    let called = false;
    const jobsService = fakeJobsService(["job-1"], () => { called = true; });
    const request: AthenaCapabilityRequest = { kind: "context_provider", id: "test.dispatch-read", requiredPermissions: ["dispatch.manage"], resourceRequest: { entityType: "job", entityId: "job-1" } };

    const decision = await evaluateAthenaPermission({ rawRole: "technician", orgId: "org-1", userId: "user-1", request, jobsService });

    expect(called).toBe(false);
    expect(decision.decision).toBe("deny");
    expect(decision.resourceScope).toBeUndefined();
  });
});

describe("evaluateAthenaPermission - confirmationPolicy wiring (audit finding 14, dark)", () => {
  const tool = (overrides: Record<string, unknown> = {}): AthenaCapabilityRequest =>
    ({ kind: "tool", id: "tradeos.test.mutating-tool", requiredPermissions: ["crm.read"], risk: "low", ...overrides }) as AthenaCapabilityRequest;

  it.each(["contextual", "always"] as const)("armed default: %s low-risk tool is allowed with gating absent or off (Dec 4 no-approval posture)", async (confirmationPolicy) => {
    for (const confirmationPolicyEnabled of [undefined, false]) {
      const decision = await evaluateAthenaPermission({ rawRole: "owner", orgId: "org-1", userId: "user-1", request: tool({ confirmationPolicy, confirmationPolicyEnabled }) });
      expect(decision.decision).toBe("allow");
      expect(decision.reasonCode).toBe("athena_permission_allowed");
    }
  });

  it.each(["contextual", "always"] as const)("enabled: %s low-risk tool requires approval", async (confirmationPolicy) => {
    const decision = await evaluateAthenaPermission({ rawRole: "owner", orgId: "org-1", userId: "user-1", request: tool({ confirmationPolicy, confirmationPolicyEnabled: true }) });
    expect(decision.decision).toBe("approval_required");
    expect(decision.reasonCode).toBe(`athena_permission_approval_required_confirmation_${confirmationPolicy}`);
  });

  it("enabled: 'never' low-risk tool still allows", async () => {
    const decision = await evaluateAthenaPermission({ rawRole: "owner", orgId: "org-1", userId: "user-1", request: tool({ confirmationPolicy: "never", confirmationPolicyEnabled: true }) });
    expect(decision.decision).toBe("allow");
    expect(decision.reasonCode).toBe("athena_permission_allowed");
  });

  it("enabled: missing or invalid declaration fails closed (deny), never a silent allow", async () => {
    for (const confirmationPolicy of [undefined, "sometimes"]) {
      const decision = await evaluateAthenaPermission({ rawRole: "owner", orgId: "org-1", userId: "user-1", request: tool({ confirmationPolicy, confirmationPolicyEnabled: true }) });
      expect(decision.decision).toBe("deny");
      expect(decision.reasonCode).toBe("athena_permission_missing_confirmation_policy");
    }
  });

  it("enabled: permission denial and medium/high risk classification are unchanged", async () => {
    const denied = await evaluateAthenaPermission({ rawRole: "technician", orgId: "org-1", userId: "user-1", request: tool({ requiredPermissions: ["dispatch.manage"], confirmationPolicy: "always", confirmationPolicyEnabled: true }) });
    expect(denied.decision).toBe("deny");
    expect(denied.reasonCode).toBe("athena_permission_denied_missing_permission");
    const risky = await evaluateAthenaPermission({ rawRole: "owner", orgId: "org-1", userId: "user-1", request: tool({ risk: "high", confirmationPolicy: "never", confirmationPolicyEnabled: true }) });
    expect(risky.decision).toBe("approval_required");
    expect(risky.reasonCode).toBe("athena_permission_approval_required_risk_high");
  });
});
