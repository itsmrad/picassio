import { join } from "node:path";
import { type Logger, pino } from "pino";
import { Access } from "./access/service.ts";
import { Ai } from "./ai/ai.ts";
import { Spending } from "./ai/spending.ts";
import { Assets } from "./assets/service.ts";
import { type Auth, createAuth } from "./auth.ts";
import { type Database, openDatabase } from "./db/client.ts";
import type { Config } from "./env.ts";
import { Events } from "./events.ts";
import { Generate } from "./generate/service.ts";
import { Jobs } from "./jobs/queue.ts";
import { Ffmpeg } from "./media/ffmpeg.ts";
import { Projects } from "./projects/service.ts";
import { Speech } from "./speech/service.ts";
import { Stock } from "./stock/service.ts";
import { openStorage, type Storage } from "./storage.ts";
import { Runs } from "./studio/runs.ts";

/** Everything the routes and job handlers share. Built once per process. */
export interface Services {
  config: Config;
  log: Logger;
  database: Database;
  storage: Storage;
  events: Events;
  jobs: Jobs;
  projects: Projects;
  assets: Assets;
  ffmpeg: Ffmpeg;
  auth: Auth;
  access: Access;
  spending: Spending;
  ai: Ai;
  generate: Generate;
  speech: Speech;
  stock: Stock;
  runs: Runs;
}

export async function createServices(
  config: Config,
  options: { database?: Database; log?: Logger } = {},
): Promise<Services> {
  const log =
    options.log ??
    pino({
      level: config.LOG_LEVEL,
      redact: ["*.apiKey", "*.password", "*.token", "*.authorization", "*.cookie"],
    });
  const database =
    options.database ??
    (await openDatabase({
      url: config.DATABASE_URL,
      directUrl: config.DATABASE_URL_UNPOOLED,
      dir: join(config.DATA_DIR, "db"),
    }));
  const storage = openStorage(config);
  const events = new Events(database);
  await events.start();
  const jobs = new Jobs(database, events, log);
  const projects = new Projects(database, events);
  const assets = new Assets({ database, events, jobs, storage, config });
  const ffmpeg = new Ffmpeg(config);
  const spending = new Spending(database, config);
  const ai = new Ai(database, config, spending);
  const access = new Access(database, events, projects);
  const auth = createAuth(database.db, config);
  const generate = new Generate({
    ai,
    assets,
    config,
    database,
    ffmpeg,
    jobs,
    projects,
    spending,
    storage,
  });
  const speech = new Speech({
    ai,
    assets,
    config,
    database,
    ffmpeg,
    generate,
    jobs,
    spending,
    storage,
  });
  const stock = new Stock({ ai, assets, config, jobs });
  const runs = new Runs({ database, events, jobs, spending, log });
  return {
    config,
    log,
    database,
    storage,
    events,
    jobs,
    projects,
    assets,
    ffmpeg,
    auth,
    access,
    spending,
    ai,
    generate,
    speech,
    stock,
    runs,
  };
}
