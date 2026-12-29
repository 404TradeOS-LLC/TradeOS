import { prisma } from "../../db/client";
import { ApiError } from "../../backend/middleware/errorHandler";
import {
  FIRST_RUN_TOUR_KEY,
  FIRST_RUN_TOUR_VERSION,
  SaveTourProgressInput,
  TERMINAL_TOUR_STATUSES,
  TourOffer,
  TourStatus,
  UserTourStateDTO,
  activeTourSteps,
  isActiveTourStepId,
} from "./types";

/**
 * S101 guided first-run tour state (per user, per org).
 *
 * One UserTourState row per (orgId, userId, tourKey). orgId/userId always
 * come from the authenticated session — never from caller input — and the
 * table's forced RLS scopes every row to
 * `org_id = current_app_org_id() AND user_id = current_app_user_id()`, so
 * a user can only ever read or write their own tour state.
 *
 * Zero-mutation rule: this service writes ONLY the caller's own
 * UserTourState row. Look mode never creates projects/estimates/
 * proposals/invoices/jobs, never sends email, and never changes a record
 * status. The proposal-send step anchors to the real send surface and
 * explains the gated send; the tour itself never presses Send.
 *
 * Legal transitions (anything else is refused with 409):
 * - (no row / not_started) -> in_progress (start), skipped, dismissed
 * - in_progress -> in_progress (advance/pause at a step), skipped,
 *   completed, dismissed
 * - skipped / completed / dismissed -> in_progress ONLY via relaunch
 *   (Settings -> Help, D5). PATCH/skip/complete from a terminal state is
 *   refused so a stale client cannot resurrect a finished tour.
 * Repeating the same terminal transition (skip when already skipped) is
 * idempotent and returns the existing row.
 *
 * Offer computation (server-authoritative, D1/D2/D4):
 * - terminal status -> no offer, ever, including after a version bump
 * - in_progress -> "resume"
 * - no row / not_started -> "start", unless the org onboarding wizard is
 *   still in progress (D2: the offer waits for setup to finish/skip).
 *   No wizard row at all (existing org, new team member) still offers.
 */
export class TourService {
  constructor(private readonly db: typeof prisma = prisma) {}

  private requireIdentity(
    orgId: string | undefined | null,
    userId: string | undefined | null,
  ): { orgId: string; userId: string } {
    if (!orgId || !userId) throw new ApiError(401, "Organization and user are required");
    return { orgId, userId };
  }

  private where(orgId: string, userId: string) {
    return { orgId_userId_tourKey: { orgId, userId, tourKey: FIRST_RUN_TOUR_KEY } };
  }

  private async findRow(orgId: string, userId: string) {
    return this.db.userTourState.findUnique({ where: this.where(orgId, userId) });
  }

  private async computeOffer(
    orgId: string,
    status: TourStatus,
  ): Promise<TourOffer> {
    if (TERMINAL_TOUR_STATUSES.includes(status)) return null;
    if (status === "in_progress") return "resume";
    // D2: hold the offer while the org onboarding wizard is unfinished.
    const onboarding = await this.db.organizationOnboardingState.findUnique({
      where: { orgId },
      select: { status: true },
    });
    if (onboarding?.status === "in_progress") return null;
    return "start";
  }

  private async toDTO(row: {
    orgId: string;
    userId: string;
    tourKey: string;
    tourVersion: number;
    status: string;
    currentStep: string | null;
    startedAt: Date | null;
    finishedAt: Date | null;
    updatedAt: Date;
  }): Promise<UserTourStateDTO> {
    const status = row.status as TourStatus;
    return {
      orgId: row.orgId,
      userId: row.userId,
      tourKey: row.tourKey,
      tourVersion: row.tourVersion,
      status,
      currentStep: row.currentStep,
      startedAt: row.startedAt?.toISOString() ?? null,
      finishedAt: row.finishedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
      offer: await this.computeOffer(row.orgId, status),
    };
  }

  /** Synthetic not_started DTO for a user with no row yet (no write). */
  private async notStartedDTO(orgId: string, userId: string): Promise<UserTourStateDTO> {
    return {
      orgId,
      userId,
      tourKey: FIRST_RUN_TOUR_KEY,
      tourVersion: FIRST_RUN_TOUR_VERSION,
      status: "not_started",
      currentStep: null,
      startedAt: null,
      finishedAt: null,
      updatedAt: new Date(0).toISOString(),
      offer: await this.computeOffer(orgId, "not_started"),
    };
  }

  async getState(
    orgId: string | undefined | null,
    userId: string | undefined | null,
  ): Promise<UserTourStateDTO> {
    const identity = this.requireIdentity(orgId, userId);
    const row = await this.findRow(identity.orgId, identity.userId);
    return row
      ? this.toDTO(row)
      : this.notStartedDTO(identity.orgId, identity.userId);
  }

  /**
   * PATCH: start/advance/pause (status in_progress + optional step) or
   * dismiss the offer permanently (status dismissed, the banner's
   * "No thanks"). Step ids must exist in the active definition.
   */
  async saveProgress(
    orgId: string | undefined | null,
    userId: string | undefined | null,
    input: SaveTourProgressInput,
  ): Promise<UserTourStateDTO> {
    const identity = this.requireIdentity(orgId, userId);
    if (input.status !== undefined && input.status !== "in_progress" && input.status !== "dismissed") {
      throw new ApiError(400, "status must be in_progress or dismissed");
    }
    if (input.currentStep !== undefined && !isActiveTourStepId(input.currentStep)) {
      throw new ApiError(400, "currentStep must be a step in the current tour definition");
    }
    const existing = await this.findRow(identity.orgId, identity.userId);
    const existingStatus = (existing?.status ?? "not_started") as TourStatus;
    const target = input.status ?? "in_progress";

    if (TERMINAL_TOUR_STATUSES.includes(existingStatus)) {
      if (existingStatus === target) return this.toDTO(existing!);
      throw new ApiError(409, "This tour is finished; relaunch it from Settings to run it again");
    }

    const now = new Date();
    if (target === "dismissed") {
      const row = await this.db.userTourState.upsert({
        where: this.where(identity.orgId, identity.userId),
        create: {
          orgId: identity.orgId,
          userId: identity.userId,
          tourKey: FIRST_RUN_TOUR_KEY,
          tourVersion: FIRST_RUN_TOUR_VERSION,
          status: "dismissed",
          currentStep: existing?.currentStep ?? null,
          startedAt: existing?.startedAt ?? null,
          finishedAt: now,
        },
        update: { status: "dismissed", finishedAt: now, tourVersion: FIRST_RUN_TOUR_VERSION },
      });
      return this.toDTO(row);
    }

    const firstStep = activeTourSteps()[0].id;
    const row = await this.db.userTourState.upsert({
      where: this.where(identity.orgId, identity.userId),
      create: {
        orgId: identity.orgId,
        userId: identity.userId,
        tourKey: FIRST_RUN_TOUR_KEY,
        tourVersion: FIRST_RUN_TOUR_VERSION,
        status: "in_progress",
        currentStep: input.currentStep ?? firstStep,
        startedAt: now,
        finishedAt: null,
      },
      update: {
        status: "in_progress",
        tourVersion: FIRST_RUN_TOUR_VERSION,
        currentStep: input.currentStep ?? existing?.currentStep ?? firstStep,
        startedAt: existing?.startedAt ?? now,
        finishedAt: null,
      },
    });
    return this.toDTO(row);
  }

  /** Skip is permanent: never auto-offered again (spec hard rule 3). */
  async skip(
    orgId: string | undefined | null,
    userId: string | undefined | null,
  ): Promise<UserTourStateDTO> {
    return this.finish(orgId, userId, "skipped");
  }

  async complete(
    orgId: string | undefined | null,
    userId: string | undefined | null,
  ): Promise<UserTourStateDTO> {
    return this.finish(orgId, userId, "completed");
  }

  private async finish(
    orgId: string | undefined | null,
    userId: string | undefined | null,
    target: "skipped" | "completed",
  ): Promise<UserTourStateDTO> {
    const identity = this.requireIdentity(orgId, userId);
    const existing = await this.findRow(identity.orgId, identity.userId);
    const existingStatus = (existing?.status ?? "not_started") as TourStatus;
    if (existingStatus === target) return this.toDTO(existing!);
    if (TERMINAL_TOUR_STATUSES.includes(existingStatus)) {
      throw new ApiError(409, "This tour is finished; relaunch it from Settings to run it again");
    }
    if (target === "completed" && existingStatus !== "in_progress") {
      throw new ApiError(409, "Start the tour before completing it");
    }
    const now = new Date();
    const row = await this.db.userTourState.upsert({
      where: this.where(identity.orgId, identity.userId),
      create: {
        orgId: identity.orgId,
        userId: identity.userId,
        tourKey: FIRST_RUN_TOUR_KEY,
        tourVersion: FIRST_RUN_TOUR_VERSION,
        status: target,
        currentStep: existing?.currentStep ?? null,
        startedAt: existing?.startedAt ?? null,
        finishedAt: now,
      },
      update: { status: target, finishedAt: now, tourVersion: FIRST_RUN_TOUR_VERSION },
    });
    return this.toDTO(row);
  }

  /** Relaunch (Settings -> Help, D5): reset to step 1 from any status. */
  async relaunch(
    orgId: string | undefined | null,
    userId: string | undefined | null,
  ): Promise<UserTourStateDTO> {
    const identity = this.requireIdentity(orgId, userId);
    const now = new Date();
    const firstStep = activeTourSteps()[0].id;
    const row = await this.db.userTourState.upsert({
      where: this.where(identity.orgId, identity.userId),
      create: {
        orgId: identity.orgId,
        userId: identity.userId,
        tourKey: FIRST_RUN_TOUR_KEY,
        tourVersion: FIRST_RUN_TOUR_VERSION,
        status: "in_progress",
        currentStep: firstStep,
        startedAt: now,
        finishedAt: null,
      },
      update: {
        status: "in_progress",
        tourVersion: FIRST_RUN_TOUR_VERSION,
        currentStep: firstStep,
        startedAt: now,
        finishedAt: null,
      },
    });
    return this.toDTO(row);
  }
}
