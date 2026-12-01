export interface CreateChangeOrderInput {
  orgId?: string;
  projectId: string;
  estimateId?: string;
  description: string;
  scheduleImpactDays?: number;
  /**
   * Optional price at creation. When a positive amount is supplied, the
   * change order is created with a single line item (1 x amount, described
   * as the change order itself) so the created total is that amount
   * immediately instead of $0. Omitted or 0 keeps the previous behavior:
   * a $0 draft priced later through line items. The amount is stored on the
   * line item, so later recalculations (add/remove line item, approve)
   * keep it — it is never a standalone total that a recalc would wipe.
   */
  amount?: number;
}

export interface UpdateChangeOrderInput {
  orgId?: string;
  description?: string;
  scheduleImpactDays?: number | null;
}

export interface AddChangeOrderLineItemInput {
  orgId?: string;
  changeOrderId: string;
  costItemId?: string;
  description?: string;
  quantity: number;
  unitCost?: number;
}

export interface ChangeOrderDTO {
  id: string;
  projectId: string;
  estimateId: string | null;
  coNumber: number;
  description: string;
  status: string;
  amount: number;
  scheduleImpactDays: number | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChangeOrderLineItemDTO {
  id: string;
  changeOrderId: string;
  costItemId: string | null;
  description: string;
  quantity: number;
  unitCost: number;
  lineCost: number;
  sortOrder: number;
}
