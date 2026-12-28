import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { AssetRef, Clip, Op, type OpInput, type ProjectDoc, type SpokenWord } from "@picassio/core";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { movementFaults, stillFaults, voiceFaults } from "../src/agent/check/alive.ts";
import { isMuchChanged } from "../src/agent/check/changed.ts";
import {
  framesIn,
  loudIn,
  pictureFaults,
  runs,
  STEP_MS,
  saidAt,
  soundFaults,
} from "../src/agent/check/faults.ts";
import { momentsOf } from "../src/agent/check/moments.ts";
import { openingFaults } from "../src/agent/check/opening.ts";
import { judgedFaults, unknownFigures, wordsFaults } from "../src/agent/check/pictures.ts";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { waysNow } from "../src/agent/ways.ts";
import { Assets } from "../src/assets/service.ts";
import { Articles, partsAbout } from "../src/facts/articles.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { PAINTING, testServer, until, VOICE } from "./helpers.ts";

vi.setConfig({ testTimeout: 120_000 });
let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
let dir: string;
beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
  dir = mkdtempSync(join(server.services.config.DATA_DIR, "made-"));
  registerMediaJobs(server.services);
  await server.services.jobs.start(3);
});
afterAll(() => server.close());

const word = (text: string, startMs: number, endMs: number) =>
  ({ text, startMs, endMs, clipId: "clip_a", clipEndMs: 9000 }) as SpokenWord;

test("black and frozen parts are found, a fade to black at the end is not", () => {
  const frame = (...pixels: number[]) => pixels;
  const seen = (n: number) => frame(100 + n * 9, 20, 200, 90);
  const black = frame(3, 2, 4, 3);
  const film = [seen(0), seen(1), black, black, black, seen(2), seen(3), black, black];
  const frames = framesIn(Buffer.from(film.flat()), 4);
  const [gap, ...rest] = pictureFaults(frames, 4, [word("hello", 600, 900)]);
  expect(gap).toMatchObject({ atMs: 500, isSure: true });
  expect(gap!.what).toBe("There is no picture from 0.5-1.25s, while the voice goes on.");
  expect(rest).toEqual([]);
  const still = framesIn(Buffer.from(Array(14).fill(seen(1)).flat()), 4);
  expect(pictureFaults(still, 4, [])).toMatchObject([{ atMs: 0, isSure: false }]);
  // Only what is empty at the very start can be told from a slow beginning.
  const late = framesIn(Buffer.from([black, black, seen(0), seen(1)].flat()), 4);
  expect(pictureFaults(late, 4, [])[0]!.what).toBe("There is no picture for the first 0.5s.");
});

test("rows of true are found with their ends", () => {
  expect(runs([true, false, true, true])).toEqual([
    [0, 1],
    [2, 4],
  ]);
});

test("music over a voice comes with the change that puts it right", () => {
  const steps = (db: number) => Array(100).fill(db);
  const voices: [number, number][] = [[0, 100 * STEP_MS]];
  const [loud] = soundFaults({ rest: steps(-20), music: steps(-22) }, voices);
  expect(loud!.what).toContain("only 2dB under the voice");
  expect(loud!.fix).toContain("volume_change_db -10");
  expect(soundFaults({ rest: steps(-20), music: steps(-32) }, voices)).toEqual([]);
  expect(soundFaults({ rest: steps(-120), music: steps(-20) }, [])).toEqual([]);
  expect(soundFaults({ rest: steps(-120), music: steps(-120) }, [])[0]!.what).toContain("no sound");
  const hole = [...steps(-20).slice(0, 40), ...Array(30).fill(-90), ...steps(-20).slice(0, 30)];
  expect(soundFaults({ rest: hole, music: steps(-120) }, voices)).toMatchObject([
    { atMs: 2000, what: "Nothing is heard from 2-3.5s." },
  ]);
});

test("loudness is counted in decibels under the loudest a file can hold", () => {
  const half = Buffer.alloc(12_000 * 2);
  for (let i = 0; i < 12_000; i++) half.writeInt16LE(16_384, i * 2);
  const loud = loudIn(half, 12_000);
  expect(loud).toHaveLength(20);
  expect(loud[0]).toBeCloseTo(-6.02, 1);
});

test("what is said at a moment is the sentence around it", () => {
  const words = [word("Hi.", 0, 300), word("We", 2000, 2200), word("cook.", 2250, 2600)];
  expect(saidAt(words, 2300)).toBe("We cook.");
  expect(saidAt(words, 1200)).toBe("");
});

/** A film of these clips, by the role of their track. */
async function film(tracks: Record<string, object[]>, files: string[] = []) {
  const { projects, assets } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Film");
  const used = await assets.getMany(files, ownerId);
  const ops: OpInput[] = [
    { type: "project.update", canvas: { width: 1080, height: 1920 } },
    ...used.map((a) => ({ type: "asset.add" as const, asset: AssetRef.parse(Assets.ref(a)) })),
    ...Object.entries(tracks).flatMap(([role, clips]) =>
      clips.map((clip, i) => ({
        type: "clip.add" as const,
        trackId: `trk_${role}`,
        clip: Clip.parse({ ...clip, id: `clip_${role}${i}` }),
      })),
    ),
  ];
  await projects.commit({
    ...{ projectId, ownerId, author: "user", label: "Set up" },
    ops: ops.map((op) => Op.parse(op)),
  });
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID() },
  });
  const use = async (name: string, input: object = {}) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return tool.run(session, tool.input.parse(input));
  };
  return { session, use };
}

async function importFile(name: string, mime: string, args: string[]) {
  const { assets, ffmpeg } = server.services;
  const path = join(dir, name);
  await ffmpeg.run([...args, path]);
  const kind = mime.split("/")[0] as "video" | "audio" | "image";
  const shared = { ownerId, status: "uploading", source: "upload" } as const;
  const { id } = await assets.create({ ...shared, kind, name, mime });
  await assets.ingest(await assets.get(id, ownerId), path);
  await until(async () => (await assets.get(id, ownerId)).status === "ready", 40_000);
  return id;
}

test("the moments are the start, every shot and text, and the end, and long shots more than once", async () => {
  const text = (startMs: number, durationMs: number) =>
    ({ type: "text", text: "Hello", startMs, durationMs }) as const;
  const { session } = await film({ main: [text(0, 4000), text(4000, 16_000)] });
  const moments = momentsOf(session.doc);
  expect(moments[0]).toEqual({ atMs: 0, why: "first picture" });
  expect(moments.at(-1)!.atMs).toBeGreaterThan(19_900);
  expect(moments.map((m) => m.atMs)).toEqual(expect.arrayContaining([1000, 2500, 12_000]));
  const gaps = moments.slice(1).map((m, i) => m.atMs - moments[i]!.atMs);
  expect(Math.max(...gaps)).toBeLessThanOrEqual(6000);
  const many = await film({ main: Array.from({ length: 60 }, (_, i) => text(i * 1000, 1000)) });
  const some = momentsOf(many.session.doc);
  expect(some).toHaveLength(16);
  // What is left out is spread over the film.
  expect(some.filter((m) => m.atMs > 30_000).length).toBeGreaterThan(5);
});

test("a film with faults is seen once, repaired twice at most, and looked at only where it changed", async () => {
  const [talk, song, face] = await Promise.all([
    importFile("talk.wav", "audio/wav", ["-f", "lavfi", "-i", `aevalsrc='${VOICE}':d=6`]),
    importFile("song.wav", "audio/wav", ["-f", "lavfi", "-i", "sine=300:d=8,volume=6dB"]),
    importFile("face.png", "image/png", ["-i", PAINTING]),
  ]);
  const picture = { type: "image", assetId: face, transform: { fit: "cover" } } as const;
  const { session, use } = await film(
    {
      main: [{ ...picture, startMs: 0, durationMs: 3000 }],
      voice: [{ type: "audio", assetId: talk, startMs: 0, durationMs: 5000 }],
      music: [{ type: "audio", assetId: song, startMs: 0, durationMs: 6000 }],
      overlay: [
        {
          ...{ type: "text", text: "Who is she, and why is everybody looking at her?" },
          ...{ startMs: 0, durationMs: 800, transform: { x: 0.5, y: 0.35 } },
          style: { size: 0.06, background: { color: "#ffffff", padding: 0.3, radius: 0.1 } },
        },
      ],
    },
    [talk, song, face],
  );
  const first = await use("check_film");
  expect(first.text).toMatch(/There is no picture from 3-\d/);
  expect(first.text).toMatch(/The music is/);
  expect(first.text).toMatch(/Nobody can read "Who is she/);
  expect(first.text).toMatch(/covers a face/);
  expect(first.text).toContain("Now call check_film with your answer");
  expect(first.images).toHaveLength(1);
  // Whoever only looks has said nothing yet.
  await expect(use("check_film")).rejects.toThrow("Answer for every picture");
  const verdict = { shows: "a woman", fits: true, only_here: true, source: "no fact" };
  const pictures = Array.from({ length: 16 }, (_, i) => ({ n: i + 1, ...verdict }));
  const same = await use("check_film", { pictures });
  expect(same.images).toBeUndefined();
  expect(same.text).toContain("Repair all that is wrong now");
  expect(session.check!.rounds).toBe(1);

  await use("sound", { track: "music", mute: true });
  const second = await use("check_film");
  expect(second.text).not.toMatch(/The music is/);
  expect(second.text).toContain("The pictures are the ones that you saw.");
  expect(second.images).toHaveLength(0);
  await use("sound", { track: "music", volume_db: -30 });
  const third = await use("check_film");
  expect(third.text).toContain("repair nothing more");
  await use("sound", { track: "music", volume_db: -31 });
  await expect(use("check_film")).rejects.toThrow("End your answer now");
});

test("only much new work has to be looked at", async () => {
  const text = (startMs: number, durationMs: number) =>
    ({ type: "text", text: "Hello", startMs, durationMs }) as const;
  const empty = (await film({})).session.doc;
  const now = (await film({ main: [text(0, 4000), text(4000, 4000)] })).session.doc;
  const change = (doc: ProjectDoc, ms: number): ProjectDoc => {
    const copy = structuredClone(doc);
    for (const track of copy.tracks) for (const clip of track.clips) clip.durationMs -= ms;
    return copy;
  };
  expect(isMuchChanged(empty, now, ["graphic"])).toBe(true);
  expect(isMuchChanged(now, change(now, 500), ["cut"])).toBe(false);
  expect(isMuchChanged(now, now, ["cut", "sound", "captions", "text"])).toBe(false);
  expect(isMuchChanged(now, change(now, 500), ["cut", "sound", "captions", "text"])).toBe(true);
});

test("the ways say what can be done with what is there", async () => {
  const { session } = await film({});
  const id = await importFile("me.wav", "audio/wav", ["-f", "lavfi", "-i", "sine=300:d=6"]);
  session.library = await server.services.assets.getMany([id], ownerId);
  const ways = await waysNow(session, ["cut"]);
  expect(ways).toMatch(/^talk: .*Possible: file \w+ 0:06, not written down yet\.$/m);
  expect(ways).toMatch(/^shorts: .*Not now/m);
  // The same words about a recording never fit two ways.
  const [recording] = session.library;
  session.library = [{ ...recording!, name: "me.mp4", kind: "video", durationMs: 200_000 }];
  const long = await waysNow(session, []);
  expect(long).toMatch(/^shorts: .*Possible: file \w+ 3:20/m);
  expect(long).toMatch(/^talk: .*Not now/m);
  expect(long).toMatch(/^footage: .*Not now: somebody may speak in file \w+/m);
  // Strangers name files, so the names stand only where they are marked as material.
  expect(long).not.toContain("me.mp4");
  expect(ways).toMatch(/^photos: .*Not now: it needs 3 photos/m);
  expect(ways).toMatch(/^clips: .*Not now: it needs a key/m);
  expect(ways).toMatch(/^toys: .*Not now/m);
  expect(await waysNow(session, ["film_scene"])).toMatch(/^toys: .*Possible/m);
});

test("a film that opens on words, or is mostly words, fails", async () => {
  const words = (startMs: number, durationMs: number) => ({
    ...{ type: "graphic", startMs, durationMs },
    graphic: {
      template: "title",
      content: { title: "Sharks" },
      ground: "base",
      theme: "herbarium",
    },
  });
  const people = (startMs: number, durationMs: number) => ({
    ...{ type: "graphic", startMs, durationMs },
    graphic: {
      template: "crowd",
      content: { headline: "1 in 4 of us", count: 1, of: 4 },
      ground: "base",
      theme: "herbarium",
    },
  });
  const docOf = async (main: object[]) => (await film({ main })).session.doc;
  const bad = await docOf([words(0, 3000), people(3000, 9000)]);
  expect(openingFaults(bad)).toMatchObject([
    { atMs: 0, isSure: true, what: expect.stringContaining("at 0s, 1s, 2.5s") },
  ]);
  expect(wordsFaults(bad)).toEqual([]);
  const good = await docOf([people(0, 9000), words(9000, 3000)]);
  expect(openingFaults(good)).toEqual([]);
  expect(wordsFaults(good)).toEqual([]);
  // Words that come too soon, and words all the way.
  const early = await docOf([people(0, 2000), words(2000, 9000)]);
  expect(openingFaults(early)[0]!.atMs).toBe(2500);
  expect(wordsFaults(early)[0]!.what).toBe(
    "For 9 of 11s there is only text to read, and nothing to look at.",
  );
});

/** Words alone, as each kind of film would open on them. */
const ON_COLOUR: Record<string, [string, object]> = {
  "a plain title": ["text", { text: "5 facts about the sea" }],
  "a hook": [
    "graphic",
    { template: "hook", content: { phrases: [{ text: "Sharks are" }, { text: "older" }] } },
  ],
  "a title card": ["graphic", { template: "title", content: { title: "Why we dream" } }],
  "a list of facts": [
    "graphic",
    {
      template: "list",
      content: { heading: "Three tips", items: [{ text: "Dark" }, { text: "Cold" }] },
    },
  ],
  "a price": [
    "graphic",
    { template: "number", content: { value: 499, prefix: "₹", label: "a candle" } },
  ],
  "a chapter": ["graphic", { template: "chapter", content: { number: 1, title: "The start" } }],
};
const drawn = {
  template: "crowd",
  content: { headline: "1 in 4 of us", count: 1, of: 4 },
  seconds: 5,
};

test.each(Object.entries(ON_COLOUR))("no film opens on %s", async (_, [tool, input]) => {
  const { session, use } = await film({});
  await expect(use(tool, input)).rejects.toThrow("would open on words over a background");
  expect(session.durationMs).toBe(0);
  // The same words stand on a picture, or come after it.
  await use("graphic", drawn);
  const over = tool === "graphic" ? { ...input, ground: "none", at: 0, seconds: 3 } : input;
  await use(tool, over);
  expect(openingFaults(session.doc)).toEqual([]);
});

test("the person's own wish to open on words wins, but only if it is theirs", async () => {
  const { session, use } = await film({});
  const input = { text: "My summer" };
  session.asked = "Make a video of my holiday. Start with my title, please!";
  await expect(use("text", { ...input, opening_asked: "open on a black screen" })).rejects.toThrow(
    "The user did not write that",
  );
  await use("text", { ...input, opening_asked: "start with my title" });
  expect(session.durationMs).toBe(3000);
  await use("graphic", { ...drawn, how: "insert" });
  const checked = await use("check_film");
  expect(checked.text).not.toContain("opens on words");
  // What the picture shows is still asked, but nobody has to repair it.
  const verdict = { shows: "nothing", fits: false, only_here: false, source: "no fact" };
  const pictures = Array.from({ length: 16 }, (_, i) => ({ n: i + 1, ...verdict }));
  await use("check_film", { pictures });
  expect(session.check!.faults.filter((f) => f.atMs < 2500 && /only words/.test(f.what))).toEqual(
    [],
  );
});

test("a cut that leaves words at the start is told, and a film that was so before is left alone", async () => {
  const words = { type: "graphic", graphic: { template: "title", content: { title: "Sharks" } } };
  const people = { type: "graphic", graphic: { template: "crowd", content: drawn.content } };
  const main = [
    { ...people, startMs: 0, durationMs: 4000 },
    { ...words, startMs: 4000, durationMs: 4000 },
  ];
  const { use } = await film({ main });
  const cut = await use("cut", { remove: [{ from: 0, to: 4 }] });
  expect(cut.text).toContain("opens on words over a background now");
  const next = await use("text", { text: "Hello" });
  expect(next.text).not.toContain("opens on words");
});

test("something has to happen in the first second", async () => {
  const face = await importFile("still.png", "image/png", ["-i", PAINTING]);
  const image = (startMs: number, durationMs: number, more: object = {}) => ({
    ...{ type: "image", assetId: face, startMs, durationMs },
    transform: { fit: "cover", ...more },
  });
  const zoom = (to: number) => ({
    keyframes: {
      scale: [
        { atMs: 0, value: 1, ease: "linear" },
        { atMs: 4000, value: to, ease: "linear" },
      ],
    },
  });
  const wrongWith = async (main: object[]) =>
    openingFaults((await film({ main }, [face])).session.doc)[0]?.what;
  expect(await wrongWith([image(0, 4000)])).toContain("Nothing happens in the first second");
  expect(await wrongWith([image(0, 4000, zoom(1.15))])).toContain("a slow zoom is not enough");
  expect(await wrongWith([image(0, 4000, zoom(1.5))])).toBeUndefined();
  expect(await wrongWith([image(0, 700), image(700, 3000)])).toBeUndefined();
  const faded = { ...image(0, 700), transitionIn: { type: "fadeBlack", durationMs: 600 } };
  expect(await wrongWith([faded, image(700, 3000)])).toContain("fades in slowly");
});

test("a figure needs somebody who gave it", async () => {
  const main = [
    {
      ...{ type: "graphic", startMs: 0, durationMs: 4000 },
      graphic: { template: "number", content: { value: 65_000, suffix: " km", label: "Long" } },
    },
  ];
  const { session } = await film({ main });
  const faults = (known: string) => unknownFigures(session.doc, [], known, () => "abc");
  expect(faults("5 facts about the sea")[0]!.what).toMatch(/^Nobody gave 65000 km in abc/);
  expect(faults("The ridge is about 65,000 km long.")).toEqual([]);
  const voice = [{ text: "It weighs 900 tons.", atMs: 700 }];
  const said = unknownFigures((await film({})).session.doc, voice, "", () => "");
  expect(said).toMatchObject([{ atMs: 700, isSure: true }]);
});

test("what the assistant says about the pictures decides", () => {
  const good = { shows: "a shark", fits: true, only_here: true, source: "S1" };
  const at = (atMs: number, more = {}, onlyWords = false) => ({
    ...{ atMs, onlyWords },
    verdict: { ...good, ...more },
  });
  const fine = [at(0), at(4000), at(8000), at(12_000)];
  expect(judgedFaults(fine, 1)).toEqual([]);
  // One weak picture late in a film is a matter of taste, and one in the opening is not.
  expect(judgedFaults([...fine, at(16_000, { only_here: false })], 1)).toMatchObject([
    { atMs: 16_000, isSure: false },
  ]);
  expect(judgedFaults([...fine, at(1000, { fits: false })], 1)).toMatchObject([{ isSure: true }]);
  // Calling words a picture does not make them one.
  expect(judgedFaults([at(0, {}, true)], 1)).toMatchObject([{ isSure: true }]);
  expect(judgedFaults([at(9000, { source: "S2" })], 1)[0]!.what).toContain("has no source");
});

test("an article is opened, and only what is about the question is read", async () => {
  const long = (text: string) => `${text} ${"More about it follows here. ".repeat(3)}`;
  const extract = [
    long("The Greenland shark is a large shark."),
    "== Life ==",
    long("It swims slowly."),
    long("Its lifespan is at least 272 years."),
    long("People eat it."),
    long("It was found in 1801."),
  ].join("\n");
  expect(partsAbout(extract, "Greenland shark lifespan")).toContain("272 years");
  const articles = new Articles(server.services.config);
  const page = { title: "Greenland shark", fullurl: "https://en.wikipedia.org/wiki/G", extract };
  articles.fetch = async () => Response.json({ query: { pages: [page] } });
  server.services.articles = articles;
  const { session, use } = await film({});
  const { text } = await use("look_up", { about: ["Greenland shark lifespan"] });
  expect(text).toMatch(/S1, "Greenland shark"/);
  expect(session.opened).toHaveLength(1);
  articles.fetch = async () => new Response("", { status: 500 });
  expect((await use("look_up", { about: ["sea"] })).text).toContain("no answer now");
});

test("a film made from a message speaks, unless nobody has to", async () => {
  const graphic = {
    template: "title",
    content: { title: "Sharks" },
    ground: "base",
    theme: "herbarium",
  };
  const { doc } = (
    await film({ main: [{ type: "graphic", startMs: 0, durationMs: 4000, graphic }] })
  ).session;
  const quiet = {
    ...{ isHeard: false, given: "5 facts about the ocean", own: new Set<string>() },
    canSpeak: true,
  };
  expect(voiceFaults(doc, quiet)).toMatchObject([
    { isSure: true, what: "Nobody speaks in this film." },
  ]);
  expect(voiceFaults(doc, { ...quiet, canSpeak: false })[0]!.what).toContain(
    "no voice can be made",
  );
  expect(voiceFaults(doc, { ...quiet, isHeard: true })).toEqual([]);
  for (const given of [
    "ocean facts, no voice-over please",
    "a title without any voice",
    "cut to music",
  ])
    expect(voiceFaults(doc, { ...quiet, given })).toEqual([]);
  expect(voiceFaults(doc, { ...quiet, given: "why is there no sound in space" })).toHaveLength(1);
  const id = await importFile("photo.png", "image/png", ["-i", PAINTING]);
  const photos = await film(
    { main: [{ type: "image", assetId: id, startMs: 0, durationMs: 3000 }] },
    [id],
  );
  expect(voiceFaults(photos.session.doc, { ...quiet, own: new Set([id]) })).toEqual([]);
});

test("a picture that stays too long, or comes twice in a row, fails", async () => {
  const clip = (startMs: number, durationMs: number, template: string, content: object) => ({
    ...{ type: "graphic", startMs, durationMs },
    graphic: { template, content, ground: "base", theme: "herbarium" },
  });
  const title = (from: number, ms: number) => clip(from, ms, "title", { title: "Sharks" });
  const end = (from: number, ms: number) => clip(from, ms, "end", { title: "Bye" });
  const docOf = async (main: object[]) => (await film({ main })).session.doc;
  const lively = [title(0, 1500), end(1500, 1500), title(3000, 1500), end(4500, 1500)];
  expect(stillFaults(await docOf([...lively, title(6000, 2500)]))).toEqual([]);
  const slow = await docOf([title(0, 5000), title(5000, 1500), end(6500, 5500)]);
  expect(stillFaults(slow).map((f) => f.what)).toEqual([
    "Nothing new happens for too long: 0-5s, 6.5-12s.",
    "The picture is built like the one before it at 5s.",
  ]);
  const frame = (moved: number) => ({ lit: 1, spread: 99, change: 50, moved });
  const frames = [0, 0.1, 0.1, 0.1, 0, 0, 0, 0, 0, 0.1, 0, 0, 0.1].map(frame);
  // Half a second is a rest, and more than a second is a slide.
  expect(movementFaults(frames, 4, slow)).toMatchObject([{ atMs: 750, isSure: true }]);
});
