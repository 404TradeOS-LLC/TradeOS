import "dotenv/config";
import type { AuthContext } from "../backend/auth/context";
import { basePrisma, prisma } from "../db/client";
import { runWithBackgroundDatabaseSession } from "../db/requestSession";
import {
  applyPdfLogoReferencePlan,
  planPdfLogoReference,
  type PdfLogoReferencePlan,
} from "../modules/documents/pdf-logo-reference";

/**
 * Backfill for issue #870: derive the PDF logo storage reference for an
 * organization whose logo already lives in its own `project-files`
 * storage but was recorded only as a Brand Studio profile/asset URL, so
 * the hardened PDF loader (which reads only
 * `SettingsAssetUpload(orgId, "logoUrl")`) never sees it.
 *
 * Precedence matches `BrandStudioService.getPreview`: the profile logoUrl
 * is the current logo; only when it is empty does the newest logo-type
 * BrandAsset supply it. A profile logoUrl that is an external URL (or an
 * unverifiable storage object) is skipped, never fetched — external-URL
 * logos do not render in PDFs until they are re-uploaded.
 *
 * Dry-run by default; pass --apply to write. Idempotent: a row that
 * already matches the derived reference is reported, not rewritten.
 * Never deletes a row this run did not derive (a proxy-URL logo with a
 * missing row is reported as needsManual — the operator re-uploads it).
 */
export interface CliArgs {
  orgId: string;
  userId: string;
  apply: boolean;
  limit: number;
}

export function parseArgs(argv: readonly string[]): CliArgs {
  let orgId = "";
  let userId = "";
  let apply = false;
  let limit = 0;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--apply") {
      apply = true;
      continue;
    }
    if (flag === "--dry-run") {
      apply = false;
      continue;
    }
    if (!["--org-id", "--user-id", "--limit"].includes(flag)) {
      throw new Error(`Unrecognized argument: ${flag}`);
    }
    const value = argv[++i];
    if (!value || value.startsWith("-")) throw new Error(`Missing or invalid value for ${flag}`);
    if (flag === "--org-id") orgId = value;
    if (flag === "--user-id") userId = value;
    if (flag === "--limit") limit = Number(value);
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(orgId) || !uuid.test(userId)) {
    throw new Error("Valid --org-id and --user-id UUIDs are required in all modes");
  }
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("--limit must be a non-negative integer");
  return { orgId, userId, apply, limit };
}

function requireSettingsManage(actor: AuthContext): void {
  const permissions = actor.permissions ?? [];
  if (
    !["owner", "admin"].includes(actor.role) ||
    !(
      permissions.includes("team.manage") ||
      permissions.includes("company.manage") ||
      permissions.includes("settings.manage")
    )
  ) {
    throw new Error("PDF logo backfill requires active owner/admin with settings.manage");
  }
}

export interface BackfillSummary {
  status: "dry-run" | "applied";
  writes: boolean;
  scanned: number;
  derived: number;
  alreadyCurrent: number;
  needsManual: number;
  skippedExternal: number;
  skippedUnverified: number;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const args = parseArgs(argv);
  const summary: BackfillSummary = {
    status: args.apply ? "applied" : "dry-run",
    writes: args.apply,
    scanned: 0,
    derived: 0,
    alreadyCurrent: 0,
    needsManual: 0,
    skippedExternal: 0,
    skippedUnverified: 0,
  };

  await runWithBackgroundDatabaseSession(
    basePrisma,
    { jobName: "pdf-logo-reference-backfill", orgId: args.orgId, userId: args.userId },
    async (actor) => {
      requireSettingsManage(actor);

      const profile = await prisma.brandProfile.findUnique({
        where: { organizationId: args.orgId },
        select: { logoUrl: true },
      });
      const profileLogoUrl = profile?.logoUrl?.trim() || null;

      let candidateUrl: string | null = null;
      let candidateSource: "profile" | "asset" | null = null;
      if (profileLogoUrl) {
        candidateUrl = profileLogoUrl;
        candidateSource = "profile";
      } else {
        const asset = await prisma.brandAsset.findFirst({
          where: { organizationId: args.orgId, type: { in: ["logo", "primary-logo"] } },
          orderBy: { createdAt: "desc" },
          select: { url: true },
        });
        if (asset?.url?.trim()) {
          candidateUrl = asset.url.trim();
          candidateSource = "asset";
        }
      }
      if (!candidateUrl || !candidateSource) {
        console.log(JSON.stringify({ ...summary, note: "no logo candidate" }));
        return;
      }
      summary.scanned = 1;

      const plan: PdfLogoReferencePlan = await planPdfLogoReference(args.orgId, candidateUrl);
      if (plan.action === "keep") {
        const row = await prisma.settingsAssetUpload.findUnique({
          where: { orgId_assetKey: { orgId: args.orgId, assetKey: "logoUrl" } },
          select: { id: true },
        });
        if (row) summary.alreadyCurrent = 1;
        else summary.needsManual = 1;
        console.log(JSON.stringify({ ...summary, source: candidateSource }));
        return;
      }
      if (plan.action === "clear") {
        // planPdfLogoReference clears only for external/default/empty or
        // unverifiable storage objects. Distinguish the two for the report:
        // an unverifiable storage URL is a fixable data problem, an
        // external URL is expected non-rendering behavior.
        if (candidateUrl.includes("/storage/v1/object/")) summary.skippedUnverified = 1;
        else summary.skippedExternal = 1;
        console.log(JSON.stringify({ ...summary, source: candidateSource }));
        return;
      }

      const existing = await prisma.settingsAssetUpload.findUnique({
        where: { orgId_assetKey: { orgId: args.orgId, assetKey: "logoUrl" } },
      });
      const matches =
        existing !== null &&
        existing.storageBucket === plan.storageBucket &&
        existing.storagePath === plan.storagePath &&
        existing.contentType === plan.contentType &&
        existing.sizeBytes === plan.sizeBytes;
      if (matches) {
        summary.alreadyCurrent = 1;
        console.log(JSON.stringify({ ...summary, source: candidateSource }));
        return;
      }
      if (args.apply) {
        await applyPdfLogoReferencePlan(prisma, args.orgId, plan);
      }
      summary.derived = 1;
      console.log(JSON.stringify({ ...summary, source: candidateSource }));
    },
  );
}

const directlyInvoked =
  typeof process.argv[1] === "string" && process.argv[1].includes("backfill-pdf-logo-references");
if (directlyInvoked) {
  main()
    .catch((e) => {
      console.error("[pdf-logo-backfill]", e);
      process.exitCode = 1;
    })
    .finally(async () => {
      await basePrisma.$disconnect();
    });
}
