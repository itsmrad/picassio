import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { AppError } from "./errors.ts";
import { assetRoutes } from "./routes/assets.ts";
import type { AppEnv } from "./routes/context.ts";
import { eventRoutes } from "./routes/events.ts";
import { generateRoutes } from "./routes/generate.ts";
import { liveRoutes } from "./routes/live.ts";
import { projectRoutes } from "./routes/projects.ts";
import { providerRoutes } from "./routes/providers.ts";
import { shareRoutes } from "./routes/shares.ts";
import { stockRoutes } from "./routes/stock.ts";
import { usageRoutes } from "./routes/usage.ts";
import type { Services } from "./services.ts";
import { sharePages } from "./share/pages.ts";

export function createApp(services: Services) {
  const { config, log, auth, jobs, database, storage } = services;

  const app = new Hono<AppEnv>();
  app.use(requestId());
  app.use(secureHeaders());
  app.use(async (c, next) => {
    const started = Date.now();
    c.set("log", log.child({ req: c.get("requestId") }));
    await next();
    c.get("log").info(
      { method: c.req.method, path: c.req.path, status: c.res.status, ms: Date.now() - started },
      "request",
    );
  });
  app.onError((error, c) => {
    if (error instanceof AppError) {
      return c.json({ error: { code: error.code, message: error.message } }, error.status);
    }
    if (error instanceof HTTPException) return error.getResponse();
    c.get("log").error({ err: error }, "unhandled error");
    return c.json(
      {
        error: { code: "internal", message: "Something went wrong on our side. Please try again." },
      },
      500,
    );
  });

  app.get("/api/health", async (c) => {
    await database.db.execute(sql`select 1`);
    return c.json({ ok: true });
  });
  app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

  app.route("/s", sharePages(database.db, storage));

  const api = new Hono<AppEnv>()
    .use(csrf({ origin: new URL(config.APP_URL).origin }))
    .use(async (c, next) => {
      const session = await auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) throw new AppError(401, "signed_out", "Please sign in.");
      c.set("userId", session.user.id);
      await next();
    })
    // Uploads have their own limit; everything else is small JSON.
    .use(async (c, next) =>
      c.req.path.endsWith("/upload") ? next() : bodyLimit({ maxSize: 10 * 1024 * 1024 })(c, next),
    )
    .route("/projects", projectRoutes(services))
    .route("/assets", assetRoutes(services))
    .route("/generate", generateRoutes(services))
    .route("/providers", providerRoutes(services))
    .route("/stock", stockRoutes(services))
    .route("/usage", usageRoutes(services))
    .route("/events", eventRoutes(services))
    .route("/live", liveRoutes(services))
    .route("/shares", shareRoutes(services))
    .get("/jobs/:id", async (c) => c.json(await jobs.get(c.req.param("id"), c.get("userId"))))
    .post("/jobs/:id/cancel", async (c) =>
      c.json(await jobs.cancel(c.req.param("id"), c.get("userId"))),
    )
    .post("/jobs/:id/retry", async (c) =>
      c.json(await jobs.retry(c.req.param("id"), c.get("userId"))),
    );

  return app.route("/api", api);
}

/** Gives the web app a typed client: `hc<AppType>("/")`. */
export type AppType = ReturnType<typeof createApp>;
