import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { LANGUAGE_MODELS } from "../ai/catalog.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";

/** Measured in docs/benchmarks/editing-agent.md. */
const DEFAULT_MODEL = "anthropic/claude-haiku-5-5";
const model = z.string().max(100);
const at = z.number().int().min(0).max(86_400_000);
const Context = z.object({
  clipIds: z.array(z.string().max(64)).max(500).optional(),
  range: z.object({ startMs: at, endMs: at }).optional(),
  playheadMs: at.optional(),
});

/** Chat about a project. Answers arrive through /api/events as chat.message and chat.typing. */
export const chatRoutes = ({ chats }: Services) =>
  new Hono<AppEnv>()
    .get("/models", (c) =>
      c.json({
        default: DEFAULT_MODEL,
        models: LANGUAGE_MODELS.map(({ id, label, tier }) => ({ id, label, tier })),
      }),
    )
    .get("/", zValidator("query", z.object({ projectId: z.string() })), async (c) =>
      c.json(await chats.list(c.get("userId"), c.req.valid("query").projectId)),
    )
    .post("/", zValidator("json", z.object({ projectId: z.string() })), async (c) =>
      c.json(await chats.create(c.get("userId"), c.req.valid("json").projectId), 201),
    )
    .get("/:id", async (c) => {
      const [id, userId] = [c.req.param("id"), c.get("userId")];
      return c.json({
        ...(await chats.get(id, userId)),
        messages: await chats.messages(id, userId),
      });
    })
    .delete("/:id", async (c) => {
      await chats.remove(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .post(
      "/:id/messages",
      zValidator(
        "json",
        z.object({
          text: z.string().trim().min(1).max(8000),
          model: model.default(DEFAULT_MODEL),
          /** "propose" shows the edits for review instead of making them. */
          mode: z.enum(["apply", "propose"]).default("apply"),
          context: Context.optional(),
        }),
      ),
      async (c) =>
        c.json(await chats.send(c.req.param("id"), c.get("userId"), c.req.valid("json")), 201),
    )
    .post("/:id/messages/:messageId/stop", async (c) =>
      c.json(await chats.stop(c.req.param("id"), c.req.param("messageId"), c.get("userId"))),
    )
    .post(
      "/:id/messages/:messageId/retry",
      zValidator("json", z.object({ model: model.optional() })),
      async (c) =>
        c.json(
          await chats.retry(
            c.req.param("id"),
            c.req.param("messageId"),
            c.get("userId"),
            c.req.valid("json").model,
          ),
        ),
    )
    .post(
      "/:id/messages/:messageId/proposal",
      zValidator("json", z.object({ accept: z.boolean() })),
      async (c) =>
        c.json(
          await chats.decide(
            c.req.param("id"),
            c.req.param("messageId"),
            c.get("userId"),
            c.req.valid("json").accept,
          ),
        ),
    );
