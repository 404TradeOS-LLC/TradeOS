import express, { Request, Response } from "express";
import request from "supertest";

// Dec 14 lifecycle acceptance (Low): GET /invoices/undefined (and the
// proposal equivalent) returned 500 — the malformed ID reached Prisma's
// UUID column and the resulting error fell through to the generic 500.
// Jobs/expenses/crew-groups routes already reject non-UUID path params with
// a Zod 400 before the controller runs; invoices/proposals must do the same.
// Controllers are stubbed so this proves the param gate itself: pre-fix the
// malformed ID reaches the handler (in production, Prisma) instead of 400ing.
const stubHandler = (req: Request, res: Response) => {
  res.json({ ok: true, params: req.params });
};

jest.mock("../backend/controllers/invoices.controller", () => ({
  invoicesController: new Proxy({}, { get: () => stubHandler }),
}));
jest.mock("../backend/controllers/proposals.controller", () => ({
  proposalsController: new Proxy({}, { get: () => stubHandler }),
}));

import { errorHandler } from "../backend/middleware/errorHandler";
import { invoicesRouter, recoverableInvoiceCreateRouter } from "../backend/routes/invoices.routes";
import { proposalsRouter } from "../backend/routes/proposals.routes";

function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/invoices", recoverableInvoiceCreateRouter);
  app.use("/api/v1/invoices", invoicesRouter);
  app.use("/api/v1/proposals", proposalsRouter);
  app.use(errorHandler);
  return app;
}

const VALID_ID = "f2f5503b-f40b-4c96-a041-140f185ee3ff";

describe("invoice/proposal UUID path params", () => {
  it.each([
    ["GET", "/api/v1/invoices/undefined"],
    ["GET", "/api/v1/proposals/undefined"],
    ["GET", "/api/v1/invoices/not-a-uuid/pdf"],
    ["POST", "/api/v1/invoices/undefined/send"],
    ["POST", "/api/v1/proposals/undefined/accept-offline"],
    ["GET", "/api/v1/invoices/by-project/undefined"],
    ["GET", "/api/v1/proposals/by-project/undefined"],
    ["PATCH", `/api/v1/proposals/${VALID_ID}/selections/undefined`],
    ["DELETE", `/api/v1/proposals/${VALID_ID}/allowances/undefined`],
  ])("rejects a malformed ID with 400, not 500: %s %s", async (method, path) => {
    const response = await request(createApp())[method.toLowerCase() as "get" | "post" | "patch" | "delete"](path);
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Validation failed");
  });

  it("still routes a well-formed UUID to the handler", async () => {
    const invoice = await request(createApp()).get(`/api/v1/invoices/${VALID_ID}`);
    expect(invoice.status).toBe(200);
    expect(invoice.body.params).toEqual({ id: VALID_ID });

    const proposal = await request(createApp()).get(`/api/v1/proposals/${VALID_ID}`);
    expect(proposal.status).toBe(200);
    expect(proposal.body.params).toEqual({ id: VALID_ID });
  });
});
