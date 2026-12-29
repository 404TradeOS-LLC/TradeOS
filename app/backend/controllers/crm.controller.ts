import { Request, Response } from "express";
import { z } from "zod";
import { CrmService } from "../../modules/crm/service";
import { ActivityTimelineService } from "../../modules/intelligence/service";
import { requireOrgAdmin, requireOrgId, requirePermissions, requireRoles } from "../requestContext";
import { nonnegativeMoney, positiveMoney } from "../moneySchemas";

const service = new CrmService();
const activityService = new ActivityTimelineService();
const hexColor = /^#(?:[0-9a-fA-F]{6})$/;
const customerListQuerySchema = z.object({
  query: z.string().trim().min(1).max(320).optional(),
  limit: z.coerce.number().int().min(1).max(250).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
}).strict();

const customerSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    email: z.string().trim().email().max(320).optional(),
    phone: z.string().trim().max(64).optional(),
    address: z.string().trim().max(500).optional(),
    billingAddress: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

const customerUpdateSchema = customerSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: "At least one customer field is required",
});

const serviceAddressSchema = z
  .object({
    label: z.string().trim().max(120).optional(),
    addressLine1: z.string().trim().min(1).max(240),
    addressLine2: z.string().trim().max(240).optional(),
    city: z.string().trim().min(1).max(120),
    state: z.string().trim().min(1).max(120),
    postalCode: z.string().trim().min(1).max(32),
    country: z.string().trim().max(120).optional(),
    isPrimary: z.boolean().optional(),
  })
  .strict();

const serviceAddressUpdateSchema = serviceAddressSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: "At least one service address field is required",
});

const equipmentSchema = z
  .object({
    serviceAddressId: z.guid().optional(),
    name: z.string().trim().min(1).max(160),
    manufacturer: z.string().trim().max(160).optional(),
    model: z.string().trim().max(160).optional(),
    serialNumber: z.string().trim().max(160).optional(),
    installedAt: z.string().datetime().optional(),
    status: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

const equipmentUpdateSchema = equipmentSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: "At least one equipment field is required",
});

const noteSchema = z
  .object({
    entityType: z.enum(["customer", "job"]),
    entityId: z.guid(),
    body: z.string().trim().min(1).max(4000),
  })
  .strict();

const customerImportSchema = z
  .object({
    csvContent: z.string().min(1),
  })
  .strict();

const serviceAgreementSchema = z
  .object({
    serviceAddressId: z.guid().optional(),
    projectId: z.guid().optional(),
    name: z.string().trim().min(1).max(160),
    status: z.string().trim().max(80).optional(),
    startDate: z.string().datetime().optional(),
    endDate: z.string().datetime().optional(),
    billingCadence: z.string().trim().max(80).optional(),
    amount: nonnegativeMoney.optional(),
    terms: z.string().trim().max(4000).optional(),
  })
  .strict();

export const paymentRecordSchema = z
  .object({
    // Audit lane 06 F8: sub-cent payment amounts were accepted and
    // rounded downstream; a recorded payment is cent-exact.
    amount: positiveMoney,
    paymentDate: z.string().datetime(),
    method: z.string().trim().min(1).max(120),
    status: z.string().trim().max(80).optional(),
    reference: z.string().trim().max(160).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

const companyProfileSchema = z
  .object({
    companyName: z.string().trim().min(1).max(160),
    phone: z.string().trim().max(64).optional(),
    email: z.string().trim().email().max(320).optional(),
    address: z.string().trim().max(500).optional(),
    logoUrl: z.string().trim().url().max(500).optional(),
    primaryColor: z.string().regex(hexColor, "primaryColor must be a valid hex color").optional(),
    secondaryColor: z.string().regex(hexColor, "secondaryColor must be a valid hex color").optional(),
  })
  .strict();

export const crmCustomersController = {
  async list(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    const query = customerListQuerySchema.parse(req.query);
    // Bounded page (default 100, max 250) with the full matching total in
    // headers: the array body stays backward-compatible, but truncation is
    // never silent — X-Total-Count/X-Has-More say whether more rows exist
    // and `offset` (next page = offset + rows returned) recovers them,
    // including search matches past the first page.
    const page = await service.listCustomersPage(requireOrgId(req), query);
    res.setHeader("X-Total-Count", String(page.total));
    res.setHeader("X-Limit", String(page.limit));
    res.setHeader("X-Offset", String(page.offset));
    res.setHeader("X-Has-More", String(page.hasMore));
    res.json(page.items);
  },
  async create(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const customer = await service.createCustomer(requireOrgId(req), customerSchema.parse(req.body));
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "customer",
      entityId: customer.id,
      eventType: "customer.created",
      title: `Customer created: ${customer.name}`,
      actorUserId: auth.userId,
    });
    res.status(201).json(customer);
  },
  async getById(req: Request, res: Response) {
    requirePermissions(req, ["crm.read"]);
    res.json(await service.getCustomer(requireOrgId(req), req.params.id));
  },
  async update(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    const input = customerUpdateSchema.parse(req.body);
    const customer = await service.updateCustomer(requireOrgId(req), req.params.id, input);
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "customer",
      entityId: customer.id,
      eventType: "customer.updated",
      title: `Customer updated: ${customer.name}`,
      actorUserId: auth.userId,
      metadata: { fields: Object.keys(input).sort() },
    });
    res.json(customer);
  },
  async remove(req: Request, res: Response) {
    const auth = requirePermissions(req, ["crm.write"]);
    await service.removeCustomer(requireOrgId(req), req.params.id);
    await activityService.record({
      orgId: requireOrgId(req),
      entityType: "customer",
      entityId: req.params.id,
      eventType: "customer.deleted",
      title: "Customer archived",
      actorUserId: auth.userId,
    });
    res.status(204).send();
  },
  async addServiceAddress(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    res.status(201).json(await service.addServiceAddress(requireOrgId(req), req.params.id, serviceAddressSchema.parse(req.body)));
  },
  async updateServiceAddress(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    res.json(
      await service.updateServiceAddress(requireOrgId(req), req.params.id, req.params.addressId, serviceAddressUpdateSchema.parse(req.body))
    );
  },
  async removeServiceAddress(req: Request, res: Response) {
    requirePermissions(req, ["crm.write"]);
    await service.removeServiceAddress(requireOrgId(req), req.params.id, req.params.addressId);
    res.status(204).send();
  },
  async addEquipment(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher"]);
    res.status(201).json(await service.addEquipment(requireOrgId(req), req.params.id, equipmentSchema.parse(req.body)));
  },
  async updateEquipment(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher"]);
    res.json(await service.updateEquipment(requireOrgId(req), req.params.id, req.params.equipmentId, equipmentUpdateSchema.parse(req.body)));
  },
  async removeEquipment(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher"]);
    await service.removeEquipment(requireOrgId(req), req.params.id, req.params.equipmentId);
    res.status(204).send();
  },
  async listServiceAgreements(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    res.json(await service.listServiceAgreements(requireOrgId(req), req.params.id));
  },
  async createServiceAgreement(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher"]);
    res.status(201).json(await service.createServiceAgreement(requireOrgId(req), req.params.id, serviceAgreementSchema.parse(req.body)));
  },
};

export const crmNotesController = {
  async list(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    // Malformed (non-UUID) query IDs are a client error: reject with the
    // central Zod 400 before they reach Prisma's UUID column (#1427 sweep).
    const entityId = z.guid().parse(req.query.entityId);
    res.json(await service.listNotes(requireOrgId(req), req.query.entityType as "customer" | "job", entityId));
  },
  async create(req: Request, res: Response) {
    const auth = requireRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    res.status(201).json(await service.createNote(requireOrgId(req), auth.userId, noteSchema.parse(req.body)));
  },
};

export const crmImportController = {
  async importCustomers(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher"]);
    res.status(201).json(await service.importCustomers(requireOrgId(req), customerImportSchema.parse(req.body).csvContent));
  },
};

export const companyController = {
  async get(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    res.json(await service.getCompanyProfile(requireOrgId(req)));
  },
  async update(req: Request, res: Response) {
    requireOrgAdmin(req);
    res.json(await service.upsertCompanyProfile(requireOrgId(req), companyProfileSchema.parse(req.body)));
  },
};

export const paymentsController = {
  async list(req: Request, res: Response) {
    requireRoles(req, ["owner", "admin", "dispatcher", "technician"]);
    res.json(await service.listPayments(requireOrgId(req), req.params.id));
  },
  async create(req: Request, res: Response) {
    const auth = requirePermissions(req, ["billing.write"]);
    const input = paymentRecordSchema.parse(req.body);
    const rawIdempotencyKey = req.headers["idempotency-key"];
    // Keep older web bundles and external clients working during
    // independent web/API deployments (proposal-create precedent).
    // First-party forms always send a key; unkeyed legacy creates retain
    // the original non-idempotent behavior.
    if (rawIdempotencyKey === undefined) {
      res.status(201).json(await service.createPayment(requireOrgId(req), req.params.id, input, auth.userId, auth.role));
      return;
    }
    const idempotencyKey = z.guid().parse(rawIdempotencyKey).toLowerCase();
    const { payment, replayed } = await service.createPaymentWithIdempotency(
      requireOrgId(req),
      req.params.id,
      input,
      idempotencyKey,
      auth.userId,
      auth.role
    );
    res.setHeader("Idempotency-Replayed", String(replayed));
    res.status(replayed ? 200 : 201).json(payment);
  },
};
