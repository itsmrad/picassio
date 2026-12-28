import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas, ImageData, loadImage } from "@napi-rs/canvas";
import type { ProjectDoc } from "@picassio/core";
import { TEMPLATES } from "@picassio/graphics";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { lookAt } from "../src/media/export.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { apart, type Colors, lookOf, PLAIN, skinIn, staysNatural } from "../src/style/match.ts";
import { takeStills } from "../src/style/measure/stills.ts";
import { fakeClaude } from "./fake-claude.ts";
import { PAINTING, testServer, until } from "./helpers.ts";
import { dark, type Rgb, SIDE, street, warm } from "./style/street.ts";

/** A film out of a photo, footage, a 3D film, and a drawing, measured before and after. */
vi.setConfig({ testTimeout: 110_000, hookTimeout: 110_000 });

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let claude: ReturnType<typeof fakeClaude>;
const files: Record<string, string> = {};

beforeAll(async () => {
  server = await testServer({ ANTHROPIC_API_KEY: "test", PLATFORM_LIMIT_USD: "1000" });
  claude = fakeClaude();
  ana = await server.signUp("ana");
  const { services } = server;
  registerMediaJobs(services);
  await services.jobs.start(2);
  const cool = ([r, g, b]: Rgb): Rgb => [r * 0.85, g * 0.97, Math.min(255, b * 1.1)];
  files.beach = await video("beach.mp4", street(warm));
  files.night = await video(
    "yard.mp4",
    street((rgb) => dark(cool(rgb))),
  );
  // As film_scene leaves it.
  await services.assets.update(files.night, { source: "generated", generation: { scene: {} } });
  files.face = await add("face.jpg", "image/jpeg", ["-i", PAINTING]);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server?.close();
});

async function add(name: string, mime: string, args: string[]) {
  const { assets, ffmpeg, config } = server.services;
  const path = join(config.DATA_DIR, name);
  await ffmpeg.run([...args, path]);
  const kind = mime.split("/")[0] as "video" | "image";
  const about = { ownerId: ana.userId, status: "uploading", source: "upload", kind } as const;
  const { id } = await assets.create({ ...about, name, mime });
  await assets.ingest(await assets.get(id, ana.userId), path);
  await until(
    async () => (await assets.get(id, ana.userId)).files.proxy || kind === "image",
    60_000,
  );
  await until(async () => (await assets.get(id, ana.userId)).status === "ready", 60_000);
  return id;
}

async function video(name: string, rgb: Colors) {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4).fill(255);
  rgb.forEach((value, i) => {
    data[Math.floor(i / 3) * 4 + (i % 3)] = value;
  });
  const canvas = createCanvas(SIDE, SIDE);
  canvas.getContext("2d").putImageData(new ImageData(data, SIDE, SIDE), 0, 0);
  const png = join(server.services.config.DATA_DIR, `${name}.png`);
  await writeFile(png, canvas.toBuffer("image/png"));
  const still = ["-loop", "1", "-t", "3", "-r", "30", "-i", png];
  return add(name, "video/mp4", [...still, "-vf", "scale=640:640", "-pix_fmt", "yuv420p"]);
}

const call = (tool: string, input: object) => ({ tool, input });

async function ask(projectId: string, text: string) {
  const { body: chat } = await ana("POST", "/api/chats", { projectId });
  await ana("POST", `/api/chats/${chat.id}/messages`, { text });
  return until(async () => {
    const last = (await ana("GET", `/api/chats/${chat.id}`)).body.messages.at(-1);
    return last.role === "assistant" && !["queued", "running"].includes(last.status) && last;
  }, 100_000);
}

async function newProject() {
  const { body } = await ana("POST", "/api/projects", { name: "Trip" });
  for (const id of Object.values(files)) {
    await server.services.assets.update(id, { projectId: body.id });
  }
  return body.id as string;
}
const docOf = async (id: string) => (await server.services.projects.get(id, ana.userId)).doc;
const mainOf = (doc: ProjectDoc) => doc.tracks.find((t) => t.role === "main")!.clips;
const colours = (doc: ProjectDoc) => mainOf(doc).map((c) => ("color" in c ? c.color : null));

async function colorsIn(projectId: string, doc: ProjectDoc): Promise<Colors[]> {
  const times = mainOf(doc).map((c) => c.startMs + c.durationMs * 0.6);
  const about = { doc, ownerId: ana.userId, projectId, times };
  const jpegs = await lookAt(server.services, about, new AbortController().signal);
  return Promise.all(
    jpegs.map(async (jpeg) => {
      const image = await loadImage(jpeg);
      const pen = createCanvas(image.width, image.height).getContext("2d");
      pen.drawImage(image, 0, 0);
      const { data } = pen.getImageData(0, 0, image.width, image.height);
      return Uint8Array.from(data.filter((_, i) => i % 4 !== 3));
    }),
  );
}
/** The usual distance between two shots of the film. */
function spread(shots: Colors[]) {
  const looks = shots.map((colors) => lookOf(colors));
  const pairs = looks.flatMap((a, i) => looks.slice(i + 1).map((b) => apart(a, b)));
  return pairs.reduce((sum, x) => sum + x, 0) / pairs.length;
}

test("a film out of photo, footage, 3D, and drawing gets one look by itself, in one undo", async () => {
  const projectId = await newProject();
  const content = TEMPLATES.chapter!.example as object;
  claude.will(
    [call("add_media", { file: "beach.mp4", how: "end", seconds: 2 })],
    [call("add_media", { file: "face.jpg", how: "end", seconds: 2 })],
    [call("add_media", { file: "yard.mp4", how: "end", seconds: 2 })],
    [call("graphic", { template: "chapter", content, how: "insert", at: "end", seconds: 2 })],
    ["Your film is on the timeline."],
  );
  const answer = await ask(projectId, "Make a film of my trip");
  expect(answer.status, answer.error).toBe("done");
  const last = answer.parts.at(-1);
  expect(last, JSON.stringify(answer.parts)).toMatchObject({ name: "match_shots", status: "done" });
  expect(last.said).toMatch(/^Matched the colours of [23] shots$/);

  const after = await docOf(projectId);
  expect(mainOf(after)).toHaveLength(4);
  const before = structuredClone(after);
  for (const clip of mainOf(before)) if ("color" in clip) Object.assign(clip.color, PLAIN);
  const [was, now] = [await colorsIn(projectId, before), await colorsIn(projectId, after)];
  console.log(`spread before ${spread(was).toFixed(3)}, after ${spread(now).toFixed(3)}`);
  console.log(
    was.map((p) => JSON.stringify(lookOf(p))),
    now.map((p) => JSON.stringify(lookOf(p))),
  );
  expect(spread(now)).toBeLessThan(spread(was) * 0.75);
  const [skin, still] = [skinIn(was[1]!)!, skinIn(now[1]!)!];
  expect(staysNatural(skin, still)).toBe(true);

  // The export shows the same as the preview's own drawing.
  const { services } = server;
  const { body: job } = await ana("POST", `/api/projects/${projectId}/exports`, {
    ...{ format: "mp4", resolution: 480 },
  });
  const done = await until(async () => {
    const at = await services.jobs.get(job.id, ana.userId);
    return ["succeeded", "failed"].includes(at.status) && at;
  }, 90_000);
  expect(done.status, done.error ?? "").toBe("succeeded");
  const film = await services.assets.get(String(done.result!.assetId), ana.userId);
  const path = join(services.config.DATA_DIR, "result.mp4");
  await services.storage.getFile(film.files.original!, path);
  const { video: shape } = await services.ffmpeg.probe(path);
  const times = mainOf(after).map((c) => c.startMs + c.durationMs * 0.6);
  const stills = await takeStills(services.ffmpeg, path, { ...shape!, durationMs: 8000 }, times);
  stills.forEach(({ rgb }, i) => {
    expect(apart(lookOf(rgb), lookOf(now[i]!)), `shot ${i}`).toBeLessThan(0.04);
  });

  // One undo takes back the film with its colours.
  await ana("POST", `/api/projects/${projectId}/undo`, {});
  expect(mainOf(await docOf(projectId))).toHaveLength(0);
});

test("a small edit, a film of one origin, and colours that were chosen stay as they are", async () => {
  const projectId = await newProject();
  claude.will([call("add_media", { file: "beach.mp4", how: "end", seconds: 3 })], ["There."]);
  const alone = await ask(projectId, "Add the beach");
  expect(alone.parts.map((p: { name?: string }) => p.name)).not.toContain("match_shots");

  claude.will([call("add_media", { file: "face.jpg", how: "end", seconds: 1 })], ["There."]);
  const small = await ask(projectId, "Add her at the end, short");
  expect(small.parts.map((p: { name?: string }) => p.name)).not.toContain("match_shots");
  expect(colours(await docOf(projectId))).toEqual(
    colours(await docOf(projectId)).map(() => expect.objectContaining(PLAIN)),
  );

  // When somebody asks, also shots of one origin are matched, and to the clip that they name.
  const main = mainOf(await docOf(projectId));
  claude.will([call("match_shots", { like: main[1]!.id })], ["They match now."]);
  await ask(projectId, "Make these shots match");
  const [beach, face] = colours(await docOf(projectId));
  expect(beach).not.toMatchObject(PLAIN);
  expect(face).toMatchObject(PLAIN);
});
