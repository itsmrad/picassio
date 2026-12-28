import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { tokenCost } from "../ai/catalog.ts";
import type { Services } from "../services.ts";
import { storable } from "../text.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** Measured in docs/benchmarks/editing-agent.md. */
const DEFAULT_MODEL = "anthropic/claude-haiku-5-5";
const inChat = { param: "id" };
/** What an ordinary request used in that measurement. */
const TYPICAL = { input: 0, cacheRead: 14_000, cacheWrite: 2000, output: 500 };
const model = z.string().max(100);
const at = z.number().int().min(0).max(86_400_000);
const Context = z.object({
  clipIds: z.array(z.string().max(64)).max(500).optional(),
  assetIds: z.array(z.string().max(64)).max(50).optional(),
  range: z.object({ startMs: at, endMs: at }).optional(),
  playheadMs: at.optional(),
});

/** Chat about a project. Answers arrive through /api/events as chat.message and chat.typing. */
export const chatRoutes = ({ ai, chats }: Services) =>
  new Hono<AppEnv>()
    .get("/models", requireScope("read"), async (c) =>
      c.json({
        default: DEFAULT_MODEL,
        models: (await ai.models(c.get("userId"))).map((m) => ({
          id: m.id,
          label: m.label,
          tier: m.tier,
          typicalUsd: m.priceUnknown ? null : tokenCost(m, TYPICAL),
        })),
      }),
    )
    .get(
      "/",
      requireScope("read", { query: "projectId" }),
      valid("query", z.object({ projectId: z.string() })),
      async (c) => c.json(await chats.list(c.get("userId"), c.req.valid("query").projectId)),
    )
    .post(
      "/",
      requireScope("edit", { body: "projectId" }),
      valid("json", z.object({ projectId: z.string() })),
      async (c) => c.json(await chats.create(c.get("userId"), c.req.valid("json").projectId), 201),
    )
    .get("/:id", requireScope("read", inChat), async (c) => {
      const [id, userId] = [c.req.param("id"), c.get("userId")];
      return c.json({
        ...(await chats.get(id, userId)),
        messages: await chats.messages(id, userId),
      });
    })
    .delete("/:id", requireScope("edit", inChat), async (c) => {
      await chats.remove(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .post(
      "/:id/messages",
      // An answer edits the project and costs money, so a key needs both.
      requireScope(["edit", "generate"], inChat),
      valid(
        "json",
        z
          .object({
            text: z.string().trim().min(1).max(8000),
            model: model.default(DEFAULT_MODEL),
            /** "propose" shows the edits for review instead of making them. */
            mode: z.enum(["apply", "propose"]).default("apply"),
            context: Context.optional(),
            id: z
              .string()
              .regex(/^[A-Za-z0-9_-]{16,64}$/)
              .optional()
              .describe("Made by you. The same id sent again is answered with the first message."),
          })
          .transform(storable),
      ),
      async (c) => {
        const { isNew, ...sent } = await chats.send(
          c.req.param("id"),
          c.get("userId"),
          c.req.valid("json"),
        );
        return c.json(sent, isNew ? 201 : 200);
      },
    )
    .post("/:id/messages/:messageId/stop", requireScope("edit", inChat), async (c) =>
      c.json(await chats.stop(c.req.param("id"), c.req.param("messageId"), c.get("userId"))),
    )
    .post(
      "/:id/messages/:messageId/retry",
      requireScope(["edit", "generate"], inChat),
      valid("json", z.object({ model: model.optional() })),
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
      requireScope("edit", inChat),
      valid("json", z.object({ accept: z.boolean() })),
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
