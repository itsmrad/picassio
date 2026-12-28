import { type Context, Hono } from "hono";
import { z } from "zod";
import { madeHere } from "../access/address.ts";
import { requireScope } from "../access/scope.ts";
import { findProgram, programs, whyUnavailable } from "../agent/programs.ts";
import type { Ai } from "../ai/ai.ts";
import { LANGUAGE_MODELS, tokenCost } from "../ai/catalog.ts";
import { PROVIDERS, type ProviderId } from "../ai/providers.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { storable } from "../text.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** Measured in docs/benchmarks/editing-agent.md. */
const DEFAULT_MODEL = "anthropic/claude-haiku-5-5";
const inChat = { param: "id" };
/** What an ordinary request used in that measurement. */
const TYPICAL = { input: 0, cacheRead: 14_000, cacheWrite: 2000, output: 500 };
const model = z.string().max(220);
const at = z.number().int().min(0).max(86_400_000);
const PointedAt = z.object({
  clipIds: z.array(z.string().max(64)).max(500).optional(),
  assetIds: z.array(z.string().max(64)).max(50).optional(),
  range: z.object({ startMs: at, endMs: at }).optional(),
  playheadMs: at.optional(),
});

const providerOf = (modelId: string) => modelId.split("/")[0] as ProviderId;

/** The usual model, or the cheapest kind this person has a key for. */
async function defaultModel(ai: Ai, ownerId: string): Promise<string> {
  const quick = LANGUAGE_MODELS.filter((m) => m.tier === "fast").map((m) => m.id);
  for (const id of [DEFAULT_MODEL, ...quick]) {
    if (await ai.hasKey(ownerId, providerOf(id))) return id;
  }
  return DEFAULT_MODEL;
}

/** Chat about a project. Answers arrive through /api/events as chat.message and chat.typing. */
export const chatRoutes = ({ chats, config, ai }: Services) => {
  /** A subscription is for one person, so nobody else on the network may use it up. */
  const requireThisComputer = (c: Context, id: string | undefined) => {
    if (!id || !findProgram(config, id) || madeHere(c)) return;
    throw new AppError(
      403,
      "other_computer",
      "This uses a subscription on the computer that runs Picassio, so it works only there. Pick another model.",
    );
  };
  return new Hono<AppEnv>()
    .get("/models", requireScope("read"), async (c) => {
      const local = await Promise.all(
        programs(config).map(async (program) => ({
          id: program.id,
          label: program.name,
          tier: "own" as const,
          typicalUsd: null,
          paidBy: "subscription",
          unavailable: await whyUnavailable(program, config),
        })),
      );
      const userId = c.get("userId");
      const [all, fallbacks] = await Promise.all([ai.models(userId), ai.fallbacks(userId)]);
      // OpenRouter has hundreds, too many to choose from here. Those the person listed are enough.
      const offered = all.filter(
        (m) => providerOf(m.id) !== "openrouter" || fallbacks.includes(m.id),
      );
      const models = offered.map((m) => ({
        id: m.id,
        label: m.label,
        tier: m.tier,
        typicalUsd: m.priceUnknown ? null : tokenCost(m, TYPICAL),
        paidBy: "key",
        unavailable: m.available
          ? null
          : `Add a key for ${PROVIDERS[providerOf(m.id)].label} in Settings.`,
      }));
      return c.json({ default: await defaultModel(ai, userId), models: [...models, ...local] });
    })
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
            model: model.optional().describe("One you have a key for if left out."),
            /** "propose" shows the edits for review instead of making them. */
            mode: z.enum(["apply", "propose"]).default("apply"),
            context: PointedAt.optional(),
            id: z
              .string()
              .regex(/^[A-Za-z0-9_-]{16,64}$/)
              .optional()
              .describe("Made by you. The same id sent again is answered with the first message."),
          })
          .transform(storable),
      ),
      async (c) => {
        const [userId, input] = [c.get("userId"), c.req.valid("json")];
        requireThisComputer(c, input.model);
        const model = input.model ?? (await defaultModel(ai, userId));
        const { isNew, ...sent } = await chats.send(c.req.param("id"), userId, { ...input, model });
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
      async (c) => {
        const [id, messageId, userId] = [
          c.req.param("id"),
          c.req.param("messageId"),
          c.get("userId"),
        ];
        const wanted = c.req.valid("json").model;
        const first = wanted ?? (await chats.message(id, messageId, userId)).model ?? undefined;
        requireThisComputer(c, first);
        return c.json(await chats.retry(id, messageId, userId, wanted));
      },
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
};
