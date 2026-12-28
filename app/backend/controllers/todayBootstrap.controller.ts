import { Request, Response } from "express";
import { z } from "zod";
import { getTodayBootstrap } from "../../modules/today-bootstrap/service";
import { requireAuthContext } from "../requestContext";

const querySchema = z
  .object({
    includeRecentUnsigned: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value === "true"),
  })
  .strict();

export const todayBootstrapController = {
  async get(req: Request, res: Response) {
    const auth = requireAuthContext(req);
    const query = querySchema.parse(req.query);
    res.json(
      await getTodayBootstrap(auth, {
        includeRecentUnsigned: query.includeRecentUnsigned,
      }),
    );
  },
};
