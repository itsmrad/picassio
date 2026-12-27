import { join } from "node:path";
import { type Logger, pino } from "pino";
import { Access } from "./access/service.ts";
import { Chats, TURN_JOB } from "./agent/chats.ts";
import { runTurn } from "./agent/turn.ts";
import { Ai } from "./ai/ai.ts";
import { Spending } from "./ai/spending.ts";
import { Assets } from "./assets/service.ts";
import { type Auth, createAuth } from "./auth.ts";
import { type Database, openDatabase } from "./db/client.ts";
import type { Config } from "./env.ts";
import { Events } from "./events.ts";
import { Jobs } from "./jobs/queue.ts";
import { Ffmpeg } from "./media/ffmpeg.ts";
import { Projects } from "./projects/service.ts";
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
  runs: Runs;
  chats: Chats;
}

export async function createServices(
  config: Config,
  options: { database?: Database } = {},
): Promise<Services> {
  const log = pino({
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
  const ai = new Ai(config, spending);
  const access = new Access(database, events, projects);
  const auth = createAuth(database.db, config);
  const shared = {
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
  };
  const runs = new Runs({ database, events, jobs, spending, log });
  const chats = new Chats({ ...shared, spending, ai, runs });
  const services: Services = { ...shared, spending, ai, runs, chats };
  jobs.handle(TURN_JOB, (context) => runTurn(services, context));
  return services;
}
