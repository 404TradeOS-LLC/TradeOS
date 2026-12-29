import { Request, Response } from "express";

const createCustomerMock = jest.fn();
const listCustomersMock = jest.fn();
const listCustomersPageMock = jest.fn();
const getCustomerMock = jest.fn();
const updateCustomerMock = jest.fn();
const removeCustomerMock = jest.fn();
const addServiceAddressMock = jest.fn();
const updateServiceAddressMock = jest.fn();
const removeServiceAddressMock = jest.fn();
const recordMock = jest.fn();
const createPaymentMock = jest.fn();
const createPaymentWithIdempotencyMock = jest.fn();

jest.mock("../modules/crm/service", () => ({
  CrmService: jest.fn().mockImplementation(() => ({
    listCustomers: listCustomersMock,
    listCustomersPage: listCustomersPageMock,
    createCustomer: createCustomerMock,
    getCustomer: getCustomerMock,
    updateCustomer: updateCustomerMock,
    removeCustomer: removeCustomerMock,
    addServiceAddress: addServiceAddressMock,
    updateServiceAddress: updateServiceAddressMock,
    removeServiceAddress: removeServiceAddressMock,
    addEquipment: jest.fn(),
    updateEquipment: jest.fn(),
    removeEquipment: jest.fn(),
    listServiceAgreements: jest.fn(),
    createServiceAgreement: jest.fn(),
    listNotes: jest.fn(),
    createNote: jest.fn(),
    importCustomers: jest.fn(),
    getCompanyProfile: jest.fn(),
    upsertCompanyProfile: jest.fn(),
    listPayments: jest.fn(),
    createPayment: createPaymentMock,
    createPaymentWithIdempotency: createPaymentWithIdempotencyMock,
  })),
}));

jest.mock("../modules/intelligence/service", () => ({
  ActivityTimelineService: jest.fn().mockImplementation(() => ({
    record: recordMock,
  })),
}));

import { crmCustomersController, paymentsController } from "../backend/controllers/crm.controller";

function buildResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
    send: jest.fn().mockReturnThis(),
    setHeader: jest.fn().mockReturnThis(),
  } as unknown as Response;
}

function buildRequest(body: unknown, role = "dispatcher", query: Record<string, unknown> = {}, headers: Record<string, unknown> = {}) {
  return {
    body,
    query,
    headers,
    params: { id: "customer-1", addressId: "address-1" },
    orgId: "org-1",
    auth: { userId: "user-1", orgId: "org-1", role, canonicalRole: role },
  } as unknown as Request;
}

describe("crmCustomersController", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("records an activity event when a customer is created", async () => {
    createCustomerMock.mockResolvedValue({
      id: "customer-1",
      name: "Acme Industries",
    });
    recordMock.mockResolvedValue({});

    const req = buildRequest({ name: "Acme Industries" });
    const res = buildResponse();

    await crmCustomersController.create(req, res);

    expect(createCustomerMock).toHaveBeenCalledWith("org-1", { name: "Acme Industries" });
    expect(recordMock).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        entityType: "customer",
        entityId: "customer-1",
        eventType: "customer.created",
        actorUserId: "user-1",
      })
    );
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("passes bounded customer search through the authenticated organization scope", async () => {
    listCustomersPageMock.mockResolvedValue({
      items: [{ id: "customer-1", name: "Smith Family" }],
      total: 1,
      limit: 25,
      offset: 0,
      hasMore: false,
      nextOffset: null,
    });
    const response = buildResponse();

    await crmCustomersController.list(buildRequest({}, "admin", { query: " Smith ", limit: "25" }), response);

    expect(listCustomersPageMock).toHaveBeenCalledWith("org-1", { query: "Smith", limit: 25 });
    expect(response.json).toHaveBeenCalledWith([{ id: "customer-1", name: "Smith Family" }]);
    expect(response.setHeader).toHaveBeenCalledWith("X-Total-Count", "1");
    expect(response.setHeader).toHaveBeenCalledWith("X-Has-More", "false");
  });

  it("exposes the total and accepts an offset so pages past the cap are recoverable, never silent", async () => {
    listCustomersPageMock.mockResolvedValue({
      items: [{ id: "customer-101", name: "Zebra Smith" }],
      total: 639,
      limit: 100,
      offset: 100,
      hasMore: true,
      nextOffset: 200,
    });
    const response = buildResponse();

    await crmCustomersController.list(buildRequest({}, "admin", { limit: "100", offset: "100" }), response);

    expect(listCustomersPageMock).toHaveBeenCalledWith("org-1", { limit: 100, offset: 100 });
    expect(response.setHeader).toHaveBeenCalledWith("X-Total-Count", "639");
    expect(response.setHeader).toHaveBeenCalledWith("X-Limit", "100");
    expect(response.setHeader).toHaveBeenCalledWith("X-Offset", "100");
    expect(response.setHeader).toHaveBeenCalledWith("X-Has-More", "true");
    expect(response.json).toHaveBeenCalledWith([{ id: "customer-101", name: "Zebra Smith" }]);
  });

  it("rejects invalid customer search bounds before reading CRM data", async () => {
    await expect(
      crmCustomersController.list(buildRequest({}, "admin", { query: " ", limit: "251" }), buildResponse())
    ).rejects.toBeDefined();
    await expect(
      crmCustomersController.list(buildRequest({}, "admin", { offset: "-1" }), buildResponse())
    ).rejects.toBeDefined();
    expect(listCustomersPageMock).not.toHaveBeenCalled();
  });

  it("allows crm.write roles to create and update customers", async () => {
    createCustomerMock.mockResolvedValue({ id: "customer-1", name: "Acme" });
    updateCustomerMock.mockResolvedValue({ id: "customer-1", name: "Updated" });
    recordMock.mockResolvedValue({});

    for (const role of ["owner", "admin", "dispatcher"]) {
      await crmCustomersController.create(buildRequest({ name: "Acme" }, role), buildResponse());
      await crmCustomersController.update(buildRequest({ name: "Updated" }, role), buildResponse());
    }

    expect(createCustomerMock).toHaveBeenCalledTimes(3);
    expect(updateCustomerMock).toHaveBeenCalledTimes(3);
  });

  it("keeps technician customer and address writes closed", async () => {
    await expect(
      crmCustomersController.create(buildRequest({ name: "Acme" }, "technician"), buildResponse())
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      crmCustomersController.update(buildRequest({ name: "Acme" }, "technician"), buildResponse())
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      crmCustomersController.addServiceAddress(
        buildRequest({ addressLine1: "1 Main", city: "Terre Haute", state: "IN", postalCode: "47802" }, "technician"),
        buildResponse()
      )
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(createCustomerMock).not.toHaveBeenCalled();
    expect(addServiceAddressMock).not.toHaveBeenCalled();
  });

  it("allows admin to create, edit and remove a service address", async () => {
    const input = { addressLine1: "1 Main", city: "Terre Haute", state: "IN", postalCode: "47802" };
    addServiceAddressMock.mockResolvedValue({ id: "address-1", ...input });
    updateServiceAddressMock.mockResolvedValue({ id: "address-1", ...input });
    removeServiceAddressMock.mockResolvedValue(undefined);
    const request = buildRequest(input, "admin");

    await crmCustomersController.addServiceAddress(request, buildResponse());
    await crmCustomersController.updateServiceAddress(request, buildResponse());
    await crmCustomersController.removeServiceAddress(request, buildResponse());

    expect(addServiceAddressMock).toHaveBeenCalledWith("org-1", "customer-1", input);
    expect(updateServiceAddressMock).toHaveBeenCalledWith("org-1", "customer-1", "address-1", input);
    expect(removeServiceAddressMock).toHaveBeenCalledWith("org-1", "customer-1", "address-1");
  });

  it("rejects invalid address fields before calling the service", async () => {
    await expect(
      crmCustomersController.addServiceAddress(buildRequest({ addressLine1: "", city: "Terre Haute" }, "admin"), buildResponse())
    ).rejects.toBeDefined();
    expect(addServiceAddressMock).not.toHaveBeenCalled();
  });
});

describe("paymentsController.create idempotency", () => {
  const body = { amount: 200, paymentDate: "2026-07-01T00:00:00.000Z", method: "cash" };
  const key = "9a8b7c6d-5e4f-4321-8abc-0123456789ab";

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("keeps unkeyed legacy creates on the original path", async () => {
    createPaymentMock.mockResolvedValue({ id: "payment-1" });
    const res = buildResponse();
    await paymentsController.create(buildRequest(body, "owner"), res);
    expect(createPaymentMock).toHaveBeenCalledWith("org-1", "customer-1", body, "user-1", "owner");
    expect(createPaymentWithIdempotencyMock).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("returns 201 for a fresh keyed payment and 200 with the replay header for a retry", async () => {
    createPaymentWithIdempotencyMock
      .mockResolvedValueOnce({ payment: { id: "payment-1" }, replayed: false })
      .mockResolvedValueOnce({ payment: { id: "payment-1" }, replayed: true });
    const req = () => buildRequest(body, "owner", {}, { "idempotency-key": key });

    const first = buildResponse();
    await paymentsController.create(req(), first);
    expect(createPaymentWithIdempotencyMock).toHaveBeenCalledWith("org-1", "customer-1", body, key, "user-1", "owner");
    expect(first.setHeader).toHaveBeenCalledWith("Idempotency-Replayed", "false");
    expect(first.status).toHaveBeenCalledWith(201);

    const replay = buildResponse();
    await paymentsController.create(req(), replay);
    expect(replay.setHeader).toHaveBeenCalledWith("Idempotency-Replayed", "true");
    expect(replay.status).toHaveBeenCalledWith(200);
    expect(replay.json).toHaveBeenCalledWith({ id: "payment-1" });
  });

  it("rejects a malformed idempotency key before calling the service", async () => {
    await expect(
      paymentsController.create(buildRequest(body, "owner", {}, { "idempotency-key": "not-a-guid" }), buildResponse())
    ).rejects.toBeDefined();
    expect(createPaymentWithIdempotencyMock).not.toHaveBeenCalled();
    expect(createPaymentMock).not.toHaveBeenCalled();
  });
});
