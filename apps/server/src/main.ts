import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { loadConfig } from "./env.ts";
import { registerFilmJobs } from "./films/job.ts";
import { registerMediaJobs } from "./media/index.ts";
import { createServices } from "./services.ts";
import { registerSmartJobs } from "./smart/index.ts";
import { webApp } from "./web-app.ts";

const config = loadConfig();
const services = await createServices(config);
const { log, jobs, runs, events, accounts, assets, chats, projects, webhooks, database } = services;

if (config.ROLE !== "web") {
  registerMediaJobs(services);
  registerFilmJobs(services);
  services.styles.registerJobs();
  services.styleUse.registerJobs();
  registerSmartJobs(services);
  await jobs.start(config.WORKER_CONCURRENCY);
  chats.goOnForAll().catch((err) => log.warn({ err }, "could not go on with the chats"));
  runs.start();
  await webhooks.start();
  log.info({ concurrency: config.WORKER_CONCURRENCY }, "worker started");
}

let server: ReturnType<typeof serve> | undefined;
if (config.ROLE !== "worker") {
  const app = createApp(services);
  const web = fileURLToPath(new URL("../../web/dist", import.meta.url));
  if (existsSync(web)) app.route("/", webApp(web));
  // With somebody's own subscription at hand, nobody else on the network gets to the door.
  const hostname = config.LOCAL_AGENTS ? "127.0.0.1" : undefined;
  server = serve({ fetch: app.fetch, port: config.PORT, hostname }, (info) =>
    log.info({ port: info.port }, "listening"),
  );
  // Often, because people were told that everything goes.
  void accounts.finishAll();
  setInterval(() => accounts.finishAll(), 15_000).unref();
  const tidy = () => {
    for (const clean of [
      events.prune(),
      assets.removeAbandoned(),
      assets.removeUnusedCopies(),
      // In this order, or files of a project that is gone would go to its owner. Projects go last:
      // the other two still write to them.
      assets
        .rehome()
        .then(() => assets.purge())
        .finally(() => projects.purge()),
      webhooks.removeOld(),
    ]) {
      clean.catch((err) => log.warn({ err }, "cleaning up failed"));
    }
  };
  // At once too, because a server that restarts often never gets to the hour.
  tidy();
  setInterval(tidy, 3600_000).unref();
}

/** Docker waits 10 seconds before it kills a container. */
const ANSWER_WITHIN_MS = 8000;
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    // Takes no new requests, and lets those that are under way finish.
    const answered = new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
    events.stop();
    runs.stop();
    await Promise.all([
      Promise.race([answered, sleep(ANSWER_WITHIN_MS)]),
      jobs.stop(),
      webhooks.stop(),
    ]);
    await database.close();
    process.exit(0);
  });
}
