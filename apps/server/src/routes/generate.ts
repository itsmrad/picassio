import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { once } from "../generate/once.ts";
import { GenerateRequest, MediaKind } from "../generate/request.ts";
import type { Services } from "../services.ts";
import { shownAsset, shownJob } from "../shown.ts";
import type { AppEnv } from "./context.ts";
import { idempotencyKey, valid } from "./valid.ts";

const Listening = z.object({
  language: z
    .string()
    .length(2)
    .optional()
    .describe("Two letters, such as en. Without it, the language is recognised."),
  again: z
    .boolean()
    .optional()
    .describe(
      "Listen, and pay, again when there is a transcript already. Without it, that is free.",
    ),
});

export const generateRoutes = ({ ai, assets, generate, speech }: Services) =>
  new Hono<AppEnv>()
    .get(
      "/models",
      requireScope("read", "filtered"),
      valid("query", z.object({ kind: MediaKind.optional() })),
      async (c) => {
        const models = generate.models(c.req.valid("query").kind);
        return c.json(
          await Promise.all(
            models.map(async (model) => ({
              ...model,
              available: await ai.hasKey(c.get("userId"), model.provider),
            })),
          ),
        );
      },
    )
    .post(
      "/estimate",
      requireScope("read", { body: "projectId" }),
      valid("json", GenerateRequest),
      async (c) => c.json(await generate.estimate(c.req.valid("json"), c.get("userId"))),
    )
    .post(
      "/",
      requireScope("generate", { body: "projectId" }),
      valid("json", GenerateRequest),
      async (c) => {
        const request = c.req.valid("json");
        const ownerId = c.get("userId");
        const asset = await once(
          assets,
          { ownerId, key: idempotencyKey(c), asked: request },
          (order) => generate.start({ ownerId, purpose: request.kind }, request, order),
        );
        return c.json(shownAsset(asset, ownerId), 201);
      },
    )
    .post("/:assetId/retry", requireScope("generate", { param: "assetId" }), async (c) =>
      c.json(
        shownAsset(
          await generate.retry(c.req.param("assetId"), c.get("userId"), idempotencyKey(c)),
          c.get("userId"),
        ),
      ),
    )
    .post(
      "/:assetId/vary",
      requireScope("generate", { param: "assetId" }),
      valid("json", GenerateRequest.omit({ kind: true }).partial()),
      async (c) => {
        const changes = c.req.valid("json");
        const assetId = c.req.param("assetId");
        const ownerId = c.get("userId");
        const asset = await once(
          assets,
          { ownerId, key: idempotencyKey(c), asked: { assetId, changes } },
          (order) => generate.vary(assetId, ownerId, changes, order),
        );
        return c.json(shownAsset(asset, ownerId), 201);
      },
    )
    .get("/voices/:voiceId/sample", requireScope("read", "filtered"), async (c) => {
      const sound = await speech.sample(c.get("userId"), c.req.param("voiceId"));
      return c.body(sound, 200, {
        "content-type": "audio/mpeg",
        "cache-control": "private, max-age=86400",
        "x-content-type-options": "nosniff",
      });
    })
    .post(
      "/:assetId/transcript/estimate",
      requireScope("read", { param: "assetId" }),
      valid("json", Listening),
      async (c) =>
        c.json(await speech.estimate(c.req.param("assetId"), c.get("userId"), c.req.valid("json"))),
    )
    .post(
      "/:assetId/transcript",
      requireScope("generate", { param: "assetId" }),
      valid("json", Listening),
      async (c) =>
        c.json(
          shownJob(
            await speech.transcribe(c.req.param("assetId"), c.get("userId"), c.req.valid("json")),
          ),
          202,
        ),
    );
