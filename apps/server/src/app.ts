import { existsSync, readFileSync } from "node:fs";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { csrf } from "hono/csrf";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";
import { CLIENT_ADDRESS, clientAddress } from "./access/address.ts";
import { Limits, limitAddress, limitCaller } from "./access/limits.ts";
import { isUpload, requireScope, signIn, usesKey } from "./access/scope.ts";
import type { Scope } from "./access/service.ts";
import { TURN_JOB } from "./agent/chats.ts";
import { mcpRoutes } from "./agent/mcp.ts";
import { MAX_PART_BYTES } from "./assets/service.ts";
import { isAtHome, makesFilms } from "./env.ts";
import { AppError, notFound } from "./errors.ts";
import { SealedFilms } from "./films/sealed.ts";
import { createHealth } from "./health.ts";
import { inlineScripts, pagePolicy } from "./page-policy.ts";
import { referencePage } from "./reference/page.ts";
import { describeApi } from "./reference/spec.ts";
import { accountRoutes } from "./routes/account.ts";
import { apiKeyRoutes } from "./routes/api-keys.ts";
import { assetRoutes } from "./routes/assets.ts";
import { chatRoutes } from "./routes/chats.ts";
import { commentRoutes } from "./routes/comments.ts";
import { connectionRoutes } from "./routes/connections.ts";
import type { AppEnv } from "./routes/context.ts";
import { eventRoutes } from "./routes/events.ts";
import { exportRoutes } from "./routes/exports.ts";
import { filmRoutes } from "./routes/film-files.ts";
import { generateRoutes } from "./routes/generate.ts";
import { importRoutes } from "./routes/imports.ts";
import { liveRoutes } from "./routes/live.ts";
import { inviteRoutes, peopleRoutes } from "./routes/people.ts";
import { projectFileRoutes } from "./routes/project-files.ts";
import { projectRoutes } from "./routes/projects.ts";
import { providerRoutes } from "./routes/providers.ts";
import { runRoutes } from "./routes/runs.ts";
import { projectSeriesRoutes, seriesRoutes } from "./routes/series.ts";
import { setupRoutes } from "./routes/setup.ts";
import { sharedStyleRoutes, shareRoutes } from "./routes/shares.ts";
import { smartRoutes } from "./routes/smart.ts";
import { soundRoutes } from "./routes/sounds.ts";
import { stockRoutes } from "./routes/stock.ts";
import { styleRoutes } from "./routes/styles.ts";
import { usageRoutes } from "./routes/usage.ts";
import { webhookRoutes } from "./routes/webhooks.ts";
import type { Services } from "./services.ts";
import { linkComments } from "./share/comments.ts";
import { sharePages } from "./share/pages.ts";
import { shownJob } from "./shown.ts";
import { CLIPS_JOB } from "./smart/index.ts";
import { TRANSLATE } from "./smart/translate.ts";
import { STOCK_HOSTS } from "./stock/sources.ts";

const bodyUpTo = (maxSize: number) =>
  bodyLimit({
    maxSize,
    onError: () => {
      const size = maxSize < 1024 ** 2 ? `${maxSize / 1024} KB` : `${maxSize / 1024 ** 2} MB`;
      throw new AppError(413, "too_large", `Send up to ${size} in one request.`);
    },
  });
const partBody = bodyUpTo(MAX_PART_BYTES);
/** Everything but uploads is JSON. A project of two hours is about 2 MB. */
const jsonBody = bodyUpTo(10 * 1024 ** 2);
/** Whoever has the id of a public link can open it, so logs do not hold it. */
const loggedPath = (path: string) =>
  path.replace(/^(\/s|\/shared-style|\/api\/shares|\/api\/shared-styles)\/[^/]+/, "$1/[link]");

/** Postgres refused a row that names a person who deleted their account just now. Who it was, if so. */
function goneOwner(error: unknown) {
  for (let e = error; e instanceof Error; e = e.cause) {
    const { code, constraint, detail } = e as { [name: string]: unknown } & Error;
    if (code === "23503" && String(constraint).endsWith("_user_id_fk"))
      return /=\((.*?)\)/.exec(String(detail))?.[1] ?? "";
  }
}

export function createApp(services: Services) {
  const { config, log, auth, jobs, database, storage } = services;

  if (config.NODE_ENV === "production" && new URL(config.APP_URL).protocol === "http:") {
    log.warn(
      "APP_URL starts with http, so sign-in cookies can be read on the way. Before other people use this server, put HTTPS in front of it and set APP_URL to the https address.",
    );
  }

  if (
    config.NODE_ENV === "production" &&
    config.APP_URL.startsWith("https:") &&
    !config.TRUSTED_PROXY
  ) {
    log.warn(
      "TRUSTED_PROXY is not set, so everyone counts as one caller, and one of them can use up the limits for signing in and signing up for all. Set it to the address of the HTTPS proxy in front of this server.",
    );
  }
  if (config.NODE_ENV === "production" && !config.SMTP_URL) {
    log.warn(
      "SMTP_URL is not set, so this server cannot send email. People can sign up, but nobody confirms their address or can reset a forgotten password. Set SMTP_URL and MAIL_FROM to those of any mail server.",
    );
  }
  for (const name of ["ALLOW_LOCAL_MODELS", "WEBHOOK_ALLOW_PRIVATE"] as const) {
    if (!config[name] || isAtHome(config.APP_URL)) continue;
    log.warn(
      `${name} is on, so anyone who signs up can make this server call addresses in its own network. Turn it off unless only you use this server.`,
    );
  }

  // Programs use /api/v1. Today that is the same routes; a breaking change would get its own.
  const getPath = (request: Request) =>
    new URL(request.url).pathname.replace(/^\/api\/v1\//, "/api/");
  const app = new Hono<AppEnv>({ getPath });
  const sealedFilms = new SealedFilms(services);
  // Before all else: these pages have rules of their own, and whoever has the address can open one, so
  // logs do not hold it.
  if (makesFilms(config)) app.route("/film-files", sealedFilms.routes());
  app.use(requestId());
  app.use(secureHeaders());
  const web = new URL("../../web/dist/index.html", import.meta.url);
  const policy = pagePolicy({
    inline: existsSync(web) ? inlineScripts(readFileSync(web, "utf8")) : [],
    media: STOCK_HOSTS,
  });
  app.use(async (c, next) => {
    await next();
    const page = c.res.headers.get("content-type")?.startsWith("text/html");
    if (page && !c.res.headers.has("content-security-policy")) {
      c.header("content-security-policy", policy);
    }
    // Found only by those who were given the link.
    if (c.req.path.startsWith("/shared-style/")) c.header("x-robots-tag", "noindex");
  });
  // Only JSON: media is compressed already, and an event must not wait for the next one.
  app.use(compress({ contentTypeFilter: (type) => type.startsWith("application/json") }));
  app.use(async (c, next) => {
    const started = Date.now();
    c.set("log", log.child({ req: c.get("requestId") }));
    await next();
    c.get("log").info(
      {
        method: c.req.method,
        path: loggedPath(c.req.path),
        status: c.res.status,
        ms: Date.now() - started,
      },
      "request",
    );
  });
  app.onError((error, c) => {
    if (error instanceof AppError) {
      const { code, message, files } = error;
      return c.json({ error: { code, message, files } }, error.status);
    }
    if (error instanceof HTTPException) {
      const message = error.message || "This request was refused.";
      return c.json({ error: { code: "invalid", message } }, error.status);
    }
    const gone = goneOwner(error);
    if (gone !== undefined) {
      if (gone === c.get("userId"))
        return c.json({ error: { code: "signed_out", message: "Please sign in." } }, 401);
      const message = "This person has just deleted their account. Open the project again.";
      return c.json({ error: { code: "person_gone", message } }, 404);
    }
    c.get("log").error({ err: error }, "unhandled error");
    return c.json(
      {
        error: { code: "internal", message: "Something went wrong on our side. Please try again." },
      },
      500,
    );
  });

  const limits = new Limits();
  const addressOf = clientAddress(config.TRUSTED_PROXY);
  /** The process answers. For restarts. */
  app.get("/api/health", (c) => c.json({ ok: true }));
  /** Everything it needs answers too. For sending it visitors. */
  const health = createHealth(services);
  app.get("/api/ready", async (c) => {
    const state = await health();
    return c.json(state, state.ok ? 200 : 503);
  });
  app.use(limitAddress(limits, addressOf));
  app.on(["GET", "POST"], "/api/auth/*", bodyUpTo(64 * 1024), async (c) => {
    c.req.raw.headers.set(CLIENT_ADDRESS, addressOf(c));
    const response = await auth.handler(c.req.raw);
    const wait = response.headers.get("x-retry-after");
    if (wait) response.headers.set("retry-after", wait);
    return response;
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

  app.use("/s/*", bodyUpTo(16 * 1024));
  app.route("/s", linkComments(services, limits, addressOf));
  app.route("/s", sharePages(database.db, storage, true));
  app.use("/mcp", bodyUpTo(1024 ** 2));
  app.route("/mcp", mcpRoutes(services, limits));

  /** Cancelling or repeating a job takes the scope that starting it took. */
  const jobScope = async (c: Context<AppEnv>): Promise<Scope[]> => {
    // From the address, because the limits ask before the route has read its parameters.
    const { type } = await jobs.get(c.req.path.split("/")[3]!, c.get("userId"));
    const only = c.get("grant")?.projectId;
    if (only && type === CLIPS_JOB) {
      const text = `This API key works only in project ${only}. Clips become projects of their own, so use a key for all projects.`;
      throw new AppError(403, "one_project", text);
    }
    if ([TURN_JOB, CLIPS_JOB, TRANSLATE].includes(type)) return ["edit", "generate"];
    if (type.startsWith("webhook.") && c.get("grant")) {
      throw new AppError(403, "not_for_keys", "API keys cannot do this. Sign in to the website.");
    }
    if (type.startsWith("asset.transcribe") || type === "style.example") return ["generate"];
    if (/^(asset|smart|style)\./.test(type)) return ["edit"];
    return [type.startsWith("export") ? "export" : "generate"];
  };

  const ourOrigin = new URL(config.APP_URL).origin;
  /** This one looks only at requests that a page can send without being asked first, such as forms. */
  const noForeignForm = csrf({ origin: ourOrigin });
  const fromOurPages = createMiddleware<AppEnv>((c, next) => {
    const origin = c.req.header("origin");
    if (origin && origin !== ourOrigin && !["GET", "HEAD"].includes(c.req.method)) {
      throw new AppError(403, "foreign_page", "This request came from another website.");
    }
    return noForeignForm(c, next);
  });
  const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
  const noRoute = (c: Context) => {
    const allowed = METHODS.filter((method) =>
      app.router.match(method, c.req.path)[0].some(([[, route]]) => route.method === method),
    );
    if (!allowed.length || allowed.includes(c.req.method)) return notFound("This address");
    c.header("allow", allowed.join(", "));
    return new AppError(405, "wrong_method", `Use ${allowed.join(" or ")} for this address.`);
  };
  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) throw noRoute(c);
    return c.text("This page was not found.", 404);
  });

  const api = new Hono<AppEnv>()
    .use((c, next) => {
      if (!c.req.url.includes("%00")) return next();
      throw new AppError(400, "invalid", "The address has a character that is not allowed.");
    })
    .use((c, next) => (usesKey(c) ? next() : fromOurPages(c, next)))
    .use(signIn(services, noRoute))
    .use(limitCaller(limits))
    // After sign-in, because a body without a stated length is read into memory to measure it.
    .use((c, next) => (isUpload(c) ? partBody : jsonBody)(c, next))
    .route("/projects", projectRoutes(services))
    .route("/projects", exportRoutes(services))
    .route("/projects", commentRoutes(services))
    .route("/projects", projectFileRoutes(services))
    .route("/projects", peopleRoutes(services))
    .route("/projects", projectSeriesRoutes(services))
    .route("/projects", filmRoutes(services, sealedFilms))
    .route("/series", seriesRoutes(services))
    .route("/invites", inviteRoutes(services))
    .route("/assets", assetRoutes(services))
    .route("/chats", chatRoutes(services))
    .route("/generate", generateRoutes(services))
    .route("/providers", providerRoutes(services))
    .route("/stock", stockRoutes(services))
    .route("/usage", usageRoutes(services))
    .route("/sounds", soundRoutes(services))
    .route("/events", eventRoutes(services))
    .route("/live", liveRoutes(services))
    .route("/runs", runRoutes(services))
    .route("/shares", shareRoutes(services))
    .route("/styles", styleRoutes(services))
    .route("/imports", importRoutes())
    .route("/smart", smartRoutes(services))
    .route("/account", accountRoutes(services))
    .route("/api-keys", apiKeyRoutes(services))
    .route("/connections", connectionRoutes(services))
    .route("/webhooks", webhookRoutes(services))
    .get("/jobs/:id", requireScope("read", { param: "id" }), async (c) =>
      c.json(shownJob(await jobs.get(c.req.param("id"), c.get("userId")))),
    )
    .post("/jobs/:id/cancel", requireScope(jobScope, { param: "id" }), async (c) =>
      c.json(shownJob(await jobs.cancel(c.req.param("id"), c.get("userId")))),
    )
    .post("/jobs/:id/retry", requireScope(jobScope, { param: "id" }), async (c) =>
      c.json(shownJob(await jobs.retry(c.req.param("id"), c.get("userId")))),
    );

  return app
    .route("/api/setup", setupRoutes(services))
    .route("/api/shared-styles", sharedStyleRoutes(services))
    .route("/api", api);
}

/** Gives the web app a typed client: `hc<AppType>("/")`. */
export type AppType = ReturnType<typeof createApp>;
