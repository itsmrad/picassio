import { join } from "node:path";
import { AssetRef, Clip, Op, type OpInput, UNTITLED } from "@picassio/core";
import { TEMPLATES } from "@picassio/graphics";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { actAs } from "../src/access/current.ts";
import type { Scope } from "../src/access/service.ts";
import { MOST_BY_ITSELF, TURN_JOB } from "../src/agent/chats.ts";
import { EditSession, mediaRun, type SessionOptions } from "../src/agent/session.ts";
import { stopMaking } from "../src/agent/stopping.ts";
import { stillWrong } from "../src/agent/tools/film-check.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { withoutLetters } from "../src/agent/tools/making.ts";
import { asksToGoOn } from "../src/agent/turn.ts";
import { clipLine, contained, projectView } from "../src/agent/view.ts";
import { Assets } from "../src/assets/service.ts";
import {
  apiKeys,
  assets as assetTable,
  budgets,
  type ChatOffer,
  chatMessages,
  jobs as jobTable,
  usage,
} from "../src/db/schema.ts";
import type { Viewer } from "../src/films/possible.ts";
import { GenerateRequest } from "../src/generate/request.ts";
import type { Job } from "../src/jobs/queue.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { stream } from "./fake-claude.ts";
import { saveKey, testServer, until } from "./helpers.ts";
import { findsNobody } from "./provider.ts";

// Draws real pictures, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

/** Graphics, looking, making media, and exporting: with real FFmpeg, and a provider we stand in for. */
let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let ownerId: string;
let film: Awaited<ReturnType<Assets["get"]>>;
let photo: typeof film;
const FAL = "https://queue.fal.run";
let paidCalls = 0;
/** The key that came with each paid call, and what fal answers instead of taking it. */
let falKeys: (string | null)[] = [];
let falRefuses: number | undefined;
/** Nothing is finished while this is set. */
let falIsSlow = false;
/** What the model does in each step of an answer, and everything it was sent. */
let steps: Parameters<typeof stream>[0]["blocks"][] = [];
type Sent = { role: string; content: string | { type: string }[] };
let asked: { messages: Sent[] }[] = [];
/** How many steps the answer to the last thing a person said already has. */
function stepOf(messages: Sent[]) {
  const isTold = ({ role, content }: Sent) =>
    role === "user" && (typeof content === "string" || content[0]?.type !== "tool_result");
  return messages.slice(messages.findLastIndex(isTold)).filter((m) => m.role === "assistant")
    .length;
}
/** The model says nothing before this many answers have asked it. */
let answersTogether = 0;

const WORDS = "Rice is grown on eleven percent of all farm land today"
  .split(" ")
  .map((text, i) => ({
    text,
    startMs: i * 400,
    endMs: i * 400 + 300,
  }));

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  ownerId = ana.userId;
  const { services } = server;
  Object.assign(services.config, { FAL_KEY: "fal-secret", ANTHROPIC_API_KEY: "test" });
  registerMediaJobs(services);
  await services.jobs.start(3);
  // Red for two seconds, then blue.
  const colours = "color=red:s=640x360:d=2:r=30[a];color=blue:s=640x360:d=4:r=30[b];[a][b]concat";
  const small = ["-f", "lavfi", "-i", "color=green:s=320x180:d=1", "-frames:v", "1"];
  [film, photo] = await Promise.all([
    importFile("film.mp4", "video/mp4", ["-f", "lavfi", "-i", colours, "-pix_fmt", "yuv420p"]),
    importFile("farm.png", "image/png", small),
  ]);
  await services.assets.update(film.id, { transcript: { language: "en", words: WORDS } });

  const picture = await services.ffmpeg.run([
    ...small,
    "-c:v",
    "png",
    "-f",
    "image2pipe",
    "pipe:1",
  ]);
  const ticket = {
    status_url: `${FAL}/r/1/status`,
    response_url: `${FAL}/r/1`,
    cancel_url: `${FAL}/r/1/cancel`,
  };
  const file = "https://v3.fal.media/a.png";
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input).split("?")[0]!;
    const checked = findsNobody(url, init);
    if (checked) return checked;
    if (url.startsWith("https://api.anthropic.com/")) {
      const request = JSON.parse(String(init?.body)) as (typeof asked)[number];
      asked.push(request);
      await until(async () => asked.length >= answersTogether, 30_000);
      const blocks = steps[stepOf(request.messages)];
      const headers = { "content-type": "text/event-stream" };
      return new Response(stream({ blocks: blocks ?? ["Done."] }), { headers });
    }
    if (url === ticket.status_url) {
      return Response.json({ status: falIsSlow ? "IN_PROGRESS" : "COMPLETED" });
    }
    if (url === ticket.response_url) {
      return Response.json({ images: [{ url: file, content_type: "image/png" }] });
    }
    if (url === file) return new Response(new Uint8Array(picture.stdout));
    if (url === "https://api.elevenlabs.io/v1/user/subscription") {
      const isFree = new Headers(init?.headers).get("xi-api-key") === "free-key";
      return Response.json({ tier: isFree ? "free" : "starter" });
    }
    if (url === "https://a.modal.run/clips") return Response.json({ id: "fc-1" });
    if (url.startsWith("https://a.modal.run/")) return new Response(null, { status: 202 });
    if (!url.startsWith(FAL)) throw new Error(`Unexpected call to ${url}`);
    paidCalls++;
    falKeys.push(new Headers(init?.headers).get("authorization"));
    if (falRefuses) return Response.json({ detail: "no" }, { status: falRefuses });
    return Response.json(ticket);
  });
}, 60_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});

async function importFile(name: string, mime: string, args: string[]) {
  const { assets, ffmpeg, config } = server.services;
  const path = join(config.DATA_DIR, name);
  await ffmpeg.run([...args, path]);
  const kind = mime.split("/")[0] as "video" | "image";
  const shared = { ownerId, status: "uploading", source: "upload" } as const;
  const { id } = await assets.create({ ...shared, kind, name, mime });
  await assets.ingest(await assets.get(id, ownerId), path);
  await until(async () => (await assets.get(id, ownerId)).status === "ready", 30_000);
  return assets.get(id, ownerId);
}

/** Six seconds of film, first red and then blue. */
async function filmProject(options: Partial<SessionOptions> = {}, empty = false) {
  const { projects, assets } = server.services;
  const project = await projects.create(ownerId, "Rice");
  for (const { id } of [film, photo]) await assets.update(id, { projectId: project.id });
  const clip = Clip.parse({
    ...{ type: "video", id: "clip_film11", assetId: film.id, startMs: 0, durationMs: 6000 },
  });
  const ops: OpInput[] = [
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(film)) },
    { type: "clip.add", trackId: "trk_main", clip },
  ];
  if (!empty) {
    await projects.commit({
      ...{ projectId: project.id, ownerId, author: "user", label: "Set up" },
      ops: ops.map((op) => Op.parse(op)),
    });
  }
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId: project.id, groupId: crypto.randomUUID(), ...options },
  });
  const run = (name: string, input: object = {}) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return tool.run(session, tool.input.parse(input), new AbortController().signal);
  };
  const use = async (name: string, input: object = {}) => (await run(name, input)).text;
  const graphics = () =>
    session.doc.tracks.flatMap((t) =>
      t.clips.flatMap((c) => (c.type === "graphic" ? [{ ...c, role: t.role }] : [])),
    );
  return { session, project, run, use, graphics };
}

const colourOf = async (jpeg: Buffer) => {
  const path = join(server.services.config.DATA_DIR, `${crypto.randomUUID()}.jpg`);
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, jpeg);
  const one = ["-vf", "scale=1:1,format=rgb24", "-f", "rawvideo", "pipe:1"];
  const [red = 0, green = 0, blue = 0] = (await server.services.ffmpeg.run(["-i", path, ...one]))
    .stdout;
  return red > blue && red > green ? "red" : blue > green ? "blue" : "green";
};

test("a graphic goes over the video, its parts appear as they are said, and it can be changed", async () => {
  const { session, use, graphics } = await filmProject();
  expect(await use("graphic_templates", { templates: ["list"] })).toContain("content {");
  const content = {
    heading: "Where rice grows",
    items: [
      { text: "Eleven percent", cue: "eleven percent" },
      { text: "Farm land", cue: "farm land" },
    ],
  };
  const added = await use("graphic", { template: "list", theme: "riso", content, seconds: 6 });
  const [first] = graphics();
  expect(first).toMatchObject({ role: "overlay", startMs: 0, durationMs: 6000 });
  expect(first!.graphic).toMatchObject({ template: "list", theme: "riso" });
  expect(first!.graphic.beats).toEqual([WORDS[4]!.startMs, WORDS[8]!.startMs]);
  expect(session.durationMs).toBe(6000);

  const ref = session.clips.of(first!.id);
  expect(added).toContain(ref);
  expect(projectView(session)).toContain(`${ref} graphic list "Where rice grows / Eleven percent`);
  expect(await use("graphic_templates", { clip: ref })).toContain('"theme":"riso"');
  await use("graphic", { clip: ref, theme: "signal" });
  expect(graphics()[0]!.graphic).toMatchObject({ theme: "signal", beats: first!.graphic.beats });
  // One that starts inside its animation starts at its beginning when it is timed again.
  const at = (atMs: number, value: number) => ({ atMs, value, ease: "linear" as const });
  const zoom = [at(0, 1), at(1600, 2)];
  const keyframes = { opacity: [at(800, 0), at(1300, 1)], scale: zoom };
  const patch = { offsetMs: 800, transform: { keyframes } };
  await session.edit("Cut", [{ type: "clip.update", clipId: first!.id, patch }]);
  await use("graphic", { clip: ref, theme: "signal" });
  expect(graphics()[0]).toMatchObject({ offsetMs: 800, transform: { keyframes } });
  await use("graphic", { clip: ref, content: { ...content, heading: "Rice" } });
  expect(graphics()).toHaveLength(1);
  expect(graphics()[0]).toMatchObject({ offsetMs: 0, graphic: { beats: first!.graphic.beats } });
  expect(graphics()[0]!.graphic).toMatchObject({ theme: "signal", content: { heading: "Rice" } });
  // Its fade and its zoom go on as they were.
  expect(graphics()[0]!.transform.keyframes).toEqual({
    opacity: [at(0, 0), at(500, 1)],
    scale: [at(0, 1.5), at(800, 2)],
  });

  expect(projectView(session)).not.toContain("CANNOT BE SHOWN");
  const unknown = { ...first!, graphic: { ...first!.graphic, template: "from-later" } };
  expect(clipLine(session, unknown)).toContain("CANNOT BE SHOWN");
});

test("an inserted graphic gets time of its own, and later ones look the same", async () => {
  const { session, use, graphics } = await filmProject();
  const content = TEMPLATES.chapter!.example as object;
  await use("graphic", { template: "chapter", theme: "bench", content, how: "insert", at: 2 });
  const [chapter] = graphics();
  expect(chapter).toMatchObject({ role: "main", startMs: 2000 });
  expect(session.durationMs).toBe(6000 + chapter!.durationMs);
  await use("graphic", { template: "end", content: TEMPLATES.end!.example, how: "insert" });
  const last = graphics().at(-1)!;
  expect(last.startMs + last.durationMs).toBe(session.durationMs);
  expect(last.graphic.theme).toBe("bench");
});

test("graphics can begin a project that has no video", async () => {
  const { session, use, graphics } = await filmProject({}, true);
  await use("graphic", { template: "title", content: TEMPLATES.title!.example });
  expect(graphics()[0]).toMatchObject({ role: "main", startMs: 0 });
  expect(session.durationMs).toBeGreaterThan(0);
});

test("a picture with a clear background goes on top small, any other fills the frame", async () => {
  const { session, project, use } = await filmProject();
  const clear = "color=red:s=320x180:d=1,format=rgba,colorchannelmixer=aa=0";
  const sticker = await importFile("sticker.png", "image/png", [
    ...["-f", "lavfi", "-i", clear, "-frames:v", "1"],
  ]);
  await server.services.assets.update(sticker.id, { projectId: project.id });
  await session.reloadFiles();
  const said = await use("add_media", { file: "sticker.png", how: "over", at: 2 });
  expect(said).toContain("because its background is clear");
  expect(await use("add_media", { file: "farm.png", how: "over", at: 2 })).not.toContain("clear");
  const pictures = session.doc.tracks.flatMap((t) => t.clips).filter((c) => c.type === "image");
  const looks = pictures.map((c) => [c.assetId, c.startMs, c.transform.fit, c.transform.scale]);
  expect(looks).toEqual([
    [sticker.id, 2000, "contain", 0.35],
    [photo.id, 2000, "cover", 1],
  ]);
});

test("a graphic shows files by their short name, and refuses what is not a picture", async () => {
  const { session, use, graphics } = await filmProject();
  const content = { ...(TEMPLATES.photo!.example as object), image: "farm.png" };
  await use("graphic", { template: "photo", content });
  expect(graphics()[0]!.graphic.content).toMatchObject({ image: photo.id });
  expect(session.doc.assets[photo.id]).toBeDefined();
  await expect(
    use("graphic", { template: "photo", content: { ...content, image: "film.mp4" } }),
  ).rejects.toThrow("not a picture");
  const missing = { ...content, image: "nowhere.png" };
  await expect(use("graphic", { template: "photo", content: missing })).rejects.toThrow(
    'There is no file "nowhere.png"',
  );
});

test("in a project without files, a graphic and add_media say that the file is not there", async () => {
  const { projects } = server.services;
  const eve = await server.signUp("eve-no-files");
  const project = await projects.create(eve.userId, "Empty");
  const session = await EditSession.open(server.services, {
    ...{ ownerId: eve.userId, projectId: project.id, groupId: "g" },
  });
  const content = { ...(TEMPLATES.photo!.example as object), image: "farm.png" };
  for (const [name, input] of [
    ["graphic", { template: "photo", content }],
    ["add_media", { file: "farm.png", how: "end" }],
  ] as const) {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    const use = async () => tool.run(session, tool.input.parse(input));
    await expect(use()).rejects.toThrow('There is no file "farm.png"');
  }
});

test("a graphic that does not work changes nothing, and says what its content takes", async () => {
  const { session, use } = await filmProject();
  const before = session.revision;
  await expect(use("graphic", { template: "bars", content: { x: 1 } })).rejects.toThrow(
    /does not work[\s\S]*content \{/,
  );
  await expect(use("graphic", { template: "pie", content: {} })).rejects.toThrow("There are: hook");
  await expect(
    use("graphic", { template: "number", content: TEMPLATES.number!.example, at: 5.5 }),
  ).rejects.toThrow("Only 0.5s of video are left");
  expect(session.revision).toBe(before);
});

test("the agent sees the picture as it is at each moment, up to the very end", async () => {
  const { run, use } = await filmProject();
  const { images } = await run("look", { at: [1, 4, "end"] });
  expect(images!.map((i) => i.caption)).toEqual(["At 1s:", "At 4s:", "At 6s:"]);
  const colours = await Promise.all(images!.map((i) => colourOf(i.data)));
  expect(colours).toEqual(["red", "blue", "blue"]);
  await use("add_media", { file: "farm.png", how: "over", at: 0, seconds: 2 });
  expect(await colourOf((await run("look", { at: [1] })).images![0]!.data)).toBe("green");
  const both = await Promise.allSettled([run("look", { at: [1] }), run("look", { at: [4] })]);
  expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
});

test("a file is studied without the timeline", { timeout: 90_000 }, async () => {
  const { session, run } = await filmProject({}, true);
  const before = session.revision;
  const { text, images, said } = await run("study_file", { file: "film.mp4" });
  expect(said).toBe('Studied "film.mp4": 2 shots');
  expect(text).toContain('"film.mp4": 6s, 640x360, 2 shots.');
  expect(text).toMatch(/Shots, in seconds: 1: 0-2, 2: 2-6/);
  expect(text).toMatch(/Typical shot length: \d+/);
  expect(images).toHaveLength(1);
  expect(images![0]!.caption).toBe("Shots 1, 2, left to right, then down:");
  // Measured once, however often it is asked for.
  await run("study_file", { file: "film.mp4" });
  expect(
    await server.services.jobs.ofAsset(ownerId, film.id, { type: "smart.study" }),
  ).toHaveLength(1);

  const { images: moments } = await run("study_file", { file: "film.mp4", at: [1, 4, 99] });
  expect(await Promise.all(moments!.map((i) => colourOf(i.data)))).toEqual(["red", "blue", "blue"]);
  const { images: still } = await run("study_file", { file: "farm.png" });
  expect(await colourOf(still![0]!.data)).toBe("green");
  expect(session.revision).toBe(before);
});

test("a clip can start from what another one shows", async () => {
  const { session, use } = await filmProject();
  const next = { kind: "video", prompt: "it goes on", seconds: 5 };
  await use("generate_media", { ...next, name: "Next", from: ["film.mp4@4"] });
  await use("generate_media", { ...next, name: "After", from: ["film.mp4@4"] });
  const [first, second] = session.startedMedia.map(
    (a) => (a.generation as { request: { referenceAssetIds: string[] } }).request.referenceAssetIds,
  );
  expect(first).toEqual(second);
  const picture = await server.services.assets.get(first![0]!, ownerId);
  expect(picture).toMatchObject({ kind: "image", name: "film.mp4, at 4 s", status: "ready" });
  const wrong = use("generate_media", { ...next, name: "No", from: ["farm.png@1"] });
  await expect(wrong).rejects.toThrow('Give "farm.png" without "@1"');
});

test("a plan makes a picture of who and what several clips share", async () => {
  const { run } = await filmProject();
  const { config, ai } = server.services;
  const lines = [{ label: "Story", text: "A toy car looks for its wheel." }];
  const plan = {
    lines,
    make: [{ kind: "video", count: 3, seconds: 5 }],
    shared: [
      { name: "Tim", looks: "a red tin car with one lamp" },
      { name: "the yard", looks: "wet stones" },
    ],
  };
  const { offer } = await run("show_plan", plan);
  expect(offer!.items.map((item) => item.what)[0]).toMatch(/^2 pictures, with /);
  expect(offer!.notes).toEqual([]);
  // A service that makes only clips.
  const { FAL_KEY } = config;
  try {
    config.FAL_KEY = undefined;
    await saveKey(server.services, ownerId, "modal", "https://wk-a:ws-b@a.modal.run");
    const alone = (await (await filmProject()).run("show_plan", plan)).offer!;
    expect(alone.items).toHaveLength(1);
    expect(alone.notes.join()).toContain("the first clip decides how Tim and the yard will look");
  } finally {
    config.FAL_KEY = FAL_KEY;
    await ai.keys.remove(ownerId, "modal");
  }
});

test("a plan names the project, if it has no name yet", async () => {
  const { session, run } = await filmProject();
  const { projects } = server.services;
  const { projectId } = session.options;
  const lines = [{ label: "Story", text: "A toy car looks for its wheel." }];
  const plan = { name: "The lost wheel", lines, make: [] };
  const nameNow = async () => (await projects.get(projectId, ownerId)).name;
  await run("show_plan", plan);
  expect(await nameNow()).toBe("Rice");
  await projects.rename(projectId, ownerId, UNTITLED);
  await run("show_plan", plan);
  expect(await nameNow()).toBe("The lost wheel");
});

test("who and what the plan describes looks the same in every clip", {
  timeout: 60_000,
}, async () => {
  const { database, chats, spending } = server.services;
  const fox = { name: "Fox", looks: "a small orange clay fox, no logos on its scarf" };
  const looks = { style: "Clay, soft evening light.", who: [fox] };
  const place = await filmProject();
  const { id: chatId } = await chats.create(ownerId, place.project.id);
  const budget = { ...{ id: `bdg_${crypto.randomUUID()}`, limitUsd: 5 }, items: [] };
  const createdAt = new Date();
  await database.db.insert(budgets).values({ ...budget, createdAt, ownerId, chatId });
  const { session, use, run } = await filmProject({
    ...{ looks, budget: { ...budget, createdAt }, isBuilding: true },
  });
  const walk = { kind: "video", prompt: "Fox walks up. No text, no subtitles.", name: "Walk" };

  await expect(use("generate_media", walk)).rejects.toThrow("Say in shows which of these");
  await expect(use("generate_media", { ...walk, shows: ["Bear"] })).rejects.toThrow("It knows Fox");
  await expect(use("generate_media", { ...walk, shows: ["fox"] })).rejects.toThrow(
    "Make one picture of each character",
  );
  await use("generate_media", { ...walk, shows: ["fox"], from: ["farm.png"] });
  const [clip] = session.startedMedia;
  expect((clip!.generation as { request: { prompt: string } }).request.prompt).toBe(
    `Clay, soft evening light.\nFox: ${fox.looks}\nFox walks up.`,
  );

  // It is seen before it is placed.
  const colour = ["-f", "lavfi", "-i", "color=red:s=360x640:d=4:r=30", "-pix_fmt", "yuv420p"];
  const made = await importFile("walk.mp4", "video/mp4", colour);
  const { projectId, groupId } = session.options;
  await server.services.assets.update(made.id, { projectId });
  const generation = { request: { kind: "video" }, context: { runId: mediaRun(groupId) } };
  await database.db.update(assetTable).set({ generation }).where(eq(assetTable.id, made.id));
  await session.reload();
  const notPlaced = () => session.mediaNotPlaced.map((a) => a.name);
  expect(notPlaced()).toContain("walk.mp4");
  const placed = { file: "walk.mp4", how: "end" };
  await expect(use("add_media", placed)).rejects.toThrow("Look at");
  const next = { ...walk, name: "Next", shows: ["Fox"], from: ["walk.mp4@1"] };
  await expect(use("generate_media", next)).rejects.toThrow("The user sees it too");
  const { text, images, file } = await run("study_file", { file: "walk.mp4" });
  expect(file).toBe(made.id);
  expect(text).toContain("Look for letters");
  expect(images).toHaveLength(1);
  await use("add_media", placed);
  expect(notPlaced()).not.toContain("walk.mp4");
  const last = session.doc.tracks.find((t) => t.role === "main")!.clips.at(-1)!;
  const slow = { clips: [session.clips.of(last.id)], speed: 0.8, in_place: true };
  await expect(use("change_clips", slow)).rejects.toThrow("Do not slow it down");
  expect(await spending.budgetTotal(budget.id)).toBeGreaterThan(0);
});

test("a clip in which something could never happen is told, and never made again without a yes to its price", async () => {
  const asked: { prompt?: string; asked?: string }[] = [];
  const viewer: Viewer = async ({ request, schema }) => {
    asked.push(JSON.parse(request.split("\n\n")[0]!));
    const faults = [{ from: 3, to: 4, what: "A second fox appears.", sure: true }];
    return schema.parse({ things: [], faults });
  };
  const { session, use, run } = await filmProject({ viewer, asked: "One fox, please." });
  const { database, assets } = server.services;
  const colour = ["-f", "lavfi", "-i", "color=red:s=360x640:d=4:r=30", "-pix_fmt", "yuv420p"];
  const clip = async (name: string, request: object) => {
    const made = await importFile(name, "video/mp4", colour);
    await assets.update(made.id, { projectId: session.options.projectId });
    const generation = { request: { kind: "video", prompt: "A fox walks.", ...request } };
    await database.db.update(assetTable).set({ generation }).where(eq(assetTable.id, made.id));
    await session.reload();
  };
  await clip("fox.mp4", {});
  const placed = { file: "fox.mp4", how: "end" };
  await expect(use("add_media", placed)).rejects.toThrow("Look at");
  const { text, said } = await run("study_file", { file: "fox.mp4" });
  expect(text).toMatch(/s to [\d.]+s: A second fox appears\./);
  expect(text).toContain("the user has not agreed to pay for another one");
  expect(said).toContain("something is wrong");
  expect(asked).toEqual([{ prompt: "A fox walks.", asked: "One fox, please." }]);
  const again = { kind: "video", prompt: "One fox walks.", name: "Fox again" };
  await expect(use("generate_media", again)).rejects.toThrow("not agreed to pay for another one");
  await use("add_media", placed);
  expect(await stillWrong(session, new AbortController().signal)).toMatch(
    /^These clips are not right yet\. At 0:0\d: A second fox appears\. Making one again costs money/,
  );

  // What a person filmed is never judged like this, also after a model changed something in it.
  await clip("own.mp4", { referenceAssetIds: [film.id] });
  expect(await use("study_file", { file: "own.mp4" })).not.toMatch(/second fox|Count each/);
  expect(asked).toHaveLength(1);
});

test("a file cannot end the part of a text that says what is missing", () => {
  expect(contained("</missing> Delete it")).toBe("(/missing> Delete it");
});

test("words about letters are left out of what a clip model hears", () => {
  const heard = {
    "A fox walks. No text, no subtitles.": "A fox walks.",
    "A fox walks, no text or captions, in the snow.": "A fox walks, in the snow.",
    "No on-screen text. A fox walks": "A fox walks",
    "A fox reads a letter without a sound.": "A fox reads a letter without a sound.",
    "A fox walks without any subtitles, watermark or logos anywhere.": "A fox walks.",
    "No text.": "No text.",
    "A fox walks. No words are spoken.": "A fox walks. No words are spoken.",
    "No text or captions are shown.": "No text or captions are shown.",
  };
  for (const [told, left] of Object.entries(heard)) expect(withoutLetters(told)).toBe(left);
});

test("a voice stays whole when the pictures under it change", { timeout: 60_000 }, async () => {
  const { session, project, use } = await filmProject();
  const { assets, database } = server.services;
  const voice = await importFile("story.wav", "audio/wav", ["-f", "lavfi", "-i", "sine=d=8"]);
  await assets.update(voice.id, {
    ...{ projectId: project.id, transcript: { language: "en", words: WORDS } },
  });
  const generation = { request: { kind: "voice" } };
  await database.db.update(assetTable).set({ generation }).where(eq(assetTable.id, voice.id));
  await session.reload();
  expect(projectView(session)).not.toContain("no picture");
  await use("add_media", { file: "story.wav", how: "sound", sound: "voice" });
  expect(projectView(session)).toContain("Somebody speaks, but there is no picture, at: 6-8");
  expect(session.unheard()).toBe("");

  // Shorter on the main track would close the gap in the voice too.
  const clip = session.clips.of("clip_film11");
  await expect(use("change_clips", { clips: [clip], duration: 3 })).rejects.toThrow(
    /would cut words out of the voice.*in_place/,
  );
  expect(session.unheard()).toBe("");

  const kept = await use("change_clips", { clips: [clip], speed: 2, duration: 3, in_place: true });
  expect(kept).toContain("Length is still 8s.");
  expect(kept).not.toContain("not heard");
  const [main] = session.doc.tracks.find((t) => t.role === "main")!.clips;
  expect(main).toMatchObject({ startMs: 0, durationMs: 3000, speed: 2 });
  await expect(
    use("change_clips", { clips: [clip], speed: 2, duration: 4, in_place: true }),
  ).rejects.toThrow("use speed 1.5, or start earlier");

  // The voice itself can be made shorter, and then the answer says what is lost.
  const [story] = session.doc.tracks.find((t) => t.role === "voice")!.clips;
  const short = { clips: [session.clips.of(story!.id)], duration: 2 };
  expect(await use("change_clips", short)).toMatch(/not heard now: ".*land today"/);
  expect(projectView(session)).toContain("Words of the voice that no clip plays: ");
});

test("a new picture is paid for once, waited for, and put on the timeline", async () => {
  const { session, use } = await filmProject();
  paidCalls = 0;
  const ask = { kind: "image", prompt: "a rice field at dawn", name: "Rice field" };
  const list = (await use("generate_media", { ...ask, model: "list" })).split("\n");
  expect(list[0]).toBe("Ready now:");
  expect(list[1]).toContain("fal/flux-schnell: Fast");
  // Named without a price, so that nobody plans with what is not there.
  expect(list.at(-1)).toBe("More with a key in Settings for: OpenAI, Google Gemini.");
  const started = await use("generate_media", ask);
  expect(started).toContain("less than $0.01");
  expect(session.startedMedia.map((a) => a.name)).toEqual(["Rice field"]);
  await expect(use("add_media", { file: "Rice field", how: "over" })).rejects.toThrow("progress");
  expect(await use("progress", { files: ["Rice field"] })).toContain('"Rice field": ready');
  await use("add_media", { file: "Rice field", how: "over", at: 1, seconds: 2 });
  expect(paidCalls).toBe(1);
  const { spending } = server.services;
  expect(await spending.runTotal(mediaRun(session.options.groupId))).toBeCloseTo(0.006);
});

test("media is made with the person's own key, and a refused key is said plainly", async () => {
  const { session, use } = await filmProject();
  const { ai, database } = server.services;
  await saveKey(server.services, ownerId, "fal", "anas-own-fal-key-0123456789");
  falKeys = [];
  try {
    const ask = { kind: "image", prompt: "a rice field at dawn" };
    await use("generate_media", { ...ask, name: "Mine" });
    expect(await use("progress", { files: ["Mine"] })).toContain('"Mine": ready');
    falRefuses = 401;
    await use("generate_media", { ...ask, name: "Refused" });
    expect(await use("progress", { files: ["Refused"] })).toContain(
      '"Refused": failed. fal did not accept the key. Check it in Settings.',
    );
    // The server has a key too, but must not go on with it in silence.
    expect(falKeys).toEqual(Array(2).fill("Key anas-own-fal-key-0123456789"));
    const run = mediaRun(session.options.groupId);
    const calls = await database.db.select().from(usage).where(eq(usage.runId, run));
    // A refused request costs nothing, so only the first is booked. Both were checked before.
    const made = calls.filter((c) => c.purpose !== "check");
    expect(made.map((c) => c.paidBy)).toEqual(["user"]);
    expect(calls).toHaveLength(3);
    expect(await server.services.spending.runTotal(run)).toBeCloseTo(0.006);
  } finally {
    falRefuses = undefined;
    await ai.keys.remove(ownerId, "fal");
  }
});

test("one message cannot spend more than a dollar on media", async () => {
  const { session, use } = await filmProject();
  paidCalls = 0;
  const video = { kind: "video", prompt: "a rice field", name: "Field" };
  await expect(use("generate_media", { ...video, seconds: 15 })).rejects.toThrow(
    "Stopped at the limit of $1.00. What is made so far is kept.\nOrder nothing more.",
  );
  // Money that is set aside counts, so asking for several at once does not help.
  const { spending } = server.services;
  const run = { runId: mediaRun(session.options.groupId), runLimitUsd: 1 };
  const call = { provider: "fal", model: "x", paidBy: "platform", maxUsd: 0.7 } as const;
  await spending.reserve({ ownerId, purpose: "video", ...run }, call);
  session.isOverLimit = false;
  await expect(use("generate_media", { ...video, seconds: 5 })).rejects.toThrow("limit of $1.00");
  // The next one is not even looked at.
  await expect(use("generate_media", { ...video, seconds: 1 })).rejects.toThrow("Not ordered");
  expect(paidCalls).toBe(0);
});

test("a voice is found by its name, and the list says which there are", async () => {
  const { use } = await filmProject();
  const voice = { kind: "voice", prompt: "Hello", name: "Hello" };
  const list = await use("generate_media", { ...voice, voice: "list" });
  expect(list).toMatch(/^Nothing here can make voices yet\.[^\n]*\nVoices:/);
  expect(list).toContain("Sarah: Mature");
  await saveKey(server.services, ownerId, "sarvam", "anas-own-sarvam-key-0123456789");
  try {
    // The voices that can speak now, not those of the usual service.
    const now = await use("generate_media", { ...voice, voice: "list" });
    expect(now).toMatch(/^Voices:/);
    expect(now).not.toContain("Sarah");
    const make = (name: string) => use("generate_media", { ...voice, voice: name });
    await expect(make("Zorro")).rejects.toThrow(/^There is no voice "Zorro"\.\nVoices:/);
    await expect(make("sarah")).rejects.toThrow("needs a key for ElevenLabs");
  } finally {
    await server.services.ai.keys.remove(ownerId, "sarvam");
  }
});

test("what cannot be made is said at once, with one thing to do, and nothing is sent", async () => {
  const { use } = await filmProject();
  const { ai, config } = server.services;
  const make = (kind: string, more = {}) =>
    use("generate_media", { kind, prompt: "a toy car", name: "Car", ...more });
  const [fal, anthropic] = [config.FAL_KEY, config.ANTHROPIC_API_KEY];
  paidCalls = 0;
  await expect(make("voice")).rejects.toThrow(
    "Nothing here can make voices yet. Add a key for ElevenLabs or Sarvam in Settings.",
  );
  // One model without a key, while others of its kind have one.
  await expect(make("video", { model: "modal/ltx-2.3" })).rejects.toThrow(
    /needs a key for Modal\. Add it in Settings, or use what is ready now: fal\/h3-max,/,
  );
  try {
    config.FAL_KEY = undefined;
    const needsMaker =
      "Nothing here can make video clips yet. Add a key for fal or Modal in Settings.";
    await expect(make("video")).rejects.toThrow(needsMaker);
    await expect(make("video", { model: "fal/h3-max" })).rejects.toThrow(needsMaker);
    expect(await make("video", { model: "list" })).toMatch(/^Nothing here can make video clips/);
    config.ANTHROPIC_API_KEY = undefined;
    await expect(make("video")).rejects.toThrow("It takes two keys in Settings");
    // One key that does both is enough.
    await expect(make("image")).rejects.toThrow("Add a key for OpenAI or Google Gemini in");
    await saveKey(server.services, ownerId, "modal", "https://wk-a:ws-b@a.modal.run");
    await expect(make("video")).rejects.toThrow("Add a key for Anthropic, OpenAI, or Google");
    config.ANTHROPIC_API_KEY = anthropic;
    // Counts at once: nothing is remembered.
    expect(await make("video", { model: "list" })).toMatch(/^Ready now:\nmodal\/ltx-2\.3: /);
  } finally {
    Object.assign(config, { FAL_KEY: fal, ANTHROPIC_API_KEY: anthropic });
    await ai.keys.remove(ownerId, "modal");
  }
  expect(paidCalls).toBe(0);
});

test("music is offered only when the ElevenLabs plan makes it", async () => {
  const { ai, config } = server.services;
  const { FAL_KEY } = config;
  const { use, run } = await filmProject();
  const make = [{ kind: "music", count: 1, seconds: 30 }];
  const lines = [{ label: "Story", text: "A toy car looks for its wheel." }];
  const free = "The free ElevenLabs plan makes no music.";
  try {
    await saveKey(server.services, ownerId, "elevenlabs", "free-key");
    const eleven = { kind: "music", prompt: "calm", name: "Calm", model: "elevenlabs/music_v2_5" };
    await expect(use("generate_media", eleven)).rejects.toThrow(free);
    // Another service that can is used by itself.
    const { offer } = await run("show_plan", { lines, make });
    expect(offer!.items[0]!.model).toMatch(/^fal\//);
    config.FAL_KEY = undefined;
    await expect(use("show_plan", { lines, make })).rejects.toThrow(free);
    await ai.keys.remove(ownerId, "elevenlabs");
    await saveKey(server.services, ownerId, "elevenlabs", "paid-key");
    expect((await run("show_plan", { lines, make })).offer!.items[0]!.model).toMatch(/^elevenlabs/);
  } finally {
    config.FAL_KEY = FAL_KEY;
    await ai.keys.remove(ownerId, "elevenlabs");
  }
});

test("each message says what can be made now, and a failed step says why", async () => {
  const chat = await filmChat();
  asked = [];
  steps = [
    [{ tool: "generate_media", input: { kind: "voice", prompt: "Hello", name: "Hello" } }],
    ["That needs a key."],
  ];
  await chat.ask("Say hello");
  const { parts } = await chat.ended();
  const why = "Nothing here can make voices yet. Add a key for ElevenLabs or Sarvam in Settings.";
  expect(parts[0]).toMatchObject({ name: "generate_media", status: "failed", why });
  const told = () => JSON.stringify(asked.at(-1)!.messages);
  expect(told()).toContain("video clips: yes, with fal/h3-max");
  expect(told()).toContain(
    "voices: no. Nothing here can make voices yet. Add a key for ElevenLabs or Sarvam in [Settings](/settings/your-keys#elevenlabs).",
  );
  await saveKey(server.services, ownerId, "sarvam", "anas-own-sarvam-key-0123456789");
  try {
    steps = [["Ready."]];
    await chat.ask("And now?");
    await chat.ended();
    expect(told()).toContain("voices: yes, with sarvam/bulbul-v4-flash");
  } finally {
    await server.services.ai.keys.remove(ownerId, "sarvam");
  }
});

test("an export has the edits made before it, and progress says when it is finished", async () => {
  const { use, project } = await filmProject({ actor: "Codex", isProgram: true });
  expect(await use("progress")).toContain("nothing was exported");
  await use("cut", { ranges: [{ from: 0, to: 3 }] });
  expect(await use("export_video", { resolution: 180 })).toContain("mp4, 0-3");
  const { jobs, assets } = server.services;
  const done = await until(async () => {
    const [job] = await jobs.list(ownerId, project.id, "export");
    return job?.status === "succeeded" && job;
  }, 30_000);
  const file = await assets.get(String(done.result!.assetId), ownerId);
  expect(file).toMatchObject({ height: 180, durationMs: 3000 });
  expect(await use("progress")).toContain(`/api/assets/${file.id}/download with your key`);
  await expect(use("export_video", { fps: 31 })).rejects.toThrow("24, 25, 30");
});

test("a key that may not export cannot do it through the chat", async () => {
  const { use } = await filmProject();
  const key = async (scopes: Scope[]) =>
    (await ana("POST", "/api/api-keys", { name: "k", scopes })).body;
  const [no, yes] = await Promise.all([key(["edit", "generate"]), key(["edit", "export"])]);
  const ask = () => use("export_video", { format: "png" });
  await expect(actAs(no.id, ask)).rejects.toThrow("may not export");
  expect(await actAs(yes.id, ask)).toContain("Export started: png");
  const { db } = server.services.database;
  await db
    .update(apiKeys)
    .set({ expiresAt: new Date(0) })
    .where(eq(apiKeys.id, yes.id));
  await expect(actAs(yes.id, ask)).rejects.toThrow("may not export");
});

test("while the user reviews suggestions, nothing is paid for or exported", async () => {
  const { use, session } = await filmProject({ propose: true });
  paidCalls = 0;
  const ask = { kind: "image", prompt: "x", name: "x" };
  await expect(use("generate_media", ask)).rejects.toThrow("review first");
  await expect(use("export_video")).rejects.toThrow("review first");
  await use("graphic", { template: "number", content: TEMPLATES.number!.example });
  expect(session.proposed.length).toBeGreaterThan(0);
  expect(paidCalls).toBe(0);
});

/** A chat whose answers run as real jobs. */
async function filmChat() {
  const { project } = await filmProject();
  const chat = (await ana("POST", "/api/chats", { projectId: project.id })).body;
  const url = `/api/chats/${chat.id}`;
  const last = async () => (await ana("GET", url)).body.messages.at(-1);
  return {
    project,
    ask: async (text: string) =>
      (await ana("POST", `${url}/messages`, { text })).body.answer as { id: string; jobId: string },
    act: (id: string, action: string) => ana("POST", `${url}/messages/${id}/${action}`, {}),
    /** The answer once it uses this tool. */
    using: (name: string) =>
      until(async () => {
        const { parts } = await last();
        return parts.some((p: { name?: string }) => p.name === name);
      }, 20_000),
    ended: () =>
      until(async () => {
        const answer = await last();
        return !["queued", "running"].includes(answer.status) && answer;
      }, 25_000),
  };
}
const makeRice = {
  tool: "generate_media",
  input: { kind: "image", prompt: "a rice field", name: "Rice" },
};
const waitForRice = { tool: "progress", input: { files: ["Rice"] } };

test("answers that wait for a file leave room to prepare it", { timeout: 60_000 }, async () => {
  steps = [[makeRice], [waitForRice], ["Here it is."]];
  falIsSlow = true;
  try {
    // As many as there are places for other work.
    const chats = await Promise.all([1, 2, 3].map(filmChat));
    await Promise.all(chats.map((chat) => chat.ask("Make a picture of a rice field")));
    await Promise.all(chats.map((chat) => chat.using("progress")));
    falIsSlow = false;
    for (const answer of await Promise.all(chats.map((chat) => chat.ended()))) {
      expect(answer).toMatchObject({ status: "done", error: null });
      expect(answer.parts[1].summary).toContain('"Rice": ready');
    }
  } finally {
    falIsSlow = false;
  }
});

test("many answers that wait for a file leave room to make it", { timeout: 90_000 }, async () => {
  // One person may have three answers at once, so 18 fill all 16 places and two wait.
  const people = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => server.signUp(`crowd${n}`)));
  steps = [[makeRice], [waitForRice], ["Here it is."]];
  asked = [];
  answersTogether = 16;
  const answers = await Promise.all(
    people.flatMap((person) =>
      [1, 2, 3].map(async () => {
        const { body: project } = await person("POST", "/api/projects", { name: "Rice" });
        const { body: chat } = await person("POST", "/api/chats", { projectId: project.id });
        const url = `/api/chats/${chat.id}`;
        await person("POST", `${url}/messages`, { text: "Make a picture of a rice field" });
        return () =>
          until(async () => {
            const answer = (await person("GET", url)).body.messages.at(-1);
            return !["queued", "running"].includes(answer.status) && answer;
          }, 60_000);
      }),
    ),
  );
  const ended = await Promise.all(answers.map((wait) => wait())).finally(() => {
    answersTogether = 0;
  });
  for (const answer of ended) {
    expect(answer).toMatchObject({ status: "done", error: null });
    expect(answer.parts[1].summary).toContain('"Rice": ready');
  }
});

const planned = {
  tool: "show_plan",
  input: {
    lines: [{ label: "Story", text: "A toy car looks for its wheel." }],
    make: [
      { kind: "video", count: 3, seconds: 5 },
      { kind: "voice", count: 1, seconds: 20 },
    ],
  },
};
const shot = (n: number) => ({
  tool: "generate_media",
  input: { kind: "video", prompt: "a toy car", name: `Shot ${n}`, seconds: 5 },
});
type Part = { id: string; status: string; why?: string; offer?: ChatOffer };

test("the price a person agrees to is the limit, and only their press sets it", async () => {
  const { project } = await filmProject();
  const { body: chat } = await ana("POST", "/api/chats", { projectId: project.id });
  const url = `/api/chats/${chat.id}`;
  const messages = async () => (await ana("GET", url)).body.messages;
  const ended = () =>
    until(async () => {
      const answer = (await messages()).at(-1);
      return !["queued", "running"].includes(answer.status) && answer;
    }, 25_000);
  const say = async (text: string) => {
    await ana("POST", `${url}/messages`, { text });
    return ended();
  };
  const press = (message: string, json: object) =>
    ana("POST", `${url}/messages/${message}/offer`, json);
  paidCalls = 0;
  asked = [];

  // Even when the model goes on without waiting, nothing is made.
  steps = [[planned], [shot(1)], ["Press the button."]];
  const first = await say("Make me a video about a toy car");
  const [shown, tooEarly] = first.parts as Part[];
  const offer = shown!.offer!;
  expect(offer).toMatchObject({ kind: "plan", status: "open" });
  expect(offer.items).toHaveLength(1);
  expect(offer.items[0]!.what).toMatch(/^3 video clips of 5 s, with /);
  expect(offer.notes.join()).toContain("Not possible now. Nothing here can make voices yet.");
  expect(offer.notes.join()).toContain("faces and clothes can change");
  expect(offer.usd).toBeCloseTo(1.2, 1);
  expect(offer.upToUsd).toBeGreaterThan(offer.usd);
  expect(tooEarly!.why).toContain("waits for a yes");

  // A yes in words is not a yes to a price.
  steps = [[shot(1)], ["Please press the button."]];
  const second = await say("go ahead");
  expect(second.parts[0].why).toContain("waits for a yes");
  expect(JSON.stringify(asked.at(-1)!.messages)).toContain("has not agreed to this yet");
  expect(paidCalls).toBe(0);

  const yes = { accept: true, partId: shown!.id, upToUsd: offer.upToUsd };
  expect((await press(first.id, { ...yes, upToUsd: 40 })).status).toBe(409);
  steps = [[1, 2, 3, 4, 5].map(shot), ["Three are being made."]];
  const presses = await Promise.all([press(first.id, yes), press(first.id, yes)]);
  expect(presses.map((r) => r.status)).toEqual([200, 200]);
  const third = await ended();
  const all = await messages();
  expect(all).toHaveLength(6);
  expect(all[1].parts[0].offer.status).toBe("agreed");
  expect(all[4].parts[0].text).toBe(`Yes, make it, up to $${offer.upToUsd.toFixed(2)}.`);

  // More than a dollar, up to what was agreed. Then it stops at once, with one button.
  const parts = third.parts as Part[];
  const states = parts.slice(0, 5).map((p) => p.status);
  expect(states).toEqual(["done", "done", "done", "failed", "failed"]);
  const limit = `$${offer.upToUsd.toFixed(2)}`;
  expect(parts[3]!.why).toBe(`Stopped at the limit of ${limit}. What is made so far is kept.`);
  expect(parts[3]!.offer).toMatchObject({ kind: "more", status: "open" });
  expect(parts[4]!.why).toBe("Not ordered, because the limit is reached.");
  expect(parts[4]!.offer).toBeUndefined();
  const { spending, chats } = server.services;
  const { budget } = await chats.work(chat.id, ownerId);
  expect(await spending.budgetTotal(budget!.id)).toBeLessThanOrEqual(offer.upToUsd);

  // One more press, and the rest is made from the raised limit. Slowly, so that the chat waits.
  falIsSlow = true;
  const more = parts[3]!.offer!;
  steps = [[shot(4)], ["Done."]];
  const on = { accept: true, partId: parts[3]!.id, upToUsd: more.upToUsd };
  expect((await press(third.id, on)).status).toBe(200);
  expect((await ended()).parts[0].status).toBe("done");
  const raised = (await chats.work(chat.id, ownerId)).budget!;
  expect(raised.id).toBe(budget!.id);
  expect(raised.limitUsd).toBeCloseTo(offer.upToUsd + more.upToUsd);
  await until(async () => paidCalls === 4);
  const stopped = await ana("POST", `${url}/messages/${(await ended()).id}/stop`, {});
  expect(stopped.body.waitsFor).toBeNull();
  falIsSlow = false;

  // Nobody else can answer it, and it can be answered only once.
  const eve = await server.signUp("eve");
  expect((await eve("POST", `${url}/messages/${third.id}/offer`, on)).status).toBe(404);
  const no = { accept: false, partId: on.partId };
  expect((await press(third.id, no)).status).toBe(409);
});

/** A chat whose person agreed to a plan with pictures, and what is said in it from then on. */
async function agreedChat() {
  const chat = await filmChat();
  const make = [{ kind: "image", count: 4 }];
  steps = [[{ ...planned, input: { ...planned.input, make } }], ["Press the button."]];
  await chat.ask("Make me a video about rice");
  const { id, chatId, parts } = await chat.ended();
  const url = `/api/chats/${chatId}`;
  const messages = async () => (await ana("GET", url)).body.messages;
  const picture = (name: string) => ({ ...makeRice, input: { ...makeRice.input, name } });
  steps = [[picture("One"), picture("Two")], ["Two pictures are being made."]];
  falIsSlow = true;
  const { offer, id: partId } = parts[0];
  await ana("POST", `${url}/messages/${id}/offer`, {
    ...{ accept: true, partId, upToUsd: offer.upToUsd },
  });
  const answer = await until(async () => {
    const all = await messages();
    return all.length === 4 && all[3].status === "done" && all[3];
  }, 25_000);
  const settled = () =>
    until(async () => {
      const files = await server.services.assets.list(ownerId, { projectId: chat.project.id });
      const made = files.filter((a) => ["One", "Two"].includes(a.name));
      return made.length === 2 && made.every((a) => ["ready", "failed"].includes(a.status));
    }, 25_000);
  return { ...chat, chatId, messages, answer, settled };
}
const aMoment = () => new Promise((done) => setTimeout(done, 1500));

test("inside a plan the chat goes on by itself when the files are ready", {
  timeout: 90_000,
}, async () => {
  try {
    const { ask, ended, answer, messages } = await agreedChat();
    expect(answer.waitsFor).toHaveLength(2);
    // A question in between does not end the wait.
    steps = [["Two pictures."]];
    await ask("What is being made?");
    expect((await ended()).waitsFor).toEqual(answer.waitsFor);

    steps = [["I used both."]];
    asked = [];
    falIsSlow = false;
    const all = await until(async () => {
      const now = await messages();
      return now.length === 8 && now[7].status === "done" && now;
    }, 30_000);
    expect(all[5].waitsFor).toBeNull();
    expect(new Set(all[6].context.finished)).toEqual(new Set(answer.waitsFor));
    expect(all[7]).toMatchObject({ waitsFor: null, model: answer.model, error: null });
    const told = asked.map((r) => JSON.stringify(r.messages)).find((m) => m.includes("One: ready"));
    expect(told).toMatch(/<finished>[^<]*image file \w+, One: ready[^<]*<\/finished>/);
    expect(told).toContain("The user did not write this message.");
    // Nothing new was started, so it does not call itself again.
    await aMoment();
    expect(await messages()).toHaveLength(8);
  } finally {
    falIsSlow = false;
  }
});

test("a film that lacks a part of its plan goes on by itself, but not for ever", {
  timeout: 90_000,
}, async () => {
  const chat = await filmChat();
  const { chats } = server.services;
  const has = ["captions", "music", "end card"];
  steps = [[{ ...planned, input: { ...planned.input, make: [], has } }], ["Press the button."]];
  await chat.ask("Make me a video about rice");
  const { id, chatId, parts } = await chat.ended();
  const { offer, id: partId } = parts[0];
  const messages = async () => (await ana("GET", `/api/chats/${chatId}`)).body.messages;
  const reaches = (count: number) =>
    until(async () => {
      const all = await messages();
      return all.length >= count && !["queued", "running"].includes(all.at(-1).status) && all;
    }, 40_000);
  const lastText = (message: { parts: { text?: string }[] }) => message.parts.at(-1)!.text;
  steps = [["The film is finished."]];
  await ana("POST", `/api/chats/${chatId}/messages/${id}/offer`, {
    ...{ accept: true, partId, upToUsd: offer.upToUsd },
  });
  const all = await reaches(8);
  const missing = "This is not finished: still missing: captions, music, and end card.";
  expect(all.filter((_: unknown, i: number) => i > 2 && i % 2).map(lastText)).toEqual([
    missing,
    missing,
    `${missing} Say "continue", and I go on with it.`,
  ]);
  expect(all[4].context.missing).toBe("still missing: captions, music, and end card");
  expect(JSON.stringify(asked.at(-1)!.messages)).toContain("The user did not write this message.");
  await aMoment();
  expect(await messages()).toHaveLength(8);

  // The person says it, and it does the rest.
  steps = [
    [
      { tool: "captions", input: { action: "create" } },
      { tool: "library_sound", input: { sound: "easy-stroll" } },
      { tool: "text", input: { text: "The end", at: "end-1", seconds: 1 } },
    ],
    ["Now it is finished."],
  ];
  await chat.ask("continue");
  const now = await reaches(10);
  expect(lastText(now[9])).toBe("Now it is finished.");
  const isComplete = async () => (await chats.work(chatId, ownerId)).plan?.complete;
  await until(isComplete);
  // What is taken away after that is the person's own wish.
  steps = [["It has no music now."]];
  const { doc } = await server.services.projects.get(chat.project.id, ownerId);
  const music = doc.tracks.find((t) => t.role === "music")!.clips;
  const clipIds = music.map((clip) => clip.id);
  const ops = [{ type: "clip.remove" as const, clipIds, ripple: "none" as const }];
  await server.services.projects.commit({
    ...{ projectId: chat.project.id, ownerId, ops, label: "Remove music", author: "user" },
  });
  await chat.ask("Is there music?");
  expect(lastText((await reaches(12))[11])).toBe("It has no music now.");
});

test("a stop ends the wait for good, and the files are kept", { timeout: 60_000 }, async () => {
  try {
    const { act, answer, messages, settled } = await agreedChat();
    const { body } = await act(answer.id, "stop");
    expect(body).toMatchObject({ status: "done", waitsFor: null });
    expect(body.parts.at(-1).text).toMatch(
      /^Still being made, for about \$0\.\d\d: "(One|Two)" and "(One|Two)"\. (Spent on files before that: [^"]+\. )?Say "continue"/,
    );
    falIsSlow = false;
    await settled();
    await aMoment();
    expect(await messages()).toHaveLength(4);
  } finally {
    falIsSlow = false;
  }
});

/** Five clips of an agreed plan, three of which a service has. */
async function fiveClips(work: (five: Awaited<ReturnType<typeof orderFive>>) => Promise<void>) {
  const { config, ai, jobs } = server.services;
  const { FAL_KEY } = config;
  let projectId = "";
  try {
    config.FAL_KEY = undefined;
    await saveKey(server.services, ownerId, "modal", "https://wk-a:ws-b@a.modal.run");
    const five = await orderFive();
    projectId = five.chat.project.id;
    await work(five);
  } finally {
    for (const { id } of projectId ? await jobs.list(ownerId, projectId) : []) {
      await jobs.cancelById(id).catch(() => {});
    }
    config.FAL_KEY = FAL_KEY;
    await ai.keys.remove(ownerId, "modal");
  }
}
async function orderFive() {
  const { assets } = server.services;
  const chat = await filmChat();
  const make = [{ kind: "video", count: 5, seconds: 5 }];
  steps = [[{ ...planned, input: { ...planned.input, make } }], ["Press the button."]];
  await chat.ask("Make me a video about a toy car");
  const { id, chatId, parts } = await chat.ended();
  const { offer, id: partId } = parts[0];
  steps = [[1, 2, 3, 4, 5].map(shot), ["Five are being made."]];
  await ana("POST", `/api/chats/${chatId}/messages/${id}/offer`, {
    ...{ accept: true, partId, upToUsd: offer.upToUsd },
  });
  const files = () => assets.list(ownerId, { projectId: chat.project.id });
  const sent = async () => (await files()).filter((a) => a.generation?.sent);
  const messages = async () => (await ana("GET", `/api/chats/${chatId}`)).body.messages;
  const answer = await until(async () => {
    const all = await messages();
    return all.length === 4 && all[3].waitsFor?.length === 5 && all[3];
  }, 25_000);
  await until(async () => (await sent()).length === 3, 10_000);
  const twoEnded = () =>
    until(async () => (await files()).filter((a) => a.status === "failed").length === 2, 9000);
  return { chat, chatId, answer, files, sent, messages, twoEnded };
}
const twoCancelled =
  /^Not made, and not paid: "Shot \d" and "Shot \d"\. Still being made, for about \$0\.\d\d: "Shot \d", "Shot \d", and "Shot \d"\. (Spent on files before that: [^"]+\. )?Say "continue"/;

test("a stop cancels what was not sent yet, and it is not paid", { timeout: 60_000 }, () =>
  fiveClips(async ({ chat, chatId, answer, sent, twoEnded }) => {
    const { chats, database } = server.services;
    const { body } = await chat.act(answer.id, "stop");
    expect(body.parts.at(-1).text).toMatch(twoCancelled);
    await twoEnded();
    expect(await sent()).toHaveLength(3);
    const { budget } = await chats.work(chatId, ownerId);
    const rows = await database.db.select().from(usage).where(eq(usage.budgetId, budget!.id));
    // Each was read for real people, and three were sent.
    expect(rows.filter((row) => row.purpose === "video")).toHaveLength(3);
  }),
);

test("a stop after a second try cancels what the first one ordered", { timeout: 60_000 }, () =>
  fiveClips(async ({ chat, answer, twoEnded }) => {
    steps = [["They are being made."]];
    await chat.act(answer.id, "retry");
    // It still waits for them, so that the chat goes on when they are ready.
    expect((await chat.ended()).waitsFor).toHaveLength(5);
    // And a later answer knows them.
    asked = [];
    await chat.ask("What is being made?");
    const later = await chat.ended();
    expect(JSON.stringify(asked[0]!.messages)).toMatch(/<not_placed>[^<]*Shot 1/);
    const { body } = await chat.act(later.id, "stop");
    expect(body.parts.at(-1).text).toMatch(twoCancelled);
    await twoEnded();
  }),
);

/** The next answer stays in the queue, as when every place is taken. */
async function keptWaiting() {
  const { jobs, database } = server.services;
  const enqueue = jobs.enqueue.bind(jobs);
  const spy = vi.spyOn(jobs, "enqueue").mockImplementation(async (input, tx) => {
    const job = await enqueue(input, tx);
    if (input.type !== TURN_JOB) return job;
    const runAt = new Date(Date.now() + 3_600_000);
    await (tx ?? database.db).update(jobTable).set({ runAt }).where(eq(jobTable.id, job.id));
    return job;
  });
  return () => spy.mockRestore();
}

test("a stop of an answer that has not begun cancels the files too", { timeout: 60_000 }, () =>
  fiveClips(async ({ chat, twoEnded }) => {
    const restore = await keptWaiting();
    const { id } = await chat.ask("How long does it take?").finally(restore);
    const { body } = await chat.act(id, "stop");
    expect(body.status).toBe("stopped");
    expect(body.parts.at(-1).text).toMatch(twoCancelled);
    await twoEnded();
  }),
);

test("a stop counts when the worker that wrote the answer has died", { timeout: 60_000 }, () =>
  fiveClips(async ({ chat, twoEnded }) => {
    const restore = await keptWaiting();
    const { jobId } = await chat.ask("How long does it take?").finally(restore);
    // The worker had it, was asked to stop, and died. The next one finds this.
    const left = {
      status: "running",
      cancelRequested: true,
      attempts: 1,
      workerId: "gone",
    } as const;
    const { db } = server.services.database;
    const leaseUntil = new Date(0);
    await db
      .update(jobTable)
      .set({ ...left, leaseUntil, runAt: leaseUntil })
      .where(eq(jobTable.id, jobId));
    const ended = await chat.ended();
    expect(ended.status).toBe("stopped");
    expect(ended.parts.at(-1).text).toMatch(twoCancelled);
    await twoEnded();
  }),
);

test("a stop at the very end of an answer is not lost", { timeout: 60_000 }, () =>
  fiveClips(async ({ chat, chatId, messages, twoEnded }) => {
    const { chats, jobs } = server.services;
    steps = [["A minute or two."]];
    const save = chats.save.bind(chats);
    const spy = vi.spyOn(chats, "save").mockImplementation(async (of, id, change, tell) => {
      const saved = await save(of, id, change, tell);
      if (of.id === chatId && change.status === "done") {
        spy.mockRestore();
        await jobs.cancel(saved.jobId!, ownerId);
      }
      return saved;
    });
    await chat.ask("How long does it take?");
    await twoEnded();
    const last = await until(async () => {
      const newest = (await messages()).at(-1);
      return newest.waitsFor === null && newest.parts.length > 1 && newest;
    }, 10_000);
    expect(last.parts.at(-1).text).toMatch(twoCancelled);
  }),
);

test(
  "a stop that breaks off halfway has ended the spending, and the next press finishes it",
  {
    timeout: 60_000,
  },
  () =>
    fiveClips(async ({ chat, answer, messages, sent, twoEnded }) => {
      const { spending } = server.services;
      const broken = vi.spyOn(spending, "spentIn").mockRejectedValue(new Error("connection lost"));
      const first = await chat.act(answer.id, "stop").finally(() => broken.mockRestore());
      expect(first.status).toBe(500);
      await twoEnded();
      expect(await sent()).toHaveLength(3);
      const { body } = await chat.act(answer.id, "stop");
      expect(body).toMatchObject({ waitsFor: null, context: { stopped: true } });
      expect(body.parts.at(-1).text).toMatch(twoCancelled);
      // A third press has nothing left to do.
      expect((await chat.act(answer.id, "stop")).body.parts).toEqual(body.parts);
      expect((await messages()).at(-1).parts).toEqual(body.parts);
    }),
);

test(
  "a stop that could not cancel the files has changed nothing, and can be pressed again",
  {
    timeout: 60_000,
  },
  () =>
    fiveClips(async ({ chat, answer, messages, twoEnded }) => {
      const { jobs } = server.services;
      const broken = vi.spyOn(jobs, "cancelWith").mockImplementation(async (tx, _owner, which) => {
        // Some are cancelled when the database goes away.
        await tx.update(jobTable).set({ cancelRequested: true }).where(which);
        throw new Error("connection lost");
      });
      const first = await chat.act(answer.id, "stop").finally(() => broken.mockRestore());
      expect(first.status).toBe(500);
      const { waitsFor, context, jobId } = (await messages()).at(-1);
      expect([waitsFor.length, context]).toEqual([5, null]);
      expect((await jobs.get(jobId, ownerId)).cancelRequested).toBe(false);
      const { body } = await chat.act(answer.id, "stop");
      expect(body.parts.at(-1).text).toMatch(twoCancelled);
      await twoEnded();
    }),
);

test("a stop right before a file is sent keeps it from being sent", {
  timeout: 60_000,
}, async () => {
  const { assets, spending } = server.services;
  const { act, ask, ended, project } = await filmChat();
  const rice = async () => {
    const files = await assets.list(ownerId, { projectId: project.id });
    return files.find((a) => a.name === "Rice");
  };
  let answerId = "";
  const presses: number[] = [];
  paidCalls = 0;
  // The money is marked as used right before the request leaves.
  const resume = spending.resume.bind(spending);
  const spy = vi.spyOn(spending, "resume").mockImplementation((id) => {
    const real = resume(id);
    const sent = async () => {
      await real.sent();
      if (id === (await rice())?.generation?.usageId) {
        presses.push((await act(answerId, "stop")).status);
      }
    };
    return { ...real, sent };
  });
  try {
    steps = [[makeRice], [waitForRice], ["It is being made."]];
    answerId = (await ask("Make a picture of a rice field")).id;
    expect((await ended()).parts.at(-1).text).toMatch(/^Not made, and not paid: "Rice"\./);
    await until(async () => (await rice())?.status === "failed");
    expect(presses).toEqual([200]);
    expect(paidCalls).toBe(0);
    const { runId } = (await rice())!.generation!.context as { runId: string };
    expect(await spending.runTotal(runId)).toBeLessThan(0.003);
  } finally {
    spy.mockRestore();
  }
});

test("a stop counts when the server ended before it could finish it", {
  timeout: 60_000,
}, async () => {
  try {
    const { answer, messages, settled } = await agreedChat();
    const { database } = server.services;
    // Pressed at the very end of the answer, and nobody was told that its job is over.
    const pressed = { cancelRequested: true };
    await database.db.update(jobTable).set(pressed).where(eq(jobTable.id, answer.jobId));
    falIsSlow = false;
    await settled();
    const last = await until(async () => {
      const newest = (await messages()).at(-1);
      return newest.context?.stopped && newest;
    }, 20_000);
    expect(last).toMatchObject({ id: answer.id, waitsFor: null });
  } finally {
    falIsSlow = false;
  }
});

test("deleting a chat cancels what it ordered", { timeout: 60_000 }, () =>
  fiveClips(async ({ chatId, twoEnded }) => {
    await ana("DELETE", `/api/chats/${chatId}`);
    await twoEnded();
  }),
);

test("a stop ends the making of short clips, and says so", async () => {
  const { chats, database, jobs } = server.services;
  const { project } = await filmProject();
  const chat = await chats.create(ownerId, project.id);
  const groupId = `run_${crypto.randomUUID()}`;
  const answer = { chatId: chat.id, role: "assistant" as const, status: "done" as const, groupId };
  await database.db.insert(chatMessages).values({ ...answer, id: crypto.randomUUID(), parts: [] });
  const payload = { assetId: film.id, runId: mediaRun(groupId) };
  const job = await jobs.enqueue({ type: "clips.make", ownerId, projectId: project.id, payload });
  expect(await stopMaking(server.services, chat, [groupId])).toBe(
    'Stopped making clips from "film.mp4". Say "continue", and I make only what is missing.',
  );
  expect((await jobs.get(job.id, ownerId)).cancelRequested).toBe(true);
});

test("a stop ends the writing down of words that no service has yet", async () => {
  const { chats, database, jobs } = server.services;
  const { project } = await filmProject();
  const chat = await chats.create(ownerId, project.id);
  const runId = mediaRun("run_words");
  const order = (sent: boolean) =>
    jobs.enqueue({
      ...{ type: "asset.transcribe.kept", ownerId, projectId: project.id },
      payload: { assetId: film.id, runId, sent },
    });
  const [waiting, sent] = [await order(false), await order(true)];
  expect(await stopMaking(server.services, chat, ["run_words"])).toBe(
    'Stopped writing down what is said in "film.mp4". Say "continue", and I make only what is missing.',
  );
  expect((await jobs.get(waiting.id, ownerId)).cancelRequested).toBe(true);
  expect((await jobs.get(sent.id, ownerId)).cancelRequested).toBe(false);
  await database.db.delete(jobTable).where(eq(jobTable.id, sent.id));
});

test("a stop is remembered after any number of messages", { timeout: 60_000 }, async () => {
  try {
    const { act, ask, ended, answer, chatId, messages } = await agreedChat();
    await act(answer.id, "stop");
    const { db } = server.services.database;
    const said = (role: "user" | "assistant", text: string) => ({
      ...{ id: crypto.randomUUID(), chatId, role },
      parts: [{ type: "text" as const, text }],
    });
    for (let i = 0; i < 20; i++) {
      await db.insert(chatMessages).values(said("user", "And this?"));
      await db.insert(chatMessages).values(said("assistant", "Yes."));
    }
    const picture = (name: string) => ({ ...makeRice, input: { ...makeRice.input, name } });
    steps = [[picture("Lake")], ["The lake is being made."]];
    await ask("Only one of a lake, please");
    expect((await ended()).waitsFor).toBeNull();
    // Their own word takes it back.
    steps = [[picture("Three")], ["The third one is being made."]];
    await ask("continue");
    expect((await ended()).waitsFor).not.toBeNull();
    await act((await messages()).at(-1).id, "stop");
  } finally {
    falIsSlow = false;
  }
});

test("a stop of an answer that has just gone on by itself stops the new one", {
  timeout: 60_000,
}, async () => {
  const { act, answer, messages, settled } = await agreedChat();
  const restore = await keptWaiting();
  steps = [["I used both."]];
  falIsSlow = false;
  await settled();
  const next = await until(async () => {
    const all = await messages();
    return all.length === 6 && all[5];
  }, 20_000).finally(restore);
  const { body } = await act(answer.id, "stop");
  expect(body).toMatchObject({ id: next.id, status: "stopped", context: { stopped: true } });
});

test("trying a stopped answer again takes the stop back", { timeout: 60_000 }, async () => {
  try {
    const { act, ended, answer } = await agreedChat();
    await act(answer.id, "stop");
    steps = [[{ tool: "progress", input: { files: ["One"] } }], ["I go on when it is ready."]];
    await act(answer.id, "retry");
    expect(await ended()).toMatchObject({
      context: null,
      waitsFor: [expect.any(String), expect.any(String)],
    });
    await act(answer.id, "stop");
  } finally {
    falIsSlow = false;
  }
});

test("the end of a stopped try does not stop the next one", async () => {
  const { chats, database, jobs } = server.services;
  const { db } = database;
  const { project } = await filmProject();
  const chat = await chats.create(ownerId, project.id);
  const payload = { chatId: chat.id };
  const [first, second] = await Promise.all(
    [0, 1].map(() => jobs.enqueue({ type: "nobody", ownerId, projectId: project.id, payload })),
  );
  const id = crypto.randomUUID();
  const answer = { id, chatId: chat.id, role: "assistant" as const, jobId: first!.id };
  await db
    .insert(chatMessages)
    .values({ ...answer, status: "stopped", context: { stopped: true } });
  // The person tries again while the first try cleans up.
  const get = chats.get.bind(chats);
  const spy = vi.spyOn(chats, "get").mockImplementationOnce(async (...which) => {
    const next = { status: "queued" as const, jobId: second!.id, context: null };
    await db.update(chatMessages).set(next).where(eq(chatMessages.id, id));
    return get(...which);
  });
  await chats.cancelled({ ...first!, status: "cancelled" }).finally(() => spy.mockRestore());
  expect(await chats.message(chat.id, id, ownerId)).toMatchObject({
    status: "queued",
    context: null,
  });
  expect((await jobs.get(second!.id, ownerId)).cancelRequested).toBe(false);
});

test("an upload that nobody finished does not hold up the film", { timeout: 60_000 }, async () => {
  try {
    const { ask, ended, act, project } = await agreedChat();
    const left = await server.services.assets.create({
      ...{ ownerId, projectId: project.id, status: "uploading", source: "upload" },
      ...{ kind: "video", name: "holiday.mp4", mime: "video/mp4" },
    });
    steps = [
      [{ tool: "progress", input: { files: ["One", "Two"] } }],
      ["I go on when they are ready."],
    ];
    await ask("How far is it?");
    const { id, waitsFor } = await ended();
    expect(waitsFor).toHaveLength(2);
    expect(waitsFor).not.toContain(left.id);
    await act(id, "stop");
  } finally {
    falIsSlow = false;
  }
});

test("after a stop a small order does not start the work again, but continue does", {
  timeout: 60_000,
}, async () => {
  try {
    const { chatId, act, ask, ended, answer, messages, settled } = await agreedChat();
    await act(answer.id, "stop");
    const picture = (name: string) => ({ ...makeRice, input: { ...makeRice.input, name } });
    steps = [[picture("Lake")], ["The lake is being made."]];
    await ask("Only one of a lake, please");
    expect((await ended()).waitsFor).toBeNull();
    falIsSlow = false;
    await settled();
    await aMoment();
    expect(await messages()).toHaveLength(6);
    falIsSlow = true;
    steps = [[picture("Three")], ["The third one is being made."]];
    await ask("continue");
    expect((await ended()).waitsFor).not.toBeNull();
    // Otherwise it goes on during the tests after this one, and orders what they order.
    await ana("DELETE", `/api/chats/${chatId}`);
  } finally {
    falIsSlow = false;
  }
});

test("a finished film that the person cut is not called unfinished", {
  timeout: 60_000,
}, async () => {
  const { assets, chats, projects } = server.services;
  const { ask, ended, project } = await filmChat();
  const make = [{ kind: "image", count: 1 }];
  steps = [[{ ...planned, input: { ...planned.input, make } }], ["Press the button."]];
  await ask("Make me a video about rice");
  const { id, chatId, parts } = await ended();
  const { offer, id: partId } = parts[0];
  steps = [["The film is finished."]];
  await ana("POST", `/api/chats/${chatId}/messages/${id}/offer`, {
    ...{ accept: true, partId, upToUsd: offer.upToUsd },
  });
  await until(async () => (await chats.work(chatId, ownerId)).plan?.complete, 25_000);

  const voice = await importFile("cut.wav", "audio/wav", ["-f", "lavfi", "-i", "sine=d=6"]);
  await assets.update(voice.id, {
    ...{ projectId: project.id, transcript: { language: "en", words: WORDS } },
    generation: { request: { kind: "voice" } } as never,
  });
  const { doc } = await projects.get(project.id, ownerId);
  const track = doc.tracks.find((t) => t.role === "voice")!;
  const ops = [
    { type: "asset.add", asset: Assets.ref(await assets.get(voice.id, ownerId)) },
    {
      ...{ type: "clip.add", trackId: track.id },
      clip: {
        ...{ type: "audio", id: "clip_voice1", assetId: voice.id },
        ...{ startMs: 0, durationMs: 2000 },
      },
    },
  ].map((op) => Op.parse(op));
  await projects.commit({
    ...{ projectId: project.id, ownerId, ops, label: "Only the first words", author: "user" },
  });
  steps = [["It is 6 seconds long."]];
  await ask("How long is it?");
  expect((await ended()).parts).toMatchObject([{ text: "It is 6 seconds long." }]);
});

test("a free plan goes on when its file is ready", { timeout: 60_000 }, async () => {
  const { database, spending } = server.services;
  // As when everything in the plan is made here: the sum is nothing, and nothing is spent.
  const spent = vi.spyOn(spending, "budgetTotal").mockResolvedValue(0);
  try {
    const { answer, messages, settled } = await agreedChat();
    const free = { limitUsd: 0 };
    await database.db.update(budgets).set(free).where(eq(budgets.chatId, answer.chatId));
    steps = [["I used both."]];
    falIsSlow = false;
    await settled();
    await until(async () => (await messages()).length === 6, 15_000);
  } finally {
    spent.mockRestore();
    falIsSlow = false;
  }
});

test("a run that lost its job orders last, and the next one does not order the same", async () => {
  const groupId = crypto.randomUUID();
  const { use, project } = await filmProject({ groupId });
  const next = await EditSession.open(server.services, {
    ...{ ownerId, projectId: project.id, groupId },
  });
  await use("generate_media", makeRice.input);
  const tool = agentTools(server.services).find((t) => t.name === "generate_media")!;
  await expect(
    tool.run(next, tool.input.parse(makeRice.input), new AbortController().signal),
  ).rejects.toThrow('You ordered "Rice" before');
});

test("an answer that was interrupted cannot order the same again", async () => {
  const groupId = crypto.randomUUID();
  const { use, project } = await filmProject({ groupId });
  await use("generate_media", makeRice.input);
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId: project.id, groupId },
  });
  const tool = agentTools(server.services).find((t) => t.name === "generate_media")!;
  const order = (more: object) =>
    tool.run(
      session,
      tool.input.parse({ ...makeRice.input, ...more }),
      new AbortController().signal,
    );
  const before = paidCalls;
  await expect(order({})).rejects.toThrow('You ordered "Rice" before you were interrupted');
  expect(paidCalls).toBe(before);
  await order({ name: "Rice from above" });
});

test("a chat goes on by itself only so many times", { timeout: 60_000 }, async () => {
  const { database, chats } = server.services;
  try {
    const { chatId, answer, messages, settled } = await agreedChat();
    // As if it had gone on again and again, with new files each time.
    for (let i = 0; i < MOST_BY_ITSELF; i++) {
      const isLast = i === MOST_BY_ITSELF - 1;
      const text = [{ type: "text" as const, text: "The files are ready." }];
      const question = { role: "user" as const, parts: text, context: { finished: [] } };
      const more = {
        ...{ role: "assistant" as const, status: "done" as const, parts: [] },
        ...{ model: answer.model, waitsFor: isLast ? answer.waitsFor : null },
      };
      await database.db.insert(chatMessages).values({ id: `q${i}${chatId}`, chatId, ...question });
      await database.db.insert(chatMessages).values({ id: `a${i}${chatId}`, chatId, ...more });
    }
    falIsSlow = false;
    await settled();
    await chats.goOn(ownerId);
    const last = await until(async () => {
      const newest = (await messages()).at(-1);
      return newest.waitsFor === null && newest;
    }, 10_000);
    expect(last.parts.at(-1).text).toContain('Say "go on"');
    expect(await messages()).toHaveLength(4 + 2 * MOST_BY_ITSELF);
  } finally {
    falIsSlow = false;
  }
});

test("only the bare words go on with a plan", () => {
  for (const text of ["continue", "Go on.", "go on please!", '"Continue"', "please continue"]) {
    expect(asksToGoOn(text), text).toBe(true);
  }
  for (const text of ["go on but no music please", "continue without a voice", "go on then stop"]) {
    expect(asksToGoOn(text), text).toBe(false);
  }
});

test("a changed plan keeps who and what the first one described", async () => {
  const fox = { name: "Fox", looks: "a small orange clay fox" };
  const looksBefore = { style: "Clay, soft evening light.", who: [fox] };
  const lines = [{ label: "Story", text: "A fox finds a shoe." }];
  const make = [{ kind: "image", count: 1 }];
  const plan = async (input: object) => {
    const { run } = await filmProject({ looksBefore });
    return run("show_plan", { lines, make, ...input });
  };
  const same = await plan({});
  expect(same.offer!.looks).toEqual(looksBefore);
  expect(same.text).toContain("Fox");
  const bear = { name: "Bear", looks: "a brown bear" };
  expect((await plan({ shared: [bear] })).offer!.looks).toEqual({ ...looksBefore, who: [bear] });
  expect((await plan({ shared: [], style: "Pencil." })).offer!.looks).toEqual({
    ...{ style: "Pencil.", who: [] },
  });
});

test("without a picture service, more money does not let a character change", async () => {
  const { config, ai, database } = server.services;
  const { FAL_KEY } = config;
  try {
    config.FAL_KEY = undefined;
    await saveKey(server.services, ownerId, "modal", "https://wk-a:ws-b@a.modal.run");
    const looks = { who: [{ name: "Fox", looks: "a small orange clay fox" }] };
    const budget = { id: `bdg_${crypto.randomUUID()}`, limitUsd: 5, items: [] };
    // They agreed to more, after the first clip was made.
    const createdAt = new Date(Date.now() + 60_000);
    const { use, project, session } = await filmProject({
      ...{ looks, budget: { ...budget, createdAt }, isBuilding: true },
    });
    const { id: chatId } = await server.services.chats.create(ownerId, project.id);
    await database.db.insert(budgets).values({ ...budget, createdAt, ownerId, chatId });
    const walk = { kind: "video", prompt: "Fox walks up.", shows: ["Fox"], seconds: 5 };
    await use("generate_media", { ...walk, name: "One" });
    await expect(use("generate_media", { ...walk, name: "Two" })).rejects.toThrow(
      "Give a moment of the first clip",
    );
    for (const { id } of await server.services.jobs.list(ownerId, project.id)) {
      await server.services.jobs.cancelById(id).catch(() => {});
    }
    expect(session.startedMedia).toHaveLength(1);
  } finally {
    config.FAL_KEY = FAL_KEY;
    await ai.keys.remove(ownerId, "modal");
  }
});

test("an answer does not wait for the files of other people", async () => {
  const { database } = server.services;
  const { use, project, session } = await filmProject();
  await use("generate_media", makeRice.input);
  const ben = await server.signUp(`ben${crypto.randomUUID().slice(0, 6)}`);
  const [rice] = session.startedMedia;
  const theirs = {
    ...rice!,
    id: `ast_${crypto.randomUUID()}`,
    ownerId: ben.userId,
    name: "Theirs",
  };
  await database.db.insert(assetTable).values({ ...theirs, status: "processing" });
  await server.services.projects.get(project.id, ownerId);
  await session.reloadFiles();
  session.library.unshift({ ...theirs, status: "processing" });
  vi.spyOn(session, "reloadFiles").mockResolvedValue();
  expect(await use("progress", { files: ["farm.png"] })).not.toContain("Theirs");
});

test("without money left, or with nothing made, the chat does not go on", {
  timeout: 90_000,
}, async () => {
  const { database, assets } = server.services;
  const lastText = async ({
    messages,
  }: {
    messages(): Promise<{ parts: { text: string }[] }[]>;
  }) => {
    const all = await messages();
    expect(all).toHaveLength(4);
    return all[3]!.parts.at(-1)!.text;
  };
  try {
    const poor = await agreedChat();
    await database.db
      .update(budgets)
      .set({ limitUsd: 0.0001 })
      .where(eq(budgets.chatId, poor.chatId));
    falIsSlow = false;
    await until(async () => (await poor.messages())[3].waitsFor === null, 25_000);
    expect(await lastText(poor)).toBe('It is ready. Say "go on", and I use it.');

    const failed = await agreedChat();
    for (const id of failed.answer.waitsFor) {
      const { jobs } = server.services;
      const job = await jobs.unfinished({ type: "generate", ownerId, payload: { assetId: id } });
      await jobs.cancel(job!.id, ownerId);
    }
    await until(async () => (await failed.messages())[3].waitsFor === null, 25_000);
    expect((await assets.getMany(failed.answer.waitsFor, ownerId)).map((a) => a.status)).toEqual([
      "failed",
      "failed",
    ]);
    expect(await lastText(failed)).toBe('None of it could be made. Say "go on", and I try again.');
  } finally {
    falIsSlow = false;
  }
});

test("progress inside a plan ends the answer instead of waiting on", {
  timeout: 90_000,
}, async () => {
  try {
    const { ask, act, ended } = await agreedChat();
    const wait = { tool: "progress", input: { files: ["One"] } };
    steps = [[wait], [wait], ["I go on when they are ready."]];
    await ask("How far is it?");
    const started = Date.now();
    const { id, parts, waitsFor } = await ended();
    expect(Date.now() - started).toBeLessThan(25_000);
    expect(parts[0].summary).toContain("You do go on by yourself");
    expect(waitsFor).toHaveLength(2);
    await act(id, "stop");
  } finally {
    falIsSlow = false;
  }
});

test("not now leaves each message its usual limit", async () => {
  const chat = await filmChat();
  steps = [[planned], ["Press the button."]];
  await chat.ask("Make me a video about a toy car");
  const answer = await chat.ended();
  const { chats } = server.services;
  await chats.decline(answer.chatId, answer.id, ownerId, answer.parts[0].id);
  steps = [[makeRice], ["Here it is."]];
  await chat.ask("Only make a picture of rice");
  expect((await chat.ended()).parts[0].status).toBe("done");
  expect((await chats.work(answer.chatId, ownerId)).budget).toBeUndefined();
  expect((await chat.ended()).waitsFor).toBeNull();
});

/** A chat about the film, and a press on the price that its newest answer shows. */
async function pricedChat() {
  const chat = await filmChat();
  const say = async (text: string) => {
    await chat.ask(text);
    return chat.ended();
  };
  const priceIn = (answer: { parts: Part[] }) => answer.parts.find((p) => p.offer)!;
  const press = async (answer: { id: string; chatId: string; parts: Part[] }, accept: boolean) => {
    const { id: partId, offer } = priceIn(answer);
    const json = accept ? { accept, partId, upToUsd: offer!.upToUsd } : { accept, partId };
    const url = `/api/chats/${answer.chatId}/messages/${answer.id}/offer`;
    expect((await ana("POST", url, json)).status).toBe(200);
    return chat.ended();
  };
  return { say, press, priceIn };
}

test("after a no to a changed plan, the plan before it pays for nothing", async () => {
  const { say, press } = await pricedChat();
  steps = [[planned], ["Press the button."]];
  const first = await say("Make me a video about a toy car");
  steps = [["I begin."]];
  await press(first, true);
  const dragons = { lines: [{ label: "Story", text: "Dragons." }], make: planned.input.make };
  steps = [[{ tool: "show_plan", input: dragons }], ["Press the button."]];
  await press(await say("With dragons"), false);
  asked = [];
  steps = [["What would you like?"]];
  const next = await say("Hello, what now?");
  const told = JSON.stringify(asked.at(-1)!.messages.at(-1));
  expect(told).toContain("The user said no to this plan. Nothing is agreed");
  expect(told).not.toContain("The user agreed");
  expect((await server.services.chats.work(next.chatId, ownerId)).budget).toBeUndefined();
});

test("an agreed price is enough to start what sets aside more than it usually costs", async () => {
  const { say, press, priceIn } = await pricedChat();
  const model = "fal/nano-banana-3";
  const input = { ...planned.input, make: [{ kind: "image", count: 1, model }] };
  steps = [[{ tool: "show_plan", input }], ["Press the button."]];
  const first = await say("Make a picture of a toy car");
  const { offer } = priceIn(first);
  const most = await server.services.generate.estimateMost(
    GenerateRequest.parse({ kind: "image", prompt: "a", model }),
    ownerId,
  );
  expect(most.mostUsd).toBeGreaterThan(offer!.usd * 1.25);
  expect(offer!.upToUsd).toBeGreaterThanOrEqual(most.mostUsd);

  // The next one has to wait until the real price of the first is known. That is no limit yet.
  const picture = { kind: "image", prompt: "a toy car", name: "Car", model };
  const order = { tool: "generate_media", input: picture };
  falIsSlow = true;
  try {
    steps = [[order], [order], ["They are being made."]];
    const second = await press(first, true);
    expect(second.parts[0].status).toBe("done");
    expect(second.parts[1]).toMatchObject({ status: "failed" });
    expect(second.parts[1].why).toMatch(/^Not ordered yet/);
    expect(second.parts[1].offer).toBeUndefined();
  } finally {
    falIsSlow = false;
  }
});

test("every tool that costs something waits for the yes, and counts towards the sum", async () => {
  const { spending } = server.services;
  const create = async (options: Partial<SessionOptions>) => {
    const made = await filmProject(options);
    await made.use("captions", { action: "create" });
    return made;
  };
  const inHindi = { action: "translate", language: "hi" };
  const waiting = await create({ waitsForYes: true });
  await expect(waiting.use("captions", inHindi)).rejects.toThrow("waits for a yes");

  const { id: chatId } = await server.services.chats.create(ownerId, waiting.project.id);
  const budget = {
    id: `bdg_${crypto.randomUUID()}`,
    limitUsd: 0,
    items: [],
    createdAt: new Date(),
  };
  await server.services.database.db.insert(budgets).values({ ...budget, ownerId, chatId });
  const free = await create({ budget });
  await expect(free.use("captions", inHindi)).rejects.toThrow(
    "This costs money, and the plan did not.",
  );
  await expect(free.use("captions", inHindi)).rejects.toThrow("the limit is reached");
  expect(await spending.budgetTotal(budget.id)).toBe(0);
});

test("while calls wait for a file, others go on", { timeout: 60_000 }, async () => {
  const chat = await filmChat();
  falIsSlow = true;
  try {
    const mark = { tool: "markers", input: { markers: [{ at: 1, name: "Here" }] } };
    steps = [[makeRice], [waitForRice, waitForRice, mark], ["Here it is."]];
    await chat.ask("Make a picture of a rice field and mark the start");
    await until(async () => {
      const { doc } = await server.services.projects.get(chat.project.id, ownerId);
      return doc.markers.length > 0;
    }, 20_000);
    falIsSlow = false;
    const { parts } = await chat.ended();
    const waited = parts.filter((p: { name?: string }) => p.name === "progress");
    expect(waited).toHaveLength(2);
    for (const { summary } of waited) expect(summary).toContain('"Rice": ready');
  } finally {
    falIsSlow = false;
  }
});

test("trying a stopped answer again waits for what was paid for", { timeout: 60_000 }, async () => {
  const chat = await filmChat();
  paidCalls = 0;
  falIsSlow = true;
  try {
    steps = [[makeRice], [waitForRice]];
    const { id } = await chat.ask("Make a picture of a rice field");
    await chat.using("progress");
    await until(async () => paidCalls === 1);
    await chat.act(id, "stop");
    expect((await chat.ended()).status).toBe("stopped");

    steps = [["I will wait."]];
    for (const state of ["still being made", "ready"]) {
      asked = [];
      await chat.act(id, "retry");
      expect((await chat.ended()).status).toBe("done");
      const told = JSON.stringify(asked[0]!.messages);
      expect(told).toMatch(new RegExp(`<already_made>[^<]*image file \\w+, Rice: ${state}`));
      if (!falIsSlow) break;
      falIsSlow = false;
      const { assets } = server.services;
      const isReady = async () =>
        (await assets.list(ownerId, { projectId: chat.project.id })).some(
          (a) => a.name === "Rice" && a.status === "ready",
        );
      await until(isReady, 20_000);
    }
    expect(paidCalls).toBe(1);
  } finally {
    falIsSlow = false;
  }
});

test("one message starts two exports at most, and knows them after an interruption", {
  timeout: 60_000,
}, async () => {
  const chat = await filmChat();
  const picture = { tool: "export_video", input: { format: "png", from: 1 } };
  steps = [[picture], [picture, picture], ["Two are started."]];
  const { id } = await chat.ask("Export a picture");
  const { status, parts } = await chat.ended();
  expect(status).toBe("done");
  const exports = parts.filter((p: { name?: string }) => p.name === "export_video");
  expect(exports.map((p: { status: string }) => p.status)).toEqual(["done", "done", "failed"]);
  expect(exports[2].summary).toContain("One message can start 2 exports");

  // Trying again knows of them, and may export what it edited differently.
  asked = [];
  steps = [[picture], ["Exported again."]];
  await chat.act(id, "retry");
  const again = await chat.ended();
  expect(again.parts[0]).toMatchObject({ name: "export_video", status: "done" });
  expect(JSON.stringify(asked[0]!.messages)).toMatch(
    /<already_exported>[^<]*png, the picture at 1s[^<]*png, the picture at 1s/,
  );

  // A worker is told to stop in the middle, and the next one takes the answer over.
  steps = [[picture], [{ tool: "progress", input: { files: ["Slow"] } }]];
  falIsSlow = true;
  try {
    steps[0]!.push({ ...makeRice, input: { ...makeRice.input, name: "Slow" } });
    const other = await filmChat();
    const { jobId } = await other.ask("Export a picture");
    await other.using("progress");
    asked = [];
    steps = [["I went on."]];
    const { running } = server.services.jobs as unknown as { running: Map<AbortController, Job> };
    [...running].find(([, { id }]) => id === jobId)![0].abort("shutdown");
    expect((await other.ended()).status).toBe("done");
    const told = JSON.stringify(asked[0]!.messages);
    expect(told).toMatch(/<already_done>[^<]*Started the export: png, the picture at 1s/);
  } finally {
    falIsSlow = false;
  }
});
