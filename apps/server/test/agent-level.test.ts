import { join } from "node:path";
import { isSourced, type SourcedClip, type TrackRole } from "@picassio/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { assets as assetTable } from "../src/db/schema.ts";
import { readMeter } from "../src/media/ffmpeg.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { mixSound } from "../src/media/mix.ts";
import { testServer, until, VOICE } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
  registerMediaJobs(server.services);
  await server.services.jobs.start(2);
}, 60_000);
afterAll(() => server.close());

const SECONDS = 12;
const WORDS = Array.from({ length: 2 * SECONDS }, (_, i) => ({
  ...{ text: "la", startMs: i * 500, endMs: i * 500 + 250 },
}));

async function project() {
  const { assets, config, database, ffmpeg, projects, storage } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Rice");
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID() },
  });
  const use = async (name: string, input: object) => {
    const found = agentTools(server.services).find((t) => t.name === name)!;
    return (await found.run(session, found.input.parse(input))).text;
  };
  const transcribe = async (name: string) => {
    const { id } = session.library.find((a) => a.name === name)!;
    const transcript = { language: "en", words: WORDS };
    await database.db.update(assetTable).set({ transcript }).where(eq(assetTable.id, id));
    await session.reloadFiles();
  };
  const file = async (name: string, source: string, { isSpoken = false, channels = 1 } = {}) => {
    const kind = name.endsWith(".mp4") ? "video" : "audio";
    const path = join(config.DATA_DIR, `${projectId}-${name}`);
    const picture = ["-f", "lavfi", "-i", `color=s=320x180:r=10:d=${SECONDS}`];
    const sound = ["-f", "lavfi", "-i", source];
    const both = channels === 2 ? ["-af", "pan=stereo|c0=c0|c1=c0"] : [];
    await ffmpeg.run([...(kind === "video" ? picture : []), ...sound, ...both, path]);
    const { id } = await assets.create({
      ...{ ownerId, projectId, kind, name, mime: `${kind}/${name.split(".")[1]}` },
      ...{ status: "uploading", source: "upload" },
    });
    await assets.ingest(await assets.get(id, ownerId), path);
    // The smaller copy comes after "ready", and it is what gets measured.
    await until(async () => (await assets.get(id, ownerId)).files.proxy, 30_000);
    await session.reloadFiles();
    if (isSpoken) await transcribe(name);
  };

  const clips = (role: TrackRole): SourcedClip[] =>
    session.doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips.filter(isSourced));

  /** Mixes the project as an export does, with only these tracks in the sound, and measures the file. */
  const hear = async (...roles: TrackRole[]) => {
    const { doc } = session;
    const heard = new Set(roles.flatMap((role) => clips(role).map((c) => c.assetId)));
    const files: Parameters<typeof mixSound>[2] = {};
    for (const id of Object.keys(doc.assets)) {
      const path = join(config.DATA_DIR, `${projectId}-${id}`);
      await storage.getFile(assets.fileKey(await assets.get(id, ownerId), "original"), path);
      const info = await ffmpeg.probe(path);
      // The others stay in the project, because music gets quieter for a voice.
      files[id] = { path, info: heard.has(id) ? info : { ...info, audio: null } };
    }
    const to = join(config.DATA_DIR, `${projectId}.wav`);
    const signal = new AbortController().signal;
    await mixSound(ffmpeg, doc, files, { startMs: 0, durationMs: SECONDS * 1000, to, signal });
    const meter = "ebur128=peak=true:framelog=info";
    const { log } = await ffmpeg.run(["-i", to, "-af", meter, "-f", "null", "-"]);
    const moments = [...log.matchAll(/ M:\s*(-?[\d.]+)/g)].map(([, value]) => Number(value));
    return { ...readMeter(log), loudest: Math.max(...moments) };
  };
  return { session, use, file, transcribe, hear, clips };
}

const voice = (db: number) => `aevalsrc='${VOICE}':d=${SECONDS}:s=48000,volume=${db}dB`;

for (const [where, db] of [
  ["on the voice track", 0],
  ["on the voice track", -16],
  ["on camera, without captions", 0],
] as const) {
  test(`music and a whoosh stay under a voice ${where}, at ${db} dB`, async () => {
    const { use, file, hear, clips } = await project();
    const onCamera = where.startsWith("on camera");
    const name = onCamera ? "talk.mp4" : "voice.wav";
    await file(name, voice(db), { isSpoken: onCamera });
    await use("add_media", { file: name, how: onCamera ? "end" : "sound", sound: "voice" });
    const role = onCamera ? "main" : "voice";
    const alone = await hear(role);

    const said = await use("library_sound", { sound: "easy-stroll" });
    expect(said).toContain("under the voice");
    await use("library_sound", { sound: "Fast whoosh", at: 3 });
    await use("library_sound", { sound: "pop", at: 6 });

    const music = await hear("music");
    expect(alone.lufs - music.lufs).toBeGreaterThanOrEqual(18);
    expect(alone.lufs - music.lufs).toBeLessThan(26);
    const effects = await hear("sfx");
    expect(alone.lufs - effects.loudest).toBeGreaterThanOrEqual(7);
    expect(alone.lufs - effects.loudest).toBeLessThan(16);
    expect(alone.truePeakDb - effects.truePeakDb).toBeGreaterThanOrEqual(5);
    const all = await hear(role, "music", "sfx");
    expect(Math.abs(all.lufs - alone.lufs)).toBeLessThan(0.5);

    for (const clip of [...clips("sfx"), ...clips("music")]) {
      expect(clip.fadeInMs).toBeGreaterThan(0);
      expect(clip.fadeOutMs).toBeGreaterThan(0);
    }
  }, 60_000);
}

for (const beside of ["a voice", "music"] as const) {
  test(`rain lies far under ${beside}, for however short a time, and is never cut hard`, async () => {
    const { use, file, hear, clips } = await project();
    await file("voice.wav", voice(0));
    if (beside === "a voice") {
      await use("add_media", { file: "voice.wav", how: "sound", sound: "voice" });
    } else await use("library_sound", { sound: "easy-stroll", seconds: SECONDS });
    const other = await hear(beside === "music" ? "music" : "voice");
    for (const seconds of [3.8, 8]) {
      await use("library_sound", { sound: "rain", at: 2, seconds });
      const under = other.lufs - (await hear("sfx")).lufs;
      expect(under).toBeGreaterThanOrEqual(18);
      expect(under).toBeLessThanOrEqual(25);
      const [rain] = clips("sfx");
      expect(rain!.fadeInMs).toBeGreaterThan(500);
      expect(rain!.fadeOutMs).toBeGreaterThan(1000);
      await use("arrange", { action: "delete", clips: ["track:sfx"] });
    }
  }, 60_000);
}

test("noise that is added as music is put far down, and the answer says so", async () => {
  const { use, file, hear } = await project();
  await file("tune.wav", `anoisesrc=d=${SECONDS}:c=pink:a=0.3`);
  const said = await use("add_media", { file: "tune.wav", how: "sound", sound: "music" });
  expect(said).toContain("sounds like noise, not music");
  expect((await hear("music")).lufs).toBeLessThan(-33);
  expect(await use("library_sound", { sound: "easy-stroll" })).not.toContain("like noise");
}, 60_000);

test("a loud file and a quiet one are as loud as each other once they are added", async () => {
  const { use, file, hear, clips } = await project();
  await file("loud.wav", `sine=440:d=${SECONDS}`);
  await file("quiet.wav", `sine=440:d=${SECONDS},volume=-10dB`);
  await use("add_media", { file: "loud.wav", how: "sound" });
  const loud = await hear("music");
  const [clip] = clips("music");
  await use("add_media", { file: "quiet.wav", how: "replace", replace: clip!.id });
  const quiet = await hear("music");
  expect(Math.abs(loud.lufs - quiet.lufs)).toBeLessThan(0.5);
}, 60_000);

test("a track that a person turned down stays down", async () => {
  const { use, hear } = await project();
  await use("library_sound", { sound: "easy-stroll", seconds: 10 });
  const before = await hear("music");
  await use("sound", { track: "music", volume_db: -9 });
  await use("arrange", { action: "delete", clips: ["track:music"] });
  await use("library_sound", { sound: "easy-stroll", seconds: 10 });
  expect(before.lufs - (await hear("music")).lufs).toBeCloseTo(9, 0);
}, 60_000);

test("a voice that was turned down does not make new sounds silent", async () => {
  const { use, file, hear, clips } = await project();
  await file("talk.mp4", voice(0), { isSpoken: true });
  await file("over.wav", voice(0));
  await use("add_media", { file: "talk.mp4", how: "end" });
  await use("add_media", { file: "over.wav", how: "sound", sound: "voice" });
  const popGain = async () => {
    await use("library_sound", { sound: "pop", at: 6 });
    const { gainDb } = clips("sfx")[0]!;
    await use("arrange", { action: "delete", clips: ["track:sfx"] });
    return gainDb;
  };
  const before = await popGain();
  // Somebody a little quieter still counts.
  await use("sound", { track: "main", volume_db: -6 });
  expect(before - (await popGain())).toBeCloseTo(6, 0);
  for (const down of [-20, -40, -60]) {
    await use("sound", { track: "main", volume_db: down });
    expect(await popGain()).toBeCloseTo(before, 0);
  }

  const said = await use("library_sound", { sound: "easy-stroll" });
  expect(said).toContain("under the voice");
  const under = (await hear("main", "voice")).lufs - (await hear("music")).lufs;
  expect(under).toBeGreaterThanOrEqual(15);
  expect(under).toBeLessThan(28);
}, 120_000);

test("of a talk in two parts, the one that is heard counts, not the longer one", async () => {
  const { use, file, hear, clips } = await project();
  await file("talk.mp4", voice(0), { isSpoken: true });
  await use("add_media", { file: "talk.mp4", how: "end" });
  const alone = await hear("main");
  await use("arrange", { action: "split", at: [5] });
  await use("change_clips", { clips: [clips("main")[1]!.id], volume_db: -40 });
  await use("library_sound", { sound: "easy-stroll" });
  const under = alone.lufs - (await hear("music")).lufs;
  expect(under).toBeGreaterThanOrEqual(15);
  expect(under).toBeLessThan(28);
}, 60_000);

test("an effect in place of another stays under the voice", async () => {
  const { use, file, hear, clips } = await project();
  await file("voice.wav", voice(0));
  await file("steady.wav", "anoisesrc=d=3:c=pink:a=0.3");
  await file("burst.wav", "anoisesrc=d=3:c=pink:a=0.5,volume='if(lt(t,0.3),1,0.12)':eval=frame");
  await use("add_media", { file: "voice.wav", how: "sound", sound: "voice" });
  await use("library_sound", { sound: "click", at: 9 });
  await use("arrange", { action: "delete", clips: ["track:sfx"] });
  const alone = await hear("voice");

  const replace = async (file: string) => {
    await use("add_media", { file, how: "replace", replace: clips("sfx")[0]!.id });
    const effect = await hear("sfx");
    expect(alone.lufs - effect.loudest).toBeGreaterThanOrEqual(7);
    expect(alone.truePeakDb - effect.truePeakDb).toBeGreaterThanOrEqual(5);
    await use("arrange", { action: "delete", clips: ["track:sfx"] });
  };
  await use("library_sound", { sound: "riser", at: 3 });
  await replace("Click");
  await use("add_media", { file: "steady.wav", how: "sound", sound: "sfx", at: 3 });
  await replace("burst.wav");
}, 120_000);

for (const [order, db] of [
  ["transcript, music, captions", 0],
  ["music, transcript, captions", 0],
  ["music, transcript, captions", -10],
] as const) {
  test(`${order}, at ${db} dB: the answer says how to set the music right`, async () => {
    const { use, file, transcribe, hear, clips } = await project();
    const isKnown = order.startsWith("transcript");
    await file("talk.mp4", voice(db), { isSpoken: isKnown });
    await use("add_media", { file: "talk.mp4", how: "end" });
    const alone = await hear("main");
    await use("library_sound", { sound: "easy-stroll" });
    const { gainDb } = clips("music")[0]!;
    if (!isKnown) await transcribe("talk.mp4");

    const said = await use("captions", { action: "create" });
    expect(clips("music")[0]!.gainDb).toBe(gainDb);
    const [, names] = said.match(/The music (.+?) now gets quieter .* delete it now and add /)!;
    await use("arrange", { action: "delete", clips: names!.split(", ") });
    expect(clips("music")).toHaveLength(0);
    await use("library_sound", { sound: "easy-stroll" });
    const under = alone.lufs - (await hear("music")).lufs;
    expect(under).toBeGreaterThanOrEqual(15);
    expect(under).toBeLessThan(28);

    expect(await use("captions", { action: "create" })).not.toContain("The music");
  }, 60_000);
}

test("one channel is as loud as two", async () => {
  const under = [];
  for (const [ofVoice, ofSound] of [
    [1, 1],
    [1, 2],
    [2, 1],
    [2, 2],
  ]) {
    const { use, file, hear } = await project();
    await file("voice.wav", voice(0), { channels: ofVoice });
    await file("music.wav", `anoisesrc=d=${SECONDS}:c=pink:a=0.3:seed=1`, { channels: ofSound });
    await file("effect.wav", "anoisesrc=d=0.8:c=pink:a=0.3:seed=1", { channels: ofSound });
    await use("add_media", { file: "voice.wav", how: "sound", sound: "voice" });
    await use("add_media", { file: "music.wav", how: "sound", sound: "music" });
    await use("add_media", { file: "effect.wav", how: "sound", sound: "sfx", at: 3 });
    const { lufs } = await hear("voice");
    under.push([lufs - (await hear("music")).lufs, lufs - (await hear("sfx")).loudest]);
  }
  for (const [music, effect] of under) {
    expect(Math.abs(music! - under[0]![0]!)).toBeLessThan(0.5);
    expect(Math.abs(effect! - under[0]![1]!)).toBeLessThan(0.5);
    expect(effect).toBeGreaterThanOrEqual(7);
  }
}, 120_000);

test("a sound or a voice that cannot be measured is called a guess", async () => {
  const { use, file, session } = await project();
  await file("voice.wav", voice(0));
  await file("silent.wav", "anullsrc=d=3");
  await use("add_media", { file: "voice.wav", how: "sound", sound: "voice" });
  const silent = await use("add_media", { file: "silent.wav", how: "sound", sound: "sfx", at: 1 });
  expect(silent).toContain("is a guess, because it could not");
  expect(silent).not.toContain("under the voice");

  const { storage } = server.services;
  const getFile = storage.getFile.bind(storage);
  const lost = session.library.find((a) => a.name === "voice.wav")!.id;
  storage.getFile = async (key, ...rest) => {
    if (key.includes(lost)) throw new Error("gone");
    return getFile(key, ...rest);
  };
  try {
    const said = await use("library_sound", { sound: "pop", at: 6 });
    expect(said).toContain("is a guess, because a voice could not");
    expect(said).not.toContain("under the voice");
  } finally {
    storage.getFile = getFile;
  }
}, 60_000);

test("the assistant is not offered sounds that are set aside", () => {
  const { description } = agentTools(server.services).find((t) => t.name === "library_sound")!;
  expect(description).toContain("hit-deep");
  for (const id of [
    "whoosh-soft",
    "whoosh-fast",
    "thud-soft",
    "traffic",
    "open-question",
    "on-the-move",
  ]) {
    expect(description).not.toContain(id);
  }
});
