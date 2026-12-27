import { sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { CLIENT_ADDRESS, clientAddress } from "./access/address.ts";
import { isUpload, requireScope, signIn, usesKey } from "./access/scope.ts";
import type { Scope } from "./access/service.ts";
import { AppError } from "./errors.ts";
import { referencePage } from "./reference/page.ts";
import { describeApi } from "./reference/spec.ts";
import { apiKeyRoutes } from "./routes/api-keys.ts";
import { assetRoutes } from "./routes/assets.ts";
import type { AppEnv } from "./routes/context.ts";
import { eventRoutes } from "./routes/events.ts";
import { liveRoutes } from "./routes/live.ts";
import { projectRoutes } from "./routes/projects.ts";
import { shareRoutes } from "./routes/shares.ts";
import { webhookRoutes } from "./routes/webhooks.ts";
import type { Services } from "./services.ts";
import { sharePages } from "./share/pages.ts";

export function createApp(services: Services) {
  const { config, log, auth, jobs, database, storage } = services;

  // Programs use /api/v1. Today that is the same routes; a breaking change would get its own.
  const getPath = (request: Request) =>
    new URL(request.url).pathname.replace(/^\/api\/v1\//, "/api/");
  const app = new Hono<AppEnv>({ getPath });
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
    if (error instanceof HTTPException) {
      const message = error.message || "This request was refused.";
      return c.json({ error: { code: "invalid", message } }, error.status);
    }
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
  const addressOf = clientAddress(config.TRUSTED_PROXY);
  app.on(["GET", "POST"], "/api/auth/*", (c) => {
    c.req.raw.headers.set(CLIENT_ADDRESS, addressOf(c));
    return auth.handler(c.req.raw);
  });

  let reference: { spec: string; page: string } | undefined;
  const describe = () => {
    if (reference) return reference;
    const spec = describeApi(app.routes, new URL(config.APP_URL).origin);
    reference = { spec: JSON.stringify(spec), page: String(referencePage(spec)) };
    return reference;
  };
  app.get("/api/openapi.json", (c) =>
    c.body(describe().spec, 200, { "content-type": "application/json" }),
  );
  app.get("/docs/api", (c) => c.html(describe().page));

  app.route("/s", sharePages(database.db, storage));

  /** Cancelling or repeating a job takes the scope that starting it took. */
  const jobScope = async (c: Context<AppEnv>): Promise<Scope> => {
    const { type } = await jobs.get(c.req.param("id")!, c.get("userId"));
    if (type.startsWith("asset.")) return "edit";
    return type.startsWith("export") ? "export" : "generate";
  };

  const fromOurPages = csrf({ origin: new URL(config.APP_URL).origin });
  const api = new Hono<AppEnv>()
    .use((c, next) => (usesKey(c) ? next() : fromOurPages(c, next)))
    .use(signIn(services))
    // Uploads have their own limit; everything else is small JSON.
    .use(async (c, next) =>
      isUpload(c) ? next() : bodyLimit({ maxSize: 10 * 1024 * 1024 })(c, next),
    )
    .route("/projects", projectRoutes(services))
    .route("/assets", assetRoutes(services))
    .route("/events", eventRoutes(services))
    .route("/live", liveRoutes(services))
    .route("/shares", shareRoutes(services))
    .route("/api-keys", apiKeyRoutes(services))
    .route("/webhooks", webhookRoutes(services))
    .get("/jobs/:id", requireScope("read", { param: "id" }), async (c) =>
      c.json(await jobs.get(c.req.param("id"), c.get("userId"))),
    )
    .post("/jobs/:id/cancel", requireScope(jobScope, { param: "id" }), async (c) =>
      c.json(await jobs.cancel(c.req.param("id"), c.get("userId"))),
    )
    .post("/jobs/:id/retry", requireScope(jobScope, { param: "id" }), async (c) =>
      c.json(await jobs.retry(c.req.param("id"), c.get("userId"))),
    );

  return app.route("/api", api);
}

/** Gives the web app a typed client: `hc<AppType>("/")`. */
export type AppType = ReturnType<typeof createApp>;
