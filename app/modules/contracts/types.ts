export interface CreateContractInput {
  orgId?: string;
  actorUserId?: string;
  actorRole?: string;
  proposalId: string;
  termsText?: string;
}

/**
 * Staff-recorded (in-person) contract signing. Governed like staff
 * proposal acceptance: the customer must be present and sign on the
 * staff device — typed name plus a drawn signature — and the staff
 * member must explicitly attest the customer was present. Staff
 * IP/user-agent are never recorded as the signer's.
 */
export interface SignContractInput {
  orgId: string;
  actorUserId?: string;
  actorRole?: string;
  signerName: string;
  signerEmail?: string;
  signatureDataUrl: string;
  customerPresentAttested: boolean;
}

export interface PortalSignContractInput {
  orgId: string;
  customerId: string;
  portalSessionId: string;
  signerName: string;
  signerEmail: string;
  signatureDataUrl?: string;
  signatureIpReported?: string;
  signatureUserAgentReported?: string;
}

export interface ContractEventDTO {
  id: string;
  eventType: string;
  actorUserId: string | null;
  recipientEmail: string | null;
  metadata: Record<string, unknown> | null;
  occurredAt: string;
  createdAt: string;
}

export interface ContractDTO {
  id: string;
  projectId: string;
  proposalId: string;
  status: string;
  termsText: string;
  contractAmount: number | null;
  snapshot: Record<string, unknown> | null;
  signerName: string | null;
  signerEmail: string | null;
  signatureDataUrl: string | null;
  signatureIpReported: string | null;
  signatureUserAgentReported: string | null;
  signedAt: Date | null;
  createdAt: Date;
  events: ContractEventDTO[];
}

export interface ContractDocument {
  buffer: Buffer;
  filename: string;
  contentType: string;
}
