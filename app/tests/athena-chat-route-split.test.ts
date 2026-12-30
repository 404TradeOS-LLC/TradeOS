import express from "express";
import request from "supertest";

// Fluid PR-4 (Lever 3 transaction split) route coverage.
//
// POST /chat must run OUTSIDE the request-scoped RLS transaction (mounted
// before databaseSession) so the Gemini wait holds no pool connection, while
// every other Athena route stays behind databaseSession. S094: GET
// /capabilities is configuration-only (no database read), so it also mounts
// before databaseSession instead of paying an empty RLS transaction on
// every app-shell load. These tests prove the mount order by running the
// real routers with a spying databaseSession: chat and capabilities never
// enter it, approvals still does.

const handleRequest = jest.fn();
const isAthenaKernelEnabled = jest.fn(() => true);
const auditRecord = jest.fn(async () => undefined);
const hasTerminalEvent = jest.fn(() => false);

jest.mock("../modules/athena-kernel/service", () => ({
  ATHENA_MAX_MESSAGE_LENGTH: 4000,
  AthenaKernelService: jest.fn().mockImplementation(() => ({ handleRequest })),
}));

jest.mock("../modules/athena-kernel/flags", () => ({
  isAthenaKernelEnabled,
  isAthenaWebResearchEnabled: () => false,
  isAthenaTrustRailEnabled: () => false,
}));

// ASC-004: capabilities now answers from resolveAthenaConfiguration, not
// from the isAthenaKernelEnabled flag the chat route still uses. Pin the
// configuration the same way (kernel enabled, fake provider effective) so
// this mount-order test stays deterministic and independent of env.
jest.mock("../modules/athena-kernel/configuration", () => ({
  resolveAthenaConfiguration: jest.fn(() => ({
    version: 1,
    flags: {
      kernelEnabled: true,
      providerMode: "fake",
      draftResponsesEnabled: true,
      telemetryEnabled: true,
      costTrackingEnabled: true,
      routerPlannerEnabled: false,
      actionEngineEnabled: false,
      observabilityEnabled: false,
      webResearchEnabled: false,
      confirmationPolicyEnabled: false,
      formulaRegistryEnabled: false,
      trustRailEnabled: false,
    },
    dailySpendCapUsd: 1,
    draftCapability: { state: "effective", provider: "fake" },
  })),
}));

jest.mock("../modules/athena-audit/store", () => ({
  createPrismaAthenaAuditStore: jest.fn(() => ({ record: auditRecord })),
  createTerminalTrackingAthenaAuditStore: jest.fn(() => ({
    record: auditRecord,
    hasTerminalEvent,
  })),
}));

jest.mock("../backend/controllers/athenaApprovals.controller", () => ({
  athenaApprovalsController: {
    list: jest.fn((_req: unknown, res: { json: (body: unknown) => void }) => res.json([])),
    get: jest.fn(),
    submit: jest.fn(),
    review: jest.fn(),
  },
}));

import { athenaCapabilitiesRouter, athenaChatRouter, athenaRouter } from "../backend/routes/athena.routes";

const databaseSessionSpy = jest.fn((_req: unknown, _res: unknown, next: () => void) => next());

function buildApp() {
  const app = express();
  app.use(express.json());
  // Stands in for the real requireAuth: the chat controller reads req.auth
  // and req.orgId, never the request body, for the actor.
  app.use("/api/v1", (req, _res, next) => {
    (req as unknown as { auth: unknown }).auth = { userId: "user-1", orgId: "org-1", role: "owner" };
    (req as unknown as { orgId: string }).orgId = "org-1";
    next();
  });
  // Same order as app/backend/server.ts: chat before databaseSession, the
  // remaining Athena routes after it.
  app.use("/api/v1/athena", athenaChatRouter);
  app.use("/api/v1/athena", athenaCapabilitiesRouter);
  app.use("/api/v1", databaseSessionSpy);
  app.use("/api/v1/athena", athenaRouter);
  return app;
}

describe("Athena chat route split (Fluid PR-4)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    handleRequest.mockResolvedValue({
      success: true,
      state: "succeeded",
      executionId: "exec-1",
      traceId: "trace-1",
      summary: "ok",
      message: "ok",
      warnings: [],
      followUps: [],
      telemetry: { traceId: "trace-1", executionId: "exec-1" },
    });
  });

  it("runs POST /chat without entering databaseSession", async () => {
    const app = buildApp();

    const response = await request(app)
      .post("/api/v1/athena/chat")
      .send({ message: "What is the status of this project?" });

    expect(response.status).toBe(200);
    expect(handleRequest).toHaveBeenCalledTimes(1);
    expect(handleRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: expect.objectContaining({ userId: "user-1", orgId: "org-1", role: "owner" }),
      })
    );
    // The whole point of the split: the chat request never opens the
    // request-scoped RLS transaction, so a slow provider call cannot hold
    // its pool connection or reach RLS_TRANSACTION_TIMEOUT_MS.
    expect(databaseSessionSpy).not.toHaveBeenCalled();
  });

  it("runs GET /capabilities without entering databaseSession (S094)", async () => {
    const app = buildApp();

    const response = await request(app).get("/api/v1/athena/capabilities");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      kernelEnabled: true,
      draftConfiguration: { version: 1, state: "effective", provider: "fake" },
      transport: { conversationsEnabled: false, manualDiscountEnabled: false, materialIntakeLiveExtractionEnabled: false, photoIntakeEnabled: false, talkthroughEstimateEnabled: false, trustRailEnabled: false, voiceEnabled: false, webResearchEnabled: false },
    });
    expect(handleRequest).not.toHaveBeenCalled();
    expect(databaseSessionSpy).not.toHaveBeenCalled();
  });

  it("still runs the database-backed Athena routes behind databaseSession", async () => {
    const app = buildApp();

    const response = await request(app).get("/api/v1/athena/approvals");

    expect(response.status).toBe(200);
    expect(databaseSessionSpy).toHaveBeenCalledTimes(1);
  });
});
