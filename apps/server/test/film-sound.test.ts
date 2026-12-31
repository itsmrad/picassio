import { join } from "node:path";
import type { Clip } from "@picassio/core";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import { loudestAt } from "../src/agent/film-effects.ts";
import { EditSession } from "../src/agent/session.ts";
import { agentTools, type ToolResult } from "../src/agent/tools/index.ts";
import { registerFilmJobs } from "../src/films/job.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer } from "./helpers.ts";

vi.setConfig({ testTimeout: 120_000 });

/** The sounds of a film, with a Docker that we stand in for, and real FFmpeg. */
let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
beforeAll(async () => {
  server = await testServer({ FILMS_DOCKER: join(import.meta.dirname, "fake-docker.mjs") });
  ownerId = (await server.signUp("ana")).userId;
  registerMediaJobs(server.services);
  registerFilmJobs(server.services);
  await server.services.jobs.start(3);
}, 60_000);
afterAll(() => server.close());

type AudioClip = Extract<Clip, { type: "audio" }>;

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
  const clips = (role: string) =>
    session.doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips);
  const effect = (name: string) => clips("sfx").find((c) => c.name === name) as AudioClip;
  const names = () =>
    clips("sfx")
      .map(({ name }) => name)
      .sort();
  /** When a word of the captions begins. */
  const wordAt = (word: string) => {
    for (const clip of clips("captions")) {
      if (clip.type !== "caption") continue;
      const found = clip.words.find(({ text }) => text.replace(/\W/g, "") === word);
      if (found) return clip.startMs + found.startMs;
    }
    throw new Error(`Nobody says ${word}.`);
  };
  return { session, run, clips, effect, names, wordAt };
}

const SHOTS = [
  { id: "one", line: "A turtle falls into the sea.", page: "<div class='red'></div>" },
  { id: "two", line: "It dives, and then dives again.", page: "<div class='green'></div>" },
  { id: "three", line: "Then it is home.", page: "<div class='blue'></div>" },
];

async function filmed() {
  const projectId = (await server.services.projects.create(ownerId, "Sea")).id;
  const first = await message(projectId);
  await first.run("film_write", { shots: SHOTS });
  await first.run("film_look");
  const answer = await first.run("film_render");
  return { projectId, answer, ...first };
}

/** The stand-in beeps in the middle of each sound. */
const beepOf = (clip: AudioClip, seconds: number) => clip.startMs - clip.inMs + seconds * 500;
const near = (ms: number, wanted: number) => expect(Math.abs(ms - wanted)).toBeLessThan(45);

test("a made sound is loudest on the word of its deed, and what is wrong is said while the rest is there", async () => {
  const { run, answer, effect, names, wordAt, clips, session } = await filmed();
  expect(answer.text).toContain("This film has no voice yet");
  const { text } = await run("film_sound", {
    effects: [
      { name: "splash", shot: "one", word: "into", after: 0.2, code: "beep", seconds: 1 },
      { name: "dive", shot: "two", word: "dives", nth: 2, code: "beep", seconds: 0.6 },
      { name: "early", shot: "one", code: "beep", seconds: 2 },
      { name: "broken", shot: "one", word: "sea", code: "wrong()", seconds: 1 },
      { name: "nowhere", shot: "three", word: "house", code: "beep", seconds: 1 },
    ],
  });
  near(beepOf(effect("splash"), 1), wordAt("into") + 200);
  near(beepOf(effect("dive"), 0.6), secondDive(clips));
  // Its beep would come before the film, so what lies before it is cut off.
  expect(effect("early").startMs).toBe(0);
  near(beepOf(effect("early"), 2), 0);
  expect(names()).toEqual(["dive", "early", "splash"]);
  expect(text).toContain("broken: wrong is not defined");
  expect(text).toContain(
    'nowhere: Shot three does not say "house". Its words are: Then it is home.',
  );
  expect(session.library.filter(({ name }) => name === "splash")).toHaveLength(1);
});

/** "dives" is said twice in the second shot. */
function secondDive(clips: (role: string) => Clip[]) {
  const all = clips("captions").flatMap((clip) =>
    clip.type === "caption"
      ? clip.words.map(({ text, startMs }) => ({ text, at: clip.startMs + startMs }))
      : [],
  );
  return all.filter(({ text }) => text === "dives" || text === "dives,")[1]!.at;
}

test("a shot that is filmed again takes its sounds along, also those after it, and undo brings all back", async () => {
  const { projectId, run, session } = await filmed();
  const seconds = 0.6;
  await run("film_sound", {
    effects: [
      { name: "fall", shot: "one", word: "falls", code: "beep", seconds },
      { name: "again", shot: "two", word: "again", code: "beep", seconds },
      { name: "home", shot: "three", word: "home", code: "beep", seconds },
    ],
  });
  // What a person changed stays.
  const mine = session.doc.tracks.flatMap((t) => t.clips).find(({ name }) => name === "again")!;
  await session.edit("Quieter", [{ type: "clip.update", clipId: mine.id, patch: { gainDb: -31 } }]);

  const next = await message(projectId);
  const before = ["fall", "again", "home"].map((name) => next.effect(name));
  await next.run("film_write", {
    shots: [{ id: "two", line: "It dives very deep, comes up for air, and then dives again." }],
  });
  await next.run("film_look");
  await next.run("film_render");
  expect(next.effect("fall")).toEqual(before[0]);
  near(beepOf(next.effect("again"), seconds), next.wordAt("again"));
  near(beepOf(next.effect("home"), seconds), next.wordAt("home"));
  expect(next.effect("home").startMs).toBeGreaterThan(before[2]!.startMs + 1000);
  expect(next.effect("again")).toMatchObject({ id: before[1]!.id, gainDb: -31 });
  await next.session.undo();
  expect(["fall", "again", "home"].map((name) => next.effect(name))).toEqual(before);

  const last = await message(projectId);
  await last.run("film_write", { shots: [{ id: "two", line: "It dives and it is gone." }] });
  await last.run("film_look");
  const { text } = await last.run("film_render");
  expect(text).toContain('again: Shot two does not say "again"');
  expect(last.names()).toEqual(["fall", "home"]);
});

test("shots that change places take their sounds along, and those of a removed shot go with it", async () => {
  const { projectId, run } = await filmed();
  const seconds = 0.6;
  await run("film_sound", {
    effects: [
      { name: "fall", shot: "one", word: "falls", code: "beep", seconds },
      { name: "again", shot: "two", word: "again", code: "beep", seconds },
      { name: "home", shot: "three", word: "home", code: "beep", seconds },
    ],
  });
  const next = await message(projectId);
  await next.run("film_write", { order: ["two", "three", "one"], remove: ["three"] });
  await next.run("film_look");
  await next.run("film_render");
  expect(next.names()).toEqual(["again", "fall"]);
  near(beepOf(next.effect("again"), seconds), next.wordAt("again"));
  near(beepOf(next.effect("fall"), seconds), next.wordAt("falls"));
  expect(next.effect("fall").startMs).toBeGreaterThan(next.effect("again").startMs);
});

test("a sound is moved, made anew, and removed by its name, and one that a person deleted stays away", async () => {
  const { projectId, run, effect, names, wordAt, session } = await filmed();
  const seconds = 0.6;
  await expect(run("film_sound", { effects: [{ name: "x", shot: "one" }] })).resolves.toMatchObject(
    {
      text: expect.stringContaining("Give code, find, or file"),
    },
  );
  const sounds = ["a", "b"].map((name) => ({
    name,
    shot: "one",
    word: "sea",
    code: "beep",
    seconds,
  }));
  await run("film_sound", { effects: sounds });
  const { assetId } = effect("a");
  await run("film_sound", { effects: [{ name: "a", shot: "three", word: "home" }] });
  expect(effect("a").assetId).toBe(assetId);
  near(beepOf(effect("a"), seconds), wordAt("home"));
  await run("film_sound", { effects: [{ name: "a", code: "beep twice", seconds: 1 }] });
  expect(names()).toEqual(["a", "b"]);
  expect(effect("a").assetId).not.toBe(assetId);
  near(beepOf(effect("a"), 1), wordAt("home"));

  await session.edit("Delete", [
    { type: "clip.remove", clipIds: [effect("b").id], ripple: "none" },
  ]);
  const next = await message(projectId);
  await next.run("film_write", { shots: [{ id: "one", line: "A turtle jumps into the sea." }] });
  await next.run("film_look");
  await next.run("film_render");
  expect(next.names()).toEqual(["a"]);
  await next.run("film_sound", { effects: [{ name: "a", remove: true }] });
  expect(next.names()).toEqual([]);
});

test("the loudest moment of a sound is where it hits, not where its echo ends", () => {
  const rate = 8000;
  const samples = new Float32Array(rate * 2);
  for (let i = rate / 2; i < samples.length; i++) {
    samples[i] = Math.sin(i / 2) * Math.exp(-(i - rate / 2) / 1500);
  }
  expect(Math.abs(loudestAt(samples) - 500)).toBeLessThan(20);
  expect(loudestAt(new Float32Array(0))).toBeGreaterThanOrEqual(0);
});
