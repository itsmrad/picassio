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
  const file = async (name: string, source: string, isSpoken = false) => {
    const kind = name.endsWith(".mp4") ? "video" : "audio";
    const path = join(config.DATA_DIR, `${projectId}-${name}`);
    const picture = ["-f", "lavfi", "-i", `color=s=320x180:r=10:d=${SECONDS}`];
    const sound = ["-f", "lavfi", "-i", source];
    await ffmpeg.run([...(kind === "video" ? picture : []), ...sound, path]);
    const { id } = await assets.create({
      ...{ ownerId, projectId, kind, name, mime: `${kind}/${name.split(".")[1]}` },
      ...{ status: "uploading", source: "upload" },
    });
    await assets.ingest(await assets.get(id, ownerId), path);
    await until(async () => (await assets.get(id, ownerId)).status === "ready", 30_000);
    if (isSpoken) {
      const transcript = { language: "en", words: WORDS };
      await database.db.update(assetTable).set({ transcript }).where(eq(assetTable.id, id));
    }
    await session.reloadFiles();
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
  return { session, use, file, hear, clips };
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
    await file(name, voice(db), onCamera);
    await use("add_media", { file: name, how: onCamera ? "end" : "sound", sound: "voice" });
    const role = onCamera ? "main" : "voice";
    const alone = await hear(role);

    const said = await use("library_sound", { sound: "easy-stroll" });
    expect(said).toContain("under the voice");
    await use("library_sound", { sound: "Fast whoosh", at: 3 });
    await use("library_sound", { sound: "pop", at: 6 });

    const music = await hear("music");
    expect(alone.lufs - music.lufs).toBeGreaterThanOrEqual(15);
    expect(alone.lufs - music.lufs).toBeLessThan(28);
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

test("the assistant is not offered sounds that are set aside", () => {
  const { description } = agentTools(server.services).find((t) => t.name === "library_sound")!;
  expect(description).toContain("hit-deep");
  for (const id of ["whoosh-soft", "whoosh-fast", "thud-soft", "traffic"]) {
    expect(description).not.toContain(id);
  }
});
