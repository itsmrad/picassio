import { createHash } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { ABANDONED_MS } from "../assets/service.ts";
import type { Services } from "../services.ts";
import { shownExample, shownJob, shownStyle } from "../shown.ts";
import { MakeLike } from "../studio/shots.ts";
import { LONGEST_MS } from "../style/analyse.ts";
import { FIELD_KEYS, FIELDS } from "../style/fields.ts";
import { MAX_MINUTES } from "../style/import-link.ts";
import { PARTS, partsOf } from "../style/parts.ts";
import { PRESETS } from "../style/presets.ts";
import { LONGEST_RECIPE_MS } from "../style/read-recipe.ts";
import { MEDIUMS, RecipeChange } from "../style/recipe.ts";
import { MAX_LOOK_USD, MAX_RECIPE_USD } from "../style/service.ts";
import type { AppEnv } from "./context.ts";
import { hasCopy } from "./send-file.ts";
import { idempotencyKey, valid } from "./valid.ts";

const Name = z.string().trim().min(1).max(120);

/** What an editor needs to show each field: its label and what it accepts. */
export const FIELD_LIST = FIELD_KEYS.map((key) => {
  const { $schema, ...accepts } = z.toJSONSchema(FIELDS[key].schema);
  return { key, label: FIELDS[key].label, accepts };
});

/** What an editor needs to show a recipe and to let a person correct it. */
const RECIPE_ABOUT = (() => {
  const { $schema, ...accepts } = z.toJSONSchema(RecipeChange, { io: "input" });
  return {
    ...{ mediums: MEDIUMS, accepts, mostUsd: MAX_RECIPE_USD, mostUsdWithoutRecipe: MAX_LOOK_USD },
    longestMs: { recipe: LONGEST_RECIPE_MS, link: MAX_MINUTES * 60_000, upload: LONGEST_MS },
    /** An upload that was never added to a style. Any other goes once it is read. */
    unusedUploadGoesAfterMs: ABANDONED_MS,
  };
})();

/** Two-letter code of what is spoken. Only needed without a key for transcripts. */
const Language = z.string().regex(/^[a-z]{2,3}$/);
const Counted = z.coerce.number().int().min(1);

/** `recipe` also reads what kind of video it is, so that one like it can be made. */
const HowToRead = z.strictObject({
  keep: z.boolean().default(false),
  recipe: z.boolean().default(false),
  language: Language.optional(),
});

const PRESET_LIST = PRESETS.map((p) => ({ ...p, parts: partsOf(p.values, {}) }));
const PresetId = z.enum(PRESETS.map((p) => p.id));

export const styleRoutes = ({ studio, styles, styleUse }: Services) =>
  new Hono<AppEnv>()
    .get("/", requireScope("read"), async (c) => c.json(await styles.list(c.get("userId"))))
    .get("/fields", requireScope("read"), (c) => c.json(FIELD_LIST))
    .get("/presets", requireScope("read"), (c) => c.json(PRESET_LIST))
    .get("/recipe", requireScope("read"), (c) => c.json(RECIPE_ABOUT))
    .get(
      "/recipe/estimate",
      requireScope("read"),
      valid(
        "query",
        z.object({
          /** Left out for a link, whose length nobody knows yet. */
          durationMs: Counted.max(LONGEST_MS).optional(),
          shots: Counted.max(10_000).optional(),
          language: Language.optional(),
        }),
      ),
      async (c) => c.json(await styles.estimate(c.get("userId"), c.req.valid("query"))),
    )
    .post(
      "/",
      requireScope("edit"),
      valid("json", z.object({ name: Name, preset: PresetId.optional() })),
      async (c) => {
        const { name, preset } = c.req.valid("json");
        return c.json(shownStyle(await styles.create(c.get("userId"), name, preset)), 201);
      },
    )
    .get("/:id", requireScope("read"), async (c) => {
      const [id, userId] = [c.req.param("id"), c.get("userId")];
      const style = await styles.get(id, userId);
      const examples = await styles.withCosts(await styles.examples(id, userId));
      return c.json({ ...shownStyle(style), examples: examples.map(shownExample) });
    })
    .patch(
      "/:id",
      requireScope("edit"),
      valid(
        "json",
        z.object({
          name: Name.optional(),
          /** Values to set. They stay as they are when more videos are added. */
          chosen: z.record(z.string(), z.unknown()).optional(),
          /** Fields that should follow the videos again. */
          release: z.array(z.string()).max(200).optional(),
        }),
      ),
      async (c) => {
        const { release, ...change } = c.req.valid("json");
        const [id, userId] = [c.req.param("id"), c.get("userId")];
        if (release?.length) await styles.release(id, userId, release);
        return c.json(shownStyle(await styles.update(id, userId, change)));
      },
    )
    .delete("/:id", requireScope("edit"), async (c) => {
      await styles.remove(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    /** Edits a project in this style, as one step that can be undone. */
    .post(
      "/:id/apply",
      requireScope("edit", { body: "projectId" }),
      valid(
        "json",
        z.object({ projectId: z.string(), parts: z.array(z.enum(PARTS)).min(1).optional() }),
      ),
      async (c) =>
        c.json(
          shownJob(await styleUse.apply(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
          202,
        ),
    )
    /** What was changed by hand since. Send the ones to keep back as `chosen`. */
    .get(
      "/:id/corrections",
      requireScope("read", { query: "projectId" }),
      valid("query", z.object({ projectId: z.string() })),
      async (c) => {
        const { projectId } = c.req.valid("query");
        return c.json(await styleUse.corrections(c.req.param("id"), c.get("userId"), projectId));
      },
    )
    /** Measures a finished video and says how close it came. */
    .post(
      "/:id/compare",
      requireScope("edit"),
      valid("json", z.object({ assetId: z.string() })),
      async (c) => {
        const { assetId } = c.req.valid("json");
        const job = await styleUse.compare(c.req.param("id"), c.get("userId"), assetId);
        return c.json(shownJob(job), 202);
      },
    )
    .post(
      "/:id/examples",
      // Watching a video is paid work.
      requireScope("generate"),
      valid(
        "json",
        z.union([
          HowToRead.extend({ assetId: z.string() }),
          HowToRead.extend({ url: z.string().max(2000) }),
        ]),
      ),
      async (c) => {
        const input = c.req.valid("json");
        const example = await styles.addExample(c.req.param("id"), c.get("userId"), input);
        return c.json(shownExample({ ...example, costUsd: 0 }), 202);
      },
    )
    .post("/:id/examples/:exampleId/retry", requireScope("generate"), async (c) => {
      const { id, exampleId } = c.req.param();
      const example = await styles.retryExample(id, exampleId, c.get("userId"));
      return c.json(shownExample((await styles.withCosts([example]))[0]!), 202);
    })
    .get("/:id/examples/:exampleId", requireScope("read"), async (c) => {
      const { id, exampleId } = c.req.param();
      const [example] = await styles.withCosts([
        await styles.example(id, exampleId, c.get("userId")),
      ]);
      // The sheets for the model are large, and each shot's picture has its own address.
      const analysis = example!.analysis && {
        ...example!.analysis,
        ...{ unseen: undefined, unread: undefined, shotPictures: undefined },
      };
      return c.json({ ...shownExample(example!), analysis });
    })
    .get("/:id/examples/:exampleId/shots/:shotId", requireScope("read"), async (c) => {
      const { id, exampleId, shotId } = c.req.param();
      const jpeg = await styles.shotPicture(id, exampleId, shotId, c.get("userId"));
      const kept = {
        etag: `"${createHash("sha256").update(jpeg).digest("base64url")}"`,
        // Asked for before each use, so that it is gone everywhere once the video is forgotten.
        "cache-control": "private, no-cache",
      };
      if (hasCopy(c, kept.etag)) return c.body(null, 304, kept);
      return c.body(new Uint8Array(jpeg), 200, {
        ...kept,
        "content-type": "image/jpeg",
        "x-content-type-options": "nosniff",
      });
    })
    /** Each part that is sent replaces that whole part. */
    .patch(
      "/:id/examples/:exampleId/recipe",
      requireScope("edit"),
      valid("json", RecipeChange),
      async (c) => {
        const { id, exampleId } = c.req.param();
        return c.json(
          await styles.correctRecipe(id, exampleId, c.get("userId"), c.req.valid("json")),
        );
      },
    )
    /** Makes a new video in the shape of this one. `estimate` says what that costs. */
    .post(
      "/:id/examples/:exampleId/make",
      requireScope(["edit", "generate"]),
      valid("json", MakeLike),
      async (c) => {
        const { id, exampleId } = c.req.param();
        const asked = c.req.valid("json");
        const key = idempotencyKey(c);
        const made = await studio.makeLike(c.get("userId"), id, exampleId, asked, key);
        return c.json(made, 201);
      },
    )
    .post(
      "/:id/examples/:exampleId/make/estimate",
      requireScope("read"),
      valid("json", MakeLike),
      async (c) => {
        const { id, exampleId } = c.req.param();
        const asked = c.req.valid("json");
        return c.json(await studio.priceLike(c.get("userId"), id, exampleId, asked));
      },
    )
    .delete("/:id/examples/:exampleId", requireScope("edit"), async (c) => {
      const { id, exampleId } = c.req.param();
      await styles.removeExample(id, exampleId, c.get("userId"));
      return c.json({ ok: true });
    });
