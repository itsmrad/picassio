import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { loadConfig } from "./env.ts";
import { registerMediaJobs } from "./media/index.ts";
import { createServices } from "./services.ts";
import { registerSmartJobs } from "./smart/index.ts";

const config = loadConfig();
const services = await createServices(config);
const { log, jobs, runs, events, assets, webhooks, database } = services;

if (config.ROLE !== "web") {
  registerMediaJobs(services);
  registerSmartJobs(services);
  await jobs.start(config.WORKER_CONCURRENCY);
  runs.start();
  await webhooks.start();
  log.info({ concurrency: config.WORKER_CONCURRENCY }, "worker started");
}

let server: ReturnType<typeof serve> | undefined;
if (config.ROLE !== "worker") {
  const app = createApp(services);
  const web = fileURLToPath(new URL("../../web/dist", import.meta.url));
  if (existsSync(web)) {
    app.use("/*", serveStatic({ root: web }));
    const page = serveStatic({ root: web, path: "index.html" });
    app.get("/*", (c, next) => (c.req.path.startsWith("/api/") ? next() : page(c, next)));
  }
  server = serve({ fetch: app.fetch, port: config.PORT }, (info) =>
    log.info({ port: info.port }, "listening"),
  );
  setInterval(() => {
    for (const clean of [
      events.prune(),
      assets.removeAbandoned(),
      assets.removeUnusedCopies(),
      assets.purge(),
    ]) {
      clean.catch((err) => log.warn({ err }, "cleaning up failed"));
    }
  }, 3600_000).unref();
}

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    server?.close();
    runs.stop();
    await Promise.all([jobs.stop(), webhooks.stop()]);
    await database.close();
    process.exit(0);
  });
}
