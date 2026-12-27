import { zValidator } from "@hono/zod-validator";
import { createRealtime, rawSql } from "@neon/realtime/server";
import { Hono } from "hono";
import { z } from "zod";
import type { JobStatus } from "../db/schema.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";

/** A row of the live job list. Names follow the database columns, as Neon Realtime requires. */
export interface LiveJob {
  id: string;
  type: string;
  status: JobStatus;
  progress: number;
  message: string | null;
  error: string | null;
  created_at: Date;
}

/**
 * Hands the browser a sealed query: it can watch the result, but not read or change the SQL.
 * Answers `null` where Neon Realtime is not set up; /api/events carries the same news.
 */
export const liveRoutes = ({ config, projects }: Services) => {
  const { NEON_REALTIME_SECRET: secret, NEON_REALTIME_URL: url, DATABASE_URL } = config;
  const realtime =
    secret && url && DATABASE_URL
      ? createRealtime({ secret, db: new URL(DATABASE_URL).pathname.slice(1) })
      : null;
  return new Hono<AppEnv>().post(
    "/jobs",
    zValidator("json", z.object({ projectId: z.string() })),
    async (c) => {
      const { projectId } = c.req.valid("json");
      await projects.get(projectId, c.get("userId"));
      if (!realtime || !url) return c.json(null);
      const query = rawSql<LiveJob>(
        `SELECT id, type, status, progress, message, error, created_at FROM jobs
         WHERE owner_id = $1 AND project_id = $2 ORDER BY created_at DESC LIMIT 50`,
        [c.get("userId"), projectId],
      );
      return c.json({ url, query: await realtime.seal({ query }) });
    },
  );
};
