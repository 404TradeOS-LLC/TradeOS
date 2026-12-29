/**
 * Audit finding 17: polymorphic Comment/Attachment/Notification/Activity/
 * TagAssignment writes must prove the subject entity belongs to the
 * caller's organization (no FK can enforce entityType/entityId), and
 * attachment storage references must be contained to the org's prefix.
 */
const delegate = () => ({ findFirst: jest.fn() });
const mockPrisma = {
  customer: delegate(),
  job: delegate(),
  project: delegate(),
  estimate: delegate(),
  punchItem: delegate(),
  projectCloseout: delegate(),
  warrantyRecord: delegate(),
  comment: { findFirst: jest.fn(), create: jest.fn() },
  organizationSettings: delegate(),
  invoice: delegate(),
  contract: delegate(),
  changeOrder: delegate(),
  projectTask: delegate(),
  projectFile: delegate(),
  siteVisit: delegate(),
  supplier: delegate(),
  material: delegate(),
  knowledgeDocumentPassage: delegate(),
  activityEvent: { findFirst: jest.fn(), create: jest.fn() },
  notification: { create: jest.fn() },
  attachment: { create: jest.fn() },
  tag: { findFirst: jest.fn() },
  tagAssignment: { upsert: jest.fn() },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));

import {
  assertAttachmentStorageReference,
  assertEntityOwnedByOrg,
} from "../modules/intelligence/entityOwnership";
import {
  ActivityTimelineService,
  AttachmentService,
  NotificationCenterService,
  TagsService,
  UniversalCommentsService,
} from "../modules/intelligence/service";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ENTITY = "22222222-2222-4222-8222-222222222222";
const OWN_ENTITY = "33333333-3333-4333-8333-333333333333";

function allDelegates() {
  return Object.values(mockPrisma) as Array<Record<string, jest.Mock>>;
}

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
});

describe("assertEntityOwnedByOrg", () => {
  it("resolves direct-org entities with orgId in the predicate", async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: OWN_ENTITY });
    await expect(
      assertEntityOwnedByOrg(ORG, { entityType: "customer", entityId: OWN_ENTITY })
    ).resolves.toBeUndefined();
    expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith({
      where: { id: OWN_ENTITY, orgId: ORG },
      select: { id: true },
    });
  });

  it("refuses a cross-tenant entity with 404 (no existence leak)", async () => {
    mockPrisma.project.findFirst.mockResolvedValue(null);
    await expect(
      assertEntityOwnedByOrg(ORG, { entityType: "project", entityId: OTHER_ORG_ENTITY })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("resolves invoice/contract/task/document through the parent project org", async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({ id: OWN_ENTITY });
    await assertEntityOwnedByOrg(ORG, { entityType: "invoice", entityId: OWN_ENTITY });
    expect(mockPrisma.invoice.findFirst).toHaveBeenCalledWith({
      where: { id: OWN_ENTITY, project: { orgId: ORG } },
      select: { id: true },
    });
  });

  it("allows global (null-org) catalog rows but not another org's vendor/material", async () => {
    mockPrisma.supplier.findFirst.mockResolvedValue({ id: OWN_ENTITY });
    await assertEntityOwnedByOrg(ORG, { entityType: "vendor", entityId: OWN_ENTITY });
    expect(mockPrisma.supplier.findFirst).toHaveBeenCalledWith({
      where: { id: OWN_ENTITY, OR: [{ orgId: ORG }, { orgId: null }] },
      select: { id: true },
    });
  });

  it("accepts the organization id itself for settings, rejects other orgs", async () => {
    await expect(
      assertEntityOwnedByOrg(ORG, { entityType: "settings", entityId: ORG })
    ).resolves.toBeUndefined();
    mockPrisma.organizationSettings.findFirst.mockResolvedValue(null);
    await expect(
      assertEntityOwnedByOrg(ORG, { entityType: "settings", entityId: OTHER_ORG_ENTITY })
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("polymorphic write services fail closed cross-tenant", () => {
  beforeEach(() => {
    for (const d of allDelegates()) {
      if (d.findFirst) d.findFirst.mockResolvedValue(null);
    }
  });

  it("comment create refuses another org's project and writes nothing", async () => {
    const service = new UniversalCommentsService();
    await expect(
      service.create({
        orgId: ORG,
        entityType: "project",
        entityId: OTHER_ORG_ENTITY,
        body: "injected",
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.comment.create).not.toHaveBeenCalled();
  });

  it("comment create refuses a parent comment from another entity/org", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: OWN_ENTITY });
    mockPrisma.comment.findFirst.mockResolvedValue(null);
    const service = new UniversalCommentsService();
    await expect(
      service.create({
        orgId: ORG,
        entityType: "project",
        entityId: OWN_ENTITY,
        body: "reply",
        parentCommentId: OTHER_ORG_ENTITY,
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.comment.findFirst).toHaveBeenCalledWith({
      where: {
        id: OTHER_ORG_ENTITY,
        orgId: ORG,
        entityType: "project",
        entityId: OWN_ENTITY,
      },
      select: { id: true },
    });
    expect(mockPrisma.comment.create).not.toHaveBeenCalled();
  });

  it("notification create refuses cross-tenant entity and foreign activity event", async () => {
    const service = new NotificationCenterService();
    await expect(
      service.create({
        orgId: ORG,
        entityType: "invoice",
        entityId: OTHER_ORG_ENTITY,
        category: "invoice_overdue",
        title: "t",
        body: "b",
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.notification.create).not.toHaveBeenCalled();

    mockPrisma.invoice.findFirst.mockResolvedValue({ id: OWN_ENTITY });
    mockPrisma.activityEvent.findFirst.mockResolvedValue(null);
    await expect(
      service.create({
        orgId: ORG,
        entityType: "invoice",
        entityId: OWN_ENTITY,
        category: "invoice_overdue",
        title: "t",
        body: "b",
        activityEventId: OTHER_ORG_ENTITY,
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.notification.create).not.toHaveBeenCalled();
  });

  it("activity record refuses cross-tenant entity", async () => {
    const service = new ActivityTimelineService();
    await expect(
      service.record({
        orgId: ORG,
        entityType: "customer",
        entityId: OTHER_ORG_ENTITY,
        eventType: "note.added",
        title: "t",
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.activityEvent.create).not.toHaveBeenCalled();
  });

  it("tag assignment refuses cross-tenant entity even with an owned tag", async () => {
    mockPrisma.tag.findFirst.mockResolvedValue({ id: "tag-1", orgId: ORG });
    const service = new TagsService();
    await expect(
      service.assign({
        orgId: ORG,
        tagId: "tag-1",
        entityType: "job",
        entityId: OTHER_ORG_ENTITY,
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.tagAssignment.upsert).not.toHaveBeenCalled();
  });

  it("attachment create refuses cross-tenant entity before storage checks", async () => {
    const service = new AttachmentService();
    await expect(
      service.create({
        orgId: ORG,
        entityType: "project",
        entityId: OTHER_ORG_ENTITY,
        kind: "photo",
        fileName: "a.jpg",
        fileUrl: "https://example.com/a.jpg",
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.attachment.create).not.toHaveBeenCalled();
  });
});

describe("assertAttachmentStorageReference", () => {
  const objectName = "44444444-4444-4444-8444-444444444444-photo.jpg";
  const storagePath = `organizations/${ORG}/${objectName}`;
  const fileUrl = `https://projectref.supabase.co/storage/v1/object/authenticated/project-files/${storagePath}`;
  const reference = { entityType: "project" as const, entityId: OWN_ENTITY };

  it("accepts an org-prefixed generated object with its matching storage URL", () => {
    expect(() =>
      assertAttachmentStorageReference(ORG, reference, { fileUrl, storagePath })
    ).not.toThrow();
  });

  it("accepts the generated project-file shape under the subject project", () => {
    const path = `${OWN_ENTITY}/${objectName}`;
    expect(() =>
      assertAttachmentStorageReference(ORG, reference, {
        storagePath: path,
        fileUrl: `https://projectref.supabase.co/storage/v1/object/public/project-files/${path}`,
      })
    ).not.toThrow();
  });

  it.each([
    ["missing storagePath", { fileUrl }],
    [
      "another org's prefix",
      {
        storagePath: `organizations/${OTHER_ORG_ENTITY}/${objectName}`,
        fileUrl: `https://projectref.supabase.co/storage/v1/object/authenticated/project-files/organizations/${OTHER_ORG_ENTITY}/${objectName}`,
      },
    ],
    [
      "arbitrary external URL (stored-URL injection)",
      { storagePath, fileUrl: "https://evil.example/photo.jpg" },
    ],
    [
      "URL pointing at a different object than storagePath",
      {
        storagePath,
        fileUrl: `https://projectref.supabase.co/storage/v1/object/authenticated/project-files/organizations/${ORG}/55555555-5555-4555-8555-555555555555-other.jpg`,
      },
    ],
    [
      "path traversal",
      {
        storagePath: `organizations/${ORG}/../${OTHER_ORG_ENTITY}/${objectName}`,
        fileUrl,
      },
    ],
    [
      "non-generated object name",
      {
        storagePath: `organizations/${ORG}/photo.jpg`,
        fileUrl: `https://projectref.supabase.co/storage/v1/object/authenticated/project-files/organizations/${ORG}/photo.jpg`,
      },
    ],
    [
      "signed-url query string",
      { storagePath, fileUrl: `${fileUrl}?token=abc` },
    ],
  ])("rejects %s", (_label, input) => {
    expect(() => assertAttachmentStorageReference(ORG, reference, input)).toThrow(
      expect.objectContaining({ statusCode: 400 })
    );
  });

  it("rejects a preview URL outside the owned prefix", () => {
    expect(() =>
      assertAttachmentStorageReference(ORG, reference, {
        fileUrl,
        storagePath,
        previewUrl: `https://projectref.supabase.co/storage/v1/object/public/project-files/organizations/${OTHER_ORG_ENTITY}/${objectName}`,
      })
    ).toThrow(expect.objectContaining({ statusCode: 400 }));
  });

  it("requires the configured Supabase origin when known", () => {
    process.env.SUPABASE_URL = "https://expected.supabase.co";
    expect(() =>
      assertAttachmentStorageReference(ORG, reference, { fileUrl, storagePath })
    ).toThrow(expect.objectContaining({ statusCode: 400 }));
  });
});

describe("activity recording for entities deleted in-transaction (#1728)", () => {
  const deletedRow = {
    id: "event-1",
    entityType: "task",
    entityId: OWN_ENTITY,
    eventType: "task.deleted",
    title: "Task removed: Paint",
    description: null,
    actorUserId: "user-1",
    metadataJson: null,
    occurredAt: new Date("2026-12-29T00:00:00Z"),
    createdAt: new Date("2026-12-29T00:00:00Z"),
  };

  it("without prevalidation, a deleted subject still fails closed with 404", async () => {
    mockPrisma.projectTask.findFirst.mockResolvedValue(null);
    const service = new ActivityTimelineService();
    await expect(
      service.record({
        orgId: ORG,
        entityType: "task",
        entityId: OWN_ENTITY,
        eventType: "task.deleted",
        title: "Task removed: Paint",
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.activityEvent.create).not.toHaveBeenCalled();
  });

  it("with ownershipPrevalidated, the deletion event is recorded after the row is gone", async () => {
    mockPrisma.projectTask.findFirst.mockResolvedValue(null);
    mockPrisma.activityEvent.create.mockResolvedValue(deletedRow);
    const service = new ActivityTimelineService();
    const event = await service.record({
      orgId: ORG,
      ownershipPrevalidated: true,
      entityType: "task",
      entityId: OWN_ENTITY,
      eventType: "task.deleted",
      title: "Task removed: Paint",
      actorUserId: "user-1",
    });
    expect(event.eventType).toBe("task.deleted");
    // No ownership re-lookup against the deleted row.
    expect(mockPrisma.projectTask.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.activityEvent.create).toHaveBeenCalledTimes(1);
  });
});
