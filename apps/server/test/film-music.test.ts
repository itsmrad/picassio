import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Clip, clipEnd } from "@picassio/core";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import { fitOf, passageFor } from "../src/agent/film-music.ts";
import { EditSession } from "../src/agent/session.ts";
import { agentTools, type ToolResult } from "../src/agent/tools/index.ts";
import { registerFilmJobs } from "../src/films/job.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { fullnessOf, goTogether, type Piece, readPiece } from "../src/style/measure/music.ts";
import { decode } from "../src/style/measure/sound.ts";
import { testServer } from "./helpers.ts";

vi.setConfig({ testTimeout: 120_000 });

/**
 * Tunes with a beat of 120 a minute, in A minor or in keys far from it. The first 16 seconds are one
 * quiet instrument, and then everything plays.
 */
const BEAT = 0.5;
const note = (hz: number, level: number, die: number, beat = BEAT) =>
  `${level}*sin(2*PI*${hz}*t)*exp(-${die}*mod(t,${beat}))`;
const chord = (root: number, level: number) =>
  [1, 1.1892, 1.4983, 2].map((r) => note(root * r, level, 5)).join("+");
const full = [
  ...[55, 110, 440, 880, 1760, 3520].map((hz) => note(hz, 0.08, 3)),
  `0.25*(random(0)-0.5)*exp(-18*mod(t,${BEAT / 2}))`,
].join("+");
const TUNES = {
  grows: `${chord(220, 0.06)}+gte(t,16)*(${full})`,
  "same key": `${chord(220, 0.08)}+${full}`,
  "far away": `${chord(311.13, 0.08)}+${full.replaceAll("440", "622.25")}`,
  slow: [1, 1.1892, 1.4983].map((r) => note(220 * r, 0.1, 2, 0.8)).join("+"),
};
type Tune = keyof typeof TUNES;
const SECONDS = 40;

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
const files = new Map<string, Buffer>();
const pieces = new Map<string, Piece>();
let found: object[] = [];

beforeAll(async () => {
  server = await testServer({ FILMS_DOCKER: join(import.meta.dirname, "fake-docker.mjs") });
  registerMediaJobs(server.services);
  registerFilmJobs(server.services);
  await server.services.jobs.start(3);
  const { config, ffmpeg, stock } = server.services;
  for (const [name, source] of Object.entries(TUNES)) {
    const path = join(config.DATA_DIR, `${name}.mp3`);
    await ffmpeg.run(["-f", "lavfi", "-i", `aevalsrc='${source}':d=${SECONDS}:s=44100`, path]);
    files.set(name, await readFile(path));
    pieces.set(name, await readPiece(await decode(ffmpeg, path)));
  }
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const id = new URL(String(input)).pathname.match(/audio\/(.+)\/$/)?.[1];
    const one = found.find((f) => (f as { id: string }).id === id);
    return Response.json(id ? one : { page_count: 1, results: found });
  });
  stock.fetch = async (input) => {
    const name = decodeURIComponent(new URL(String(input)).pathname.slice(1).split(".")[0]!);
    return new Response(new Uint8Array(files.get(name)!), {
      headers: { "content-type": "audio/mpeg" },
    });
  };
}, 90_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});
let people = 0;
beforeEach(async () => {
  ownerId = (await server.signUp(`mia${people++}`)).userId;
});

const recording = (tune: Tune) => ({
  ...{ id: crypto.randomUUID(), title: tune, creator: "Asha", license: "cc0", thumbnail: null },
  ...{ license_version: "1.0", license_url: "https://creativecommons.org/publicdomain/zero/1.0/" },
  foreign_landing_url: "https://sounds.example.org/one",
  url: `https://files.example.org/${tune}.mp3`,
  ...{ filetype: "mp3", duration: SECONDS * 1000 },
});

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
  const music = () =>
    (clips("music") as AudioClip[]).sort((a, b) => a.startMs - b.startMs || a.inMs - b.inMs);
  const wordAt = (word: string) => {
    const words = clips("captions").flatMap((clip) =>
      clip.type === "caption"
        ? clip.words.map((w) => ({ ...w, at: clip.startMs + w.startMs }))
        : [],
    );
    return words.find(({ text }) => text.replace(/\W/g, "") === word)!.at;
  };
  const end = () => Math.max(...clips("main").map(clipEnd));
  return { session, run, music, wordAt, end };
}

const SHOTS = [
  {
    id: "one",
    line: "A little turtle waits all alone on the wide and empty beach, and nobody comes.",
    page: "<div class='red'></div>",
  },
  {
    id: "two",
    line: "Then a great wave lifts it up and it flies through the bright water at last.",
    page: "<div class='green'></div>",
  },
  {
    id: "three",
    line: "And when the evening comes it is home with all of its friends around it.",
    page: "<div class='blue'></div>",
  },
];
async function filmed() {
  const projectId = (await server.services.projects.create(ownerId, "Sea")).id;
  const first = await message(projectId);
  await first.run("film_write", { shots: SHOTS });
  await first.run("film_look");
  await first.run("film_render");
  return { projectId, ...first };
}

const quiet = { part: "problem", shot: "one", feeling: "alone", bpm: 120, fullness: 1 };
const loud = { part: "turn", shot: "two", word: "wave", feeling: "lifted", bpm: 120, fullness: 9 };

/** Where the beats of a clip are heard. Its file has one every half second. */
const offBeat = (clip: AudioClip, atMs: number) => {
  const inFile = clip.inMs + (atMs - clip.startMs) * clip.speed;
  const off = inFile % (BEAT * 1000);
  return Math.min(off, BEAT * 1000 - off);
};

test("measures: quiet and full passages, the pace, and keys that go together", () => {
  const grows = pieces.get("grows")!;
  expect(grows.bpm).toBeGreaterThan(117);
  expect(grows.bpm).toBeLessThan(123);
  expect(fullnessOf(grows, 20_000, 30_000) - fullnessOf(grows, 2000, 14_000)).toBeGreaterThan(2);
  expect(goTogether(grows.key, pieces.get("same key")!.key)).toBe(true);
  expect(goTogether(grows.key, pieces.get("far away")!.key)).toBe(false);
  expect(goTogether({ tonic: 9, isMinor: true }, { tonic: 0, isMinor: false })).toBe(true);
  expect(goTogether({ tonic: 0, isMinor: false }, { tonic: 6, isMinor: false })).toBe(false);
  expect(passageFor(grows, 1, 8000).inMs).toBeLessThan(8500);
  expect(passageFor(grows, 9, 8000).inMs).toBeGreaterThan(15_000);

  const phase = { part: "turn", feeling: "x", bpm: 120, fullness: 9 };
  const fit = (tune: Tune) => fitOf(pieces.get(tune)!, phase, 8000, grows);
  expect(fit("same key")).toBeGreaterThan(fit("far away"));
  expect(fit("far away")).toBeGreaterThan(fit("slow"));
});

test("one piece follows the script: quiet before the turn, full from its word on, on a beat", async () => {
  const { run, music, wordAt, end } = await filmed();
  found = [recording("grows")];
  const { text } = await run("film_music", {
    phases: [{ ...quiet, find: "lonely piano" }, loud],
  });
  const turn = wordAt("wave");
  const [first, second] = music();
  expect(music()).toHaveLength(2);
  expect(first!.startMs).toBe(0);
  expect(second!.startMs).toBe(turn);
  expect(clipEnd(second!)).toBe(end());
  // One is never cut off hard, and both beat together while they are heard together.
  expect(clipEnd(first!)).toBeGreaterThan(turn);
  expect(first!.fadeOutMs).toBe(clipEnd(first!) - turn);
  expect(offBeat(first!, turn)).toBeLessThan(40);
  expect(offBeat(second!, turn)).toBeLessThan(40);
  // The quiet passage of the file, and the full one.
  expect(first!.inMs + first!.durationMs).toBeLessThan(17_000);
  expect(second!.inMs).toBeGreaterThan(15_000);
  expect(text).toContain("changes on the beat");
  expect(text).not.toContain("hardly changes");
});

test("two pieces that do not go together are parted by a stop, and never sound at once", async () => {
  const { run, music, wordAt } = await filmed();
  found = [recording("slow")];
  const plan = [
    { ...quiet, bpm: 75, find: "lonely piano" },
    { ...loud, find: "wild drums" },
  ];
  const search = server.services.stock.search.bind(server.services.stock);
  const searching = vi.spyOn(server.services.stock, "search").mockImplementation((...ask) => {
    found = [recording(ask[1].query === "wild drums" ? "far away" : "slow")];
    return search(...ask);
  });
  const { text } = await run("film_music", { phases: plan });
  const [first, second] = music();
  expect(second!.startMs).toBe(wordAt("wave"));
  expect(second!.startMs - clipEnd(first!)).toBeGreaterThanOrEqual(149);
  expect(second!.startMs - clipEnd(first!)).toBeLessThan(1100);
  expect(text).toContain("begins after a stop");
  expect(searching).toHaveBeenCalledTimes(2);

  // The same words keep their piece, without a search.
  const files = music().map(({ assetId }) => assetId);
  await run("film_music", { phases: [plan[0]!, { ...plan[1]!, pause: 1 }] });
  expect(searching).toHaveBeenCalledTimes(2);
  expect(music().map(({ assetId }) => assetId)).toEqual(files);
  expect(music()[1]!.startMs - clipEnd(music()[0]!)).toBeGreaterThanOrEqual(1000);
  searching.mockRestore();
});

test("a plan without a change needs a reason, and silence is a part too", async () => {
  const { run, music, wordAt } = await filmed();
  found = [recording("grows")];
  await expect(run("film_music", { phases: [{ ...quiet, find: "piano" }] })).rejects.toThrow(
    "never changes",
  );
  await expect(
    run("film_music", {
      phases: [
        { ...quiet, find: "piano" },
        { ...loud, shot: "nine" },
      ],
    }),
  ).rejects.toThrow("There is no shot nine");
  await expect(
    run("film_music", {
      phases: [{ ...quiet, find: "piano" }, loud, { ...loud, part: "hit", word: "lifts" }],
    }),
  ).rejects.toThrow("Too short");
  expect(music()).toHaveLength(0);

  const { text } = await run("film_music", {
    phases: [
      { ...quiet, find: "piano" },
      { ...loud, fullness: 0 },
      { ...loud, shot: "three", word: "home" },
    ],
  });
  expect(text).toContain("turn: silent");
  const heardAt = (ms: number) => music().filter((c) => c.startMs <= ms && clipEnd(c) > ms);
  expect(heardAt(wordAt("wave") - 300)).toHaveLength(1);
  expect(heardAt(wordAt("bright"))).toHaveLength(0);
  expect(heardAt(wordAt("friends"))).toHaveLength(1);
});

test("when a shot gets longer the music is fitted again, with what a person changed", async () => {
  const { projectId, run, session, music } = await filmed();
  found = [recording("grows")];
  await run("film_music", {
    phases: [
      { ...quiet, find: "piano" },
      loud,
      { ...loud, part: "end", shot: "three", fullness: 2, word: undefined },
    ],
  });
  const [, turn] = music();
  await session.edit("Quieter", [
    { type: "clip.update", clipId: turn!.id, patch: { gainDb: turn!.gainDb - 7 } },
  ]);
  const next = await message(projectId);
  await next.run("film_write", {
    shots: [
      { id: "one", line: `${SHOTS[0]!.line} It waits, and it waits, and the sun goes down.` },
    ],
  });
  await next.run("film_look");
  const { text } = await next.run("film_render");
  expect(text).toContain("The music fits the new length");
  const now = next.music();
  expect(now).toHaveLength(3);
  expect(now[1]!.startMs).toBe(next.wordAt("wave"));
  expect(now[1]!.startMs).toBeGreaterThan(turn!.startMs + 1000);
  expect(offBeat(now[0]!, now[1]!.startMs)).toBeLessThan(40);
  expect(clipEnd(now[2]!)).toBe(next.end());
  expect(Math.abs(now[1]!.gainDb - (turn!.gainDb - 7))).toBeLessThan(1.5);

  // A part that a person deleted stays silent.
  await next.session.edit("Delete", [
    { type: "clip.remove", clipIds: [now[1]!.id], ripple: "none" },
  ]);
  const last = await message(projectId);
  await last.run("film_write", { shots: [{ id: "one", line: SHOTS[0]!.line }] });
  await last.run("film_look");
  await last.run("film_render");
  expect(last.music().map(({ name }) => name)).toEqual(["problem", "end"]);
});

test("another film of the same person does not get the music of the last one", async () => {
  const first = await filmed();
  const [one, two] = [recording("grows"), recording("same key")];
  found = [one];
  const phases = [{ ...quiet, find: "harbour piano" }, loud];
  await first.run("film_music", { phases });
  const second = await filmed();
  found = [one, two];
  await second.run("film_music", { phases: [{ ...quiet, find: "harbour piano again" }, loud] });
  const nameOf = ({ session, music }: Awaited<ReturnType<typeof message>>) =>
    session.library.find(({ id }) => id === music()[0]!.assetId)!.name;
  expect(nameOf(first)).toBe("grows");
  expect(nameOf(second)).toBe("same key");
});
