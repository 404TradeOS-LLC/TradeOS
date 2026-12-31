import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../db/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import { ActivityTimelineService } from "../intelligence/service";
import { hasPermission, normalizeContractStatus, normalizeProposalStatus } from "../../domain/contracts";
import { renderContractPdf } from "./pdf";
import { getDocumentBrand, getOrganizationEstimatorDefault } from "../documents/branding";
import { documentEstimatorFromSnapshot, freezeDocumentEstimator } from "../documents/estimator";
import { loadOrganizationPdfLogo } from "../documents/pdf-logo-storage";
import { ContractDTO, ContractDocument, ContractEventDTO, CreateContractInput, PortalSignContractInput, SignContractInput } from "./types";
import { PaymentTermsService } from "../payment-terms/service";
import { isValidSignatureDataUrl } from "../proposals/signatureValidation";
import {
  frozenPaymentScheduleRows,
  latestFrozenPaymentTerms,
} from "../payment-terms/snapshot";
import { frozenSnapshotText, latestVerifiedSnapshot } from "../proposals/sendClaims";

const DEFAULT_TERMS =
  "This contract incorporates the accepted proposal in full. Work will proceed as scoped, with any changes " +
  "documented and priced via a separate change order. Payment terms follow the invoicing schedule agreed upon acceptance.";

export class ContractsService {
  private readonly activityService = new ActivityTimelineService();

  async create(input: CreateContractInput): Promise<ContractDTO> {
    assertContractWriteAccess(input.actorRole);
    const proposal = await prisma.proposal.findFirst({
      where: { id: input.proposalId, project: input.orgId ? { orgId: input.orgId } : undefined },
      include: { contracts: { select: { id: true }, take: 1 }, deliveries: { orderBy: { occurredAt: "desc" } } },
    });
    if (!proposal) throw new ApiError(404, `Proposal ${input.proposalId} not found`);
    if (proposal.contracts?.length) {
      throw new ApiError(409, `Proposal ${input.proposalId} already has contract ${proposal.contracts[0].id}`);
    }
    if (normalizeProposalStatus(proposal.status) !== "accepted") throw new ApiError(409, `Proposal ${input.proposalId} must be accepted before a contract can be created`);
    if (proposal.finalPrice == null) throw new ApiError(409, `Proposal ${input.proposalId} must have a final price before a contract can be created`);

    // Contract carries the text the customer accepted (frozen at the
    // gated send, frozen nulls included), never unsent live edits;
    // legacy snapshots without text fields fall back to live.
    const frozenSnapshot = latestVerifiedSnapshot(proposal.deliveries ?? []);
    const termsText =
      input.termsText ??
      frozenSnapshotText(frozenSnapshot, "termsAndConditions", proposal.termsAndConditions) ??
      DEFAULT_TERMS;
    // S102: contract references the frozen billing plan instead of keeping a
    // second schedule copy to drift; cent amounts snapshot for the record.
    const billingPlan = input.orgId
      ? await new PaymentTermsService().getBillingPlanForProposal(proposal.id, input.orgId)
      : null;
    // Both snapshot representations derive from the accepted frozen
    // package (including frozen absence); live mirror only for legacy.
    const frozenTerms = latestFrozenPaymentTerms(proposal.deliveries ?? [], proposal.id);
    const snapshot = {
      proposalId: proposal.id,
      projectId: proposal.projectId,
      contractAmount: Number(proposal.finalPrice),
      companyName: frozenSnapshotText(frozenSnapshot, "companyName", proposal.companyName),
      scopeOfWork: frozenSnapshotText(frozenSnapshot, "scopeOfWork", proposal.scopeOfWork),
      assumptions: frozenSnapshotText(frozenSnapshot, "assumptions", proposal.assumptions),
      exclusions: frozenSnapshotText(frozenSnapshot, "exclusions", proposal.exclusions),
      timeline: frozenSnapshotText(frozenSnapshot, "timeline", proposal.timeline),
      paymentSchedule: frozenTerms.found
        ? frozenPaymentScheduleRows(frozenTerms.terms)
        : proposal.paymentScheduleJson,
      billingPlanId: billingPlan?.id ?? null,
      paymentTermsNote: billingPlan?.paymentTermsNote ?? null,
      paymentMilestones: billingPlan
        ? billingPlan.milestones.filter((milestone) => !milestone.changeOrderId).map((milestone) => ({
            label: milestone.label,
            kind: milestone.kind,
            amountCents: milestone.amountCents,
            dueTrigger: milestone.dueTrigger,
            dueDate: milestone.dueDate,
          }))
        : null,
      termsText,
      // D10: freeze the estimator into the contract snapshot at
      // creation — the proposal's frozen send estimator wins; legacy
      // proposals without one freeze the current Settings default.
      estimator: freezeDocumentEstimator({
        override: frozenSnapshot?.estimator,
        settingsDefault: frozenSnapshot?.estimator === undefined
          ? await getOrganizationEstimatorDefault(input.orgId)
          : null,
      }),
    };

    const row = await prisma.contract.create({
      data: {
        projectId: proposal.projectId,
        proposalId: proposal.id,
        termsText,
        contractAmount: proposal.finalPrice,
        snapshotJson: snapshot,
      },
    });
    await this.recordContractEvent({
      orgId: input.orgId,
      contractId: row.id,
      projectId: row.projectId,
      actorUserId: input.actorUserId,
      eventType: "contract.created",
      metadata: {
        proposalId: row.proposalId,
        status: row.status,
      },
    });
    return this.getById(row.id, input.orgId);
  }

  async listByProject(projectId: string, orgId?: string): Promise<ContractDTO[]> {
    const rows = await prisma.contract.findMany({
      where: { projectId, project: orgId ? { orgId } : undefined },
      include: { events: { orderBy: { occurredAt: "desc" } } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(toDTO);
  }

  async getById(id: string, orgId?: string): Promise<ContractDTO> {
    const row = await this.findOrThrow(id, orgId);
    return toDTO(row);
  }

  async sign(id: string, input: SignContractInput): Promise<ContractDTO> {
    assertContractWriteAccess(input.actorRole);
    // Governed in-person signing (audit finding 5): staff may not sign
    // "as" an absent customer. Parity with staff proposal acceptance —
    // typed name + valid drawn signature — plus an explicit
    // customer-present attestation by the staff actor, all recorded in
    // the contract.signed audit event below.
    const signerName = input.signerName?.trim() ?? "";
    if (signerName.length < 1 || signerName.length > 200) {
      throw new ApiError(400, "Signer name is required");
    }
    if (input.customerPresentAttested !== true) {
      throw new ApiError(
        400,
        "Attest that the customer is present and signing in person, or send the contract to the customer portal for them to sign"
      );
    }
    if (!isValidSignatureDataUrl(input.signatureDataUrl) || input.signatureDataUrl.length > 2_000_000) {
      throw new ApiError(400, "A drawn signature is required to sign this contract");
    }
    const row = await this.findOrThrow(id, input.orgId);
    if (row.status !== "pending_signature") throw new ApiError(409, `Contract ${id} cannot be signed from status ${row.status}`);
    const updated = await prisma.contract.updateMany({
      where: { id, status: "pending_signature", project: input.orgId ? { orgId: input.orgId } : undefined },
      data: {
        status: "signed",
        signerName,
        signerEmail: input.signerEmail,
        signatureDataUrl: input.signatureDataUrl,
        // In-person on a staff device: staff network/browser metadata is
        // not the signer's, so none is recorded (proposal parity).
        signatureIpReported: null,
        signatureUserAgentReported: null,
        signedAt: new Date(),
      },
    });
    if (updated.count !== 1) {
      throw new ApiError(409, `Contract ${id} changed before it could be signed`);
    }
    await this.recordContractEvent({
      orgId: input.orgId,
      contractId: row.id,
      projectId: row.projectId,
      actorUserId: input.actorUserId,
      eventType: "contract.signed",
      recipientEmail: input.signerEmail ?? row.signerEmail ?? null,
      metadata: {
        previousStatus: row.status,
        newStatus: "signed",
        signerName,
        source: "staff_recorded_in_person",
        customerPresentAttested: true,
        attestedByUserId: input.actorUserId ?? null,
      },
    });
    return this.getById(id, input.orgId);
  }

  async signAsPortalCustomer(id: string, input: PortalSignContractInput): Promise<ContractDTO> {
    const row = await this.findOrThrow(id, input.orgId);
    if (row.status !== "pending_signature") throw new ApiError(409, `Contract ${id} cannot be signed from status ${row.status}`);

    // The migration grants this transaction one narrowly scoped customer
    // UPDATE policy. It is keyed by the already-verified portal customer and
    // contract, so a portal session never receives staff write privileges.
    await prisma.$queryRaw(Prisma.sql`
      select set_config('app.portal_contract_id', ${id}, true)
    `);
    const updated = await prisma.contract.updateMany({
      where: { id, status: "pending_signature", project: { orgId: input.orgId, customerId: input.customerId } },
      data: {
        status: "signed",
        signerName: input.signerName,
        signerEmail: input.signerEmail,
        signatureDataUrl: input.signatureDataUrl,
        signatureIpReported: input.signatureIpReported,
        signatureUserAgentReported: input.signatureUserAgentReported,
        signedAt: new Date(),
      },
    });
    if (updated.count !== 1) throw new ApiError(409, `Contract ${id} changed before it could be signed`);

    await this.recordContractEvent({
      orgId: input.orgId,
      contractId: id,
      projectId: row.projectId,
      eventType: "contract.signed",
      recipientEmail: input.signerEmail,
      metadata: {
        previousStatus: row.status,
        newStatus: "signed",
        signerName: input.signerName,
        actorType: "customer_portal",
        customerId: input.customerId,
        portalSessionId: input.portalSessionId,
        signatureIpReported: input.signatureIpReported ?? null,
        signatureUserAgentReported: input.signatureUserAgentReported ?? null,
      },
    });
    return this.getById(id, input.orgId);
  }

  async void(id: string, orgId: string, actorUserId?: string, actorRole?: string, reason?: string): Promise<ContractDTO> {
    assertContractWriteAccess(actorRole);
    // Void is destructive and one click was enough (frontend audit):
    // a stated reason is required and lands in the audit event.
    const voidReason = reason?.trim() ?? "";
    if (voidReason.length < 3 || voidReason.length > 500) {
      throw new ApiError(400, "Provide a reason (3-500 characters) for voiding this contract");
    }
    const row = await this.findOrThrow(id, orgId);
    if (row.status === "signed") throw new ApiError(409, `Contract ${id} has already been signed and cannot be voided`);
    if (row.status === "voided") throw new ApiError(409, `Contract ${id} has already been voided`);
    const updated = await prisma.contract.updateMany({
      where: { id, status: row.status, project: orgId ? { orgId } : undefined },
      data: { status: "voided" },
    });
    if (updated.count !== 1) {
      throw new ApiError(409, `Contract ${id} changed before it could be voided`);
    }
    await this.recordContractEvent({
      orgId,
      contractId: row.id,
      projectId: row.projectId,
      actorUserId,
      eventType: "contract.voided",
      recipientEmail: row.signerEmail,
      metadata: { previousStatus: row.status, newStatus: "voided", proposalId: row.proposalId, voidReason },
    });
    return this.getById(id, orgId);
  }

  async getPdf(id: string, orgId?: string): Promise<ContractDocument> {
    const row = await prisma.contract.findFirst({
      where: { id, project: orgId ? { orgId } : undefined },
      include: { project: { include: { customer: true, organization: true } } },
    });
    if (!row) throw new ApiError(404, `Contract ${id} not found`);

    const brand = await getDocumentBrand(orgId, row.project.organization?.name ?? "Your Company Name");
    const logoImage = await loadOrganizationPdfLogo(orgId);
    const snapshot = asRecord(row.snapshotJson);
    const buffer = await renderContractPdf(
      {
        ...row,
        contractAmount: row.contractAmount != null ? Number(row.contractAmount) : null,
        scopeOfWork:
          typeof snapshot?.scopeOfWork === "string"
            ? snapshot.scopeOfWork
            : "Legacy contract: immutable scope snapshot unavailable.",
        // S102: render the milestone snapshot frozen at contract
        // creation — never live billing-plan state, which moves as
        // milestones are billed/paid/split after signing.
        paymentMilestones: contractSnapshotMilestones(snapshot),
        paymentTermsNote:
          typeof snapshot?.paymentTermsNote === "string" ? snapshot.paymentTermsNote : null,
      },
      {
        brand,
        logoImage,
        // Frozen snapshot estimator outranks live Settings; legacy
        // contracts without the key fall through to the brand default.
        frozenEstimator: documentEstimatorFromSnapshot(snapshot),
      }
    );
    return {
      buffer,
      filename: `contract-${row.project.name.replace(/\s+/g, "-").toLowerCase()}.pdf`,
      contentType: "application/pdf",
    };
  }

  private async findOrThrow(id: string, orgId?: string) {
    const row = await prisma.contract.findFirst({
      where: { id, project: orgId ? { orgId } : undefined },
      include: {
        events: { orderBy: { occurredAt: "desc" } },
        project: true,
      },
    });
    if (!row) throw new ApiError(404, `Contract ${id} not found`);
    return row;
  }

  private async recordContractEvent(input: {
    orgId?: string;
    contractId: string;
    projectId: string;
    actorUserId?: string;
    eventType: string;
    recipientEmail?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    if (!input.orgId) {
      throw new ApiError(500, `Contract ${input.contractId} is missing organization scope`);
    }
    await prisma.contractEvent.create({
      data: {
        orgId: input.orgId,
        contractId: input.contractId,
        eventType: input.eventType,
        actorUserId: input.actorUserId,
        recipientEmail: input.recipientEmail,
        metadataJson: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });
    await this.activityService.record({
      orgId: input.orgId,
      entityType: "project",
      entityId: input.projectId,
      eventType: input.eventType,
      title: input.eventType.replace("contract.", "Contract ").replaceAll("_", " "),
      actorUserId: input.actorUserId,
      metadata: {
        contractId: input.contractId,
        recipientEmail: input.recipientEmail ?? null,
        ...(input.metadata ?? {}),
      },
    });
  }
}

function toDTO(row: {
  id: string;
  projectId: string;
  proposalId: string;
  status: string;
  termsText: string;
  contractAmount?: unknown;
  snapshotJson?: Prisma.JsonValue | null;
  signerName: string | null;
  signerEmail: string | null;
  signatureDataUrl: string | null;
  signatureIpReported: string | null;
  signatureUserAgentReported?: string | null;
  signedAt: Date | null;
  createdAt: Date;
  events?: Array<{
    id: string;
    eventType: string;
    actorUserId: string | null;
    recipientEmail: string | null;
    metadataJson: Prisma.JsonValue | null;
    occurredAt: Date;
    createdAt: Date;
  }>;
}): ContractDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    proposalId: row.proposalId,
    status: normalizeContractStatus(row.status),
    termsText: row.termsText,
    signerName: row.signerName,
    signerEmail: row.signerEmail,
    signatureDataUrl: row.signatureDataUrl,
    signatureIpReported: row.signatureIpReported,
    signatureUserAgentReported: row.signatureUserAgentReported ?? null,
    contractAmount: row.contractAmount != null ? Number(row.contractAmount) : null,
    snapshot: asRecord(row.snapshotJson),
    signedAt: row.signedAt,
    createdAt: row.createdAt,
    events: (row.events ?? []).map(toEventDTO),
  };
}

function toEventDTO(row: {
  id: string;
  eventType: string;
  actorUserId: string | null;
  recipientEmail: string | null;
  metadataJson: Prisma.JsonValue | null;
  occurredAt: Date;
  createdAt: Date;
}): ContractEventDTO {
  return {
    id: row.id,
    eventType: row.eventType,
    actorUserId: row.actorUserId,
    recipientEmail: row.recipientEmail,
    metadata: asRecord(row.metadataJson),
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

function asRecord(value: Prisma.JsonValue | null | undefined): Record<string, unknown> | null {
  if (!value || Array.isArray(value) || typeof value !== "object") return null;
  return value as Record<string, unknown>;
}

function assertContractWriteAccess(role?: string) {
  if (!role || !hasPermission(role, "documents.manage")) {
    throw new ApiError(403, "You do not have permission to manage contracts");
  }
}

/**
 * Milestone rows for the contract PDF, from the immutable snapshot only.
 * Prefers the cent-exact paymentMilestones snapshot; falls back to the
 * legacy percent paymentSchedule snapshot for contracts created before
 * S102. Malformed rows are dropped, never rendered as invented amounts.
 */
export function contractSnapshotMilestones(
  snapshot: Record<string, unknown> | null,
): Array<{ label: string; amountCents: number | null; amountPercent: number | null; dueTrigger: string | null; dueDate: string | null }> {
  const milestones = snapshot?.paymentMilestones;
  if (Array.isArray(milestones)) {
    return milestones.flatMap((row) => {
      if (!row || typeof row !== "object") return [];
      const entry = row as Record<string, unknown>;
      if (typeof entry.label !== "string" || !entry.label.trim()) return [];
      if (typeof entry.amountCents !== "number" || !Number.isSafeInteger(entry.amountCents)) return [];
      return [{
        label: entry.label,
        amountCents: entry.amountCents,
        amountPercent: null,
        dueTrigger: typeof entry.dueTrigger === "string" ? entry.dueTrigger : null,
        dueDate: typeof entry.dueDate === "string" ? entry.dueDate.slice(0, 10) : null,
      }];
    });
  }
  const schedule = snapshot?.paymentSchedule;
  if (Array.isArray(schedule)) {
    return schedule.flatMap((row) => {
      if (!row || typeof row !== "object") return [];
      const entry = row as Record<string, unknown>;
      if (typeof entry.label !== "string" || !entry.label.trim()) return [];
      const amountCents = typeof entry.amountCents === "number" && Number.isSafeInteger(entry.amountCents) ? entry.amountCents : null;
      const amountPercent = typeof entry.amountPercent === "number" && Number.isFinite(entry.amountPercent) ? entry.amountPercent : null;
      if (amountCents === null && amountPercent === null) return [];
      return [{
        label: entry.label,
        amountCents,
        amountPercent,
        dueTrigger: typeof entry.dueTrigger === "string" ? entry.dueTrigger : null,
        dueDate: typeof entry.dueDate === "string" ? entry.dueDate.slice(0, 10) : null,
      }];
    });
  }
  return [];
}
