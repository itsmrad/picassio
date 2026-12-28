import { Hono } from "hono";
import { z } from "zod";
import { Invited } from "../projects/people.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const Link = z.object({ token: z.string().max(100) });

/** Part of `/projects`: who works on one. Without a scope, because no key may let people in. */
export const peopleRoutes = ({ people }: Services) =>
  new Hono<AppEnv>()
    .get("/:id/people", async (c) => c.json(await people.list(c.req.param("id"), c.get("userId"))))
    .post("/:id/invites", valid("json", Invited), async (c) =>
      c.json(await people.invite(c.req.param("id"), c.get("asker"), c.req.valid("json")), 201),
    )
    .delete("/:id/invites/:inviteId", async (c) => {
      await people.dropInvite(c.req.param("id"), c.get("userId"), c.req.param("inviteId"));
      return c.json({ ok: true });
    })
    .patch("/:id/people/:userId", valid("json", Invited.pick({ role: true })), async (c) => {
      const { role } = c.req.valid("json");
      await people.change(c.req.param("id"), c.get("asker"), c.req.param("userId"), role);
      return c.json({ ok: true });
    })
    .delete("/:id/people/:userId", async (c) => {
      await people.remove(c.req.param("id"), c.get("userId"), c.req.param("userId"));
      return c.json({ ok: true });
    });

/** The secret of the link is sent in the body, so that no log of addresses holds it. */
export const inviteRoutes = ({ people }: Services) =>
  new Hono<AppEnv>()
    .post("/look", valid("json", Link), async (c) =>
      c.json(await people.look(c.req.valid("json").token, c.get("userId"))),
    )
    .post("/accept", valid("json", Link), async (c) =>
      c.json(await people.accept(c.req.valid("json").token, c.get("asker"))),
    );
