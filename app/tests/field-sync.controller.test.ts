/**
 * Field offline photo receipt + office review (dark, 2026-12-30).
 * Mocked-Prisma contract tests: gate, tenant/target verification,
 * dedupe replay scope, park-on-closed-job, office decision rules.
 * Live RLS coverage lives in tests/rls.integration.ts.
 */
const recordActivity = jest.fn();

jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: recordActivity,
  })),
}));

jest.mock("../db/client", () => ({
  prisma: {
    project: { findFirst: jest.fn() },
    job: { findFirst: jest.fn() },
    jobAssignment: { findFirst: jest.fn() },
    projectFile: { createMany: jest.fn(), findFirst: jest.fn() },
    fieldSyncRecord: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));

import { prisma } from "../db/client";
import { fieldSyncController } from "../backend/controllers/fieldSync.controller";
import { isFieldSyncReceiptEnabled } from "../modules/field-sync/config";

const db = prisma as any;

const ORG = "10000000-0000-0000-0000-0000000000aa";
const PROJECT = "10000000-0000-0000-0000-000000000001";
const JOB = "10000000-0000-0000-0000-000000000002";
const MUTATION = "10000000-0000-0000-0000-000000000003";
const HASH = "a".repeat(64);
const STORAGE_PATH = `${PROJECT}/10000000-0000-0000-0000-000000000009-photo.jpg`;

function responseDouble() {
  const res: any = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

function receiptBody(overrides: Record<string, unknown> = {}) {
  return {
    clientMutationId: MUTATION,
    projectId: PROJECT,
    jobId: JOB,
    label: "Kitchen before photo",
    contentHash: HASH,
    byteSize: 123_456,
    mimeType: "image/jpeg",
    fileName: "photo.jpg",
    fileUrl: `https://example.supabase.co/storage/v1/object/authenticated/project-files/${STORAGE_PATH}`,
    storagePath: STORAGE_PATH,
    queuedAt: "2026-12-30T12:00:00.000Z",
    ...overrides,
  };
}

function request(body: unknown, role = "owner", params: Record<string, string> = {}) {
  return {
    body,
    params,
    orgId: ORG,
    auth: { userId: "user-1", orgId: ORG, role },
  } as any;
}

function recordedRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "10000000-0000-0000-0000-000000000010",
    orgId: ORG,
    submittedById: "user-1",
    clientMutationId: MUTATION,
    kind: "photo",
    projectId: PROJECT,
    jobId: JOB,
    projectFileId: "10000000-0000-0000-0000-000000000011",
    label: "Kitchen before photo",
    contentHash: HASH,
    byteSize: 123_456,
    mimeType: "image/jpeg",
    status: "accepted",
    parkedReason: null,
    queuedAt: new Date("2026-12-30T12:00:00.000Z"),
    ...overrides,
  };
}

describe("field sync receipt gate", () => {
  it("requires both flags and fences production host-independently", () => {
    expect(isFieldSyncReceiptEnabled({})).toBe(false);
    expect(
      isFieldSyncReceiptEnabled({ FIELD_JOBS_FIELD_TARGET_ENABLED: "true" }),
    ).toBe(false);
    expect(
      isFieldSyncReceiptEnabled({
        FIELD_JOBS_FIELD_TARGET_ENABLED: "true",
        FIELD_SYNC_RECEIPT_ENABLED: "true",
      }),
    ).toBe(true);
    expect(
      isFieldSyncReceiptEnabled({
        FIELD_JOBS_FIELD_TARGET_ENABLED: "true",
        FIELD_SYNC_RECEIPT_ENABLED: "true",
        TRADEOS_ENVIRONMENT: "production",
      }),
    ).toBe(false);
    expect(
      isFieldSyncReceiptEnabled({
        FIELD_JOBS_FIELD_TARGET_ENABLED: "true",
        FIELD_SYNC_RECEIPT_ENABLED: "true",
        VERCEL_ENV: "production",
      }),
    ).toBe(false);
    expect(
      isFieldSyncReceiptEnabled({
        FIELD_JOBS_FIELD_TARGET_ENABLED: "true",
        FIELD_SYNC_RECEIPT_ENABLED: "true",
        TRADEOS_ENVIRONMENT: "staging",
      }),
    ).toBe(true);
  });
});

describe("fieldSyncController.receivePhoto", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    // Reset implementations too: a queued mockResolvedValueOnce from a
    // gate-off test that never reached Prisma would otherwise leak
    // into the next test's reads.
    for (const model of Object.values(db)) {
      for (const fn of Object.values(model as Record<string, jest.Mock>)) fn.mockReset();
    }
    process.env.FIELD_JOBS_FIELD_TARGET_ENABLED = "true";
    process.env.FIELD_SYNC_RECEIPT_ENABLED = "true";
    delete process.env.TRADEOS_ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    db.project.findFirst.mockResolvedValue({ id: PROJECT });
    db.job.findFirst.mockResolvedValue({ id: JOB, status: "on_site", archivedAt: null });
    db.fieldSyncRecord.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValue(recordedRow());
    db.projectFile.createMany.mockResolvedValue({ count: 1 });
    db.projectFile.findFirst.mockImplementation(async () => {
      const data = db.projectFile.createMany.mock.calls[0][0].data[0];
      return { id: data.id, projectId: PROJECT, contentHash: HASH };
    });
    db.fieldSyncRecord.createMany.mockImplementation(async (args: any) => {
      const data = args.data[0];
      db.fieldSyncRecord.findFirst.mockResolvedValue(
        recordedRow({ id: data.id, projectFileId: data.projectFileId, status: data.status, parkedReason: data.parkedReason }),
      );
      return { count: 1 };
    });
    recordActivity.mockResolvedValue({});
  });

  afterAll(() => {
    process.env = savedEnv;
  });

  it("404s while the gate is off and writes nothing", async () => {
    delete process.env.FIELD_SYNC_RECEIPT_ENABLED;
    await expect(
      fieldSyncController.receivePhoto(request(receiptBody()), responseDouble()),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(db.projectFile.createMany).not.toHaveBeenCalled();
  });

  it("accepts a photo receipt once, stamping org + dedupe keys on the file", async () => {
    const res = responseDouble();
    await fieldSyncController.receivePhoto(request(receiptBody()), res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: "accepted", verdict: "accepted", deduped: false }),
    );
    const fileData = db.projectFile.createMany.mock.calls[0][0].data[0];
    expect(fileData).toMatchObject({
      orgId: ORG,
      clientMutationId: MUTATION,
      contentHash: HASH,
      projectId: PROJECT,
      fileType: "photo",
    });
    expect(db.projectFile.createMany.mock.calls[0][0].skipDuplicates).toBe(true);
    expect(recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "field_sync.photo_received", orgId: ORG }),
    );
  });

  it("dedupes an identical replay without a second file or activity", async () => {
    db.fieldSyncRecord.findFirst.mockReset().mockResolvedValue(recordedRow());
    const res = responseDouble();
    await fieldSyncController.receivePhoto(request(receiptBody()), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ deduped: true }));
    expect(db.projectFile.createMany).not.toHaveBeenCalled();
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it.each([
    ["different content hash", { contentHash: "b".repeat(64) }],
    ["different submitter", { submittedById: "user-2" }],
    ["different project", { projectId: "10000000-0000-0000-0000-000000000099" }],
    ["different job", { jobId: null }],
  ])("409s a reused clientMutationId with %s instead of silently dropping", async (_label, overrides) => {
    db.fieldSyncRecord.findFirst.mockReset().mockResolvedValue(recordedRow(overrides));
    await expect(
      fieldSyncController.receivePhoto(request(receiptBody()), responseDouble()),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(db.projectFile.createMany).not.toHaveBeenCalled();
  });

  it("parks (preserving the photo) when the job closed while offline", async () => {
    db.job.findFirst.mockResolvedValue({ id: JOB, status: "completed", archivedAt: null });
    const res = responseDouble();
    await fieldSyncController.receivePhoto(request(receiptBody()), res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: "parked", verdict: "parked" }),
    );
    const recordData = db.fieldSyncRecord.createMany.mock.calls[0][0].data[0];
    expect(recordData.status).toBe("parked");
    expect(recordData.parkedReason).toMatch(/preserved for office review/);
    expect(recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "field_sync.photo_parked" }),
    );
  });

  it("parks a technician photo when the job was archived while offline", async () => {
    db.jobAssignment.findFirst.mockResolvedValue({ id: "assignment-1" });
    db.job.findFirst.mockResolvedValue({
      id: JOB,
      status: "on_site",
      archivedAt: new Date("2026-12-30T13:00:00.000Z"),
    });
    const res = responseDouble();
    await fieldSyncController.receivePhoto(request(receiptBody(), "technician"), res);
    expect(db.jobAssignment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          job: expect.not.objectContaining({ archivedAt: null }),
        }),
      }),
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: "parked", verdict: "parked" }),
    );
  });

  it("404s a project outside the session org", async () => {
    db.project.findFirst.mockResolvedValue(null);
    await expect(
      fieldSyncController.receivePhoto(request(receiptBody()), responseDouble()),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(db.projectFile.createMany).not.toHaveBeenCalled();
  });

  it("refuses a technician without an active assignment", async () => {
    db.jobAssignment.findFirst.mockResolvedValue(null);
    await expect(
      fieldSyncController.receivePhoto(request(receiptBody(), "technician"), responseDouble()),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("rejects storage paths outside the project", async () => {
    const body = receiptBody({
      storagePath: `10000000-0000-0000-0000-000000000099/10000000-0000-0000-0000-000000000009-photo.jpg`,
      fileUrl:
        "https://example.supabase.co/storage/v1/object/authenticated/project-files/10000000-0000-0000-0000-000000000099/10000000-0000-0000-0000-000000000009-photo.jpg",
    });
    await expect(
      fieldSyncController.receivePhoto(request(body), responseDouble()),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("fieldSyncController office review", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    for (const model of Object.values(db)) {
      for (const fn of Object.values(model as Record<string, jest.Mock>)) fn.mockReset();
    }
    process.env.FIELD_JOBS_FIELD_TARGET_ENABLED = "true";
    process.env.FIELD_SYNC_RECEIPT_ENABLED = "true";
    delete process.env.TRADEOS_ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    recordActivity.mockResolvedValue({});
  });

  it("lists parked items oldest first for office roles", async () => {
    db.fieldSyncRecord.findMany.mockResolvedValue([
      recordedRow({ status: "parked", parkedReason: "Job completed while offline." }),
    ]);
    const res = responseDouble();
    await fieldSyncController.listOfficeReview(request({}, "dispatcher"), res);
    expect(db.fieldSyncRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orgId: ORG, status: "parked" } }),
    );
    expect(res.json).toHaveBeenCalledWith([
      expect.objectContaining({
        kind: "photo",
        discardRequiresReason: true,
        reason: "Job completed while offline.",
      }),
    ]);
  });

  it("refuses technicians the office-review lane", async () => {
    await expect(
      fieldSyncController.listOfficeReview(request({}, "technician"), responseDouble()),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("discard requires a reason and never deletes the photo", async () => {
    await expect(
      fieldSyncController.decideOfficeReview(
        request({ action: "discard" }, "owner", { recordId: recordedRow().id }),
        responseDouble(),
      ),
    ).rejects.toBeTruthy();

    db.fieldSyncRecord.findFirst.mockResolvedValue(
      recordedRow({ status: "parked", parkedReason: "Job completed while offline." }),
    );
    db.fieldSyncRecord.updateMany.mockResolvedValue({ count: 1 });
    const res = responseDouble();
    await fieldSyncController.decideOfficeReview(
      request({ action: "discard", reason: "Duplicate of office copy" }, "owner", {
        recordId: recordedRow().id,
      }),
      res,
    );
    expect(db.fieldSyncRecord.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: "parked" }),
        data: expect.objectContaining({
          status: "discarded",
          discardReason: "Duplicate of office copy",
          reviewedById: "user-1",
        }),
      }),
    );
    expect(recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "field_sync.review_discarded",
        metadata: expect.objectContaining({ photoPreserved: true }),
      }),
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: "discarded" }));
  });

  it("concurrent decision 409s with no audit event", async () => {
    db.fieldSyncRecord.findFirst.mockResolvedValue(
      recordedRow({ status: "parked", parkedReason: "Job completed while offline." }),
    );
    db.fieldSyncRecord.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      fieldSyncController.decideOfficeReview(
        request({ action: "apply" }, "owner", { recordId: recordedRow().id }),
        responseDouble(),
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("apply only works on parked items", async () => {
    db.fieldSyncRecord.findFirst.mockResolvedValue(recordedRow({ status: "accepted" }));
    await expect(
      fieldSyncController.decideOfficeReview(
        request({ action: "apply" }, "owner", { recordId: recordedRow().id }),
        responseDouble(),
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
