import { Hono } from "hono";
import { NewKey } from "../access/service.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** No scope on purpose: a key cannot see, make, or revoke keys. */
export const apiKeyRoutes = ({ access }: Services) =>
  new Hono<AppEnv>()
    .get("/", async (c) => c.json(await access.list(c.get("userId"))))
    .post("/", valid("json", NewKey), async (c) =>
      c.json(await access.create(c.get("userId"), c.req.valid("json")), 201),
    )
    .delete("/:id", async (c) => {
      await access.revoke(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    });
