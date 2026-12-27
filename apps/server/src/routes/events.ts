import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { AppEvent } from "../events.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const HEARTBEAT_MS = 15_000;

/** One stream per open page. Without a project it carries only account-wide events. */
export const eventRoutes = ({ events, projects }: Services) =>
  new Hono<AppEnv>().get(
    "/",
    valid(
      "query",
      z.object({ projectId: z.string().optional(), after: z.coerce.number().int().optional() }),
    ),
    async (c) => {
      const userId = c.get("userId");
      const { projectId, after } = c.req.valid("query");
      if (projectId) await projects.get(projectId, userId);
      // 0 is a real position: the page connected before anything had happened.
      const header = Number.parseInt(c.req.header("last-event-id") ?? "", 10);
      const since = Number.isNaN(header) ? after : header;
      return streamSSE(c, async (stream) => {
        const queue: AppEvent[] = [];
        let wake = () => {};
        let open = true;
        const unsubscribe = events.subscribe((event) => {
          if (event.ownerId !== userId) return;
          if (event.projectId && event.projectId !== projectId) return;
          queue.push(event);
          wake();
        });
        stream.onAbort(() => {
          open = false;
          unsubscribe();
          wake();
        });
        const send = (event: AppEvent) =>
          stream.writeSSE({
            event: event.type,
            data: JSON.stringify({ ...event.data, projectId: event.projectId }),
            ...(event.id && { id: String(event.id) }),
          });

        if (since !== undefined)
          for (const e of await events.replay(userId, projectId ?? null, since)) await send(e);
        else
          await stream.writeSSE({
            event: "hello",
            data: "{}",
            id: String(await events.latestId(userId)),
          });

        while (open) {
          const event = queue.shift();
          if (event) {
            await send(event);
            continue;
          }
          let timer: NodeJS.Timeout | undefined;
          await new Promise<void>((resolve) => {
            wake = resolve;
            timer = setTimeout(resolve, HEARTBEAT_MS);
          });
          clearTimeout(timer);
          if (open && !queue.length) await stream.write(": ping\n\n");
        }
      });
    },
  );
