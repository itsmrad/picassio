import { Hono } from "hono";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import type { Services } from "../services.ts";
import { shownExample, shownStyle } from "../shown.ts";
import { FIELD_KEYS, FIELDS } from "../style/fields.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const Name = z.string().trim().min(1).max(120);

/** What an editor needs to show each field: its label and what it accepts. */
const FIELD_LIST = FIELD_KEYS.map((key) => {
  const { $schema, ...accepts } = z.toJSONSchema(FIELDS[key].schema);
  return { key, label: FIELDS[key].label, accepts };
});

export const styleRoutes = ({ styles }: Services) =>
  new Hono<AppEnv>()
    .get("/", requireScope("read"), async (c) => c.json(await styles.list(c.get("userId"))))
    .get("/fields", requireScope("read"), (c) => c.json(FIELD_LIST))
    .post("/", requireScope("edit"), valid("json", z.object({ name: Name })), async (c) =>
      c.json(shownStyle(await styles.create(c.get("userId"), c.req.valid("json").name)), 201),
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
    .post(
      "/:id/examples",
      // Watching a video is paid work.
      requireScope("generate"),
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
