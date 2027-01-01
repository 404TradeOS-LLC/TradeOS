/**
 * S065 — project quantity-takeoff service.
 *
 * Project-scoped, contractor-entered takeoff with versioned immutable
 * revisions and explicit reviewed application into an estimate through
 * the existing Estimate Engine reviewed-add path
 * (`EstimateEngineService.addLineItem`, the same path the S064 embedded
 * assembly picker uses), with provenance back to the takeoff revision
 * via the estimate line's `sourceKey`. No automatic or unreviewed
 * estimate write exists here: application requires the takeoff to be in
 * `reviewed` status, re-derives every quantity from the stored entered
 * inputs, and derives the assembly quantity through the measurement
 * contract's `deriveAssemblyQuantity` with `verified: true` (the review
 * step is the verification). Pricing is untouched — the Estimate Engine
 * prices the assembly line exactly as a picker add does.
 */
import { Prisma } from "../../generated/prisma/client";
import { prisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import { ApiError } from "../../backend/middleware/errorHandler";
import { deriveAssemblyQuantity } from "../assemblies-database/measurement";
import { EstimateEngineService } from "../estimate-engine/service";
import {
  buildTakeoffSourceKey,
  calculateTakeoffRevision,
  verifyStoredTakeoffLines,
  type CalculatedTakeoffLine,
  type TakeoffLineInput,
} from "./calculation";

export interface TakeoffActor {
  orgId: string;
  userId: string;
}

export interface TakeoffRevisionDTO {
  id: string;
  revision: number;
  lines: CalculatedTakeoffLine[];
  note: string | null;
  createdById: string;
  createdAt: string;
}

export interface TakeoffApplicationDTO {
  id: string;
  takeoffId: string;
  revision: number;
  estimateId: string;
  lineResults: TakeoffApplicationLineResult[];
  appliedById: string;
  createdAt: string;
}

export interface TakeoffApplicationLineResult {
  lineKey: string;
  assemblyId: string;
  takeoffQuantity: number;
  takeoffUnit: string;
  assemblyQuantity: number;
  assemblyUnit: string;
  estimateLineItemId: string;
  sourceKey: string;
}

export interface TakeoffDTO {
  id: string;
  projectId: string;
  name: string;
  status: "draft" | "reviewed";
  currentRevision: number;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  revisions: TakeoffRevisionDTO[];
  applications: TakeoffApplicationDTO[];
}

interface TakeoffRow {
  id: string;
  projectId: string;
  name: string;
  status: string;
  currentRevision: number;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
  revisions?: Array<{
    id: string;
    revision: number;
    lines: unknown;
    note: string | null;
    createdById: string;
    createdAt: Date;
  }>;
  applications?: Array<{
    id: string;
    takeoffId: string;
    revision: number;
    estimateId: string;
    lineResults: unknown;
    appliedById: string;
    createdAt: Date;
  }>;
}

function toTakeoffDTO(row: TakeoffRow): TakeoffDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    status: row.status === "reviewed" ? "reviewed" : "draft",
    currentRevision: row.currentRevision,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    revisions: (row.revisions ?? []).map((revision) => ({
      id: revision.id,
      revision: revision.revision,
      lines: revision.lines as CalculatedTakeoffLine[],
      note: revision.note,
      createdById: revision.createdById,
      createdAt: revision.createdAt.toISOString(),
    })),
    applications: (row.applications ?? []).map((application) => ({
      id: application.id,
      takeoffId: application.takeoffId,
      revision: application.revision,
      estimateId: application.estimateId,
      lineResults: application.lineResults as TakeoffApplicationLineResult[],
      appliedById: application.appliedById,
      createdAt: application.createdAt.toISOString(),
    })),
  };
}

const takeoffInclude = {
  revisions: { orderBy: { revision: "asc" as const } },
  applications: { orderBy: { createdAt: "asc" as const } },
};

export class ProjectTakeoffService {
  private readonly estimateEngine = new EstimateEngineService();

  async listByProject(actor: TakeoffActor, projectId: string): Promise<TakeoffDTO[]> {
    await this.assertProject(actor, projectId);
    const rows = await prisma.projectTakeoff.findMany({
      where: { orgId: actor.orgId, projectId },
      include: takeoffInclude,
      orderBy: { createdAt: "asc" },
    });
    return rows.map((row) => toTakeoffDTO(row as TakeoffRow));
  }

  async getById(actor: TakeoffActor, projectId: string, takeoffId: string): Promise<TakeoffDTO> {
    const row = await prisma.projectTakeoff.findFirst({
      where: { id: takeoffId, orgId: actor.orgId, projectId },
      include: takeoffInclude,
    });
    if (!row) throw new ApiError(404, `Takeoff ${takeoffId} not found`);
    return toTakeoffDTO(row as TakeoffRow);
  }

  async create(
    actor: TakeoffActor,
    projectId: string,
    input: { name: string; lines: TakeoffLineInput[]; note?: string | null },
  ): Promise<TakeoffDTO> {
    await this.assertProject(actor, projectId);
    const lines = await this.calculateAndValidateAssemblies(actor, input.lines);
    const operation = async () => {
      const takeoff = await prisma.projectTakeoff.create({
        data: {
          orgId: actor.orgId,
          projectId,
          name: input.name.trim(),
          status: "draft",
          currentRevision: 1,
          createdById: actor.userId,
        },
      });
      await prisma.projectTakeoffRevision.create({
        data: {
          orgId: actor.orgId,
          takeoffId: takeoff.id,
          revision: 1,
          lines: lines as unknown as Prisma.InputJsonValue,
          note: input.note?.trim() || null,
          createdById: actor.userId,
        },
      });
      return this.getById(actor, projectId, takeoff.id);
    };
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }

  /**
   * Editing never overwrites: it appends revision N+1 with freshly
   * recalculated lines and returns the takeoff to `draft`, so an edited
   * takeoff must be reviewed again before it can be applied. Prior
   * revisions are retained untouched.
   */
  async addRevision(
    actor: TakeoffActor,
    projectId: string,
    takeoffId: string,
    input: { lines: TakeoffLineInput[]; note?: string | null },
  ): Promise<TakeoffDTO> {
    const lines = await this.calculateAndValidateAssemblies(actor, input.lines);
    const operation = async () => {
      const takeoff = await prisma.projectTakeoff.findFirst({
        where: { id: takeoffId, orgId: actor.orgId, projectId },
      });
      if (!takeoff) throw new ApiError(404, `Takeoff ${takeoffId} not found`);
      if (typeof prisma.$queryRaw === "function") {
        await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          select id from project_takeoffs
          where id = cast(${takeoffId} as uuid) and org_id = cast(${actor.orgId} as uuid)
          for update
        `);
      }
      const locked = await prisma.projectTakeoff.findFirst({
        where: { id: takeoffId, orgId: actor.orgId, projectId },
        select: { currentRevision: true },
      });
      const nextRevision = (locked?.currentRevision ?? takeoff.currentRevision) + 1;
      await prisma.projectTakeoffRevision.create({
        data: {
          orgId: actor.orgId,
          takeoffId,
          revision: nextRevision,
          lines: lines as unknown as Prisma.InputJsonValue,
          note: input.note?.trim() || null,
          createdById: actor.userId,
        },
      });
      await prisma.projectTakeoff.update({
        where: { id: takeoffId },
        data: { currentRevision: nextRevision, status: "draft" },
      });
      return this.getById(actor, projectId, takeoffId);
    };
    if (typeof prisma.$transaction !== "function") return operation();
    return runInDatabaseTransaction(prisma, operation);
  }

  /** Review is the verification step `deriveAssemblyQuantity` requires. */
  async setStatus(
    actor: TakeoffActor,
    projectId: string,
    takeoffId: string,
    status: "draft" | "reviewed",
  ): Promise<TakeoffDTO> {
    const takeoff = await prisma.projectTakeoff.findFirst({
      where: { id: takeoffId, orgId: actor.orgId, projectId },
      select: { id: true },
    });
    if (!takeoff) throw new ApiError(404, `Takeoff ${takeoffId} not found`);
    await prisma.projectTakeoff.update({ where: { id: takeoffId }, data: { status } });
    return this.getById(actor, projectId, takeoffId);
  }

  /**
   * Explicit reviewed application into an estimate. Only the current
   * revision of a `reviewed` takeoff may be applied, only to a draft
   * estimate of the same project (the Estimate Engine asserts draft),
   * and only lines mapped to an installed assembly. Each line is added
   * through `EstimateEngineService.addLineItem` with a provenance
   * sourceKey, which also makes a repeat application idempotent: the
   * same revision applied to the same estimate returns the recorded
   * application instead of duplicating lines.
   */
  async applyToEstimate(
    actor: TakeoffActor,
    projectId: string,
    takeoffId: string,
    input: { estimateId: string; lineKeys?: string[] },
  ): Promise<TakeoffApplicationDTO> {
    const takeoff = await this.getById(actor, projectId, takeoffId);
    if (takeoff.status !== "reviewed") {
      throw new ApiError(
        409,
        "This takeoff is still a draft. Review the measured quantities and mark it reviewed before applying it to an estimate.",
      );
    }
    const estimate = await prisma.estimate.findFirst({
      where: { id: input.estimateId, orgId: actor.orgId, projectId },
      select: { id: true },
    });
    if (!estimate) throw new ApiError(404, `Estimate ${input.estimateId} not found for this project`);

    const revision = takeoff.revisions.find((candidate) => candidate.revision === takeoff.currentRevision);
    if (!revision) throw new ApiError(409, "The current takeoff revision could not be loaded");

    const existing = takeoff.applications.find(
      (application) => application.revision === revision.revision && application.estimateId === input.estimateId,
    );
    if (existing) return existing;

    const verified = verifyStoredTakeoffLines(revision.lines);
    if (!verified.ok) throw new ApiError(409, verified.reasons.join("; "));

    const selected = input.lineKeys?.length
      ? verified.lines.filter((line) => input.lineKeys?.includes(line.key))
      : verified.lines.filter((line) => line.assemblyId);
    if (input.lineKeys?.length && selected.length !== input.lineKeys.length) {
      throw new ApiError(400, "One or more selected takeoff lines do not exist on the current revision");
    }
    if (selected.length === 0) {
      throw new ApiError(
        400,
        "No takeoff lines are mapped to an assembly yet. Map a measured line to an installed assembly before applying it to an estimate.",
      );
    }

    // Derive every assembly quantity before any estimate write, so a
    // family/unit mismatch refuses the whole application with nothing
    // written — never a partial apply.
    const derivations: Array<{ line: CalculatedTakeoffLine; assemblyQuantity: number; assemblyUnit: string }> = [];
    for (const line of selected) {
      if (!line.assemblyId) {
        throw new ApiError(400, `Takeoff line "${line.label}" is not mapped to an assembly`);
      }
      const assembly = await prisma.assembly.findFirst({
        where: { id: line.assemblyId, orgId: actor.orgId },
        select: { id: true, unitOfMeasure: true },
      });
      if (!assembly) throw new ApiError(404, `Assembly ${line.assemblyId} not found`);
      const derived = deriveAssemblyQuantity(
        { id: assembly.id, unitOfMeasure: assembly.unitOfMeasure },
        { value: line.quantity, unit: line.unit, verified: true, verifiedBy: actor.userId, source: `takeoff ${takeoffId} revision ${revision.revision}` },
      );
      if (!derived.ok) throw new ApiError(400, `Takeoff line "${line.label}": ${derived.reasons.join("; ")}`);
      derivations.push({
        line,
        assemblyQuantity: derived.derivation.assemblyQuantity,
        assemblyUnit: derived.derivation.assemblyUnit,
      });
    }

    const lineResults: TakeoffApplicationLineResult[] = [];
    for (const { line, assemblyQuantity, assemblyUnit } of derivations) {
      const sourceKey = buildTakeoffSourceKey(takeoffId, revision.revision, line.key);
      const estimateLine = await this.estimateEngine.addLineItem({
        estimateId: input.estimateId,
        orgId: actor.orgId,
        assemblyId: line.assemblyId as string,
        quantity: assemblyQuantity,
        description: line.label,
        sourceKey,
      });
      lineResults.push({
        lineKey: line.key,
        assemblyId: line.assemblyId as string,
        takeoffQuantity: line.quantity,
        takeoffUnit: line.unit,
        assemblyQuantity,
        assemblyUnit,
        estimateLineItemId: estimateLine.id,
        sourceKey,
      });
    }

    const application = await prisma.projectTakeoffApplication.create({
      data: {
        orgId: actor.orgId,
        takeoffId,
        revisionId: revision.id,
        revision: revision.revision,
        estimateId: input.estimateId,
        lineResults: lineResults as unknown as Prisma.InputJsonValue,
        appliedById: actor.userId,
      },
    });
    return {
      id: application.id,
      takeoffId,
      revision: revision.revision,
      estimateId: input.estimateId,
      lineResults,
      appliedById: actor.userId,
      createdAt: application.createdAt.toISOString(),
    };
  }

  private async assertProject(actor: TakeoffActor, projectId: string): Promise<void> {
    const project = await prisma.project.findFirst({
      where: { id: projectId, orgId: actor.orgId },
      select: { id: true },
    });
    if (!project) throw new ApiError(404, `Project ${projectId} not found`);
  }

  private async calculateAndValidateAssemblies(
    actor: TakeoffActor,
    lineInputs: TakeoffLineInput[],
  ): Promise<CalculatedTakeoffLine[]> {
    const calculated = calculateTakeoffRevision(lineInputs);
    if (!calculated.ok) throw new ApiError(400, calculated.reasons.join("; "));
    for (const line of calculated.lines) {
      if (!line.assemblyId) continue;
      const assembly = await prisma.assembly.findFirst({
        where: { id: line.assemblyId, orgId: actor.orgId },
        select: { id: true, unitOfMeasure: true },
      });
      if (!assembly) throw new ApiError(404, `Assembly ${line.assemblyId} not found`);
      // Surface a family/unit mismatch at entry time, not only at apply
      // time. `verified` here only checks derivability; the review step
      // is still required before any estimate write.
      const derived = deriveAssemblyQuantity(
        { id: assembly.id, unitOfMeasure: assembly.unitOfMeasure },
        { value: line.quantity, unit: line.unit, verified: true },
      );
      if (!derived.ok) throw new ApiError(400, `Takeoff line "${line.label}": ${derived.reasons.join("; ")}`);
    }
    return calculated.lines;
  }
}
