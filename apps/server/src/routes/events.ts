import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { requireScope } from "../access/scope.ts";
import { AppError } from "../errors.ts";
import type { AppEvent } from "../events.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const HEARTBEAT_MS = 15_000;

/** One stream per open page. Without a project it carries only account-wide events. */
export const eventRoutes = ({ access, events, projects }: Services) =>
  new Hono<AppEnv>().get(
    "/",
    requireScope("read", { query: "projectId" }),
    valid(
      "query",
      z.object({ projectId: z.string().optional(), after: z.coerce.number().int().optional() }),
    ),
    async (c) => {
      const userId = c.get("userId");
      const grant = c.get("grant");
      const bearer = c.req.header("authorization") ?? "";
      const { projectId, after } = c.req.valid("query");
      if (projectId) await projects.get(projectId, userId);
      // 0 is a real position: the page connected before anything had happened.
      const header = Number.parseInt(c.req.header("last-event-id") ?? "", 10);
      const since = Number.isNaN(header) ? after : header;
      return streamSSE(c, async (stream) => {
        const queue: AppEvent[] = [];
        let wake = () => {};
        let open = true;
        // A key limited to one project does not hear about the rest of the account.
        const hidden = (event: AppEvent) => !!grant?.projectId && event.projectId !== projectId;
        const unsubscribe = events.subscribe((event) => {
          if (event.ownerId !== userId) return;
          if (grant && event.type === "key.revoked" && event.data.id === grant.keyId) {
            open = false;
            return wake();
          }
          if (hidden(event)) return;
          if (event.projectId && event.projectId !== projectId) return;
          queue.push(event);
          wake();
        });
        stream.onAbort(() => {
          open = false;
          wake();
        });
        const send = (event: AppEvent) =>
          stream.writeSSE({
            event: event.type,
            data: JSON.stringify({ ...event.data, projectId: event.projectId }),
            ...(event.id && { id: String(event.id) }),
          });

        let checked = Date.now();
        try {
          if (since !== undefined)
            for (const e of await events.replay(userId, projectId ?? null, since)) {
              if (!hidden(e)) await send(e);
            }
          else
            await stream.writeSSE({
              event: "hello",
              data: "{}",
              id: String(await events.latestId(userId)),
            });

          while (open && !(grant?.expiresAt && grant.expiresAt <= new Date())) {
            // In case the message that a key was revoked got lost.
            if (grant && Date.now() - checked >= HEARTBEAT_MS) {
              await access.verify(bearer);
              checked = Date.now();
            }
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
        } catch (error) {
          // The key ended. Closing the stream says so; the next connection gets a 401.
          if (!(error instanceof AppError)) throw error;
        } finally {
          unsubscribe();
        }
      });
    },
  );
