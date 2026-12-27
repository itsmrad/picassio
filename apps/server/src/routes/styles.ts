import { Hono } from "hono";
import { z } from "zod";
import type { Services } from "../services.ts";
import { PARTS } from "../style/apply.ts";
import { FIELD_KEYS, FIELDS } from "../style/fields.ts";
import { PRESETS } from "../style/presets.ts";
import { type Example, effective, type Style } from "../style/service.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const Name = z.string().trim().min(1).max(120);

/** What an editor needs to show each field: its label and what it accepts. */
const FIELD_LIST = FIELD_KEYS.map((key) => {
  const { $schema, ...accepts } = z.toJSONSchema(FIELDS[key].schema);
  return { key, label: FIELDS[key].label, accepts };
});

const showStyle = (style: Style) => ({ ...style, values: effective(style) });
/** The analysis has pictures in it, so it is read one at a time. */
const showExample = ({ analysis, ownerId, fileHash, ...example }: Example) => ({
  ...example,
  durationMs: analysis?.durationMs ?? null,
  notes: analysis?.notes ?? [],
});

const PresetId = z.enum(PRESETS.map((p) => p.id));

export const styleRoutes = ({ styles, styleUse }: Services) =>
  new Hono<AppEnv>()
    .get("/", async (c) => c.json(await styles.list(c.get("userId"))))
    .get("/fields", (c) => c.json(FIELD_LIST))
    .get("/presets", (c) => c.json(PRESETS))
    .post("/", valid("json", z.object({ name: Name, preset: PresetId.optional() })), async (c) => {
      const { name, preset } = c.req.valid("json");
      return c.json(showStyle(await styles.create(c.get("userId"), name, preset)), 201);
    })
    .get("/:id", async (c) => {
      const [id, userId] = [c.req.param("id"), c.get("userId")];
      const style = await styles.get(id, userId);
      const examples = await styles.examples(id, userId);
      return c.json({ ...showStyle(style), examples: examples.map(showExample) });
    })
    .patch(
      "/:id",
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
        return c.json(showStyle(await styles.update(id, userId, change)));
      },
    )
    .delete("/:id", async (c) => {
      await styles.remove(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    /** Edits a project in this style, as one step that can be undone. */
    .post(
      "/:id/apply",
      valid(
        "json",
        z.object({ projectId: z.string(), parts: z.array(z.enum(PARTS)).min(1).optional() }),
      ),
      async (c) =>
        c.json(await styleUse.apply(c.req.param("id"), c.get("userId"), c.req.valid("json")), 202),
    )
    /** What was changed by hand since. Send the ones to keep back as `chosen`. */
    .get("/:id/corrections", valid("query", z.object({ projectId: z.string() })), async (c) => {
      const { projectId } = c.req.valid("query");
      return c.json(await styleUse.corrections(c.req.param("id"), c.get("userId"), projectId));
    })
    /** Measures a finished video and says how close it came. */
    .post("/:id/compare", valid("json", z.object({ assetId: z.string() })), async (c) => {
      const { assetId } = c.req.valid("json");
      return c.json(await styleUse.compare(c.req.param("id"), c.get("userId"), assetId), 202);
    })
    .post(
      "/:id/examples",
      valid(
        "json",
        z.union([
          z.object({ assetId: z.string(), keep: z.boolean().default(false) }),
          z.object({ url: z.string().max(2000), keep: z.boolean().default(false) }),
        ]),
      ),
      async (c) => {
        const input = c.req.valid("json");
        const example = await styles.addExample(c.req.param("id"), c.get("userId"), input);
        return c.json(showExample(example), 202);
      },
    )
    .get("/:id/examples/:exampleId", async (c) => {
      const { id, exampleId } = c.req.param();
      const example = await styles.example(id, exampleId, c.get("userId"));
      return c.json({ ...showExample(example), analysis: example.analysis });
    })
    .delete("/:id/examples/:exampleId", async (c) => {
      const { id, exampleId } = c.req.param();
      await styles.removeExample(id, exampleId, c.get("userId"));
      return c.json({ ok: true });
    });
