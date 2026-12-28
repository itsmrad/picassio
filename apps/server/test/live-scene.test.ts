import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { chatMessages, usage } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { FILM_JOB } from "../src/scenes/film.ts";
import { testServer, until } from "./helpers.ts";

/*
 * Films made by the chat from one sentence, with a real model that costs real money. Never more than
 * LIMIT_USD in all. Needs a key for Anthropic, and Chromium. With SCENE_CLAUDE, the path of a Claude Code
 * that is signed in, that one writes the story, as it does for people who use their own subscription:
 *
 *   LIVE_AI=1 npx vitest run apps/server/test/live-scene.test.ts -t scary
 *
 * Watch `data/live/scene`: a test cannot tell whether a film is any good.
 */
const LIMIT_USD = 0.7;
/** For the voices of one film, if there is a key for ElevenLabs. */
const VOICES_USD = 0.12;
const { LIVE_AI, ANTHROPIC_API_KEY, ELEVENLABS_API_KEY, SCENES_SANDBOX, SCENE_MODEL } = process.env;
const OUT = process.env.SCENE_OUT ?? "data/live/scene";
const { SCENE_CLAUDE } = process.env;
const ready = !!(LIVE_AI && (ANTHROPIC_API_KEY || SCENE_CLAUDE));

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;

beforeAll(async () => {
  if (!ready) return;
  mkdirSync(OUT, { recursive: true });
  server = await testServer({
    ...{ PLATFORM_LIMIT_USD: String(LIMIT_USD), ANTHROPIC_API_KEY: ANTHROPIC_API_KEY ?? "" },
    ...(SCENE_CLAUDE && { LOCAL_AGENTS: "true", CLAUDE_PATH: SCENE_CLAUDE }),
    ...(ELEVENLABS_API_KEY && { ELEVENLABS_API_KEY }),
    ...{ SCENES_SANDBOX: SCENES_SANDBOX ?? "true", SCENES_BROWSERS: "1" },
  });
  registerMediaJobs(server.services);
  ana = await server.signUp("ana");
  await server.services.jobs.start(4);
}, 60_000);

afterAll(() => server?.close());

describe.runIf(ready)("A film from one sentence", { timeout: 1_500_000 }, () => {
  test.each([
    ["scary", "make a 30 second scary story with blocky 3D toys"],
    ["funny", "make a funny 25 second story about a robot who wants to be a cook, with toys"],
    ["explain", "explain to children in 25 seconds why the moon changes its shape"],
  ])("%s", async (name, text) => {
    const { database, jobs, storage, assets } = server.services;
    const folder = join(OUT, name);
    mkdirSync(folder, { recursive: true });
    const { body: project } = await ana("POST", "/api/projects", { name });
    const { body: chat } = await ana("POST", "/api/chats", { projectId: project.id });
    const wanted = SCENE_CLAUDE ? "local/claude-code" : SCENE_MODEL;
    const model = wanted ? { model: wanted } : {};
    const sent = await ana("POST", `/api/chats/${chat.id}/messages`, { text, ...model });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const spentOn = async (what: (provider: string) => boolean) =>
      (await database.db.select().from(usage))
        .filter((row) => what(row.provider))
        .reduce((sum, row) => sum + row.costUsd, 0);
    const answer = await until(async () => {
      if ((await spentOn((p) => p !== "anthropic")) > VOICES_USD)
        throw new Error("The voices cost too much");
      const last = (await ana("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
      return last.role === "assistant" && !["queued", "running"].includes(last.status) && last;
    }, 900_000);
    const { doc } = (await ana("GET", `/api/projects/${project.id}`)).body;
    const scenes = await server.services.scenes.list(ana.userId, project.id);
    const usd = {
      model: await spentOn((p) => p === "anthropic"),
      voices: await spentOn((p) => p !== "anthropic"),
    };
    const calls = await database.db.select().from(chatMessages);
    writeFileSync(
      join(folder, "answer.json"),
      JSON.stringify({ usd, answer, scenes, doc, calls }, null, 1),
    );
    const film = scenes[0]?.assetId;
    expect(film, "The chat filmed nothing").toBeTruthy();
    await until(
      async () => !(await jobs.unfinished({ type: FILM_JOB, ownerId: ana.userId, payload: {} })),
      900_000,
    );
    const { body: started } = await ana("POST", `/api/projects/${project.id}/exports`, {
      format: "mp4",
    });
    const done = await until(async () => {
      const job = await jobs.get(started.id ?? started.jobId, ana.userId);
      if (job.status === "failed") throw new Error(job.error ?? "The export failed");
      return job.status === "succeeded" && job;
    }, 400_000);
    const [file] = await assets.getMany([String(done.result!.assetId)], ana.userId);
    await storage.getFile(file!.files.original!, join(folder, "film.mp4"));
  });
});
