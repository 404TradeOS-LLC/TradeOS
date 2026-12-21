const db = {
  userTourState: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  organizationOnboardingState: {
    findUnique: jest.fn(),
  },
};
jest.mock("../db/client", () => ({ prisma: db }));
import { TourService } from "../modules/tours/service";
import {
  FIRST_RUN_TOUR_STEPS,
  activeTourSteps,
  isActiveTourStepId,
} from "../modules/tours/types";

const ORG = "org-a";
const USER = "user-a";
const NOW = new Date("2026-12-21T12:00:00Z");

function row(overrides: Record<string, unknown> = {}) {
  return {
    orgId: ORG,
    userId: USER,
    tourKey: "first-run",
    tourVersion: 1,
    status: "in_progress",
    currentStep: "welcome",
    startedAt: NOW,
    finishedAt: null,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("tour definition (S101)", () => {
  it("maps eight steps with stable ids; deposit step inactive until S102", () => {
    expect(FIRST_RUN_TOUR_STEPS.map((s) => s.id)).toEqual([
      "welcome",
      "project",
      "estimate-costbook",
      "athena-scope",
      "proposal-send",
      "deposit-schedule",
      "invoice-payments",
      "job",
    ]);
    expect(activeTourSteps()).toHaveLength(7);
    expect(isActiveTourStepId("deposit-schedule")).toBe(false);
    expect(isActiveTourStepId("estimate-costbook")).toBe(true);
    expect(isActiveTourStepId(3)).toBe(false);
  });

  it("anchors every step to a real route and a data-tour anchor", () => {
    for (const step of FIRST_RUN_TOUR_STEPS) {
      expect(step.route.startsWith("/")).toBe(true);
      expect(step.anchor).toMatch(/^tour-/);
    }
  });
});

describe("tour service (S101)", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    db.organizationOnboardingState.findUnique.mockResolvedValue({ status: "completed" });
  });

  it("offers start to a user with no row once the wizard is done", async () => {
    db.userTourState.findUnique.mockResolvedValue(null);
    const state = await new TourService(db as never).getState(ORG, USER);
    expect(state).toMatchObject({ status: "not_started", offer: "start", currentStep: null });
    expect(db.userTourState.findUnique).toHaveBeenCalledWith({
      where: { orgId_userId_tourKey: { orgId: ORG, userId: USER, tourKey: "first-run" } },
    });
    // A read never writes a row.
    expect(db.userTourState.upsert).not.toHaveBeenCalled();
  });

  it("holds the offer while the org onboarding wizard is in progress (D2)", async () => {
    db.userTourState.findUnique.mockResolvedValue(null);
    db.organizationOnboardingState.findUnique.mockResolvedValue({ status: "in_progress" });
    const state = await new TourService(db as never).getState(ORG, USER);
    expect(state.offer).toBeNull();
  });

  it("still offers when the org has no wizard row (new member, existing org)", async () => {
    db.userTourState.findUnique.mockResolvedValue(null);
    db.organizationOnboardingState.findUnique.mockResolvedValue(null);
    const state = await new TourService(db as never).getState(ORG, USER);
    expect(state.offer).toBe("start");
  });

  it("offers resume for a paused in-progress tour at its saved step", async () => {
    db.userTourState.findUnique.mockResolvedValue(row({ currentStep: "athena-scope" }));
    const state = await new TourService(db as never).getState(ORG, USER);
    expect(state).toMatchObject({ status: "in_progress", offer: "resume", currentStep: "athena-scope" });
  });

  it.each(["skipped", "completed", "dismissed"])(
    "never re-offers after %s, even across a version bump (D4)",
    async (status) => {
      db.userTourState.findUnique.mockResolvedValue(row({ status, tourVersion: 0, finishedAt: NOW }));
      const state = await new TourService(db as never).getState(ORG, USER);
      expect(state.offer).toBeNull();
    },
  );

  it("rejects an absent org or user before any query", async () => {
    await expect(new TourService(db as never).getState("", USER)).rejects.toMatchObject({ statusCode: 401 });
    await expect(new TourService(db as never).skip(ORG, null)).rejects.toMatchObject({ statusCode: 401 });
    expect(db.userTourState.findUnique).not.toHaveBeenCalled();
    expect(db.userTourState.upsert).not.toHaveBeenCalled();
  });

  it("starts at the first step and advances by stable step id", async () => {
    db.userTourState.findUnique.mockResolvedValue(null);
    db.userTourState.upsert.mockResolvedValue(row());
    const started = await new TourService(db as never).saveProgress(ORG, USER, {});
    expect(started).toMatchObject({ status: "in_progress", currentStep: "welcome" });
    expect(db.userTourState.upsert.mock.calls[0][0].create).toMatchObject({
      orgId: ORG,
      userId: USER,
      tourKey: "first-run",
      status: "in_progress",
      currentStep: "welcome",
    });

    db.userTourState.findUnique.mockResolvedValue(row());
    db.userTourState.upsert.mockResolvedValue(row({ currentStep: "estimate-costbook" }));
    const advanced = await new TourService(db as never).saveProgress(ORG, USER, {
      currentStep: "estimate-costbook",
    });
    expect(advanced.currentStep).toBe("estimate-costbook");
    // Resume point survives: startedAt is preserved on advance.
    expect(db.userTourState.upsert.mock.calls[1][0].update.startedAt).toEqual(NOW);
  });

  it("refuses an unknown or inactive step id", async () => {
    await expect(
      new TourService(db as never).saveProgress(ORG, USER, { currentStep: "deposit-schedule" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      new TourService(db as never).saveProgress(ORG, USER, { currentStep: "nope" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(db.userTourState.upsert).not.toHaveBeenCalled();
  });

  it("dismisses permanently from the banner (No thanks)", async () => {
    db.userTourState.findUnique.mockResolvedValue(null);
    db.userTourState.upsert.mockResolvedValue(row({ status: "dismissed", finishedAt: NOW, offer: undefined }));
    const state = await new TourService(db as never).saveProgress(ORG, USER, { status: "dismissed" });
    expect(state.status).toBe("dismissed");
    expect(state.offer).toBeNull();
  });

  it("skip is permanent and idempotent; complete requires a started tour", async () => {
    db.userTourState.findUnique.mockResolvedValue(row());
    db.userTourState.upsert.mockResolvedValue(row({ status: "skipped", finishedAt: NOW }));
    const skipped = await new TourService(db as never).skip(ORG, USER);
    expect(skipped).toMatchObject({ status: "skipped", offer: null });

    db.userTourState.findUnique.mockResolvedValue(row({ status: "skipped", finishedAt: NOW }));
    const again = await new TourService(db as never).skip(ORG, USER);
    expect(again.status).toBe("skipped");

    db.userTourState.findUnique.mockResolvedValue(null);
    await expect(new TourService(db as never).complete(ORG, USER)).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it("refuses PATCH/complete from a terminal state; relaunch resets to step 1", async () => {
    db.userTourState.findUnique.mockResolvedValue(row({ status: "completed", finishedAt: NOW }));
    await expect(
      new TourService(db as never).saveProgress(ORG, USER, { currentStep: "project" }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(new TourService(db as never).skip(ORG, USER)).rejects.toMatchObject({
      statusCode: 409,
    });

    db.userTourState.upsert.mockResolvedValue(row({ currentStep: "welcome" }));
    const relaunched = await new TourService(db as never).relaunch(ORG, USER);
    expect(relaunched).toMatchObject({ status: "in_progress", currentStep: "welcome", offer: "resume" });
    expect(db.userTourState.upsert.mock.calls.at(-1)[0].update).toMatchObject({
      status: "in_progress",
      currentStep: "welcome",
      finishedAt: null,
    });
  });

  it("scopes every query to the session org+user (per-user, per-org isolation)", async () => {
    db.userTourState.findUnique.mockResolvedValue(null);
    db.userTourState.upsert.mockImplementation(async (args: never) =>
      row((args as { create: Record<string, unknown> }).create),
    );
    await new TourService(db as never).saveProgress("org-b", "user-b", {});
    const call = db.userTourState.upsert.mock.calls[0][0];
    expect(call.where).toEqual({
      orgId_userId_tourKey: { orgId: "org-b", userId: "user-b", tourKey: "first-run" },
    });
    expect(call.create).toMatchObject({ orgId: "org-b", userId: "user-b" });
  });
});
