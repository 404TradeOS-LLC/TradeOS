import { ApiError } from "../../backend/middleware/errorHandler";
import { prisma } from "../../db/client";
import type { EntityReference } from "./types";

/**
 * Audit finding 17 (data integrity): Comment / Attachment / Notification /
 * ActivityEvent / TagAssignment reference their subject polymorphically
 * (`entityType` + `entityId`), so no foreign key can prove the subject
 * belongs to the row's organization. Before this guard the write services
 * trusted the caller-supplied `orgId` + entity pair, so an authenticated
 * member of org A could attach comments, files, notifications, activity,
 * and tags to org B's customer/project/invoice ids (cross-tenant FK
 * injection; the rows then surface wherever the victim entity is read
 * through an org-scoped polymorphic list, and pollute audit history).
 *
 * `assertEntityOwnedByOrg` resolves the polymorphic reference against the
 * owning table with the organization in the predicate and fails closed
 * with a 404 (no cross-tenant existence leak, matching the CRM note
 * pattern in `assertNoteEntity`). Every polymorphic write in
 * `service.ts` must call it before inserting.
 *
 * Resolution map (entityType -> ownership proof):
 * - Direct `orgId` column: customer, job, project, estimate, punch_item,
 *   project_closeout, warranty_record, note (a Comment), settings
 *   (OrganizationSettings row, or the organization id itself).
 * - Through the parent project: invoice, contract, change_order, task
 *   (ProjectTask), document/photo (ProjectFile), calendar_event
 *   (SiteVisit).
 * - Shared catalog rows whose `orgId` is nullable by design (global
 *   supplier/material catalog): vendor (Supplier), material. A row owned
 *   by a *different* org is refused; a global (null-org) row is allowed
 *   because it belongs to no tenant.
 * - ai_knowledge: the published knowledge corpus is global reference data
 *   with no tenant owner; existence of the passage/document is the only
 *   proof available, and no tenant data can be reached through it.
 */

type EntityDb = typeof prisma;

async function exists(query: Promise<unknown>): Promise<boolean> {
  return (await query) !== null;
}

export async function assertEntityOwnedByOrg(
  orgId: string,
  reference: EntityReference,
  db: EntityDb = prisma
): Promise<void> {
  const { entityType, entityId } = reference;
  const byOrg = { id: entityId, orgId };
  const byProject = { id: entityId, project: { orgId } };
  const select = { select: { id: true } } as const;

  let owned: boolean;
  switch (entityType) {
    case "customer":
      owned = await exists(db.customer.findFirst({ where: byOrg, ...select }));
      break;
    case "job":
      owned = await exists(db.job.findFirst({ where: byOrg, ...select }));
      break;
    case "project":
      owned = await exists(db.project.findFirst({ where: byOrg, ...select }));
      break;
    case "estimate":
      owned = await exists(db.estimate.findFirst({ where: byOrg, ...select }));
      break;
    case "punch_item":
      owned = await exists(db.punchItem.findFirst({ where: byOrg, ...select }));
      break;
    case "project_closeout":
      owned = await exists(db.projectCloseout.findFirst({ where: byOrg, ...select }));
      break;
    case "warranty_record":
      owned = await exists(db.warrantyRecord.findFirst({ where: byOrg, ...select }));
      break;
    case "note":
      owned = await exists(db.comment.findFirst({ where: byOrg, ...select }));
      break;
    case "settings":
      owned =
        entityId === orgId ||
        (await exists(db.organizationSettings.findFirst({ where: byOrg, ...select })));
      break;
    case "invoice":
      owned = await exists(db.invoice.findFirst({ where: byProject, ...select }));
      break;
    case "contract":
      owned = await exists(db.contract.findFirst({ where: byProject, ...select }));
      break;
    case "change_order":
      owned = await exists(db.changeOrder.findFirst({ where: byProject, ...select }));
      break;
    case "task":
      owned = await exists(db.projectTask.findFirst({ where: byProject, ...select }));
      break;
    case "document":
    case "photo":
      owned = await exists(db.projectFile.findFirst({ where: byProject, ...select }));
      break;
    case "calendar_event":
      owned = await exists(db.siteVisit.findFirst({ where: byProject, ...select }));
      break;
    case "vendor":
      owned = await exists(
        db.supplier.findFirst({
          where: { id: entityId, OR: [{ orgId }, { orgId: null }] },
          ...select,
        })
      );
      break;
    case "material":
      owned = await exists(
        db.material.findFirst({
          where: { id: entityId, OR: [{ orgId }, { orgId: null }] },
          ...select,
        })
      );
      break;
    case "ai_knowledge":
      owned = await exists(
        db.knowledgeDocumentPassage.findFirst({
          where: { OR: [{ passageId: entityId }, { documentId: entityId }] },
          select: { passageId: true },
        })
      );
      break;
    default:
      // Unknown entity types fail closed rather than writing an
      // unresolvable polymorphic reference.
      owned = false;
  }

  if (!owned) {
    throw new ApiError(404, `${entityType} ${entityId} not found`);
  }
}

/**
 * Attachment storage-reference validation (audit finding 17, mirroring the
 * finding-9 project-file containment in projects.controller.ts). An
 * attachment row must not carry an arbitrary stored URL or a storage path
 * pointing into another tenant's prefix: the only legitimate shape is a
 * private-bucket object under this organization's prefix
 * (`organizations/<orgId>/...`) or the generated project-file shape
 * (`<entityId>/<uuid>-<name>`, when the subject is the owning project),
 * with `fileUrl` being exactly that object's Supabase storage URL.
 * `previewUrl`, when present, must satisfy the same rule.
 */
const GENERATED_OBJECT_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[a-zA-Z0-9._-]+$/;

export function assertAttachmentStorageReference(
  orgId: string,
  reference: EntityReference,
  input: { fileUrl: string; previewUrl?: string; storagePath?: string }
): void {
  const reject = (): never => {
    throw new ApiError(400, "Attachment storage location is not valid for this organization.");
  };

  const { storagePath } = input;
  if (!storagePath) reject();
  const path = storagePath as string;
  if (
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    reject();
  }

  const orgPrefix = `organizations/${orgId}/`;
  const entityPrefix = `${reference.entityId}/`;
  if (path.startsWith(orgPrefix)) {
    if (!GENERATED_OBJECT_PATTERN.test(path.slice(orgPrefix.length))) reject();
  } else if (path.startsWith(entityPrefix)) {
    if (!GENERATED_OBJECT_PATTERN.test(path.slice(entityPrefix.length))) reject();
  } else {
    reject();
  }

  const assertObjectUrl = (value: string, exactObject: boolean): void => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return reject();
    }
    const objectPath = url.pathname.replace(
      /^\/storage\/v1\/object\/(authenticated|public)\/project-files\//,
      ""
    );
    const isStorageObjectUrl = objectPath !== url.pathname;
    // fileUrl must be the declared storagePath object itself; a preview
    // may be a sibling generated object under the same owned prefix.
    const objectOwned = exactObject
      ? objectPath === path
      : (objectPath.startsWith(orgPrefix) &&
          GENERATED_OBJECT_PATTERN.test(objectPath.slice(orgPrefix.length))) ||
        (objectPath.startsWith(entityPrefix) &&
          GENERATED_OBJECT_PATTERN.test(objectPath.slice(entityPrefix.length)));
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.hostname.endsWith(".supabase.co") ||
      !isStorageObjectUrl ||
      !objectOwned
    ) {
      reject();
    }
    // When the backend knows its Supabase origin, the URL must be that
    // origin, not merely some Supabase project.
    const configuredOrigin = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (configuredOrigin) {
      try {
        if (new URL(configuredOrigin).origin !== url.origin) reject();
      } catch (error) {
        if (error instanceof ApiError) throw error;
        // Unparseable configured origin: the shape checks above still apply.
      }
    }
  };

  assertObjectUrl(input.fileUrl, true);
  if (input.previewUrl !== undefined) assertObjectUrl(input.previewUrl, false);
}
