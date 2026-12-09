import type { Request, Response } from "express";
import { athenaObservabilityController } from "../backend/controllers/athenaObservability.controller";
import { SOURCE_AUTHORITY_REGISTRY, revalidateByEndOfDay } from "../modules/athena-kernel/sourceRegistry";

const reviewed = SOURCE_AUTHORITY_REGISTRY.find((entry) => entry.status === "reviewed")!;
const pending = SOURCE_AUTHORITY_REGISTRY.find((entry) => entry.status === "pending")!;

function getRequest(role = "owner") {
  return { method: "GET", path: "/api/v1/athena/observability/source-reviews", auth: { role }, orgId: "org-1" } as unknown as Request;
}

describe("Athena source review status", () => {
  beforeEach(() => {
    jest.replaceProperty(process, "env", { ...process.env, ATHENA_OBSERVABILITY_ENABLED: "true" });
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("reports the actual registry review state through the end of the revalidation date", async () => {
    jest.setSystemTime(new Date(revalidateByEndOfDay(reviewed)));
    const json = jest.fn();
    await athenaObservabilityController.sourceReviews(getRequest(), { json } as unknown as Response);

    const [result] = json.mock.calls[0];
    expect(result.sources).toHaveLength(SOURCE_AUTHORITY_REGISTRY.length);
    expect(result.sources).toContainEqual({
      id: reviewed.id, title: reviewed.title, authority: reviewed.authority, state: "reviewed",
      dataAsOf: reviewed.asOfDate ?? null, lastReviewedAt: reviewed.reviewedAt, revalidateBy: revalidateByEndOfDay(reviewed).slice(0, 10),
    });
    expect(result.sources).toContainEqual({
      id: pending.id, title: pending.title, authority: pending.authority, state: "pending",
      dataAsOf: pending.asOfDate ?? null, lastReviewedAt: null, revalidateBy: null,
    });
  });

  it("marks a review overdue the first instant after the registry deadline", async () => {
    jest.setSystemTime(new Date(Date.parse(revalidateByEndOfDay(reviewed)) + 1));
    const json = jest.fn();
    await athenaObservabilityController.sourceReviews(getRequest("admin"), { json } as unknown as Response);
    expect(json.mock.calls[0][0].sources).toContainEqual(expect.objectContaining({ id: reviewed.id, state: "stale" }));
  });

  it("enforces the existing observability role and deployment gates", async () => {
    const res = { json: jest.fn() } as unknown as Response;
    await expect(athenaObservabilityController.sourceReviews(getRequest("dispatcher"), res)).rejects.toMatchObject({ statusCode: 403 });
    process.env.ATHENA_OBSERVABILITY_ENABLED = "false";
    await expect(athenaObservabilityController.sourceReviews(getRequest(), res)).rejects.toMatchObject({ statusCode: 404 });
    expect(res.json).not.toHaveBeenCalled();
  });
});
