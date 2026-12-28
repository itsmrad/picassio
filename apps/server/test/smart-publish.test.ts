import { newId, Op, type OpInput } from "@picassio/core";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Assets } from "../src/assets/service.ts";
import { usage } from "../src/db/schema.ts";
import { registerSmartJobs } from "../src/smart/index.ts";
import { testServer, until } from "./helpers.ts";
import { streamed } from "./provider.ts";

const MODEL = "anthropic/claude-haiku-5-5";
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer({ ANTHROPIC_API_KEY: "stand-in" });
  ana = await server.signUp("ana");
  registerSmartJobs(server.services);
  await server.services.jobs.start(2);
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => server.close());

/** Ten words to a sentence, one word a second. */
const words = Array.from({ length: 60 }, (_, i) => ({
  text: `word${i}${i % 10 === 9 ? "." : ""}`,
  startMs: i * 1000 + 200,
  endMs: i * 1000 + 700,
}));

/** A minute of talk on the timeline. `more` is done to it. */
async function talk({ heard = true, spoken = words, more = [] as OpInput[] } = {}) {
  const { assets, projects } = server.services;
  const { userId: ownerId } = ana;
  const { id } = await projects.create(ownerId, "Kitchen tour");
  const asset = await assets.create({
    ...{ ownerId, projectId: id, kind: "video", name: "Talk", mime: "video/mp4" },
    ...{ source: "upload", status: "ready", durationMs: 60_000, hasAudio: true },
    transcript: heard ? { language: "en", words: spoken } : null,
  });
  const clip = { type: "video", id: newId("clip"), assetId: asset.id, startMs: 0 };
  const ops = [
    { type: "asset.add", asset: Assets.ref(asset) },
    { type: "clip.add", trackId: "trk_main", clip: { ...clip, durationMs: 60_000 } },
    ...more,
  ].map((op) => Op.parse(op));
  await projects.commit({ projectId: id, ownerId, ops, label: "Talk", author: "user" });
  return id;
}

const answer = {
  titles: ["One", "Two", "Three"],
  description: "A tour.",
  tags: ["#kitchen", "home, sweet", "kitchen"],
  chapters: [
    { line: 0, title: "Door" },
    { line: 2, title: "Sink" },
    { line: 4, title: "Oven" },
  ],
};

/** Stands in for the provider, and keeps what it was sent. */
function model(...answers: object[]) {
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (_: unknown, init: RequestInit) => {
    sent.push(String(init.body));
    return streamed(JSON.stringify(answers.shift()));
  });
  return sent;
}
const write = async (projectId: string) => {
  const { status, body } = await ana("POST", "/api/smart/publish", { projectId, model: MODEL });
  expect(status, JSON.stringify(body)).toBe(202);
  return until(async () => {
    const job = (await ana("GET", `/api/jobs/${body.id}`)).body;
    return job.finishedAt && job;
  });
};
const spent = (projectId: string) =>
  server.services.database.db.select().from(usage).where(eq(usage.projectId, projectId));

describe("the text to publish with", () => {
  it("costs nothing to ask the price of, and is written from the words and the markers", async () => {
    const at = [0, 21_000, 40_000];
    const markers = at.map((atMs, i) => ({ id: `mrk_${i}`, atMs, name: `Scene ${i}` }));
    const id = await talk({ more: [{ type: "markers.set", markers }] });
    const sent = model(answer);
    const price = await ana("POST", "/api/smart/publish/estimate", { projectId: id, model: MODEL });
    expect(price.body).toMatchObject({ model: MODEL, unheard: 0 });
    expect(price.body.usd).toBeGreaterThan(0.0005);
    expect(price.body.usd).toBeLessThan(0.01);
    expect([sent.length, (await spent(id)).length]).toEqual([0, 0]);

    const job = await write(id);
    expect(job).toMatchObject({ status: "succeeded", type: "publish.write" });
    expect(job.result).toEqual({
      ...{ titles: answer.titles, description: "A tour.", tags: ["kitchen", "home sweet"] },
      chapters: [
        { atMs: 0, title: "Door" },
        { atMs: 20_000, title: "Sink" },
        { atMs: 40_000, title: "Oven" },
      ],
      revision: 1,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("2 [0:20] word20 word21");
    expect(sent[0]).toContain("- at 21 seconds: Scene 1");
    // The money was set aside for this job, and settled by what the provider counted.
    const [row, ...others] = await spent(id);
    expect(others).toEqual([]);
    expect(row).toMatchObject({ purpose: "publish", status: "spent", jobId: job.id });
    expect(row!.costUsd).toBeLessThan(0.001);
  });

  it("sends chapters that no site would show back once, then leaves them out", async () => {
    const id = await talk();
    const short = { ...answer, chapters: [0, 1].map((line) => ({ line, title: `Part ${line}` })) };
    const missing = { ...answer, chapters: [{ line: 99, title: "Nowhere" }] };
    const sent = model(missing, short);
    const { result } = await write(id);
    expect(sent[1]).toContain("there is no line 99");
    expect(result).toMatchObject({ titles: answer.titles, chapters: [] });
  });

  it("asks only once when the lines cannot make three chapters", async () => {
    const id = await talk({ spoken: words.slice(0, 15) });
    const two = { ...answer, chapters: answer.chapters.slice(0, 2) };
    const sent = model(two, two);
    const { status, result } = await write(id);
    expect(status).toBe("succeeded");
    expect(result).toMatchObject({ titles: answer.titles, chapters: [] });
    expect(sent).toHaveLength(1);
  });

  it("uses captions when there is no transcript, and says when there are no words", async () => {
    const silent = await talk({ heard: false });
    const ask = (projectId: string) =>
      ana("POST", "/api/smart/publish/estimate", { projectId, model: MODEL });
    expect((await ask(silent)).body.error).toMatchObject({
      code: "no_transcript",
      message: expect.stringContaining("under Captions"),
    });
    const cue = { type: "caption", id: "clip_cue", startMs: 0, durationMs: 4000 } as const;
    const clips = [{ ...cue, words: [{ text: "Hello", startMs: 0, endMs: 900 }] }];
    const captions = { type: "captions.set", trackId: "trk_captions", clips } as const;
    const written = await talk({ heard: false, more: [captions] });
    expect((await ask(written)).body).toMatchObject({ unheard: 1 });
  });

  it("asks once for two presses, and never about another person's video", async () => {
    const id = await talk();
    let finish = () => {};
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const call = vi.fn(async () => {
      await wait;
      return streamed(JSON.stringify(answer));
    });
    vi.stubGlobal("fetch", call);
    const press = () => ana("POST", "/api/smart/publish", { projectId: id, model: MODEL });
    const [one, two] = await Promise.all([press(), press()]);
    expect(two.body.id).toBe(one.body.id);
    finish();
    await until(async () => (await ana("GET", `/api/jobs/${one.body.id}`)).body.finishedAt);
    expect(call).toHaveBeenCalledTimes(1);
    const ben = await server.signUp("ben");
    for (const path of ["/api/smart/publish", "/api/smart/publish/estimate"]) {
      expect((await ben("POST", path, { projectId: id, model: MODEL })).status).toBe(404);
    }
  });
});
