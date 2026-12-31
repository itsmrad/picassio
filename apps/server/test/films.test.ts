import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Clip, clipEnd } from "@picassio/core";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import { EditSession } from "../src/agent/session.ts";
import { neverMore } from "../src/agent/tools/films.ts";
import { agentTools, type ToolResult } from "../src/agent/tools/index.ts";
import { registerFilmJobs } from "../src/films/job.ts";
import { labelOf, removeLeft } from "../src/films/locked.ts";
import { listFilms } from "../src/films/store.ts";
import { secondsLeft, timeToFilm } from "../src/films/time.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";

vi.setConfig({ testTimeout: 60_000 });

/** Films from the first word to the timeline, with a Docker that we stand in for. */
const DOCKER = join(import.meta.dirname, "fake-docker.mjs");
let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
const folder = mkdtempSync(join(tmpdir(), "picassio-test-docker-"));
const log = join(folder, "log");
/** While this file is there, nothing in a container gets done. */
const hold = join(folder, "hold");

beforeAll(async () => {
  server = await testServer({ FILMS_DOCKER: DOCKER });
  ownerId = (await server.signUp("ana")).userId;
  registerMediaJobs(server.services);
  registerFilmJobs(server.services);
  await server.services.jobs.start(3);
}, 60_000);
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("FAKE_DOCKER_LOG", log);
  vi.stubEnv("FAKE_DOCKER_HOLD", hold);
  rmSync(log, { force: true });
  rmSync(hold, { force: true });
  server.services.config.FILMS_DOCKER = DOCKER;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await server.close();
  rmSync(folder, { recursive: true });
});

/** How many shots were filmed since the test began. */
const timesFilmed = () => used('"film"');
const used = (what: string) =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line.includes(what)).length
    : 0;

const newProject = async () => (await server.services.projects.create(ownerId, "Sea")).id;

/** One message of a chat: its edits are undone together. */
async function message(projectId: string) {
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID() },
  });
  const run = (name: string, input: object = {}): Promise<ToolResult> => {
    const use = () => {
      const tool = agentTools(server.services).find((t) => t.name === name)!;
      return tool.run(session, tool.input.parse(input), new AbortController().signal);
    };
    return actAs(undefined, use, true);
  };
  const clips = <T extends Clip["type"]>(role: string, type: T) =>
    session.doc.tracks
      .filter((track) => track.role === role)
      .flatMap((track) => track.clips)
      .filter((clip): clip is Extract<Clip, { type: T }> => clip.type === type);
  const shots = () => clips("main", "video");
  return { session, run, clips, shots };
}

const page = (colour: string) => `<div class="${colour}"></div>`;
const SHOTS = [
  // One of its words begins at 1.007 s, which is not a whole number of milliseconds for a computer.
  { id: "one", line: "The third one stops as soon as it swims.", page: page("red") },
  { id: "two", line: "Two of them feed the gills.", page: page("green") },
  { id: "three", line: "An octopus has three hearts.", page: page("blue") },
];

async function filmed() {
  const projectId = await newProject();
  const first = await message(projectId);
  await first.run("film_write", { shots: SHOTS });
  await first.run("film_look");
  const { text } = await first.run("film_render");
  expect(text).toContain("All shots are there");
  return { projectId, ...first };
}

/** A file of the person, made by FFmpeg from `source`. */
async function upload(
  projectId: string,
  file: { name: string; mime: string; kind: "audio" | "image" },
  to: string,
  source: string,
) {
  const { assets, ffmpeg, config } = server.services;
  const path = join(config.DATA_DIR, to);
  const one = file.kind === "image" ? ["-frames:v", "1"] : [];
  await ffmpeg.run(["-f", "lavfi", "-i", source, ...one, path]);
  const { id } = await assets.create({
    ...{ ...file, ownerId, projectId, status: "uploading", source: "upload" },
  });
  await assets.ingest(await assets.get(id, ownerId), path);
  await until(async () => (await assets.get(id, ownerId)).status === "ready", 30_000);
  return id;
}

test("whoever designs a film sees the pictures of the person first, and only those of this project", async () => {
  const projectId = await newProject();
  const file = { name: "My candle", mime: "image/png", kind: "image" } as const;
  await upload(projectId, file, "candle.png", "color=red:s=320x240");
  const { images } = await (await message(projectId)).run("film_guide");
  expect(images).toMatchObject([
    { mime: "image/jpeg", caption: expect.stringMatching(/file \w+ "My candle":/) },
  ]);
  expect(images![0]!.data.subarray(0, 2).toString("hex")).toBe("ffd8");
  expect((await (await message(await newProject())).run("film_guide")).images).toEqual([]);
});

test("a film gets from its lines to the timeline, with its shots in order and its words as captions", async () => {
  const projectId = await newProject();
  const { run, shots, clips, session } = await message(projectId);
  const guide = (await run("film_guide")).text;
  expect(guide).toContain("# How to make a film");
  // The words come first, and `script` knows how they are written.
  expect(guide).toContain("Call `script` with the kind that fits");
  expect(guide).toContain("that guide wins");
  // Each new film gets a direction by chance, so that two people get two films.
  expect(guide).toMatch(/- Made of: \w.*\n- Colours and light: \w.*\n- Way of telling: \w/);

  const lines = SHOTS.map(({ id, line }) => ({ id, line }));
  const { text } = await run("film_write", { shots: lines });
  expect(text).toMatch(/1\. one: .*Words begin at: The 0\.1, third 0\.\d/);
  await expect(run("film_look")).rejects.toThrow("Write the pages of these first: one, two, three");
  await run("film_write", { shots: SHOTS.map(({ id, page }) => ({ id, page })) });
  await expect(run("film_render")).rejects.toThrow("You have not seen these as they are now");
  const seen = await run("film_look", { pages: true });
  expect(seen.text).toMatch(new RegExp(`<(page_\\w+) of="shot two">\n${page("green")}\n</\\1>`));
  expect(seen.text).toMatch(/Filming will take about \d+ (s|min) here/);
  // Each shot, and all of them beside each other.
  expect(seen.images).toHaveLength(4);
  await run("film_render");

  expect(shots().map(({ name }) => name)).toEqual(["one", "two", "three"]);
  expect(shots().map(({ startMs }) => startMs)).toEqual([0, ...shots().slice(0, 2).map(clipEnd)]);
  expect(session.doc.canvas).toMatchObject({ width: 1080, height: 1920, fps: 30 });
  const words = clips("captions", "caption").flatMap(({ words }) => words.map(({ text }) => text));
  expect(words.join(" ")).toBe(SHOTS.map(({ line }) => line).join(" "));
  expect(timesFilmed()).toBe(3);
  expect((await run("film_render")).text).toContain("on the timeline as they are now");
});

test("a changed shot is filmed alone, and keeps its place, cuts, and effects; undo brings the old one back", async () => {
  const { projectId } = await filmed();
  const user = await message(projectId);
  const [, two] = user.shots();
  const cut = {
    ...({ type: "clip.trim", clipId: two!.id, edge: "start", ripple: "all" } as const),
    toMs: two!.startMs + 400,
  };
  const look = {
    type: "clip.update",
    clipId: two!.id,
    patch: { color: { contrast: 0.3 } },
  } as const;
  await user.session.edit("Cut and look", [cut, look]);
  const before = user.shots();

  rmSync(log);
  const darker = await message(projectId);
  await darker.run("film_write", {
    shots: [{ id: "two", change: [{ find: "green", replace: "black" }] }],
  });
  await darker.run("film_look");
  await darker.run("film_render");
  expect(timesFilmed()).toBe(1);
  const after = darker.shots();
  expect(after[1]!.assetId).not.toBe(before[1]!.assetId);
  expect(after).toEqual(before.map((clip, i) => ({ ...clip, assetId: after[i]!.assetId })));
  expect([after[0]!.assetId, after[2]!.assetId]).toEqual([before[0]!.assetId, before[2]!.assetId]);

  const back = await message(projectId);
  await back.session.undo();
  expect(back.shots()).toEqual(before);
  // The page is the old one again too, and it needs no new filming.
  const { text } = await back.run("film_look", { shots: ["two"], pages: true });
  expect(text).toContain(page("green"));
  rmSync(log);
  await back.run("film_render");
  expect(timesFilmed()).toBe(0);
});

test("what another chat writes while shots are looked at or filmed is not lost", async () => {
  const { projectId } = await filmed();
  const pageOf = async (id: string) => {
    const [film] = await listFilms(server.services, { ownerId, projectId });
    return film!.shots.find((shot) => shot.id === id)!.page;
  };
  const one = await message(projectId);
  await one.run("film_write", { shots: [{ id: "one", page: page("black") }] });
  for (const [tool, colour] of [
    ["film_look", "yellow"],
    ["film_render", "pink"],
  ] as const) {
    rmSync(log, { force: true });
    writeFileSync(hold, "");
    const working = one.run(tool, { shots: ["one"] });
    await until(async () => used("begins") > 0);
    const other = await message(projectId);
    await other.run("film_write", { shots: [{ id: "two", page: page(colour) }] });
    rmSync(hold);
    await working;
    expect(await pageOf("two")).toBe(page(colour));
  }
  expect(await pageOf("one")).toBe(page("black"));
});

test("a longer line makes room for itself, and a new shot goes between its neighbours", async () => {
  const { projectId, shots } = await filmed();
  const before = shots();
  const next = await message(projectId);
  await next.run("film_write", {
    shots: [
      { id: "two", line: "Two of them do nothing all day but feed the two gills, beat by beat." },
      { id: "extra", line: "And its blood is blue.", page: page("navy") },
    ],
    order: ["one", "extra", "two", "three"],
  });
  await next.run("film_look");
  await next.run("film_render");
  const after = next.shots();
  expect(after.map(({ name }) => name)).toEqual(["one", "extra", "two", "three"]);
  expect(after[2]!.durationMs).toBeGreaterThan(before[1]!.durationMs + 500);
  for (const [i, clip] of after.slice(1).entries()) expect(clip.startMs).toBe(clipEnd(after[i]!));
  const captions = next.clips("captions", "caption");
  expect(captions.flatMap(({ words }) => words.map(({ text }) => text)).join(" ")).toBe(
    "The third one stops as soon as it swims. And its blood is blue. Two of them do nothing all day but feed the two gills, beat by beat. An octopus has three hearts.",
  );
});

test("a line that is spoken decides the length of its shot, and its voice lies under it", async () => {
  const projectId = await newProject();
  const file = { name: "Line", mime: "audio/wav", kind: "audio" } as const;
  const id = await upload(projectId, file, "line.wav", "sine=d=2.5");

  const { run, shots, clips, session } = await message(projectId);
  await run("film_write", {
    shots: [{ ...SHOTS[0]!, voice: session.assets.of(id) }, SHOTS[1]!],
  });
  await run("film_look");
  await run("film_render");
  const [voice] = clips("voice", "audio");
  expect(voice).toMatchObject({ assetId: id, startMs: 100, durationMs: 2500 });
  expect(shots()[0]!.durationMs).toBeGreaterThanOrEqual(2600);
  expect(shots()[1]!.startMs).toBe(clipEnd(shots()[0]!));
  // It is heard, so only the other line is read.
  expect(clips("captions", "caption").every(({ startMs }) => startMs >= shots()[1]!.startMs)).toBe(
    true,
  );
});

test("a mistake in one shot does not stop the others, and the answer says what to do", async () => {
  const { run, shots } = await message(await newProject());
  const { text } = await run("film_write", {
    shots: [
      SHOTS[0],
      { ...SHOTS[1], page: "<html></html>" },
      { ...SHOTS[2], page: `${page("blue")}<!-- too much --><!-- wrong: x is not defined -->` },
    ],
  });
  expect(text).toContain("Shot two: write only what is inside the picture");
  expect((await run("film_look")).text).toContain("Shot three: error: x is not defined");
  const answer = await run("film_render");
  expect(answer.text).toContain("three: It needed too much memory. Draw less in each picture.");
  expect(shots().map(({ name }) => name)).toEqual(["one"]);
  const twice = { shots: [{ id: "one", change: [{ find: "d", replace: "a" }] }] };
  expect((await run("film_write", twice)).text).toContain("Nothing in it was changed");
});

test("a shot that asks for a file that is not there is not filmed with a hole", async () => {
  const { run } = await message(await newProject());
  const address = "https://example.com/sea.jpg";
  const shot = { ...SHOTS[0], page: `${page("red")}<img src="${address}">` };
  await run("film_write", { shots: [shot] });
  expect((await run("film_look")).text).toContain(
    `Shot one: The film would have a hole: ${address}`,
  );
  await expect(run("film_render")).rejects.toThrow("You have not seen these as they are now: one");
});

test("a shot that takes minutes to draw is sent back, and the wait is told from what was measured", async () => {
  const { run } = await message(await newProject());
  await run("film_write", { shots: [{ ...SHOTS[0], page: `${page("red")}<!-- heavy: 3000 -->` }] });
  const { text } = await run("film_look");
  expect(text).toContain(
    "Shot one: It takes 12.0 s to draw one picture, so filming this shot takes",
  );
  expect(text).not.toContain("film.js: drawn in");
  expect(text).toMatch(/Filming will take about \d+ min here/);
  // The same time, but others had the processor: that is no reason to make the picture poorer.
  const busy = `${page("red")}<!-- heavy: 3000 share: 0.05 -->`;
  await run("film_write", { shots: [{ ...SHOTS[0], page: busy }] });
  expect((await run("film_look")).text).not.toContain("Make it lighter");
});

test("a person who looks many times at once gets one container after the other", async () => {
  const projectId = await newProject();
  await (await message(projectId)).run("film_write", { shots: SHOTS });
  rmSync(log);
  const looks = Array.from({ length: 4 }, async () =>
    (await message(projectId)).run("film_look", { shots: ["one"] }),
  );
  // On a slow computer the last ones hear that they have to call again.
  const refused = (await Promise.allSettled(looks)).filter(({ status }) => status === "rejected");
  expect(refused.length).toBeLessThan(4);
  for (const { reason } of refused as PromiseRejectedResult[])
    expect(reason.message).toMatch("busy with other films");
  let [open, most] = [0, 0];
  for (const line of readFileSync(log, "utf8").split("\n")) {
    if (line === "begins") most = Math.max(most, ++open);
    if (line === "ends") open--;
  }
  expect(most).toBe(1);
});

test("an answer that no look gives is told in plain words, and nothing of it is kept", async () => {
  const projectId = await newProject();
  const { run } = await message(projectId);
  const shots = ["null", "Hello", "big"].map((forged) => ({
    ...{ id: forged.toLowerCase(), seconds: 1, page: `forged: ${forged} ` },
  }));
  await run("film_write", { shots });
  const { text } = await run("film_look");
  expect(text.match(/could not be looked at/g)).toHaveLength(3);
  const [film] = await listFilms(server.services, { ownerId, projectId });
  expect(film!.shots.some(({ seen, picture }) => seen || picture)).toBe(false);
});

test("the server removes the containers that an earlier run left, and only those", async () => {
  const { config } = server.services;
  // One of this run, whose name begins as all of this run do.
  const { run } = await message(await newProject());
  await run("film_guide", { page: "motion" });
  const [, mine] = /"(picassio-film-\w+-\w+)"/.exec(readFileSync(log, "utf8"))!;
  rmSync(log);
  vi.stubEnv("FAKE_DOCKER_LEFT", `picassio-film-0-1\n${mine}\npicassio-film-0-2\n`);
  await removeLeft(server.services);
  const [asked, removed] = readFileSync(log, "utf8").trim().split("\n");
  expect(asked).toContain(`"--filter","label=${labelOf(config)}"`);
  expect(removed).toBe('["rm","--force","picassio-film-0-1","picassio-film-0-2"]');
});

test("without Docker, nobody writes a word before they are told what to do", async () => {
  const { run } = await message(await newProject());
  vi.stubEnv("FAKE_DOCKER", "no image");
  await expect(run("film_guide")).rejects.toThrow(
    'Press "Set up films" in the chat, or run scripts/install-films in Picassio\'s folder. Then say go on.',
  );
  vi.stubEnv("FAKE_DOCKER", "stopped");
  await expect(run("film_guide")).rejects.toThrow("it is not running. Open it");
  // Docker answers, but it cannot start anything. That is no mistake of a page.
  vi.stubEnv("FAKE_DOCKER", "cannot start");
  await expect(run("film_guide", { page: "motion" })).rejects.toThrow("Start Docker again");
  server.services.config.FILMS_DOCKER = "no-such-program";
  await expect(run("film_guide")).rejects.toThrow("Films need Docker, which is free. Install it");
  await expect(run("film_write", { shots: SHOTS })).rejects.toThrow("Films need Docker");
});

test("films are only for people on their own computer", () => {
  const { services } = server;
  const names = (config: object) =>
    actAs(undefined, () => agentTools({ config: { ...services.config, ...config } }), true).map(
      ({ name }) => name,
    );
  expect(names({})).toContain("film_guide");
  expect(names({ NODE_ENV: "production" })).not.toContain("film_guide");
  expect(names({ APP_URL: "https://example.com" }).filter((n) => n.startsWith("film_"))).toEqual(
    [],
  );
});

test("the time that is left counts all shots, also those that nobody films yet", () => {
  // One second of film takes 21 s when a picture takes 1.2 s to draw.
  const waiting = { seconds: 4, draws: 1.2, progress: 0 };
  expect(timeToFilm([waiting])).toBeCloseTo(84);
  expect(secondsLeft([waiting])).toBeCloseTo(84);
  const begun = { ...waiting, progress: 0.5, startedAt: new Date(0) };
  // As fast as was thought.
  expect(secondsLeft([begun], 42_000)).toBeCloseTo(42);
  // Today it is twice as slow, for those that wait too.
  expect(secondsLeft([begun, waiting], 84_000)).toBeCloseTo(84 + 168);
  // Two at once take half as long, but never less than the longest shot.
  expect(secondsLeft([begun, begun, waiting], 42_000)).toBeCloseTo((42 + 42 + 84) / 2);
  expect(secondsLeft([begun, { ...begun, progress: 0.9 }], 42_000)).toBeGreaterThanOrEqual(42);
});

test("a shot that is filmed and only has to get ready adds nothing to the wait", () => {
  const filmed = { seconds: 60, progress: 1 };
  const running = { seconds: 4, draws: 1.2, progress: 0.5, startedAt: new Date(0) };
  expect(secondsLeft([filmed, running], 42_000)).toBeCloseTo(42);
});

test("the time that is left never goes up, unless there is more to film", () => {
  const answer = {} as EditSession;
  expect(neverMore(answer, 3, undefined)).toBeUndefined();
  expect(neverMore(answer, 3, 80)).toBe(80);
  expect(neverMore(answer, 3, 120)).toBe(80);
  expect(neverMore(answer, 2, undefined)).toBe(80);
  expect(neverMore(answer, 2, 60)).toBe(60);
  expect(neverMore(answer, 5, 200)).toBe(200);
});
