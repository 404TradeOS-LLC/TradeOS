import fs from "node:fs";
import path from "node:path";
import { Request, Response } from "express";

const mockPrisma = {
  project: { findFirst: jest.fn() },
  projectMessage: { findMany: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
  appUser: { findFirst: jest.fn() },
  customer: { findFirst: jest.fn() },
};

jest.mock("../db/client", () => ({ prisma: mockPrisma }));
const recordActivityMock = jest.fn();
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({ record: recordActivityMock })),
}));

import {
  normalizeProjectMessageBody,
  projectMessagingEnabled,
  ProjectMessagesService,
} from "../modules/project-messages/service";
import {
  portalProjectMessagesController,
  projectMessagesController,
} from "../backend/controllers/projectMessages.controller";

const service = new ProjectMessagesService();

function messageRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "msg-1",
    projectId: "project-1",
    authorKind: "customer",
    authorName: "Demo Customer",
    body: "Can we move the visit to Friday?",
    staffReadAt: null,
    customerReadAt: new Date("2026-12-26T12:00:00Z"),
    createdAt: new Date("2026-12-26T12:00:00Z"),
    ...overrides,
  };
}

describe("projectMessagingEnabled", () => {
  it("is dark unless explicitly true", () => {
    expect(projectMessagingEnabled({})).toBe(false);
    expect(projectMessagingEnabled({ PROJECT_MESSAGING_ENABLED: "false" })).toBe(false);
    expect(projectMessagingEnabled({ PROJECT_MESSAGING_ENABLED: "1" })).toBe(false);
    expect(projectMessagingEnabled({ PROJECT_MESSAGING_ENABLED: "true" })).toBe(true);
  });
});

describe("normalizeProjectMessageBody", () => {
  it("trims and bounds the body", () => {
    expect(normalizeProjectMessageBody("  hello  ")).toBe("hello");
    expect(() => normalizeProjectMessageBody("   ")).toThrow();
    expect(() => normalizeProjectMessageBody("x".repeat(2001))).toThrow();
    expect(normalizeProjectMessageBody("x".repeat(2000))).toHaveLength(2000);
  });
});

describe("ProjectMessagesService staff side", () => {
  beforeEach(() => jest.clearAllMocks());

  it("lists oldest-first, stamps customer messages read, and reports unread", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", customerId: "customer-1" });
    // Database returns newest-first; service presents oldest-first.
    mockPrisma.projectMessage.findMany.mockResolvedValue([
      messageRow({ id: "msg-2", createdAt: new Date("2026-12-26T13:00:00Z") }),
      messageRow({ id: "msg-1" }),
    ]);
    const thread = await service.listForStaff("org-1", "project-1");
    expect(mockPrisma.project.findFirst).toHaveBeenCalledWith({
      where: { id: "project-1", orgId: "org-1" },
      select: { id: true, customerId: true },
    });
    expect(thread.messages.map((m) => m.id)).toEqual(["msg-1", "msg-2"]);
    expect(thread.unreadCount).toBe(2);
    expect(thread.truncated).toBe(false);
    expect(mockPrisma.projectMessage.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["msg-1", "msg-2"] } },
      data: { staffReadAt: expect.any(Date) },
    });
    expect(thread.messages[0].staffReadAt).not.toBeNull();
  });

  it("404s a project outside the org", async () => {
    mockPrisma.project.findFirst.mockResolvedValue(null);
    await expect(service.listForStaff("org-1", "project-x")).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.projectMessage.findMany).not.toHaveBeenCalled();
  });

  it("sends as staff with author snapshot and a body-free activity event", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", customerId: "customer-1" });
    mockPrisma.projectMessage.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) =>
      messageRow({ ...data, authorKind: "staff", staffReadAt: data.staffReadAt, customerReadAt: null })
    );
    const sent = await service.sendAsStaff({
      orgId: "org-1",
      userId: "user-1",
      authorName: "Billy",
      projectId: "project-1",
      body: "  Friday works.  ",
    });
    const data = mockPrisma.projectMessage.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      orgId: "org-1",
      projectId: "project-1",
      customerId: "customer-1",
      authorKind: "staff",
      authorUserId: "user-1",
      authorName: "Billy",
      body: "Friday works.",
    });
    expect(sent.authorKind).toBe("staff");
    expect(recordActivityMock).toHaveBeenCalledTimes(1);
    const event = recordActivityMock.mock.calls[0][0];
    expect(event.eventType).toBe("project.message_sent");
    expect(JSON.stringify(event)).not.toContain("Friday works");
  });

  it("refuses to message a project with no linked customer (409, no write)", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", customerId: null });
    await expect(
      service.sendAsStaff({ orgId: "org-1", userId: "user-1", authorName: "Billy", projectId: "project-1", body: "hi" })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mockPrisma.projectMessage.create).not.toHaveBeenCalled();
  });
});

describe("ProjectMessagesService portal side", () => {
  beforeEach(() => jest.clearAllMocks());

  it("scopes reads to the session customer's own project and stamps staff messages", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", customerId: "customer-1" });
    mockPrisma.projectMessage.findMany.mockResolvedValue([
      messageRow({ authorKind: "staff", authorName: "Billy", staffReadAt: new Date(), customerReadAt: null }),
    ]);
    const thread = await service.listForPortalCustomer({
      orgId: "org-1",
      customerId: "customer-1",
      projectId: "project-1",
    });
    expect(mockPrisma.project.findFirst).toHaveBeenCalledWith({
      where: { id: "project-1", orgId: "org-1", customerId: "customer-1" },
      select: { id: true, customerId: true },
    });
    // A1: app-side filter binds history to the exchanged-with customer.
    expect(mockPrisma.projectMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: "org-1", projectId: "project-1", customerId: "customer-1" },
      }),
    );
    expect(thread.unreadCount).toBe(1);
    expect(mockPrisma.projectMessage.updateMany.mock.calls[0][0].data).toEqual({
      customerReadAt: expect.any(Date),
    });
  });

  it("404s another customer's project", async () => {
    mockPrisma.project.findFirst.mockResolvedValue(null);
    await expect(
      service.sendAsPortalCustomer({
        orgId: "org-1",
        customerId: "customer-2",
        authorName: "Other",
        projectId: "project-1",
        body: "hi",
      })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.projectMessage.create).not.toHaveBeenCalled();
  });

  it("sends as the customer with no author user and a body-free event", async () => {
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", customerId: "customer-1" });
    mockPrisma.projectMessage.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) =>
      messageRow({ ...data })
    );
    await service.sendAsPortalCustomer({
      orgId: "org-1",
      customerId: "customer-1",
      authorName: "Demo Customer",
      projectId: "project-1",
      body: "Friday please",
    });
    expect(mockPrisma.projectMessage.create.mock.calls[0][0].data).toMatchObject({
      authorKind: "customer",
      authorUserId: null,
      customerId: "customer-1",
    });
    const event = recordActivityMock.mock.calls[0][0];
    expect(event.eventType).toBe("project.message_received");
    expect(JSON.stringify(event)).not.toContain("Friday please");
  });
});

describe("project message controllers stay dark while the flag is off", () => {
  const original = process.env.PROJECT_MESSAGING_ENABLED;
  beforeEach(() => jest.clearAllMocks());
  afterEach(() => {
    if (original === undefined) delete process.env.PROJECT_MESSAGING_ENABLED;
    else process.env.PROJECT_MESSAGING_ENABLED = original;
    jest.clearAllMocks();
  });

  function mockRes() {
    return { json: jest.fn(), status: jest.fn().mockReturnThis() } as unknown as Response;
  }

  it("staff list/send 404 while off, before any permission or DB work", async () => {
    delete process.env.PROJECT_MESSAGING_ENABLED;
    const req = {
      orgId: "org-1",
      params: { id: "project-1" },
      body: { body: "hi" },
      auth: { userId: "user-1", orgId: "org-1", role: "owner", canonicalRole: "owner" },
    } as unknown as Request;
    await expect(projectMessagesController.list(req, mockRes())).rejects.toMatchObject({ statusCode: 404 });
    await expect(projectMessagesController.send(req, mockRes())).rejects.toMatchObject({ statusCode: 404 });
    expect(mockPrisma.project.findFirst).not.toHaveBeenCalled();
  });

  it("portal list/send 404 while off", async () => {
    delete process.env.PROJECT_MESSAGING_ENABLED;
    const req = {
      params: { id: "project-1" },
      body: { body: "hi" },
      customerPortal: { sessionId: "s1", customerId: "customer-1", orgId: "org-1" },
    } as unknown as Request;
    await expect(portalProjectMessagesController.list(req as never, mockRes())).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(portalProjectMessagesController.send(req as never, mockRes())).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("staff send works while on and stamps the author name snapshot", async () => {
    process.env.PROJECT_MESSAGING_ENABLED = "true";
    mockPrisma.appUser.findFirst.mockResolvedValue({ fullName: "Billy Showalter", email: "hello@example.com" });
    mockPrisma.project.findFirst.mockResolvedValue({ id: "project-1", customerId: "customer-1" });
    mockPrisma.projectMessage.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) =>
      messageRow({ ...data, authorKind: "staff", customerReadAt: null })
    );
    const req = {
      orgId: "org-1",
      params: { id: "project-1" },
      body: { body: "On my way" },
      auth: { userId: "user-1", orgId: "org-1", role: "dispatcher", canonicalRole: "dispatcher" },
    } as unknown as Request;
    const res = mockRes();
    await projectMessagesController.send(req, res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(mockPrisma.projectMessage.create.mock.calls[0][0].data.authorName).toBe("Billy Showalter");
  });
});

describe("project_messages migration contract", () => {
  const sql = fs.readFileSync(
    path.join(__dirname, "../prisma/migrations/20261226020000_add_project_messages/migration.sql"),
    "utf8"
  );

  it("forces RLS with staff and portal-own-customer policies", () => {
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("project_messages_customer_portal_scope_policy");
    expect(sql).toContain("current_app_portal_customer_id");
    expect(sql).toContain("author_kind = 'customer'");
    expect(sql).toContain("author_user_id = (SELECT public.current_app_user_id())");
  });

  it("is append-only: no DELETE policy and a read-stamp-only update trigger", () => {
    expect(sql).not.toMatch(/FOR DELETE/);
    expect(sql).toContain("project_messages_read_stamp_only");
    expect(sql).toContain("only read stamps may change");
  });
});
