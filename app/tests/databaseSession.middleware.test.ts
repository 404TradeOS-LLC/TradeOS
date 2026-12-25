import express from "express";
import { EventEmitter } from "node:events";
import request from "supertest";

const mockPrisma = { $transaction: jest.fn() };
const transaction = { $queryRaw: jest.fn().mockResolvedValue([]) };

const mockFanoutPrisma = { $transaction: jest.fn() };
const mockNextFanoutPoolClient = jest.fn(() => mockFanoutPrisma);
jest.mock("../db/client", () => ({
  basePrisma: mockPrisma,
  nextFanoutPoolClient: mockNextFanoutPoolClient,
}));

import { getRequestDatabaseClient } from "../db/requestSession";
import type { AuthContext } from "../backend/auth/context";
import { AuthedRequest } from "../backend/middleware/auth";
import { databaseSession, isFanoutGet } from "../backend/middleware/databaseSession";
import { ApiError, errorHandler } from "../backend/middleware/errorHandler";

function buildApp(handler: express.RequestHandler) {
  const app = express();
  app.get(
    "/transaction",
    (req, _res, next) => {
      (req as AuthedRequest).auth = { userId: "user-1", orgId: "org-1", role: "owner" } as AuthContext;
      next();
    },
    databaseSession,
    handler
  );
  app.use(errorHandler);
  return app;
}

function trackTransactionOutcome() {
  let outcome: "committed" | "rolled back" | undefined;
  let settle!: () => void;
  const settled = new Promise<void>((resolve) => { settle = resolve; });

  mockPrisma.$transaction.mockImplementation(async (operation: (tx: typeof transaction) => Promise<unknown>) => {
    try {
      const result = await operation(transaction);
      outcome = "committed";
      return result;
    } catch (error) {
      outcome = "rolled back";
      throw error;
    } finally {
      settle();
    }
  });

  return { settled, getOutcome: () => outcome };
}

describe("databaseSession middleware transaction lifecycle", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("rolls back the request transaction when a handler returns an error response", async () => {
    const tracked = trackTransactionOutcome();
    const response = await request(buildApp((_req, _res, next) => next(new ApiError(409, "Proposal changed"))))
      .get("/transaction");

    expect(response.status).toBe(409);
    await tracked.settled;
    expect(tracked.getOutcome()).toBe("rolled back");
  });

  it("commits the request transaction after a successful response", async () => {
    const tracked = trackTransactionOutcome();
    const response = await request(buildApp((_req, res) => { res.status(200).json({ ok: true }); }))
      .get("/transaction");

    expect(response.status).toBe(200);
    await tracked.settled;
    expect(tracked.getOutcome()).toBe("committed");
  });

  it("keeps the handler inside the request transaction", async () => {
    const tracked = trackTransactionOutcome();
    let handlerTransaction: unknown;
    await request(buildApp((_req, res) => {
      handlerTransaction = getRequestDatabaseClient();
      res.status(200).end();
    })).get("/transaction");

    await tracked.settled;
    expect(handlerTransaction).toBe(transaction);
    expect(tracked.getOutcome()).toBe("committed");
  });

  it("rolls back when the client closes before the response finishes", async () => {
    const tracked = trackTransactionOutcome();
    const response = Object.assign(new EventEmitter(), {
      statusCode: 200,
      headersSent: false,
      destroyed: true,
      writableFinished: false,
    }) as unknown as express.Response;
    const req = { auth: { userId: "user-1", orgId: "org-1", role: "owner" } } as AuthedRequest;
    const next = jest.fn();

    databaseSession(req, response, next);
    await new Promise<void>((resolve) => setImmediate(resolve));
    response.emit("close");
    await tracked.settled;

    expect(tracked.getOutcome()).toBe("rolled back");
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
  });
});

describe("databaseSession S094 read fan-out pool selection", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFanoutPrisma.$transaction.mockImplementation(
      async (operation: (tx: typeof transaction) => Promise<unknown>) => operation(transaction),
    );
    mockPrisma.$transaction.mockImplementation(
      async (operation: (tx: typeof transaction) => Promise<unknown>) => operation(transaction),
    );
  });

  it("allowlist is GET-only and exact-path", () => {
    expect(isFanoutGet("GET", "/api/v1/jobs?scheduledFrom=x")).toBe(true);
    expect(isFanoutGet("GET", "/api/v1/jobs/dispatch-summary")).toBe(true);
    expect(isFanoutGet("GET", "/api/v1/settings")).toBe(true);
    expect(isFanoutGet("POST", "/api/v1/jobs")).toBe(false);
    expect(isFanoutGet("PATCH", "/api/v1/settings")).toBe(false);
    expect(isFanoutGet("GET", "/api/v1/jobs/some-id")).toBe(false);
    expect(isFanoutGet("GET", "/api/v1/customers")).toBe(false);
  });

  it("S102 due-billing-milestones queue GET cycles with the sibling queues", () => {
    // Added to Today's fan-out by S102 (#1604) after round 3 froze the
    // allowlist; exact-path GET only — the milestone writes are distinct
    // POST paths and stay on the shared pool.
    expect(isFanoutGet("GET", "/api/v1/billing-milestones/due?limit=50")).toBe(true);
    expect(isFanoutGet("POST", "/api/v1/billing-milestones/due")).toBe(false);
    expect(isFanoutGet("POST", "/api/v1/billing-milestones/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d/bill")).toBe(false);
    expect(isFanoutGet("POST", "/api/v1/billing-milestones/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d/mark-due")).toBe(false);
    expect(isFanoutGet("POST", "/api/v1/billing-milestones/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d/waive")).toBe(false);
    expect(isFanoutGet("GET", "/api/v1/billing-milestones")).toBe(false);
  });

  it("read-after-write-sensitive Today GETs stay on the shared pool", () => {
    // Write response finishes before commit; redirected reads must
    // queue behind the write on the shared pool (CodeRabbit #1602).
    expect(isFanoutGet("GET", "/api/v1/projects?limit=1")).toBe(false);
    expect(isFanoutGet("GET", "/api/v1/projects/assigned-job-tasks?limit=50")).toBe(false);
    expect(isFanoutGet("GET", "/api/v1/onboarding/state")).toBe(false);
    // S094 bootstrap aggregate: shared pool until staging re-proves
    // read-after-write ordering for the collapsed Today read.
    expect(isFanoutGet("GET", "/api/v1/today/bootstrap")).toBe(false);
    expect(isFanoutGet("GET", "/api/v1/projects/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d")).toBe(false);
    // Writes and nested project sub-resources stay on the shared pool.
    expect(isFanoutGet("POST", "/api/v1/projects")).toBe(false);
    expect(isFanoutGet("PATCH", "/api/v1/projects/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d")).toBe(false);
    expect(isFanoutGet("PATCH", "/api/v1/onboarding/state")).toBe(false);
    expect(isFanoutGet("GET", "/api/v1/projects/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d/files")).toBe(false);
    expect(isFanoutGet("GET", "/api/v1/projects/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d/tasks")).toBe(false);
  });

  it("runs an allowlisted fan-out GET on the round-robin pool client", async () => {
    const app = express();
    app.get(
      "/api/v1/jobs",
      (req, _res, next) => {
        (req as AuthedRequest).auth = { userId: "user-1", orgId: "org-1", role: "owner" } as AuthContext;
        next();
      },
      databaseSession,
      (_req, res) => { res.status(200).json({ ok: true }); },
    );
    app.use(errorHandler);

    const response = await request(app).get("/api/v1/jobs?page=1");

    expect(response.status).toBe(200);
    expect(mockNextFanoutPoolClient).toHaveBeenCalledTimes(1);
    expect(mockFanoutPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("keeps non-allowlisted reads on the shared pool", async () => {
    const response = await request(buildApp((_req, res) => { res.status(200).json({ ok: true }); }))
      .get("/transaction");

    expect(response.status).toBe(200);
    expect(mockNextFanoutPoolClient).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
