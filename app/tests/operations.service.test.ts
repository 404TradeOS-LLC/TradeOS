import { createOperationsService } from "../modules/operations/service";
import type { OperationsStore } from "../modules/operations/store";
import { OperatorError, type OperatorActor, type OperatorAuditInput } from "../modules/operations/types";

// S077 operator service: authorization, flag gating, terminal-email
// no-resend, single-flight replay refusal, and audit completeness, against
// an in-memory store seam (RLS/definer behavior is integration-tested).
const ORG = "org-a";
const owner: OperatorActor = { userId: "user-owner", orgId: ORG, role: "owner" };
const admin: OperatorActor = { userId: "user-admin", orgId: ORG, role: "admin" };
const dispatcher: OperatorActor = { userId: "user-disp", orgId: ORG, role: "dispatcher" };
const technician: OperatorActor = { userId: "user-tech", orgId: ORG, role: "technician" };

function emailRow(status: string) {
  return {
    id: "email-1", kind: "team_invite", status, attempts: 5,
    nextAttemptAt: new Date().toISOString(), firstAttemptAt: null,
    lastFailureCode: status === "dead_letter" ? "provider_rejected" : null,
    providerMessageId: null, sentAt: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    reviewed: false,
    reissuance: status === "dead_letter" || status === "sent"
      ? { path: "/settings", warning: "re-issuance revokes the prior link" }
      : null,
  };
}

function makeStore(overrides: Partial<OperationsStore> = {}) {
  const audits: OperatorAuditInput[] = [];
  const store: OperationsStore = {
    listEmailOutbox: async () => [emailRow("pending")],
    getEmailOutbox: async () => emailRow("pending"),
    makeEmailDue: async () => true,
    listAthenaDeliveries: async () => [],
    listAthenaDeadLetters: async () => [],
    getAthenaDeadLetter: async () => ({
      id: "dl-1", deliveryId: "d-1", eventId: "e-1", eventType: "job.created",
      subscriberId: "sub-1", failureReason: "subscriber_handler_failed",
      attemptCount: 5, createdAt: new Date().toISOString(),
      resolvedAt: null, resolution: null, replayDeliveryId: null,
      payloadSnapshot: { jobId: "j-1" },
    }),
    listJobRuns: async () => [],
    recordAudit: async (input) => { audits.push(input); },
    hasMarkReviewed: async () => audits.some((a) => a.action === "mark_reviewed"),
    reviewedTargetIds: async () => new Set(),
    ...overrides,
  };
  return { store, audits };
}

function makeService(store: OperationsStore, env: NodeJS.ProcessEnv = { OPERATOR_CONTROLS_MUTATIONS_ENABLED: "true" }) {
  return createOperationsService({
    store,
    env,
    withSession: async (operation) => operation(),
    dispatchEmailRow: async () => ({
      claimed: 1, sent: 1, retryScheduled: 0, deadLettered: 0, released: 0, skippedConfiguration: false,
    }),
    replayAthenaDeadLetter: async () => ({ id: "replay-1", status: "pending" }),
    dispatchAthenaDue: async () => ({ processed: 1, succeeded: 1, failed: 0, deadLettered: 0, alreadyClaimed: 0 }),
    rerunSupplierSync: async () => [
      {
        spec: { orgId: ORG, userId: "u", supplierId: "s" },
        status: "succeeded", attempt: 1, correlationId: "c-1",
        result: { proposed: 2, skipped: 1 },
      },
    ],
  });
}

describe("operations service authorization", () => {
  it.each([dispatcher, technician])("denies $role reads and mutations", async (actor) => {
    const { store } = makeStore();
    const service = makeService(store);
    await expect(service.listEmailOutbox(actor, {})).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.dispatchEmailNow(actor, "email-1")).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.replayAthenaDeadLetter(actor, "dl-1")).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.rerunSupplierSync(actor)).rejects.toMatchObject({ statusCode: 403 });
  });

  it.each([owner, admin])("allows $role reads", async (actor) => {
    const { store } = makeStore();
    await expect(makeService(store).listEmailOutbox(actor, {})).resolves.toMatchObject({ rows: [{ id: "email-1" }] });
  });

  it("flag-gates mutations but not reads", async () => {
    const { store } = makeStore();
    const service = makeService(store, {});
    await expect(service.listEmailOutbox(owner, {})).resolves.toBeDefined();
    await expect(service.dispatchEmailNow(owner, "email-1")).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.markEmailReviewed(owner, "email-1")).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.replayAthenaDeadLetter(owner, "dl-1")).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.rerunSupplierSync(owner)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("operations email controls", () => {
  it("dispatch-now makes a pending row due, dispatches once, and audits", async () => {
    const { store, audits } = makeStore({
      getEmailOutbox: jest.fn()
        .mockResolvedValueOnce(emailRow("pending"))
        .mockResolvedValueOnce(emailRow("sent")),
    });
    const result = await makeService(store).dispatchEmailNow(owner, "email-1");
    expect(result).toMatchObject({ beforeStatus: "pending", afterStatus: "sent" });
    expect(audits).toEqual([
      expect.objectContaining({ action: "dispatch_now", outcome: "succeeded", actor: owner }),
    ]);
  });

  it.each(["dead_letter", "sent", "sending"])("refuses dispatch-now for %s rows and audits the refusal", async (status) => {
    const { store, audits } = makeStore({ getEmailOutbox: async () => emailRow(status) });
    await expect(makeService(store).dispatchEmailNow(owner, "email-1")).rejects.toMatchObject({ statusCode: 409 });
    expect(audits).toEqual([expect.objectContaining({ action: "dispatch_now", outcome: "refused" })]);
  });

  it("cross-org / missing email row is a 404 with no audit", async () => {
    const { store, audits } = makeStore({ getEmailOutbox: async () => null });
    await expect(makeService(store).dispatchEmailNow(owner, "email-x")).rejects.toBeInstanceOf(OperatorError);
    await expect(makeService(store).markEmailReviewed(owner, "email-x")).rejects.toMatchObject({ statusCode: 404 });
    expect(audits).toEqual([]);
  });

  it("mark-reviewed is idempotent and returns re-issuance guidance, never a resend", async () => {
    const { store, audits } = makeStore({ getEmailOutbox: async () => emailRow("dead_letter") });
    const service = makeService(store);
    const first = await service.markEmailReviewed(admin, "email-1");
    expect(first).toMatchObject({ reviewed: true, alreadyReviewed: false });
    expect(first.reissuance?.warning).toContain("revokes the prior link");
    const second = await service.markEmailReviewed(admin, "email-1");
    expect(second.alreadyReviewed).toBe(true);
    expect(audits.filter((a) => a.action === "mark_reviewed")).toHaveLength(1);
  });

  it("mark-reviewed refuses non-terminal rows", async () => {
    const { store } = makeStore();
    await expect(makeService(store).markEmailReviewed(owner, "email-1")).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("operations athena controls", () => {
  it("replays an unresolved dead letter once and audits", async () => {
    const { store, audits } = makeStore();
    const result = await makeService(store).replayAthenaDeadLetter(owner, "dl-1");
    expect(result).toEqual({ deadLetterId: "dl-1", replayDeliveryId: "replay-1", status: "pending" });
    expect(audits).toEqual([
      expect.objectContaining({ action: "replay", outcome: "succeeded", metadata: { replayDeliveryId: "replay-1" } }),
    ]);
  });

  it("refuses a second replay of a resolved dead letter and audits the refusal", async () => {
    const { store, audits } = makeStore({
      getAthenaDeadLetter: async () => ({
        id: "dl-1", deliveryId: "d-1", eventId: "e-1", eventType: "job.created",
        subscriberId: "sub-1", failureReason: "subscriber_handler_failed",
        attemptCount: 5, createdAt: new Date().toISOString(),
        resolvedAt: new Date().toISOString(), resolution: "replayed", replayDeliveryId: "replay-1",
      }),
    });
    await expect(makeService(store).replayAthenaDeadLetter(owner, "dl-1")).rejects.toMatchObject({ statusCode: 409 });
    expect(audits).toEqual([expect.objectContaining({ action: "replay", outcome: "refused" })]);
  });

  it("audits dead-letter detail inspect (payload snapshot view)", async () => {
    const { store, audits } = makeStore();
    const row = await makeService(store).getAthenaDeadLetter(owner, "dl-1");
    expect(row.payloadSnapshot).toEqual({ jobId: "j-1" });
    expect(audits).toEqual([expect.objectContaining({ action: "inspect", outcome: "succeeded" })]);
  });

  it("dispatch-now is own-org and audited", async () => {
    const { store, audits } = makeStore();
    const summary = await makeService(store).dispatchAthenaNow(admin);
    expect(summary.succeeded).toBe(1);
    expect(audits).toEqual([
      expect.objectContaining({ seam: "athena_events", action: "dispatch_now", targetId: ORG }),
    ]);
  });
});

describe("operations supplier rerun", () => {
  it("summarizes outcomes and audits", async () => {
    const { store, audits } = makeStore();
    const summary = await makeService(store).rerunSupplierSync(owner);
    expect(summary).toEqual({ targets: 1, succeeded: 1, failed: 0, proposed: 2, skipped: 1 });
    expect(audits).toEqual([
      expect.objectContaining({ seam: "supplier_sync", action: "rerun", outcome: "succeeded" }),
    ]);
  });
});
