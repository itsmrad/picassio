import { type Context, Hono } from "hono";
import { z } from "zod";
import { madeHere } from "../access/address.ts";
import { currentKeyId } from "../access/current.ts";
import { requireScope } from "../access/scope.ts";
import { isFree } from "../agent/chats.ts";
import {
  CLAUDE_CODE,
  commandFor,
  findProgram,
  isMissing,
  lastLimits,
  programs,
  whyUnavailable,
} from "../agent/programs.ts";
import { tokenCost } from "../ai/catalog.ts";
import { PROVIDERS, type ProviderId } from "../ai/providers.ts";
import { makesFilms } from "../env.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { storable } from "../text.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** Measured in docs/benchmarks/editing-agent.md. */
const DEFAULT_MODEL = "anthropic/claude-haiku-5-5";
const OTHER_COMPUTER =
  "This uses a subscription on the computer that runs Picassio, so it works only there.";
const OWN_SUBSCRIPTION =
  "Link your Claude first. It draws your film on the plan you already pay for. Set LOCAL_AGENTS=true in .env.local, then start Picassio again. Or add a key in Settings.";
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

const providerOf = (modelId: string) => modelId.split("/")[0] as ProviderId;

/** Chat about a project. Answers arrive through /api/events as chat.message, chat.step, and chat.typing. */
export const chatRoutes = ({ chats, config, ai, programTokens }: Services) => {
  /** A subscription is for one person, so nobody else on the network may use it up. */
  const requireThisComputer = (c: Context, id: string | undefined) => {
    if (!id || !findProgram(config, id) || madeHere(c)) return;
    throw new AppError(403, "other_computer", `${OTHER_COMPUTER} Pick another model.`);
  };
  /** One that can answer this person now. Claude Code first, because it is already paid for. */
  const usualModel = async (c: Context, userId: string): Promise<string> => {
    const own = await Promise.all(
      (madeHere(c) ? programs(config) : []).map(async (program) => {
        const tokenOf = (await programTokens.has(userId, program)) ? userId : null;
        const why = await whyUnavailable(program, config, tokenOf);
        return { id: program.id, why, isHere: !isMissing(program, why) };
      }),
    );
    const claude = own.find((p) => p.id === CLAUDE_CODE);
    if (claude?.why === null) return claude.id;
    const withKey = (await ai.models(userId)).filter((m) => m.available).map((m) => m.id);
    if (withKey.includes(DEFAULT_MODEL)) return DEFAULT_MODEL;
    const able = withKey[0] ?? own.find((p) => p.why === null)?.id;
    // With nothing ready, what Claude Code says helps more than asking for a key.
    return able ?? (claude?.isHere ? claude.id : DEFAULT_MODEL);
  };
  return new Hono<AppEnv>()
    .get("/models", requireScope("read", "filtered"), async (c) => {
      const userId = c.get("userId");
      const local = await Promise.all(
        programs(config).map(async (program) => {
          const here = madeHere(c);
          const tokenOf = (await programTokens.has(userId, program)) ? userId : null;
          const unavailable = here
            ? await whyUnavailable(program, config, tokenOf)
            : OTHER_COMPUTER;
          const usual = {
            id: program.id,
            label: program.name,
            tier: "own" as const,
            typicalUsd: null,
            paidBy: "subscription",
            unavailable,
            command: commandFor(program, config, unavailable),
            note: program.models ? "The usual model of your plan." : null,
            // How much somebody works is not for an API key to read.
            limits: here && !currentKeyId() ? lastLimits(program, tokenOf) : null,
            alsoOutsideChat: false,
          };
          const { id, name, models = [] } = program;
          const choices = models.map((m) => ({
            ...usual,
            ...{ id: `${id}/${m.id}`, label: `${name}: ${m.name}`, note: m.note },
            alsoOutsideChat: !!ai.linked?.models.some((l) => l.id === `${id}/${m.id}`),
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
        command: null,
        note: null,
        limits: null,
        alsoOutsideChat: true,
      }));
      const offer = !config.LOCAL_AGENTS && makesFilms(config) && madeHere(c);
      const defaultOutsideChat = await ai.standIn(userId, DEFAULT_MODEL);
      return c.json({
        default: await usualModel(c, userId),
        defaultOutsideChat,
        models: [...models, ...local.flat()],
        hint: offer ? OWN_SUBSCRIPTION : null,
      });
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
            model: model.optional().describe("Left out: the default of GET /chats/models."),
            /** "propose" shows the edits for review instead of making them. */
            mode: z.enum(["apply", "propose"]).default("apply"),
            context: PointedAt.optional(),
            id: z
              .string()
              .regex(/^[A-Za-z0-9_-]{16,64}$/)
              .refine(isFree, "must not start with yes_ or ready_")
              .optional()
              .describe("Made by you. The same id sent again is answered with the first message."),
          })
          .transform(storable),
      ),
      async (c) => {
        const [userId, input] = [c.get("userId"), c.req.valid("json")];
        const chosen = input.model ?? (await usualModel(c, userId));
        requireThisComputer(c, chosen);
        const { isNew, ...sent } = await chats.send(c.req.param("id"), userId, {
          ...input,
          model: chosen,
        });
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
