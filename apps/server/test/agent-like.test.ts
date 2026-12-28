import { join } from "node:path";
import { clipEnd } from "@picassio/core";
import { TEMPLATES } from "@picassio/graphics";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { musicLike } from "../src/agent/tools/like.ts";
import type { Assets } from "../src/assets/service.ts";
import { usage } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { fewer } from "../src/style/example.ts";
import { testServer, until } from "./helpers.ts";

// Measures and draws real pictures, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
let projectId: string;
let example: Awaited<ReturnType<Assets["get"]>>;

beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
  const { assets, ffmpeg, config, jobs, projects } = server.services;
  registerMediaJobs(server.services);
  await jobs.start(3);
  projectId = (await projects.create(ownerId, "Mondays")).id;
  // Three shots of two seconds, with a hum under them.
  const shots = ["color=0xd03020", "testsrc2=s=360x640", "color=0x2040c0"]
    .map((s, i) => `${s}${s.includes("s=") ? "" : ":s=360x640"}:d=2:r=30[v${i}]`)
    .join(";");
  const path = join(config.DATA_DIR, "example.mp4");
  await ffmpeg.run([
    ...["-f", "lavfi", "-i", `${shots};[v0][v1][v2]concat=n=3`, "-f", "lavfi"],
    ...["-i", "sine=f=220:d=6", "-shortest", "-pix_fmt", "yuv420p", path],
  ]);
  const { id } = await assets.create({
    ...{ ownerId, projectId, status: "uploading", source: "upload" },
    ...{ kind: "video", name: "example.mp4", mime: "video/mp4" },
  });
  await assets.ingest(await assets.get(id, ownerId), path);
  await until(async () => (await assets.get(id, ownerId)).status === "ready", 30_000);
  example = await assets.get(id, ownerId);
}, 90_000);
afterAll(() => server.close());

async function open() {
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID(), versionName: "Before" },
  });
  const use = async (name: string, input: object) => {
    const found = agentTools(server.services).find((t) => t.name === name)!;
    return found.run(session, found.input.parse(input));
  };
  const clips = (role: string) =>
    session.doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips);
  return { session, use, clips };
}

const penguin = (TEMPLATES.drawing!.example as { things: { name?: string; pieces: object[] }[] })
  .things;
const scene = (more: object = {}) => ({
  things: [penguin[0], { cast: "penguin", x: 540, y: 1490, ...more }],
});
const cast = { penguin: penguin.find((t) => t.name === "penguin")!.pieces };

test("reads how the example is made, for free and without putting it on the timeline", async () => {
  const { session, use } = await open();
  const { text, images } = await use("read_example", { file: "example.mp4" });
  expect(text).toContain("6s long, tall (360x640), in 3 shots");
  expect(text).toMatch(/Shot 2: 2-4 \(2s\), starts with a cut/);
  expect(text).toMatch(/room for 7 words/);
  expect(images).toHaveLength(1);
  expect(images![0]!.data.subarray(0, 2).toString("hex")).toBe("ffd8");
  expect(session.durationMs).toBe(0);
  expect(await server.services.database.db.select().from(usage)).toEqual([]);

  // Asked again, nothing is measured again.
  const { jobs } = server.services;
  await use("read_example", { file: "example.mp4" });
  expect(await jobs.ofAsset(ownerId, example.id, { type: "asset.example" })).toHaveLength(1);
});

test("puts new shots on the times of the example, and keeps its figures for later calls", async () => {
  const { session, use, clips } = await open();
  const first = await use("make_like", {
    ...{
      file: "example.mp4",
      cast: { ...cast, moon: cast.penguin },
      face: "rounded",
      music: "easy-stroll",
    },
    shots: [
      { n: 1, drawing: scene(), words: ["Oh no.", "It is Monday."], sound: "pop" },
      { n: 2, drawing: scene(), words: ["one two three four five six seven eight nine"] },
      { n: 3, drawing: { things: [{ cast: "dog" }] } },
    ],
  });
  expect(first.text).toContain("Made shot 1.");
  expect(first.text).toMatch(/Shot 2 was not made.*9 words. Use 7 at most/);
  expect(first.text).toMatch(
    /Shot 3 was not made. There is no "dog" in cast. There is: penguin, moon/,
  );
  // Two words and one more for the pause, of seven.
  expect(first.text).toContain('one after the other: "It is Monday." at 0.43');
  expect(first.text).toContain("Still to make: 2, 3");
  expect(first.images).toHaveLength(1);
  expect(session.doc.canvas).toMatchObject({ width: 1080, height: 1920 });
  // Both lines share the time of the shot, in the lettering that was named.
  const words = clips("overlay");
  expect(words.map((c) => c.type === "text" && [c.text, c.style.font])).toEqual([
    ["Oh no.", "Baloo 2"],
    ["It is Monday.", "Baloo 2"],
  ]);
  expect([words[0]!.startMs, clipEnd(words[1]!)]).toEqual([0, 2000]);
  expect(clips("sfx")).toHaveLength(1);
  const [music] = clips("music");
  expect([music!.startMs, clipEnd(music!)]).toEqual([0, 6000]);

  const second = await use("make_like", {
    file: "example.mp4",
    shots: [
      // The moon came with the first call, but no shot of it was made then.
      { n: 2, drawing: { things: [{ cast: "moon", x: 900, y: 600, size: 0.2 }] } },
      { n: 2, drawing: scene({ show: ["eyes happy"], hide: ["eyes open"] }), words: ["Better."] },
      { n: 3, graphic: { template: "title", content: TEMPLATES.title!.example } },
      { n: 1, drawing: scene(), words: ["Monday again."] },
    ],
  });
  expect(second.text).not.toContain("one after the other");
  expect(second.text).toContain("All shots are there.");
  expect(clips("main").map((c) => [c.startMs, c.durationMs])).toEqual([
    [0, 2000],
    [2000, 2000],
    [4000, 2000],
  ]);
  // The first shot was replaced, with its words, and its sound went too.
  expect(clips("overlay").map((c) => c.type === "text" && c.text)).toEqual([
    "Monday again.",
    "Better.",
  ]);
  expect(clips("overlay").every((c) => c.type === "text" && c.style.font === "Baloo 2")).toBe(true);
  expect(clips("sfx")).toEqual([]);
  expect(clips("music")).toHaveLength(1);
});

test("refuses the example itself as a shot, and a file that is no video as an example", async () => {
  const { use } = await open();
  const own = { file: "example.mp4", shots: [{ n: 1, file: "example.mp4" }] };
  await expect(use("make_like", own)).rejects.toThrow("That is the example itself");
  const { assets } = server.services;
  await assets.create({
    ...{ ownerId, projectId, status: "ready", source: "upload", kind: "audio" },
    ...{ name: "song.mp3", mime: "audio/mpeg", durationMs: 5000 },
  });
  const { use: later } = await open();
  await expect(later("read_example", { file: "song.mp3" })).rejects.toThrow("has to be a video");
});

test("a fast video becomes few enough shots, and its length stays", () => {
  const shots = Array.from({ length: 40 }, (_, i) => ({
    ...{ id: `s${i}`, into: "cut" as const, camera: "still" },
    ...{ startMs: i * 500, endMs: i * 500 + 500 },
  }));
  const joined = fewer(shots, 24);
  expect(joined).toHaveLength(24);
  expect([joined[0]!.startMs, joined.at(-1)!.endMs]).toEqual([0, 20_000]);
  expect(joined.every((s, i) => !i || s.startMs === joined[i - 1]!.endMs)).toBe(true);
});

test("what a transition leaves over is no shot of its own", () => {
  const times = [0, 333, 1500, 1667, 1750, 3208, 3292, 4750];
  const shots = times.slice(1).map((endMs, i) => ({
    ...{ id: `s${i}`, into: "cut" as const, camera: "still", startMs: times[i]!, endMs },
  }));
  expect(fewer(shots).map((s) => [s.startMs, s.endMs])).toEqual([
    [0, 1750],
    [1750, 3292],
    [3292, 4750],
  ]);
});

test("music is chosen by its beat, also at half the speed", () => {
  expect(musicLike(130).id).toBe("night-skate");
  expect(musicLike(70).id).toBe("morning-walk");
  expect(musicLike(null).tempo).toBe(120);
});
