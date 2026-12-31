import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Clip, clipEnd, Op, type OpInput } from "@picassio/core";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import { EditSession } from "../src/agent/session.ts";
import { agentTools, type ToolResult } from "../src/agent/tools/index.ts";
import { registerFilmJobs } from "../src/films/job.ts";
import { stopFilming, TAKE_JOB } from "../src/films/store.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { fakeClaude } from "./fake-claude.ts";
import { testServer, until } from "./helpers.ts";

vi.setConfig({ testTimeout: 120_000 });

/** What happens to a film that is on the timeline already, by several people and answers. */
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let ownerId: string;
const folder = mkdtempSync(join(tmpdir(), "picassio-test-timeline-"));
const log = join(folder, "log");
/** While this file is there, nothing in a container gets done. */
const hold = join(folder, "hold");
beforeAll(async () => {
  server = await testServer({ FILMS_DOCKER: join(import.meta.dirname, "fake-docker.mjs") });
  ana = await server.signUp("ana");
  ownerId = ana.userId;
  registerMediaJobs(server.services);
  registerFilmJobs(server.services);
  await server.services.jobs.start(3);
}, 120_000);
beforeEach(() => {
  vi.stubEnv("FAKE_DOCKER_LOG", log);
  vi.stubEnv("FAKE_DOCKER_HOLD", hold);
  rmSync(log, { force: true });
  rmSync(hold, { force: true });
});
afterAll(async () => {
  rmSync(hold, { force: true });
  vi.unstubAllEnvs();
  await server.close();
  rmSync(folder, { recursive: true });
});

const timesFilmed = () =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line.includes('"film"')).length
    : 0;
const newProject = async () => (await server.services.projects.create(ownerId, "Sea")).id;

async function message(projectId: string, signal = new AbortController().signal) {
  const groupId = crypto.randomUUID();
  const session = await EditSession.open(server.services, { ownerId, projectId, groupId });
  const run = (name: string, input: object = {}): Promise<ToolResult> => {
    const use = () => {
      const tool = agentTools(server.services).find((t) => t.name === name)!;
      return tool.run(session, tool.input.parse(input), signal);
    };
    return actAs(undefined, use, true);
  };
  const on = (role: string): Clip[] =>
    session.doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips);
  /** The names of the shots, as they follow each other. */
  const order = () => on("main").map(({ name }) => name);
  /** What is read while this shot is seen. */
  const captionsOver = ({ startMs, durationMs }: Clip) =>
    on("captions")
      .filter((c) => c.startMs >= startMs && c.startMs < startMs + durationMs)
      .flatMap((c) => (c.type === "caption" ? c.words.map(({ text }) => text) : []))
      .join(" ");
  const change = (...ops: OpInput[]) =>
    session.edit(
      "By hand",
      ops.map((op) => Op.parse(op)),
    );
  /** Writes, looks, and films. */
  const make = async (input: object) => {
    await run("film_write", input);
    await run("film_look");
    return (await run("film_render")).text;
  };
  return { session, groupId, run, on, order, captionsOver, change, make };
}

const page = (colour: string) => `<div class="${colour}"></div>`;
const SHOTS = [
  { id: "one", line: "The third one stops as soon as it swims.", page: page("red") },
  { id: "two", line: "Two of them feed the gills.", page: page("green") },
  { id: "three", line: "An octopus has three hearts.", page: page("blue") },
];
async function filmed(shots: object[] = SHOTS) {
  const projectId = await newProject();
  const first = await message(projectId);
  expect(await first.make({ shots })).toContain("All shots are there");
  return { projectId, ...first };
}

/** A sound of the person, with a tone of this length. */
async function sound(projectId: string, seconds: number, name: string) {
  const { assets, ffmpeg, config } = server.services;
  const path = join(config.DATA_DIR, `${crypto.randomUUID()}.wav`);
  await ffmpeg.run(["-f", "lavfi", "-i", `sine=d=${seconds}`, path]);
  const { id } = await assets.create({
    ...{ name, mime: "audio/wav", kind: "audio", ownerId, projectId },
    ...{ status: "uploading", source: "upload" },
  });
  await assets.ingest(await assets.get(id, ownerId), path);
  await until(async () => (await assets.get(id, ownerId)).status === "ready", 60_000);
  return id;
}
async function spoken() {
  const projectId = await newProject();
  const voices = [
    await sound(projectId, 2.5, "Line a"),
    await sound(projectId, 2, "Line b"),
    await sound(projectId, 3, "Line c"),
  ];
  const first = await message(projectId);
  const shots = SHOTS.slice(0, 2).map((shot, i) => ({ ...shot, voice: `${voices[i]}` }));
  expect(await first.make({ shots })).toContain("All shots are there");
  return { projectId, voices, ...first };
}
/** Where each part of the voice plays, and from where in its file. */
const parts = (clips: Clip[]) =>
  clips.map((c) => [c.name, c.startMs, c.durationMs, "inMs" in c ? c.inMs : 0]);

test("P2-1: a new picture leaves the voice as a person cut it", async () => {
  const { projectId, voices } = await spoken();
  const user = await message(projectId);
  // Half a second out of the middle of the first shot, and its first tenths.
  await user.change(
    { type: "range.delete", startMs: 1000, endMs: 1500 },
    { type: "range.delete", startMs: 0, endMs: 300 },
  );
  const before = [parts(user.on("main")), parts(user.on("voice"))];
  expect(user.on("voice")).toHaveLength(3);

  const dark = await message(projectId);
  const text = await dark.make({ shots: [{ id: "one", page: page("black") }] });
  expect(text).toContain("All shots are there");
  expect([parts(dark.on("main")), parts(dark.on("voice"))]).toEqual(before);

  // Another voice takes the place of all parts of the old one, and lies under what is seen.
  const other = await message(projectId);
  await other.make({ shots: [{ id: "one", voice: voices[2] }] });
  const [first, second, third] = other.on("voice");
  expect([first, second].map((c) => c!.type === "audio" && c!.assetId)).toEqual([
    voices[2],
    voices[2],
  ]);
  expect(third).toMatchObject({ assetId: voices[1] });
  const [picture, more] = other.on("main") as Extract<Clip, { type: "video" }>[];
  expect(first).toMatchObject({ startMs: picture!.startMs, inMs: picture!.inMs - 100 });
  expect(second).toMatchObject({ startMs: more!.startMs, inMs: more!.inMs - 100 });
  expect(clipEnd(second!)).toBeLessThanOrEqual(clipEnd(more!));
});

test("P2-2: film_render moves, removes, and resizes, and films nothing that stays the same", async () => {
  const { projectId } = await filmed();
  const other = await message(projectId);
  const lines = Object.fromEntries(other.on("main").map((c) => [c.name, other.captionsOver(c)]));
  rmSync(log);
  await other.make({ order: ["two", "one", "three"] });
  expect(other.order()).toEqual(["two", "one", "three"]);
  expect(timesFilmed()).toBe(0);
  for (const clip of other.on("main")) expect(other.captionsOver(clip)).toBe(lines[clip.name]);

  // The shot that ends the film stays a moment longer, so two are filmed again.
  await other.make({ order: ["three", "one", "two"] });
  expect(other.order()).toEqual(["three", "one", "two"]);
  expect(timesFilmed()).toBe(2);

  const less = await message(projectId);
  expect((await less.run("film_write", { remove: ["one"] })).text).not.toContain(" one:");
  expect((await less.run("film_render")).text).toContain("without one");
  expect(less.order()).toEqual(["three", "two"]);
  expect(less.on("captions").flatMap((c) => less.captionsOver(c))).not.toContain("swims");
  expect(clipEnd(less.on("captions").at(-1)!)).toBeLessThanOrEqual(
    clipEnd(less.on("main").at(-1)!),
  );

  // Undo brings it back into the film too.
  await less.session.undo();
  const back = await message(projectId);
  expect(back.order()).toEqual(["three", "one", "two"]);
  expect((await back.run("film_look", { shots: ["one"], pages: true })).text).toContain(
    page("red"),
  );
  expect((await back.run("film_render")).text).toContain("All shots are on the timeline");
  expect(back.order()).toEqual(["three", "one", "two"]);

  const wide = await message(projectId);
  expect(await wide.make({ shape: "16:9" })).toContain("All shots are there");
  expect(wide.session.doc.canvas).toMatchObject({ width: 1920, height: 1080 });
});

test("P2-4: two answers that film the same film put each shot on the timeline once", async () => {
  const projectId = await newProject();
  const one = await message(projectId);
  await one.run("film_write", { shots: SHOTS });
  await one.run("film_look");
  const two = await message(projectId);
  rmSync(log);
  const [a, b] = await Promise.all([one.run("film_render"), two.run("film_render")]);
  for (const { text } of [a, b]) expect(text).toMatch(/All shots are (there|on the timeline)/);
  expect((await message(projectId)).order()).toEqual(["one", "two", "three"]);
  expect(timesFilmed()).toBe(3);
});

test("P2-5: a new line for a shot that is there twice leaves the captions between alone", async () => {
  const { projectId } = await filmed();
  const user = await message(projectId);
  const [one] = user.on("main");
  const startMs = clipEnd(user.on("main").at(-1)!);
  await user.change({ type: "clip.duplicate", clipId: one!.id, newClipId: "clip_again1", startMs });
  const next = await message(projectId);
  await next.make({ shots: [{ id: "one", line: "It stops when it swims." }] });
  expect(next.on("main").map(next.captionsOver)).toEqual([
    "It stops when it swims.",
    SHOTS[1]!.line,
    SHOTS[2]!.line,
    "It stops when it swims.",
  ]);
});

test("P2-6: what a person undid is told and stays away, until they want it back", async () => {
  const { projectId, session } = await filmed();
  await session.undo();
  const m = await message(projectId);
  expect(m.order()).toEqual([]);
  const { text } = await m.run("film_render");
  expect(text).toContain("the user undid or removed them: one, two, three");
  expect(text).not.toContain("All shots are");
  const second = await m.make({ shots: [{ id: "two", page: page("black") }] });
  expect(m.order()).toEqual(["two"]);
  expect(second).toContain("the user undid or removed them: one, three");
  expect(second).not.toContain("All shots are");
  rmSync(log);
  const all = await m.run("film_render", { shots: ["one", "three"] });
  expect(all.text).toContain("All shots are there");
  expect(m.order()).toEqual(["one", "two", "three"]);
  expect(timesFilmed()).toBe(0);
});

test("P2-6: after an added last shot was undone, a change of one shot changes nothing else", async () => {
  const { projectId, on } = await filmed();
  const before = on("main");
  const add = await message(projectId);
  await add.make({ shots: [{ id: "four", line: "And its blood is blue.", page: page("navy") }] });
  expect(add.order()).toEqual(["one", "two", "three", "four"]);
  await add.session.undo();
  const m = await message(projectId);
  expect(m.on("main")).toEqual(before);
  rmSync(log);
  await m.make({ shots: [{ id: "one", page: page("black") }] });
  expect(timesFilmed()).toBe(1);
  expect(m.on("main").slice(1)).toEqual(before.slice(1));
});

test("P2-7: a stopped answer ends the filming that it began, and nobody films what a person stopped", async () => {
  const projectId = await newProject();
  const stop = new AbortController();
  const m = await message(projectId, stop.signal);
  await m.run("film_write", { shots: SHOTS });
  await m.run("film_look");
  rmSync(log);
  writeFileSync(hold, "");
  const rendering = m.run("film_render").catch((error) => error);
  await until(async () => timesFilmed() > 0, 60_000);
  stop.abort("cancelled");
  await rendering;
  await stopFilming(server.services, { ownerId, projectId }, `${m.groupId}-media`);
  const jobs = () => server.services.jobs.list(ownerId, projectId, TAKE_JOB);
  await until(async () => (await jobs()).every(({ status }) => status === "cancelled"), 60_000);
  rmSync(hold);

  const next = await message(projectId);
  const { text } = await next.run("film_render");
  expect(text).toContain("The user stopped these. Leave them");
  expect(text).not.toContain("Make their pages simpler");
  expect(await jobs()).toHaveLength(3);
  expect((await next.run("film_render", { shots: ["one", "two", "three"] })).text).toContain(
    "All shots are there",
  );
});

test("P2-7: Stop in the chat ends the filming, and people do not read what is meant for the model", async () => {
  server.services.config.ANTHROPIC_API_KEY = "test";
  server.services.config.PLATFORM_LIMIT_USD = 1000;
  const claude = fakeClaude();
  const projectId = await newProject();
  const chat = (await ana("POST", "/api/chats", { projectId })).body;
  const shots = SHOTS.slice(0, 2);
  claude.will(
    [{ tool: "film_look", input: {} }],
    [{ tool: "film_write", input: { shots } }],
    [{ tool: "film_render", input: {} }],
    [{ tool: "film_look", input: {} }],
    // From here on nothing in a container gets done.
    { blocks: [{ tool: "film_render", input: {} }], before: async () => writeFileSync(hold, "") },
  );
  await ana("POST", `/api/chats/${chat.id}/messages`, { text: "A film" });
  const answer = async () => (await ana("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
  const jobs = () => server.services.jobs.list(ownerId, projectId, TAKE_JOB);
  await until(async () => (await jobs()).length === 2, 60_000);
  const { id, parts } = await answer();
  expect(parts[0]).toMatchObject({ name: "film_look", status: "failed" });
  expect(parts[0].why).toBeUndefined();
  expect(parts[1].note).toMatch(
    /^30 seconds of film take about \d+ minutes. You can close this page.$/,
  );
  // Not looked at yet: the model reads what to do, and nobody is told that something failed.
  expect(parts[2]).toMatchObject({ name: "film_render", status: "done" });
  expect(parts[2].summary).toContain("You have not seen these");
  await ana("POST", `/api/chats/${chat.id}/messages/${id}/stop`);
  await until(async () => (await answer()).status === "stopped", 60_000);
  await until(async () => (await jobs()).every(({ status }) => status === "cancelled"), 60_000);
});

test("P3-1 and P3-2: a voice that is written down later, or not there yet, keeps nobody waiting", async () => {
  const { projectId, voices } = await spoken();
  const { assets } = server.services;
  const words = [{ text: "Hello", startMs: 700, endMs: 900 }];
  await assets.update(voices[0]!, { transcript: { language: "en", words } });
  rmSync(log);
  const m = await message(projectId);
  const text = await m.make({ shots: [{ id: "two", page: page("black") }] });
  expect(text).toContain("All shots are there");
  expect(timesFilmed()).toBe(1);

  const { id } = await assets.create({
    ...{ name: "Line", mime: "audio/wav", kind: "audio", ownerId, projectId },
    ...{ status: "processing", source: "generated" },
  });
  const n = await message(projectId);
  await n.run("film_write", {
    shots: [
      { id: "one", voice: id },
      { id: "two", page: page("white") },
    ],
  });
  expect((await n.run("film_look")).text).toContain("nothing wrong");
  expect((await n.run("film_look", { shots: ["two"] })).text).toContain("nothing wrong");
  await expect(n.run("film_look", { shots: ["one"] })).rejects.toThrow("still being made");
});

test("P3-9: a page with a zero letter is refused in plain words", async () => {
  const m = await message(await newProject());
  const bad = { shots: [{ ...SHOTS[0]!, page: `${page("red")}\0` }, SHOTS[1]!] };
  expect((await m.run("film_write", bad)).text).toContain("text cannot hold the zero character");
});
