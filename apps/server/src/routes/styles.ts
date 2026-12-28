import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import type { Services } from "../services.ts";
import { shownExample, shownJob, shownStyle } from "../shown.ts";
import { FIELD_KEYS, FIELDS } from "../style/fields.ts";
import { PARTS, partsOf } from "../style/parts.ts";
import { PRESETS } from "../style/presets.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const Name = z.string().trim().min(1).max(120);

/** What an editor needs to show each field: its label and what it accepts. */
export const FIELD_LIST = FIELD_KEYS.map((key) => {
  const { $schema, ...accepts } = z.toJSONSchema(FIELDS[key].schema);
  return { key, label: FIELDS[key].label, accepts };
});

const PRESET_LIST = PRESETS.map((p) => ({ ...p, parts: partsOf(p.values, {}) }));
const PresetId = z.enum(PRESETS.map((p) => p.id));

export const styleRoutes = ({ styles, styleUse }: Services) =>
  new Hono<AppEnv>()
    .get("/", requireScope("read"), async (c) => c.json(await styles.list(c.get("userId"))))
    .get("/fields", requireScope("read"), (c) => c.json(FIELD_LIST))
    .get("/presets", requireScope("read"), (c) => c.json(PRESET_LIST))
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
          z.strictObject({ assetId: z.string(), keep: z.boolean().default(false) }),
          z.strictObject({ url: z.string().max(2000), keep: z.boolean().default(false) }),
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
      // The sheet for the model is large, and only the server needs it.
      const analysis = example!.analysis && { ...example!.analysis, unseen: undefined };
      return c.json({ ...shownExample(example!), analysis });
    })
    .delete("/:id/examples/:exampleId", requireScope("edit"), async (c) => {
      const { id, exampleId } = c.req.param();
      await styles.removeExample(id, exampleId, c.get("userId"));
      return c.json({ ok: true });
    });
