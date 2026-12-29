// Role matrix (audit findings 7/8/19, Dec 27): dispatcher is scheduler-only,
// admin passes CRM gates, legacy estimator/viewer normalize (viewer stays
// read-only on money/capture), expenses are role-gated, and technicians
// capture photos/site visits only on assigned jobs.
const crmService = {
  addEquipment: jest.fn(), updateEquipment: jest.fn(), removeEquipment: jest.fn(),
  listServiceAgreements: jest.fn(), createServiceAgreement: jest.fn(),
  listNotes: jest.fn(), createNote: jest.fn(), importCustomers: jest.fn(),
  getCompanyProfile: jest.fn(), upsertCompanyProfile: jest.fn(),
  listPayments: jest.fn(), createPayment: jest.fn(),
  listCustomers: jest.fn(), createCustomer: jest.fn(), getCustomer: jest.fn(),
  updateCustomer: jest.fn(), removeCustomer: jest.fn(),
  addServiceAddress: jest.fn(), updateServiceAddress: jest.fn(), removeServiceAddress: jest.fn(),
};
const expenseService = {
  list: jest.fn(), getById: jest.fn(), getJobCostSummary: jest.fn(),
  create: jest.fn(), update: jest.fn(), remove: jest.fn(),
  attachReceipt: jest.fn(), listAuditEvents: jest.fn(),
};
const mockPrisma = {
  activityEvent: { create: jest.fn() },
  project: { findFirst: jest.fn(), update: jest.fn() },
  siteVisit: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
  projectFile: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), delete: jest.fn() },
  job: { findFirst: jest.fn() },
  jobAssignment: { findFirst: jest.fn() },
  comment: { findMany: jest.fn(), create: jest.fn() },
};

jest.mock("../modules/crm/service", () => ({
  CrmService: jest.fn().mockImplementation(() => crmService),
}));
jest.mock("../modules/expenses/service", () => ({
  JobExpensesService: jest.fn().mockImplementation(() => expenseService),
}));
jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({ record: jest.fn().mockResolvedValue({}) })),
}));
jest.mock("../db/client", () => ({ prisma: mockPrisma }));
const jobsService = { getById: jest.fn() };
jest.mock("../modules/jobs/service", () => ({
  JobsService: jest.fn().mockImplementation(() => jobsService),
}));

import { hasPermission } from "../domain";
import { requireExactRoles, requireOrgAdmin, requireRoles } from "../backend/requestContext";
import { companyController, crmCustomersController, crmImportController, crmNotesController, paymentsController } from "../backend/controllers/crm.controller";
import { jobsController } from "../backend/controllers/jobs.controller";
import { expensesController } from "../backend/controllers/expenses.controller";
import { projectFilesController, siteVisitsController } from "../backend/controllers/projects.controller";

const PROJECT = "10000000-0000-0000-0000-000000000001";
const JOB = "20000000-0000-0000-0000-000000000002";
const CUSTOMER = "30000000-0000-0000-0000-000000000003";

function req(role: string, overrides: Record<string, unknown> = {}) {
  return {
    orgId: "org-1",
    auth: { userId: "user-1", orgId: "org-1", role },
    params: { id: CUSTOMER, equipmentId: "eq-1", jobId: JOB, expenseId: "exp-1" },
    query: {},
    body: {},
    ...overrides,
  } as never;
}
function res() {
  const r: any = {};
  r.status = jest.fn().mockReturnValue(r);
  r.json = jest.fn().mockReturnValue(r);
  r.send = jest.fn().mockReturnValue(r);
  return r;
}

beforeEach(() => {
  jest.clearAllMocks();
  for (const fn of Object.values(crmService)) (fn as jest.Mock).mockResolvedValue({ id: "x" });
  for (const fn of Object.values(expenseService)) (fn as jest.Mock).mockResolvedValue({ id: "x" });
  mockPrisma.project.findFirst.mockResolvedValue({ id: PROJECT, orgId: "org-1", name: "P", simpleScope: "deck", jobType: "Deck", status: "active" });
  mockPrisma.project.update.mockResolvedValue({});
  mockPrisma.siteVisit.create.mockImplementation(({ data }: any) => Promise.resolve({ id: "visit-1", ...data }));
  mockPrisma.siteVisit.update.mockImplementation(({ data }: any) => Promise.resolve({ id: "visit-1", ...data }));
  mockPrisma.projectFile.create.mockImplementation(({ data }: any) => Promise.resolve({ id: "file-1", ...data }));
  mockPrisma.job.findFirst.mockResolvedValue({ id: JOB });
  mockPrisma.comment.findMany.mockResolvedValue([]);
  mockPrisma.comment.create.mockResolvedValue({ id: "note-1" });
  jobsService.getById.mockResolvedValue({ id: JOB });
});

describe("dispatcher is scheduler-only", () => {
  it.each(["dispatcher", "estimator"])("%s is denied org-admin surfaces, keeps scheduling", (role) => {
    // requireOrgAdmin backs billing checkout/portal, Athena policy, feature
    // flags, settings update, Brand Studio writes, company profile update.
    expect(() => requireOrgAdmin(req(role))).toThrow("Admin access required");
    expect(hasPermission(role, "company.manage")).toBe(false);
    expect(hasPermission(role, "settings.manage")).toBe(false);
    expect(hasPermission(role, "team.manage")).toBe(false);
    expect(hasPermission(role, "dispatch.manage")).toBe(true);
    expect(hasPermission(role, "crm.write")).toBe(true);
  });
  it.each(["owner", "admin"])("%s passes org-admin", (role) => {
    expect(requireOrgAdmin(req(role))).toMatchObject({ role });
  });
  it.each(["technician", "viewer"])("%s is denied org-admin and dispatch", (role) => {
    expect(() => requireOrgAdmin(req(role))).toThrow("Admin access required");
    expect(hasPermission(role, "dispatch.manage")).toBe(false);
  });
});

describe("legacy normalization", () => {
  it("estimator passes dispatcher role lists; viewer never escalates to technician", () => {
    expect(requireRoles(req("estimator"), ["owner", "admin", "dispatcher"])).toMatchObject({ role: "estimator" });
    expect(() => requireRoles(req("viewer"), ["owner", "admin", "dispatcher", "technician"])).toThrow(/permission/i);
    expect(requireRoles(req("viewer"), ["viewer"])).toMatchObject({ role: "viewer" });
  });
  it("exact-role gates do not escalate viewer", () => {
    expect(() => requireExactRoles(req("viewer"), ["technician"])).toThrow(/permission/i);
    expect(requireExactRoles(req("technician"), ["technician"])).toMatchObject({ role: "technician" });
  });
});

describe("admin passes CRM gates", () => {
  it("admin equipment/service-agreement/import/company/notes/payments", async () => {
    await crmCustomersController.addEquipment(req("admin", { body: { name: "HVAC" } }), res());
    await crmCustomersController.listServiceAgreements(req("admin"), res());
    await crmCustomersController.createServiceAgreement(req("admin", { body: { name: "Plan" } }), res());
    await crmImportController.importCustomers(req("admin", { body: { csvContent: "name\nAcme" } }), res());
    await companyController.get(req("admin"), res());
    await crmNotesController.list(req("admin", { query: { entityType: "customer", entityId: CUSTOMER } }), res());
    await jobsController.listNotes(req("admin", { params: { jobId: JOB } }), res());
    await paymentsController.list(req("admin"), res());
    expect(crmService.addEquipment).toHaveBeenCalled();
    expect(crmService.importCustomers).toHaveBeenCalled();
  });
  it("technician still denied CRM write gates; viewer cannot add job notes", async () => {
    await expect(crmCustomersController.addEquipment(req("technician", { body: { name: "HVAC" } }), res()))
      .rejects.toMatchObject({ statusCode: 403 });
    await expect(jobsController.addNote(req("viewer", { params: { jobId: JOB }, body: { body: "hi" } }), res()))
      .rejects.toMatchObject({ statusCode: 403 });
    await jobsController.addNote(req("technician", { params: { jobId: JOB }, body: { body: "hi" } }), res());
    expect(mockPrisma.comment.create).toHaveBeenCalledTimes(1);
  });
  it("dispatcher denied company profile update, admin allowed", async () => {
    const body = { companyName: "Acme" };
    await expect(companyController.update(req("dispatcher", { body }), res())).rejects.toMatchObject({ statusCode: 403 });
    await companyController.update(req("admin", { body }), res());
    expect(crmService.upsertCompanyProfile).toHaveBeenCalledTimes(1);
  });
});

describe("expenses role gate", () => {
  const createBody = { amountCents: 1000, category: "material", incurredOn: "2026-12-01" };
  it.each(["owner", "admin", "dispatcher", "technician"])("%s may create", async (role) => {
    await expensesController.create(req(role, { body: createBody }), res());
    expect(expenseService.create).toHaveBeenCalled();
  });
  it("estimator cannot create (jobs-RLS visibility), viewer cannot create/update/receipt/void", async () => {
    await expect(expensesController.create(req("estimator", { body: createBody }), res())).rejects.toMatchObject({ statusCode: 403 });
    await expect(expensesController.create(req("viewer", { body: createBody }), res())).rejects.toMatchObject({ statusCode: 403 });
    await expect(expensesController.update(req("viewer", { body: { amountCents: 5 } }), res())).rejects.toMatchObject({ statusCode: 403 });
    await expect(expensesController.attachReceipt(req("viewer", {
      body: { receiptStoragePath: "p", receiptFileName: "r.png", receiptContentType: "image/png", receiptSizeBytes: 10 },
    }), res())).rejects.toMatchObject({ statusCode: 403 });
    await expect(expensesController.remove(req("viewer", { body: {} }), res())).rejects.toMatchObject({ statusCode: 403 });
    expect(expenseService.create).not.toHaveBeenCalled();
    expect(expenseService.remove).not.toHaveBeenCalled();
  });
  it.each(["dispatcher", "estimator", "technician"])("%s cannot void (owner/admin money action)", async (role) => {
    await expect(expensesController.remove(req(role, { body: {} }), res())).rejects.toMatchObject({ statusCode: 403 });
    expect(expenseService.remove).not.toHaveBeenCalled();
  });
  it.each(["owner", "admin"])("%s may void", async (role) => {
    await expensesController.remove(req(role, { body: {} }), res());
    expect(expenseService.remove).toHaveBeenCalled();
  });
});

describe("technician assigned-job capture", () => {
  const photoBody = {
    fileType: "image/jpeg",
    fileName: "photo.jpg",
    storagePath: `${PROJECT}/123e4567-e89b-12d3-a456-426614174000-photo.jpg`,
    fileUrl: `https://example.supabase.co/storage/v1/object/authenticated/project-files/${PROJECT}/123e4567-e89b-12d3-a456-426614174000-photo.jpg`,
  };
  it("assigned technician uploads a photo; unassigned and viewer are denied", async () => {
    mockPrisma.jobAssignment.findFirst.mockResolvedValue({ id: "a-1" });
    await projectFilesController.create(req("technician", { params: { id: PROJECT }, body: photoBody }), res());
    expect(mockPrisma.projectFile.create).toHaveBeenCalled();
    expect(mockPrisma.jobAssignment.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "user-1", removedAt: null, declinedAt: null }),
    }));

    jest.clearAllMocks();
    mockPrisma.project.findFirst.mockResolvedValue({ id: PROJECT, orgId: "org-1", status: "active" });
    mockPrisma.jobAssignment.findFirst.mockResolvedValue(null);
    await expect(projectFilesController.create(req("technician", { params: { id: PROJECT }, body: photoBody }), res()))
      .rejects.toMatchObject({ statusCode: 403 });
    await expect(projectFilesController.create(req("viewer", { params: { id: PROJECT }, body: photoBody }), res()))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(mockPrisma.projectFile.create).not.toHaveBeenCalled();
  });
  it("assigned technician uploads with the intake payload fileType photo", async () => {
    mockPrisma.jobAssignment.findFirst.mockResolvedValue({ id: "a-1" });
    await projectFilesController.create(req("technician", {
      params: { id: PROJECT }, body: { ...photoBody, fileType: "photo" },
    }), res());
    expect(mockPrisma.projectFile.create).toHaveBeenCalled();
  });
  it("assigned technician cannot upload non-photo documents", async () => {
    mockPrisma.jobAssignment.findFirst.mockResolvedValue({ id: "a-1" });
    await expect(projectFilesController.create(req("technician", {
      params: { id: PROJECT }, body: { ...photoBody, fileType: "application/pdf" },
    }), res())).rejects.toMatchObject({ statusCode: 403 });
  });
  it("assigned technician captures a site visit but cannot schedule one", async () => {
    mockPrisma.jobAssignment.findFirst.mockResolvedValue({ id: "a-1" });
    await siteVisitsController.create(req("technician", {
      params: { id: PROJECT }, body: { jobId: JOB, notes: "On site", complete: true },
    }), res());
    expect(mockPrisma.siteVisit.create).toHaveBeenCalled();

    await expect(siteVisitsController.create(req("technician", {
      params: { id: PROJECT }, body: { jobId: JOB, scheduledAt: "2027-01-05T15:00:00.000Z" },
    }), res())).rejects.toMatchObject({ statusCode: 403 });
  });
  it("unassigned technician cannot capture a site visit; dispatcher can schedule", async () => {
    mockPrisma.jobAssignment.findFirst.mockResolvedValue(null);
    await expect(siteVisitsController.create(req("technician", {
      params: { id: PROJECT }, body: { jobId: JOB, notes: "x", complete: true },
    }), res())).rejects.toMatchObject({ statusCode: 403 });

    await siteVisitsController.create(req("dispatcher", {
      params: { id: PROJECT }, body: { scheduledAt: "2027-01-05T15:00:00.000Z" },
    }), res());
    expect(mockPrisma.siteVisit.create).toHaveBeenCalledTimes(1);
  });
  it("assigned technician completes a visit but cannot reschedule it", async () => {
    mockPrisma.siteVisit.findFirst.mockResolvedValue({
      id: "visit-1", projectId: PROJECT, jobId: JOB,
      scheduledAt: new Date("2027-01-05T15:00:00.000Z"), capturedAt: null,
      notes: null, transcript: null, detailsJson: null, measurementsJson: null,
      confidenceScore: null, intakeResultJson: null,
      project: { id: PROJECT, simpleScope: "deck", jobType: "Deck", status: "active" },
    });
    mockPrisma.jobAssignment.findFirst.mockResolvedValue({ id: "a-1" });
    await siteVisitsController.update(req("technician", {
      params: { id: PROJECT, siteVisitId: "visit-1" }, body: { notes: "Done", complete: true },
    }), res());
    expect(mockPrisma.siteVisit.update).toHaveBeenCalled();

    await expect(siteVisitsController.update(req("technician", {
      params: { id: PROJECT, siteVisitId: "visit-1" }, body: { scheduledAt: "2027-01-06T15:00:00.000Z" },
    }), res())).rejects.toMatchObject({ statusCode: 403 });
  });
});
