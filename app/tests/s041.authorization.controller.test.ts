import { changeOrdersController } from "../backend/controllers/changeOrders.controller";
import { ChangeOrdersService } from "../modules/change-orders/service";

jest.mock("../modules/change-orders/service", () => ({
  ChangeOrdersService: jest.fn().mockImplementation(() => ({
    create: jest.fn(),
  })),
}));

function requestFor(role: string, body: Record<string, unknown>) {
  return {
    auth: { userId: "user-1", orgId: "org-1", role },
    orgId: "org-1",
    body,
  } as never;
}

// The change-order schema is strict, so only its own contract fields ride along.
// (The supplier-database half of this suite was removed with its controller
// in the Dec 27 backend-deletions audit, #1708.)
const changeOrderBody = {
  projectId: "00000000-0000-4000-8000-000000000001",
  description: "Additional work",
};

describe("S041 application authorization boundaries", () => {
  it("denies technician change-order mutations before the service layer", async () => {
    await expect(
      changeOrdersController.create(requestFor("technician", changeOrderBody), {} as never)
    ).rejects.toMatchObject({ statusCode: 403 });

    expect((ChangeOrdersService as jest.Mock).mock.results[0].value.create).not.toHaveBeenCalled();
  });

  it("keeps the approved mutation permissions available to their existing roles", async () => {
    const changeOrderResponse = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const changeOrderService = (ChangeOrdersService as jest.Mock).mock.results[0].value;
    changeOrderService.create.mockResolvedValue({ id: "change-order-1" });

    await changeOrdersController.create(requestFor("dispatcher", changeOrderBody), changeOrderResponse as never);

    expect(changeOrderService.create).toHaveBeenCalled();
  });
});
