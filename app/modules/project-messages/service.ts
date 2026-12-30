/**
 * In-app project messaging (dark behind PROJECT_MESSAGING_ENABLED).
 *
 * One append-only thread per Project between staff and the linked
 * customer. Staff read/write through the authenticated Project routes
 * (crm.read / crm.write); the customer reads/writes through the portal
 * session for their own Project only. No email/SMS dispatch exists in
 * this slice — messages are visible in-app only, which is exactly why
 * the surface stays dark until a notification channel and an explicit
 * enablement decision exist.
 *
 * Listing a thread stamps the other side's messages read (staff listing
 * stamps customer messages, portal listing stamps staff messages) and
 * reports how many were unread before the stamp. Message bodies never
 * enter activity metadata or logs; the activity event records only that
 * a message arrived and who authored it.
 *
 * Dark-gate A1 (#1738): portal reads bind to the customer the message
 * was exchanged with (customer_id stamped at send), in RLS
 * (20261229210000) and again here as defense in depth — relinking a
 * project to a new customer must never expose the previous
 * customer's thread. A2: the portal activity insert rides the narrow
 * activity_events_portal_project_message_policy from the same
 * migration; current_app_can_write() stays staff-only.
 */
import { prisma } from "../../db/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import { ActivityTimelineService } from "../intelligence/service";

export const PROJECT_MESSAGE_MAX_LENGTH = 2000;
export const PROJECT_MESSAGE_PAGE_LIMIT = 100;

export function projectMessagingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PROJECT_MESSAGING_ENABLED === "true";
}

export interface ProjectMessageDTO {
  id: string;
  projectId: string;
  authorKind: "staff" | "customer";
  authorName: string;
  body: string;
  staffReadAt: string | null;
  customerReadAt: string | null;
  createdAt: string;
}

export interface ProjectMessageThread {
  messages: ProjectMessageDTO[];
  /** Messages from the other side that were unread before this listing. */
  unreadCount: number;
  /** True when older messages exist beyond the returned page. */
  truncated: boolean;
}

interface ProjectMessageRow {
  id: string;
  projectId: string;
  authorKind: string;
  authorName: string;
  body: string;
  staffReadAt: Date | null;
  customerReadAt: Date | null;
  createdAt: Date;
}

function toDTO(row: ProjectMessageRow): ProjectMessageDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    authorKind: row.authorKind === "customer" ? "customer" : "staff",
    authorName: row.authorName,
    body: row.body,
    staffReadAt: row.staffReadAt ? row.staffReadAt.toISOString() : null,
    customerReadAt: row.customerReadAt ? row.customerReadAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function normalizeProjectMessageBody(body: string): string {
  const trimmed = body.trim();
  if (trimmed.length === 0) throw new ApiError(400, "Message body is required");
  if (trimmed.length > PROJECT_MESSAGE_MAX_LENGTH) {
    throw new ApiError(400, `Message must be ${PROJECT_MESSAGE_MAX_LENGTH} characters or fewer`);
  }
  return trimmed;
}

const activityService = new ActivityTimelineService();

export class ProjectMessagesService {
  /** Staff thread read. Stamps customer messages read. */
  async listForStaff(orgId: string, projectId: string): Promise<ProjectMessageThread> {
    const project = await this.assertStaffProject(orgId, projectId);
    return this.listThread(orgId, project.id, "staff");
  }

  /** Staff send. Requires a linked customer: a thread to nobody is a note, not a message. */
  async sendAsStaff(input: {
    orgId: string;
    userId: string;
    authorName: string;
    projectId: string;
    body: string;
  }): Promise<ProjectMessageDTO> {
    const body = normalizeProjectMessageBody(input.body);
    const project = await this.assertStaffProject(input.orgId, input.projectId);
    if (!project.customerId) {
      throw new ApiError(409, "Link a customer to this project before messaging them in-app");
    }
    const row = await prisma.projectMessage.create({
      data: {
        orgId: input.orgId,
        projectId: project.id,
        customerId: project.customerId,
        authorKind: "staff",
        authorUserId: input.userId,
        authorName: input.authorName,
        body,
        staffReadAt: new Date(),
      },
    });
    await activityService.record({
      orgId: input.orgId,
      entityType: "project",
      entityId: project.id,
      eventType: "project.message_sent",
      title: "Message sent to customer",
      actorUserId: input.userId,
      metadata: { authorKind: "staff" },
    });
    return toDTO(row);
  }

  /** Portal thread read. Stamps staff messages read. */
  async listForPortalCustomer(input: {
    orgId: string;
    customerId: string;
    projectId: string;
  }): Promise<ProjectMessageThread> {
    const project = await this.assertPortalProject(input);
    return this.listThread(input.orgId, project.id, "customer", input.customerId);
  }

  /** Portal send, authored as the session customer. */
  async sendAsPortalCustomer(input: {
    orgId: string;
    customerId: string;
    authorName: string;
    projectId: string;
    body: string;
  }): Promise<ProjectMessageDTO> {
    const body = normalizeProjectMessageBody(input.body);
    const project = await this.assertPortalProject(input);
    const row = await prisma.projectMessage.create({
      data: {
        orgId: input.orgId,
        projectId: project.id,
        customerId: input.customerId,
        authorKind: "customer",
        authorUserId: null,
        authorName: input.authorName,
        body,
        customerReadAt: new Date(),
      },
    });
    await activityService.record({
      orgId: input.orgId,
      entityType: "project",
      entityId: project.id,
      eventType: "project.message_received",
      title: "Message received from customer",
      metadata: { authorKind: "customer" },
    });
    return toDTO(row);
  }

  private async listThread(
    orgId: string,
    projectId: string,
    readerKind: "staff" | "customer",
    portalCustomerId?: string,
  ): Promise<ProjectMessageThread> {
    // Newest page first from the database, presented oldest-first. One
    // extra row proves truncation instead of silently hiding history.
    // A1 defense in depth: portal reads additionally filter to
    // messages exchanged with the session customer, so pre-relink
    // history stays invisible even if a policy regresses.
    const rows = await prisma.projectMessage.findMany({
      where: {
        orgId,
        projectId,
        ...(portalCustomerId ? { customerId: portalCustomerId } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: PROJECT_MESSAGE_PAGE_LIMIT + 1,
    });
    const truncated = rows.length > PROJECT_MESSAGE_PAGE_LIMIT;
    const page = (truncated ? rows.slice(0, PROJECT_MESSAGE_PAGE_LIMIT) : rows).reverse();

    const otherKind = readerKind === "staff" ? "customer" : "staff";
    const readField = readerKind === "staff" ? "staffReadAt" : "customerReadAt";
    const unread = page.filter((row) => row.authorKind === otherKind && row[readField] === null);
    if (unread.length > 0) {
      const now = new Date();
      await prisma.projectMessage.updateMany({
        where: { id: { in: unread.map((row) => row.id) } },
        data: { [readField]: now },
      });
      for (const row of unread) row[readField] = now;
    }
    return { messages: page.map(toDTO), unreadCount: unread.length, truncated };
  }

  private async assertStaffProject(orgId: string, projectId: string) {
    const project = await prisma.project.findFirst({
      where: { id: projectId, orgId },
      select: { id: true, customerId: true },
    });
    if (!project) throw new ApiError(404, `Project ${projectId} not found`);
    return project;
  }

  private async assertPortalProject(input: { orgId: string; customerId: string; projectId: string }) {
    const project = await prisma.project.findFirst({
      where: { id: input.projectId, orgId: input.orgId, customerId: input.customerId },
      select: { id: true, customerId: true },
    });
    if (!project) throw new ApiError(404, `Project ${input.projectId} not found`);
    return project;
  }
}
