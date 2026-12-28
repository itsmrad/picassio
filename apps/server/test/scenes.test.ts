import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { sceneOf } from "../src/scenes/film.ts";
import { testServer, until } from "./helpers.ts";

/** Scenes through the tools of the chat: a real browser draws them, and real FFmpeg films them. */
vi.setConfig({ testTimeout: 240_000, hookTimeout: 60_000 });

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
/** To look at by eye. */
const { SCENE_OUT } = process.env;

beforeAll(async () => {
  // A machine that lets no program lock itself in, such as some that run tests, says so here.
  server = await testServer({
    SCENES_SANDBOX: process.env.SCENES_SANDBOX ?? "true",
    SCENES_BROWSERS: "1",
  });
  ana = await server.signUp("ana");
  registerMediaJobs(server.services);
  await server.services.jobs.start(3);
});
afterAll(() => server?.close());

async function newProject() {
  const { body } = await ana("POST", "/api/projects", { name: "Story" });
  const session = await EditSession.open(server.services, {
    ...{ ownerId: ana.userId, projectId: body.id as string, groupId: "test" },
  });
  const use = async (name: string, input: object) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return tool.run(session, tool.input.parse(input));
  };
  return { session, use, projectId: body.id as string };
}

const SHOP = {
  cast: {
    tom: { kind: "person", size: 0.86, hair: "spikes", top: "#e0a100", skin: "#f0b48a" },
    ivy: { kind: "person", hair: "curls", outfit: "apron", top: "#2f8f83", skin: "#8d5a3b" },
  },
  places: {
    bakery: {
      from: "shop",
      people: {
        tom: { at: [-1.4, 1.2], facing: "ivy" },
        ivy: { at: [1.4, 1.2], facing: "tom" },
      },
    },
  },
  shots: [
    {
      ...{ id: "claim", place: "bakery", seconds: 1.2, camera: { on: "ivy", size: "close" } },
      says: [{ who: "ivy", text: "This cake is alive." }],
    },
    {
      ...{ id: "both", place: "bakery", seconds: 0.9, camera: { size: "full", angle: 0 } },
      does: [{ who: "tom", do: "look", to: "counter" }],
      sounds: [{ sound: "tap", at: 0.3, word: "Crash", hit: true }],
    },
    {
      ...{ id: "end", place: "bakery", seconds: 0.7, camera: { on: "tom", size: "close" } },
      does: [
        { who: "door", do: "try-handle" },
        { who: "tom", do: "feel", feeling: "scared" },
      ],
    },
  ],
  score: { parts: [{ shot: "claim", chords: "C F", tune: "E5 G5 C5 G5" }] },
};

test("a story becomes a film on the timeline, and a change films only the shot that changed", async () => {
  const { session, use, projectId } = await newProject();
  const { services } = server;
  const wrote = await use("scene", { title: "The cake", label: "PART 1", ...SHOP });
  expect(wrote.text).toContain("3 shots, 2.8s");
  await expect(use("film_scene", {})).rejects.toThrow("You have not seen these shots");
  const seen = await use("scene_look", {});
  expect(seen.images).toHaveLength(1);
  if (SCENE_OUT) {
    mkdirSync(SCENE_OUT, { recursive: true });
    writeFileSync(join(SCENE_OUT, "look.jpg"), seen.images![0]!.data);
  }

  // Seen is not enough: it has to say what each shot shows. One that shows nothing goes back.
  expect(seen.text).toContain('both: ivy: "This cake is [alive.]"');
  const saw = (shot: string, tells: string, sees: string) => ({
    ...{ shot, sees, tells },
    ...(tells !== "yes" && { fix: "show the cake moving" }),
  });
  await expect(use("film_scene", {})).rejects.toThrow("Say in saw what you see");
  const shows = [
    saw("claim", "partly", "a woman with curls talks to somebody"),
    saw("both", "yes", "a boy looks at the counter, and she stands beside him"),
    saw("end", "no", "a boy looks to the side"),
  ];
  await expect(use("film_scene", { saw: shows })).rejects.toThrow(
    "You saw: a boy looks to the side",
  );
  await use("scene", { shots: [{ id: "end", camera: { angle: 30 } }] });
  await expect(use("film_scene", {})).rejects.toThrow("since they last changed: end.");
  const closer = await use("scene_look", {});
  expect(closer.said).toBe("Looked at 1 shots");
  const filming = await use("film_scene", {
    saw: [saw("end", "yes", "a scared boy pulls at a door that stays shut")],
  });
  expect(filming.text).toContain("show theirs only in part: claim. Say so.");
  expect(filming.text).toContain("there is sound from start to end");
  expect(filming.text).toContain("Filming 3 shots");
  const main = () => session.doc.tracks.find((t) => t.role === "main")!.clips;
  const [clip] = main();
  const id = (clip as { assetId: string }).assetId;
  const stored = async (assetId: string) =>
    (await services.assets.getMany([assetId], ana.userId))[0]!;
  const done = async (assetId: string) => {
    const film = await until(async () => {
      const now = await stored(assetId);
      if (now.status === "failed" || now.error) throw new Error(now.error ?? "failed");
      const job = await services.jobs.unfinished({
        ...{ type: "scene.film", ownerId: ana.userId, payload: { assetId } },
      });
      return now.status === "ready" && !job && now;
    }, 200_000);
    expect(film).toMatchObject({ width: 1080, height: 1920, fps: 24 });
    expect(Math.abs(film.durationMs! - 2800)).toBeLessThan(60);
    return film;
  };
  const film = await done(id);
  // Every frame was looked at, and the model is told.
  expect(sceneOf(film)!.broken).toEqual([]);
  const [, file] = /as file (\w+)/.exec(filming.text)!;
  expect((await use("progress", { files: [file] })).text).toContain("nothing is black, frozen");
  expect(session.doc.canvas).toMatchObject({ width: 1080, height: 1920, fps: 24 });
  const roles = session.doc.tracks.filter((t) => t.clips.length).map((t) => t.role);
  expect(new Set(roles)).toEqual(new Set(["main", "captions", "music", "sfx", "overlay"]));
  if (SCENE_OUT) {
    const path = join(server.services.config.DATA_DIR, "film.mp4");
    await services.storage.getFile(film.files.original!, path);
    copyFileSync(path, join(SCENE_OUT, "film.mp4"));
  }

  // The first time that a part is drawn it turns out black. It is drawn again, once.
  const { ffmpeg } = services;
  const run = ffmpeg.run.bind(ffmpeg);
  const drawn: string[] = [];
  vi.spyOn(ffmpeg, "run").mockImplementation(async (args, options) => {
    const result = await run(args, options);
    const to = args.at(-1)!;
    if (!args.includes("image2pipe")) return result;
    drawn.push(basename(to));
    if (drawn.length > 1) return result;
    const black = ["-f", "lavfi", "-i", "color=black:s=1080x1920:r=24", "-vf", "format=yuv420p"];
    return run([...black, ...args.slice(args.indexOf("-r"))]);
  });

  // One shot changes. Its cast is not sent again, and the other shots are taken from the first film.
  await use("scene", { shots: [{ id: "end", camera: { angle: -20 } }] });
  await use("scene_look", { shots: ["end"] });
  await use("film_scene", { saw: [saw("end", "yes", "the boy looks round at the closed door")] });
  expect(main()).toHaveLength(1);
  const again = (main()[0] as { assetId: string }).assetId;
  expect(again).not.toBe(id);
  const second = await done(again);
  expect(drawn).toEqual(["full-2.mp4", "again-2.mp4"]);
  expect(sceneOf(second)!.broken).toEqual([]);
  const hashes = (a: typeof film) => sceneOf(a)!.shots.map((s) => s.hash);
  expect(hashes(second).slice(0, 2)).toEqual(hashes(film).slice(0, 2));
  expect(hashes(second)[2]).not.toBe(hashes(film)[2]);
  expect(sceneOf(await stored(id))!.old).toBe(true);
  expect(await services.scenes.known(ana.userId, projectId)).toMatchObject({
    cast: { tom: { kind: "person" }, ivy: { kind: "person" } },
  });
});
