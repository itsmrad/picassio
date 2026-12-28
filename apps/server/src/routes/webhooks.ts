import { Hono } from "hono";
import type { Services } from "../services.ts";
import { NewWebhook, WebhookChange } from "../webhooks/service.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

/** No scope on purpose: a stolen key must not be able to send news somewhere else. */
export const webhookRoutes = ({ webhooks }: Services) =>
  new Hono<AppEnv>()
    .get("/", async (c) => c.json(await webhooks.list(c.get("userId"))))
    .post("/", valid("json", NewWebhook), async (c) =>
      c.json(await webhooks.create(c.get("userId"), c.req.valid("json")), 201),
    )
    .patch("/:id", valid("json", WebhookChange), async (c) =>
      c.json(await webhooks.update(c.req.param("id"), c.get("userId"), c.req.valid("json"))),
    )
    .get("/:id/deliveries", async (c) =>
      c.json(await webhooks.deliveries(c.req.param("id"), c.get("userId"))),
    )
    .post("/:id/deliveries/:deliveryId/retry", async (c) => {
      const { id, deliveryId } = c.req.param();
      await webhooks.retry(id, deliveryId, c.get("userId"));
      return c.json({ ok: true });
    })
    .post("/:id/test", async (c) => {
      await webhooks.test(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    })
    .delete("/:id", async (c) => {
      await webhooks.remove(c.req.param("id"), c.get("userId"));
      return c.json({ ok: true });
    });
