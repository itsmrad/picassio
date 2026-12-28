import { findSound, SOUNDS } from "@picassio/core";
import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { SOUND_MIME, soundFiles } from "../assets/service.ts";
import { notFound } from "../errors.ts";
import type { Services } from "../services.ts";
import { shownAsset } from "../shown.ts";
import type { AppEnv } from "./context.ts";
import { sendFile } from "./send-file.ts";
import { valid } from "./valid.ts";

/** Music and effects that come with the app. */
export const soundRoutes = ({ assets, projects, storage }: Services) =>
  new Hono<AppEnv>()
    .get("/", requireScope("read", "filtered"), (c) => c.json(SOUNDS))
    /** To listen before adding it. */
    .get("/:id/file", requireScope("read", "filtered"), async (c) => {
      const sound = findSound(c.req.param("id"));
      if (!sound) throw notFound("Sound");
      const key = soundFiles(sound).original;
      return sendFile(c, storage, key, (await storage.size(key))!, {
        "content-type": SOUND_MIME,
        "cache-control": "private, max-age=86400",
      });
    })
    /** Answers with an asset that is ready to place on the timeline. */
    .post(
      "/:id",
      requireScope("edit", { body: "projectId" }),
      valid("json", z.object({ projectId: z.string().min(1).nullish() })),
      async (c) => {
        const { projectId } = c.req.valid("json");
        if (projectId) await projects.get(projectId, c.get("userId"), "edit");
        const sound = await assets.addSound(c.get("userId"), c.req.param("id"), projectId);
        return c.json(shownAsset(sound, c.get("userId")));
      },
    );
