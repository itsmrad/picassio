import { Hono } from "hono";
import { z } from "zod";
import { PROVIDER_IDS } from "../ai/providers.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const provider = valid("param", z.object({ id: z.enum(PROVIDER_IDS) }));
const price = z.number().min(0).max(1000).optional();
const KeyInput = z.strictObject({
  // Goes into a request header, so only plain visible characters.
  key: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^[\x21-\x7e]+$/, "This does not look like a key."),
  baseUrl: z.url().max(500).optional(),
  models: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(200),
        contextTokens: z.number().int().min(1000).max(10_000_000).optional(),
        inputUsd: price,
        outputUsd: price,
      }),
    )
    .max(50)
    .optional(),
});

export const providerRoutes = ({ ai }: Services) =>
  new Hono<AppEnv>()
    .get("/", async (c) => c.json(await ai.keys.list(c.get("userId"))))
    .get("/models", async (c) => c.json(await ai.models(c.get("userId"))))
    .get("/fallbacks", async (c) => c.json({ models: await ai.fallbacks(c.get("userId")) }))
    .put(
      "/fallbacks",
      valid("json", z.object({ models: z.array(z.string().max(200)).max(5) })),
      async (c) => {
        const { models } = c.req.valid("json");
        await ai.setFallbacks(c.get("userId"), models);
        return c.json({ models });
      },
    )
    .put("/:id/key", provider, valid("json", KeyInput), async (c) =>
      c.json(await ai.keys.save(c.get("userId"), c.req.valid("param").id, c.req.valid("json"))),
    )
    .post("/:id/test", provider, async (c) =>
      c.json(await ai.keys.test(c.get("userId"), c.req.valid("param").id)),
    )
    .delete("/:id/key", provider, async (c) => {
      await ai.keys.remove(c.get("userId"), c.req.valid("param").id);
      return c.json({ ok: true });
    });
