const schedule = jest.fn();
const addAssignment = jest.fn();
const complete = jest.fn();

jest.mock("../modules/athena-events/transactionalPublishers", () => ({
  TransactionalJobsService: jest.fn().mockImplementation(() => ({
    schedule,
    addAssignment,
    complete,
  })),
}));

// The transactional controller spreads the base jobs controller, which
// instantiates JobsService and imports the Prisma client at module load.
jest.mock("../modules/jobs/service", () => ({
  JobsService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("../db/client", () => ({
  prisma: {
    comment: {
      findMany: jest.fn(),
      create: jest.fn(),
    },
  },
}));

import { jobsController } from "../backend/controllers/jobsTransactional.controller";

describe("jobsTransactionalController.schedule", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // Regression (S056): the transactional controller is the one mounted on
  // PUT /jobs/:jobId/schedule, but its schema omitted
  // confirmDispatchReversal, so a dispatched job could never be
  // rescheduled through that route — the service always saw an
  // unconfirmed dispatch reversal and returned 409.
  it("forwards confirmDispatchReversal to the service", async () => {
    const result = { id: "job-1", status: "scheduled" };
    schedule.mockResolvedValue(result);
    const req = {
      params: { jobId: "job-1" },
      body: {
        scheduledStart: "2026-07-17T13:00:00.000Z",
        scheduledEnd: "2026-07-17T15:00:00.000Z",
        confirmDispatchReversal: true,
      },
      orgId: "org-1",
      auth: { userId: "dispatcher-1", orgId: "org-1", role: "dispatcher" },
    } as any;
    const res = responseDouble();

    await jobsController.schedule(req, res);

    expect(schedule).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({
        orgId: "org-1",
        actor: (req as any).auth,
        scheduledStart: new Date("2026-07-17T13:00:00.000Z"),
        scheduledEnd: new Date("2026-07-17T15:00:00.000Z"),
        confirmDispatchReversal: true,
      })
    );
    expect(res.json).toHaveBeenCalledWith(result);
  });

  it("passes confirmDispatchReversal as undefined when omitted, never inventing confirmation", async () => {
    schedule.mockResolvedValue({ id: "job-1", status: "scheduled" });
    const req = {
      params: { jobId: "job-1" },
      body: {
        scheduledStart: "2026-07-17T13:00:00.000Z",
        scheduledEnd: "2026-07-17T15:00:00.000Z",
      },
      orgId: "org-1",
      auth: { userId: "dispatcher-1", orgId: "org-1", role: "dispatcher" },
    } as any;

    await jobsController.schedule(req, responseDouble());

    expect(schedule).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({ confirmDispatchReversal: undefined })
    );
  });
});

function responseDouble() {
  const res = {
    json: jest.fn(),
    send: jest.fn(),
    status: jest.fn(),
  };
  res.status.mockReturnValue(res);
  return res as any;
}
