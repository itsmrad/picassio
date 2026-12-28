import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { requireRight } from "../access/project.ts";
import { requireScope } from "../access/scope.ts";
import { AppError } from "../errors.ts";
import { type AppEvent, Events } from "../events.ts";
import type { Services } from "../services.ts";
import type { AppEnv } from "./context.ts";
import { valid } from "./valid.ts";

const HEARTBEAT_MS = 15_000;
/** Events kept for a browser that has stopped reading. It asks for the rest when it returns. */
const MAX_QUEUE = 1000;
/** Streams one person can hold open. Nobody has more pages, and each one costs the server a little. */
export const MAX_STREAMS = 100;

/** What a file cost is only for the person who has it. */
const seenBy = (userId: string, { type, ownerId, data }: AppEvent) =>
  type === "asset" && ownerId !== userId && data.generation
    ? { ...data, generation: { ...data.generation, costUsd: null } }
    : data;

/** One stream per open page. Without a project it carries only account-wide events. */
export const eventRoutes = ({ access, auth, database, events, projects }: Services) => {
  const streams = new Map<string, number>();
  return new Hono<AppEnv>().get(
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
      const header = c.req.header("last-event-id") ?? "";
      const since = /^\d+$/.test(header) ? Number(header) : after;
      // Nobody reads the stream of a HEAD request, so it would never end.
      if (c.req.method === "HEAD") {
        return c.body(null, 200, { "content-type": "text/event-stream" });
      }
      const others = streams.get(userId) ?? 0;
      if (others >= MAX_STREAMS) {
        throw new AppError(429, "too_many", "Too many pages are open. Close some, then try again.");
      }
      streams.set(userId, others + 1);
      return streamSSE(c, async (stream) => {
        const queue: AppEvent[] = [];
        let wake = () => {};
        let open = true;
        // From the start, because they may have been removed since the look above.
        let isAccessKnown = !projectId;
        // A key limited to one project does not hear about the rest of the account.
        const hidden = (event: AppEvent) => !!grant?.projectId && event.projectId !== projectId;
        const end = () => {
          open = false;
          wake();
        };
        const unsubscribe = events.subscribe((event) => {
          if (!Events.isFor(event, userId, projectId)) return;
          if (grant && event.type === "key.revoked" && event.data.id === grant.keyId) return end();
          if (event.type === "project.access" && event.data.id === projectId) isAccessKnown = false;
          if (hidden(event)) return wake();
          if (queue.length >= MAX_QUEUE) {
            open = false;
            queue.length = 0;
            unsubscribe();
          } else queue.push(event);
          wake();
        }, end);
        stream.onAbort(end);
        const send = (event: AppEvent) =>
          stream.writeSSE({
            event: event.type,
            data: JSON.stringify({ ...seenBy(userId, event), projectId: event.projectId }),
            ...(event.id && { id: String(event.id) }),
          });

        let checked = Date.now();
        /** Throws when the project is not theirs to see any more, which ends the stream. */
        const checkAccess = async () => {
          if (isAccessKnown || !projectId) return;
          isAccessKnown = true;
          await requireRight(database.db, userId, projectId, "read");
        };
        try {
          if (since === undefined) {
            await stream.writeSSE({
              event: "hello",
              data: "{}",
              id: String(await events.latestId(projectId ? undefined : userId)),
            });
          } else {
            for await (const e of events.replay(userId, projectId ?? null, since)) {
              if (!open) break;
              await checkAccess();
              if (!hidden(e)) await send(e);
            }
          }

          while (open && !(grant?.expiresAt && grant.expiresAt <= new Date())) {
            // Sessions end without a message, and the one that a key was revoked may get lost.
            if (Date.now() - checked >= HEARTBEAT_MS) {
              if (grant) await access.verify(bearer);
              else if (!(await auth.api.getSession({ headers: c.req.raw.headers }))) break;
              isAccessKnown = false;
              checked = Date.now();
            }
            await checkAccess();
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
          // The key or the access ended. The page is told to look again, because all it sees of a
          // refused connection is that there is none. Anything else, such as a database that is away,
          // goes to our log: thrown, it would be printed with the person's session in it.
          if (error instanceof AppError) {
            const data = JSON.stringify({ id: projectId });
            await stream.writeSSE({ event: "project.access", data });
          } else c.get("log").warn({ err: error }, "event stream ended");
        } finally {
          unsubscribe();
          const left = streams.get(userId)! - 1;
          if (left) streams.set(userId, left);
          else streams.delete(userId);
        }
      });
    },
  );
};
