import { join } from "node:path";
import type { Logger } from "pino";
import { Accounts } from "./access/accounts.ts";
import { Access } from "./access/service.ts";
import { Chats, TURN_JOB } from "./agent/chats.ts";
import { programCheck } from "./agent/program-check.ts";
import { ProgramTokens } from "./agent/program-tokens.ts";
import { runTurn } from "./agent/turn.ts";
import { Ai } from "./ai/ai.ts";
import { Spending } from "./ai/spending.ts";
import { Assets } from "./assets/service.ts";
import { type Auth, createAuth } from "./auth.ts";
import { type Database, openDatabase } from "./db/client.ts";
import type { Config } from "./env.ts";
import { Events } from "./events.ts";
import { Generate } from "./generate/service.ts";
import { Jobs } from "./jobs/queue.ts";
import { createLog } from "./log.ts";
import { Ffmpeg } from "./media/ffmpeg.ts";
import { People } from "./projects/people.ts";
import { Projects } from "./projects/service.ts";
import { SeriesStore } from "./series/store.ts";
import { Models } from "./smart/models.ts";
import { SmartThread } from "./smart/thread.ts";
import { Speech } from "./speech/service.ts";
import { Stock } from "./stock/service.ts";
import { openStorage, type Storage } from "./storage.ts";
import { Runs } from "./studio/runs.ts";
import { Studio } from "./studio/studio.ts";
import { Styles } from "./style/service.ts";
import { STUDY, studyJob } from "./style/study.ts";
import { StyleUse } from "./style/use.ts";
import { Webhooks } from "./webhooks/service.ts";

/** Everything the routes and job handlers share. Built once per process. */
export interface Services {
  config: Config;
  log: Logger;
  database: Database;
  storage: Storage;
  events: Events;
  jobs: Jobs;
  projects: Projects;
  series: SeriesStore;
  assets: Assets;
  ffmpeg: Ffmpeg;
  models: Models;
  smartThread: SmartThread;
  auth: Auth;
  access: Access;
  people: People;
  accounts: Accounts;
  webhooks: Webhooks;
  spending: Spending;
  ai: Ai;
  generate: Generate;
  speech: Speech;
  stock: Stock;
  chats: Chats;
  programTokens: ProgramTokens;
  runs: Runs;
  studio: Studio;
  styles: Styles;
  styleUse: StyleUse;
}

export async function createServices(
  config: Config,
  options: { database?: Database; log?: Logger } = {},
): Promise<Services> {
  const log = options.log ?? createLog(config);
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
  const series = new SeriesStore(database, projects);
  const assets = new Assets({ database, events, jobs, storage, config });
  const ffmpeg = new Ffmpeg(config);
  const models = new Models(config);
  const smartThread = new SmartThread(config);
  const spending = new Spending(database, config);
  const ai = new Ai(database, config, spending);
  const access = new Access(database, events, projects);
  const auth = createAuth(database.db, config, log, async (userId) => {
    await access.revokeAll(userId);
    await people.dropInvites(userId);
    await webhooks.pauseAll(userId);
    // Runs first, or they would start the next step when one is cancelled.
    await runs.cancelAll(userId);
    await services.chats.stopWaiting(userId);
    await jobs.cancelPaid(userId);
    // Its address may be a thief's, who would go on reading prompts.
    await ai.keys.remove(userId, "custom");
  });
  const programTokens = new ProgramTokens(database, config);
  const generate = new Generate({
    ai,
    assets,
    config,
    database,
    ffmpeg,
    freeCheck: programCheck(config, programTokens),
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
  const stock = new Stock({ ai, assets, config, database, jobs });
  const runs = new Runs({ database, events, jobs, spending, log });
  const people = new People({ config, database, events, jobs, runs, log });
  const styles = new Styles({
    ...{ config, database, events, jobs, assets, storage, ffmpeg, ai, speech, log },
  });
  const styleUse = new StyleUse({
    ...{ config, database, jobs, projects, assets, storage, ffmpeg, styles, log },
  });
  // Styles belong to a person, and a series holds several projects, so a key for one project cannot
  // name them.
  for (const kind of ["sty", "exm", "srs"]) access.kinds.set(kind, async () => []);
  const webhooks = new Webhooks(database, events, log, jobs, runs, config);
  const studio = new Studio({ ai, assets, generate, log, projects, runs, speech, styles });
  const accounts = new Accounts({ config, database, storage, log, runs, jobs, assets, people });
  const parts = {
    config,
    log,
    database,
    storage,
    events,
    jobs,
    projects,
    series,
    assets,
    ffmpeg,
    models,
    smartThread,
    auth,
    access,
    people,
    accounts,
    webhooks,
    spending,
    ai,
    generate,
    speech,
    stock,
    runs,
    studio,
    styles,
    styleUse,
    programTokens,
  };
  const services: Services = { ...parts, chats: new Chats(parts) };
  jobs.handle(STUDY, (context) => studyJob(services, context), { perPerson: 1, long: true });
  // First, because a stop has to end the wait before the chat could go on.
  jobs.onFinish((job) => services.chats.answered(job));
  jobs.onFinish((job) => services.chats.goOn(job.ownerId));
  // Waits for a model and for files being made. `Chats` limits how many a person has.
  jobs.handle(TURN_JOB, (context) => runTurn(services, context), {
    waitsForJobs: true,
    stopped: (job) => services.chats.cancelled(job),
  });
  return services;
}
