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
/** Events kept for a browser that has stopped reading. It asks for the rest when it returns. */
const MAX_QUEUE = 1000;

/** One stream per open page. Without a project it carries only account-wide events. */
export const eventRoutes = ({ access, auth, events, projects }: Services) =>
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
      const { headers } = c.req.raw;
      const { projectId, after } = c.req.valid("query");
      if (projectId) await projects.get(projectId, userId);
      const header = c.req.header("last-event-id") ?? "";
      const since = /^\d+$/.test(header) ? Number(header) : after;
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
          if (queue.length >= MAX_QUEUE) {
            open = false;
            queue.length = 0;
            unsubscribe();
          } else queue.push(event);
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
          if (since === undefined) {
            await stream.writeSSE({
              event: "hello",
              data: "{}",
              id: String(await events.latestId(userId)),
            });
          } else {
            for await (const e of events.replay(userId, projectId ?? null, since)) {
              if (!open) break;
              if (!hidden(e)) await send(e);
            }
          }

          while (open && !(grant?.expiresAt && grant.expiresAt <= new Date())) {
            // A session can end, and the message that a key was revoked can get lost.
            if (Date.now() - checked >= HEARTBEAT_MS) {
              if (grant) await access.verify(bearer);
              else if (!(await auth.api.getSession({ headers, query: { disableRefresh: true } })))
                break;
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
