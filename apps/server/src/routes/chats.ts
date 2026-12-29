import { type Context, Hono } from "hono";
import { z } from "zod";
import { madeHere } from "../access/address.ts";
import { currentKeyId } from "../access/current.ts";
import { requireScope } from "../access/scope.ts";
import { isFree } from "../agent/chats.ts";
import { findProgram, lastLimits, programs, whyUnavailable } from "../agent/programs.ts";
import { dollars } from "../agent/tools/waiting.ts";
import { filmCost, type LanguageModelInfo, tokenCost, whyNoFilm } from "../ai/catalog.ts";
import { PROVIDERS, type ProviderId } from "../ai/providers.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { storable } from "../text.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** Measured in docs/benchmarks/editing-agent.md. */
const DEFAULT_MODEL = "anthropic/claude-haiku-5-5";
/** The same model for people whose only key is one of OpenRouter. */
const DEFAULT_ROUTED = "openrouter/anthropic/claude-haiku-5.5";
const OTHER_COMPUTER =
  "This uses a subscription on the computer that runs Picassio, so it works only there.";
const inChat = { param: "id" };
/** What an ordinary request used in that measurement. */
const TYPICAL = { input: 0, cacheRead: 14_000, cacheWrite: 2000, output: 500 };
const model = z.string().max(220);
const at = z.number().int().min(0).max(86_400_000);
const PointedAt = z.strictObject({
  clipIds: z.array(z.string().max(64)).max(500).optional(),
  assetIds: z.array(z.string().max(64)).max(50).optional(),
  range: z.strictObject({ startMs: at, endMs: at }).optional(),
  playheadMs: at.optional(),
});

/** What a 3D film costs with this model, or why it cannot make one. Read before the work begins. */
const aboutFilms = (model: LanguageModelInfo) =>
  whyNoFilm(model) ??
  (model.priceUnknown
    ? "What a 3D film costs with this model is not known here."
    : `A 3D film of 40 seconds costs ${dollars(filmCost(model)).replace(/^\$/, "about $")}.`);

const providerOf = (modelId: string) => modelId.split("/")[0] as ProviderId;

/** Chat about a project. Answers arrive through /api/events as chat.message, chat.step, and chat.typing. */
export const chatRoutes = ({ chats, config, ai, programTokens }: Services) => {
  /** A subscription is for one person, so nobody else on the network may use it up. */
  const requireThisComputer = (c: Context, id: string | undefined) => {
    if (!id || !findProgram(config, id) || madeHere(c)) return;
    throw new AppError(403, "other_computer", `${OTHER_COMPUTER} Pick another model.`);
  };
  return new Hono<AppEnv>()
    .get("/models", requireScope("read", "filtered"), async (c) => {
      const userId = c.get("userId");
      const local = await Promise.all(
        programs(config).map(async (program) => {
          const here = madeHere(c);
          const tokenOf = (await programTokens.has(userId, program)) ? userId : null;
          const usual = {
            id: program.id,
            label: program.name,
            tier: "own" as const,
            typicalUsd: null,
            paidBy: "subscription",
            unavailable: here ? await whyUnavailable(program, config, tokenOf) : OTHER_COMPUTER,
            note: program.models ? "The usual model of your plan." : null,
            film: null,
            // How much somebody works is not for an API key to read.
            limits: here && !currentKeyId() ? lastLimits(program, tokenOf) : null,
          };
          const { id, name, models = [] } = program;
          const choices = models.map((m) => ({
            ...usual,
            ...{ id: `${id}/${m.id}`, label: `${name}: ${m.name}`, note: m.note },
          }));
          return [usual, ...choices];
        }),
      );
      const models = (await ai.models(userId)).map((m) => ({
        id: m.id,
        label: m.label,
        tier: m.tier,
        typicalUsd: m.priceUnknown ? null : tokenCost(m, TYPICAL),
        paidBy: "key",
        unavailable: m.available
          ? null
          : `Add a key for ${PROVIDERS[providerOf(m.id)].label} in Settings.`,
        note: null,
        film: aboutFilms(m),
        limits: null,
      }));
      const canAnswer = (id: string) => models.some((m) => m.id === id && !m.unavailable);
      const usual = [DEFAULT_MODEL, DEFAULT_ROUTED].find(canAnswer) ?? DEFAULT_MODEL;
      return c.json({ default: usual, models: [...models, ...local.flat()] });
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
          .strictObject({
            text: z.string().trim().min(1).max(8000),
            model: model.default(DEFAULT_MODEL),
            /** "propose" shows the edits for review instead of making them. */
            mode: z.enum(["apply", "propose"]).default("apply"),
            context: PointedAt.optional(),
            id: z
              .string()
              .regex(/^[A-Za-z0-9_-]{16,64}$/)
              .refine(isFree, "must not start with yes_")
              .optional()
              .describe("Made by you. The same id sent again is answered with the first message."),
          })
          .transform(storable),
      ),
      async (c) => {
        const [userId, input] = [c.get("userId"), c.req.valid("json")];
        requireThisComputer(c, input.model);
        const { isNew, ...sent } = await chats.send(c.req.param("id"), userId, input);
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
      "/:id/messages/:messageId/offer",
      // The answer to a price. Without a scope, so a key can never agree to spend more.
      valid(
        "json",
        z.discriminatedUnion("accept", [
          z.strictObject({
            accept: z.literal(true),
            partId: z.string().max(100),
            upToUsd: z.number().min(0),
            model: model.optional(),
          }),
          z.strictObject({ accept: z.literal(false), partId: z.string().max(100) }),
        ]),
      ),
      async (c) => {
        const { id, messageId } = c.req.param();
        const [userId, answer] = [c.get("userId"), c.req.valid("json")];
        if (!answer.accept) {
          await chats.decline(id, messageId, userId, answer.partId);
          return c.json({ ok: true });
        }
        const first = answer.model ?? (await chats.message(id, messageId, userId)).model;
        requireThisComputer(c, first ?? undefined);
        await chats.agree(id, messageId, userId, answer);
        return c.json({ ok: true });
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
