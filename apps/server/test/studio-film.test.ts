import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { newId } from "@picassio/core";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { jobs, styleExamples, styles } from "../src/db/schema.ts";
import { AppError } from "../src/errors.ts";
import type { GenerateRequest } from "../src/generate/request.ts";
import { cameraMove } from "../src/studio/camera.ts";
import { cutLine, voicedOf } from "../src/studio/film.ts";
import { canMake, castPrompt, clipPrompt, framePrompt } from "../src/studio/medium.ts";
import type { Plan, Scene } from "../src/studio/plan.ts";
import { linesOf, slotsFor, withEditedWords } from "../src/studio/shots.ts";
import type { Recipe } from "../src/style/recipe.ts";
import { ANIME_SCENE, BLOCKY_JOKE } from "../src/style/recipe-examples.ts";
import { clipsOf, studioWorld } from "./studio-world.ts";

/** Videos made like a reference. Pictures, clips, and voices come from stand-ins: they are only colours. */

const world = studioWorld();
const { ana, get, project, provider, reach, replies, start } = world;

const kept = new Map<string, Promise<Buffer>>();
/** Files are made once, because every test needs many. */
const file = (what: "png" | "mp4" | "wav") => {
  const colour = (seconds: number) => ["-f", "lavfi", "-i", `color=c=teal:s=64x112:d=${seconds}`];
  const args = {
    png: [...colour(1), "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"],
    mp4: [...colour(5), "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "-"],
    wav: ["-f", "lavfi", "-i", "sine=duration=1", "-f", "wav", "-"],
  }[what];
  const made = kept.get(what) ?? world.services.ffmpeg.run(args).then((r) => r.stdout as Buffer);
  kept.set(what, made);
  return made;
};
const MIME = { png: "image/png", mp4: "video/mp4", wav: "audio/wav" };

/** What reached the provider, and so costs money. */
const sent: string[] = [];

/** Makes whatever kind of file the address asks for. */
const make = async (url: string): Promise<Response> => {
  const { hostname, pathname } = new URL(url);
  if (pathname.includes("/storage/")) {
    const place = { file_url: "https://v3.fal.media/up.png", upload_url: "https://up.fal.media/a" };
    return Response.json(place);
  }
  if (hostname === "up.fal.media") return new Response();
  if (hostname === "v3.fal.media") {
    const kind = pathname.split(".").at(-1) as keyof typeof MIME;
    return new Response(new Uint8Array(await file(kind)), {
      headers: { "content-type": MIME[kind] },
    });
  }
  const [, result] = pathname.match(/^\/r\/(\w+)/) ?? [];
  if (pathname.endsWith("/status")) return Response.json({ status: "COMPLETED" });
  if (result) {
    const made = { url: `https://v3.fal.media/a.${result}` };
    const answers = { png: { images: [made] }, mp4: { video: made }, wav: { audio: made } };
    return Response.json(answers[result as keyof typeof answers]);
  }
  const kind = pathname.includes("-to-video") ? "mp4" : pathname.includes("image") ? "png" : "wav";
  sent.push(kind);
  const at = `https://queue.fal.run/r/${kind}`;
  return Response.json({ status_url: `${at}/status`, response_url: at, cancel_url: `${at}/c` });
};

/** A new story in the shape of a recipe, as a model would write it. */
const story = (recipe: Recipe) => ({
  title: "Somebody else's story",
  message: "Big words need small proof",
  music: "calm",
  cast: recipe.cast.map(({ id }) => ({ id, look: `Purple figure with a ${id.length} on its hat` })),
  places: recipe.places.map(({ id }) => ({ id, look: "A quiet square with a fountain" })),
  shots: recipe.shots.map((shot, i) => ({
    name: `Part ${i + 1}`,
    framing: `From far away, with ${shot.cast[0] ?? "nobody"}`,
    action: `${shot.cast[0] ?? "Rain"} moves towards the fountain`,
    cast: shot.cast,
    place: shot.place,
    says: shot.says.map(({ who }, n) => ({ who, words: `New words ${i + 1} ${n + 1}.` })),
    text: "",
    sound: "",
  })),
});

type Order = GenerateRequest & { made: string };
const orders: Order[] = [];
/** What the code that is running now makes. */
const making = new AsyncLocalStorage<Order["kind"]>();
const given = (order: Order) => order.references?.map((r) => r.assetId);
const ordered = (kind: string) => orders.filter((o) => o.kind === kind);

beforeEach(() => {
  const { generate } = world.services;
  const makeNow = generate.makeNow.bind(generate);
  vi.spyOn(generate, "makeNow").mockImplementation(async (context, input, id, checked) => {
    orders.push({ ...input, made: id! });
    return making.run(input.kind, () => makeNow(context, input, id, checked));
  });
  provider.picture = make;
});
afterEach(() => {
  vi.restoreAllMocks();
  orders.length = 0;
  sent.length = 0;
});

const like = (recipe: Recipe, recreate = {}, extra = {}) => {
  replies.lead = () => story(recipe);
  return start({
    ...{ brief: "A fountain that thinks it is a sea", durationMs: undefined, voice: undefined },
    ...{ media: "video", budgetUsd: 20, recreate: { recipe, ...recreate }, ...extra },
  });
};
const goOn = async (runId: string) => {
  const { status, body } = await ana("POST", `/api/runs/${runId}/resume`, {});
  expect(status, JSON.stringify(body)).toBe(200);
};
const assetOf = async (runId: string, key: string) =>
  (await ana("GET", `/api/runs/${runId}/tasks/${key}`)).body.output.asset.id as string;

test("every shot is made from the same pictures, which the person sees first", async () => {
  const { runId, projectId } = await like(BLOCKY_JOKE);
  const seen = await reach(runId, "paused");
  expect(seen.pausedBy).toBe("first_part");
  expect(seen.message).toContain("the rest usually costs");
  expect(provider.voices).toHaveLength(0);
  expect(ordered("video")).toHaveLength(0);
  // Two characters, one place, and four shots.
  expect(ordered("image")).toHaveLength(7);
  const [boaster, friend, street] = await Promise.all(
    ["person:boaster", "person:calm-friend", "place:toy-street"].map((key) => assetOf(runId, key)),
  );
  const frame = (id: string) => orders.find((o) => o.kind === "image" && o.name?.startsWith(id))!;
  expect(given(frame("s01"))).toEqual([boaster, friend, street]);
  expect(given(frame("s02"))).toEqual([boaster, street]);
  expect(given(frame("s04"))).toEqual([friend, street]);
  expect(frame("s04").references!.map((r) => r.name)).toEqual(["calm friend", "The place"]);
  expect(frame("s04").prompt).toContain("calm friend: Purple figure");
  expect(frame("s04").prompt).not.toContain("calm-friend");
  expect(frame("s01").aspect).toBe("9:16");

  await goOn(runId);
  await reach(runId, "succeeded");
  expect(ordered("image")).toHaveLength(7);
  expect(ordered("video")).toHaveLength(4);
  const first = ordered("video").find((o) => o.name?.startsWith("s01"))!;
  expect(given(first)).toEqual([await assetOf(runId, "frame:s01"), boaster, friend]);

  const made = await project(projectId);
  expect(made.doc.canvas).toMatchObject({ width: 1080, height: 1920 });
  const shots = clipsOf(made, "main");
  expect(shots.map((c) => c.type)).toEqual(["video", "video", "video", "video"]);
  // As long as in the reference, unless the words take longer: each line of the stand-in takes 2 s.
  expect(shots.slice(1, 3).map((c) => c.durationMs)).toEqual([3500, 4200]);
  for (const [i, least] of [4200, 3500, 4200, 2100].entries())
    expect(shots[i]!.durationMs - least).toBeLessThan(600);
  expect(Math.min(shots[0]!.durationMs - 4200, shots[3]!.durationMs - 2100)).toBeGreaterThan(0);
  // Two people speak in the first shot, and nobody in the third.
  expect(clipsOf(made, "voice").map((c) => c.id.replace(`${runId}_`, ""))).toEqual([
    ...["s01_voice", "s01_voice2", "s02_voice", "s04_voice"],
  ]);
  expect(clipsOf(made, "captions").length).toBeGreaterThan(2);
}, 40_000);

test("a narrator speaks in one go, and only the shots that move become clips", async () => {
  const { runId, projectId } = await like(ANIME_SCENE, { first: "all" });
  await reach(runId, "succeeded");
  expect(provider.voices).toHaveLength(1);
  expect(ordered("video")).toHaveLength(1);
  // Nobody is in the first shot, so it is made from the place alone.
  expect(ordered("image").find((o) => o.name?.startsWith("s01"))!.references).toHaveLength(1);
  const made = await project(projectId);
  const shots = clipsOf(made, "main");
  expect(shots.map((c) => c.type)).toEqual(["image", "video", "image", "image"]);
  expect(shots.map((c) => "transitionIn" in c && c.transitionIn?.type)).toEqual([
    ...[undefined, "crossfade", undefined, "crossfade"],
  ]);
  const voices = clipsOf(made, "voice").map((c) => (c.type === "audio" ? c : null)!);
  expect(new Set(voices.map((c) => c.assetId)).size).toBe(1);
  expect(voices.map((c) => c.inMs)).toEqual(voices.map((c) => c.inMs).toSorted((a, b) => a - b));
  expect(voices).toHaveLength(4);
}, 40_000);

test("one shot is made again, and the others stay", async () => {
  const { runId, projectId } = await like(BLOCKY_JOKE, { first: "all" });
  await reach(runId, "succeeded");
  const files = async () =>
    clipsOf(await project(projectId), "main").map((c) => "assetId" in c && c.assetId);
  const before = await files();
  const old = await assetOf(runId, "frame:s02");
  orders.length = 0;
  provider.voices = [];
  const scenes = [{ id: "s02", note: "Give him a green hat" }];
  await ana("POST", `/api/runs/${runId}/scenes`, { scenes });
  await reach(runId, "succeeded");
  expect(orders.map((o) => o.kind)).toEqual(["image", "video"]);
  // The picture that is nearly right is changed, not made anew.
  expect(orders[0]!.references![0]).toEqual({ assetId: old, role: "base" });
  expect(orders[0]!.prompt).toContain("Change this: Give him a green hat");
  expect(provider.voices).toHaveLength(0);
  const after = await files();
  expect(after.map((id, i) => id === before[i])).toEqual([true, false, true, true]);

  // Only the clip, from the picture that is there.
  orders.length = 0;
  await ana("POST", `/api/runs/${runId}/redo`, { tasks: ["clip:s02"], note: "Slower" });
  await reach(runId, "succeeded");
  expect(orders.map((o) => o.kind)).toEqual(["video"]);
  expect(orders[0]!.prompt).toContain("Slower");

  // Only the words, with who says them.
  orders.length = 0;
  const says = [
    { who: "calm-friend", words: "You first." },
    { who: "boaster", words: "No, you." },
  ];
  await ana("POST", `/api/runs/${runId}/scenes`, { scenes: [{ id: "s01", says }] });
  await reach(runId, "succeeded");
  expect(orders.map((o) => o.kind)).toEqual(["voice", "voice"]);
  // Both are made at once, so either can be first.
  expect(provider.voices.toSorted()).toEqual(["No, you.", "You first."]);
  const spoken = clipsOf(await project(projectId), "voice").filter((c) => c.id.includes("_s01_"));
  expect(spoken).toHaveLength(2);
}, 60_000);

test("without clips the camera moves over the pictures, and one shot can be made to move", async () => {
  const { runId, projectId } = await like(BLOCKY_JOKE, { first: "all" }, { media: "images" });
  await reach(runId, "succeeded");
  expect(ordered("video")).toHaveLength(0);
  const pictures = clipsOf(await project(projectId), "main");
  expect(pictures.map((c) => c.type)).toEqual(Array(4).fill("image"));
  const zooms = pictures.map((c) => c.type === "image" && c.transform.keyframes.scale!.at(-1)!);
  // "Quick push in" is over early and comes closer than a camera that rests.
  expect(zooms[1]).toMatchObject({ value: 1.22 });
  expect(zooms[0]).toMatchObject({ value: 1.04 });

  orders.length = 0;
  const frame = await assetOf(runId, "frame:s02");
  await ana("POST", `/api/runs/${runId}/scenes`, { scenes: [{ id: "s02", picture: "video" }] });
  await reach(runId, "succeeded");
  expect(orders.map((o) => o.kind)).toEqual(["video"]);
  expect(given(orders[0]!)![0]).toBe(frame);
  const after = clipsOf(await project(projectId), "main");
  expect(after.map((c) => c.type)).toEqual(["image", "video", "image", "image"]);
  // Back to the picture, which is still there.
  orders.length = 0;
  await ana("POST", `/api/runs/${runId}/scenes`, { scenes: [{ id: "s02", picture: "image" }] });
  await reach(runId, "succeeded");
  expect(orders).toHaveLength(0);
  expect(clipsOf(await project(projectId), "main")[1]!.type).toBe("image");
}, 60_000);

test("a camera moves as its words say", () => {
  const move = (camera: string) => cameraMove({ shot: { camera } as never }, 3000);
  const ends = (list?: { value: number }[]) => list?.map((k) => k.value);
  const right = move("Slow move to the right");
  expect(ends(right.x)![0]).toBeGreaterThan(ends(right.x)![1]!);
  // Its edges are never seen.
  expect(right.scale![0]!.value - 1).toBeGreaterThan(2 * (ends(right.x)![0]! - 0.5));
  expect(ends(move("Very slow zoom out").scale)).toEqual([1.08, 1]);
  expect(ends(move("Still").scale)).toEqual([1, 1.04]);
  expect(move("Tilts up").y).toBeDefined();
  expect(move("Handheld").x!.length).toBeGreaterThan(5);
});

test("one whole shot can be seen first, and is not made or paid for again", async () => {
  const { runId } = await like(BLOCKY_JOKE, { first: "shot" });
  await reach(runId, "paused");
  expect(ordered("video")).toHaveLength(1);
  const shown = new Set(orders.map((o) => o.made));
  await goOn(runId);
  await reach(runId, "succeeded");
  expect(ordered("image")).toHaveLength(7);
  expect(ordered("video")).toHaveLength(4);
  expect(shown.size).toBeGreaterThan(2);
  expect(new Set(orders.map((o) => o.name + o.kind)).size).toBe(orders.length);
}, 40_000);

test("a run that is stopped halfway goes on without ordering anything twice", async () => {
  const { runId } = await like(BLOCKY_JOKE, { first: "all" });
  await vi.waitUntil(() => ordered("image").length >= 5, { timeout: 15_000 });
  await ana("POST", `/api/runs/${runId}/cancel`);
  await goOn(runId);
  const run = await reach(runId, "succeeded");
  // Only what had not left yet is ordered once more.
  expect(sent.filter((kind) => kind === "png")).toHaveLength(7);
  expect(sent.filter((kind) => kind === "mp4")).toHaveLength(4);
  expect(provider.voices).toHaveLength(4);
  expect(run.spentUsd).toBeGreaterThan(0);
}, 40_000);

test("a picture that was arriving when the person stopped cannot spoil the one they continue with", async () => {
  const png = await file("png");
  let continued = false;
  let begin = () => {};
  const begun = new Promise<void>((done) => {
    begin = done;
  });
  let arriving = 0;
  const parts = (...body: (Buffer | (() => Promise<unknown>))[]) =>
    new Response(
      new ReadableStream({
        async start(controller) {
          for (const part of body)
            if (typeof part === "function") await part();
            else controller.enqueue(new Uint8Array(part));
          controller.close();
        },
      }),
      { headers: { "content-type": "image/png" } },
    );
  provider.picture = async (url) => {
    // The first three are the people and the place.
    if (!url.startsWith("https://v3.fal.media/a.png") || sent.length <= 3) return make(url);
    if (!continued) {
      arriving++;
      await begun;
      return parts(png.subarray(0, 8), () => sleep(1500));
    }
    // The old one begins to write when half of the new one is there.
    const meanwhile = async () => {
      await sleep(100);
      begin();
      await sleep(300);
    };
    return parts(png.subarray(0, 40), meanwhile, png.subarray(40));
  };
  const { runId } = await like(BLOCKY_JOKE, { first: "all" });
  await vi.waitUntil(() => arriving === 4, { timeout: 15_000 });
  await ana("POST", `/api/runs/${runId}/cancel`);
  continued = true;
  await goOn(runId);
  const { tasks } = await reach(runId, "succeeded");
  for (const { key } of tasks as { key: string }[]) {
    const { body } = await ana("GET", `/api/runs/${runId}/tasks/${key}`);
    expect(body.output?.failed, key).toBeUndefined();
  }
  expect(sent.filter((kind) => kind === "png")).toHaveLength(7);
  expect(sent.filter((kind) => kind === "mp4")).toHaveLength(4);
}, 40_000);

test("a try that was about to hand in its picture lets the one that took over do it", async () => {
  const { assets, database } = world.services;
  const waiting = Promise.withResolvers<void>();
  const takenOver = Promise.withResolvers<string>();
  let held = false;
  const { db } = database;
  const transaction = db.transaction.bind(db);
  vi.spyOn(db, "transaction").mockImplementation(async (work, config) => {
    // The first shot whose picture is complete stands still right before it is handed in. Not a voice:
    // it cannot be asked for again, so nobody takes it over.
    const { stack = "" } = new Error();
    const handsIn = stack.includes("Generate.make ") && !stack.includes("spending");
    if (!held && handsIn && making.getStore() === "image" && ordered("image").length > 3) {
      held = true;
      waiting.resolve();
      await takenOver.promise;
    }
    return transaction(work, config);
  });
  const update = assets.update.bind(assets);
  vi.spyOn(assets, "update").mockImplementation(async (id, change, tx) => {
    const asset = await update(id, change, tx);
    if (held && change.error === null && !change.status) takenOver.resolve(id);
    return asset;
  });
  const { runId } = await like(BLOCKY_JOKE, { first: "all" });
  await waiting.promise;
  await ana("POST", `/api/runs/${runId}/cancel`);
  await goOn(runId);
  await reach(runId, "succeeded");
  // Two would read, and then remove, the same file.
  const handedIn = and(
    eq(jobs.type, "asset.ingest"),
    sql`${jobs.payload}->>'assetId' = ${await takenOver.promise}`,
  );
  expect(await db.$count(jobs, handedIn)).toBe(1);
  expect(sent.filter((kind) => kind === "png")).toHaveLength(7);
  expect(sent.filter((kind) => kind === "mp4")).toHaveLength(4);
}, 40_000);

test("a picture is made again while the person looks, and a new script is taken over", async () => {
  const { runId } = await like(BLOCKY_JOKE);
  const { plan } = await reach(runId, "paused");
  orders.length = 0;
  const edited = structuredClone(plan) as Plan;
  edited.scenes[2]!.show = "A pigeon lands on the fountain";
  const saved = await ana("PUT", `/api/runs/${runId}/plan`, edited);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await ana("POST", `/api/runs/${runId}/redo`, { tasks: ["frame:s03"] });
  await vi.waitUntil(async () => orders.length && (await get(runId)).status === "paused", {
    timeout: 15_000,
  });
  expect(orders).toHaveLength(1);
  expect(orders[0]!.prompt).toContain("A pigeon lands on the fountain");
}, 40_000);

test("a picture that cannot be made again stays, with its clip, and a note counts once", async () => {
  const { runId } = await like(BLOCKY_JOKE, { first: "shot" });
  const { tasks } = await reach(runId, "paused");
  const key = tasks.find((t: { kind: string }) => t.kind === "frame").key as string;
  const clip = key.replace("frame", "clip");
  const files = () => Promise.all([key, clip].map((k) => assetOf(runId, k)));
  const [picture, moving] = await files();
  const redo = async (note?: string) => {
    orders.length = 0;
    await ana("POST", `/api/runs/${runId}/redo`, { tasks: [key], ...(note && { note }) });
    return reach(runId, "paused");
  };
  vi.spyOn(world.services.generate, "makeNow").mockRejectedValueOnce(
    new AppError(422, "refused", "The service refused this picture."),
  );
  const { message, pausedBy } = await redo("Give him a green hat");
  expect(pausedBy).toBe("first_part");
  expect(message).toContain("The service refused this picture.");
  expect(await files()).toEqual([picture, moving]);
  // Nothing else was ordered: the clip is made from the picture that stayed.
  expect(orders).toHaveLength(0);

  const changed = await redo("Give him a red hat");
  expect(changed.message).not.toContain("refused");
  expect(orders.map((o) => o.kind)).toEqual(["image", "video"]);
  expect(orders[0]!.references![0]).toEqual({ assetId: picture, role: "base" });
  expect(orders[0]!.prompt).toContain("Change this: Give him a red hat");
  const [newer] = await files();
  expect(newer).not.toBe(picture);
  await redo();
  expect(orders[0]!.prompt).not.toContain("red hat");
  // Its clip alone, asked for by name, is made again although nothing changed.
  orders.length = 0;
  await ana("POST", `/api/runs/${runId}/redo`, { tasks: [clip] });
  await reach(runId, "paused");
  expect(orders.map((o) => o.kind)).toEqual(["video"]);
}, 60_000);

test("a new picture whose clip is refused is in the video, not the clip of the old one", async () => {
  const { runId, projectId } = await like(BLOCKY_JOKE, { first: "shot" });
  const { tasks } = await reach(runId, "paused");
  const key = tasks.find((t: { kind: string }) => t.kind === "frame").key as string;
  const old = await assetOf(runId, key);
  const spy = vi.mocked(world.services.generate.makeNow);
  const real = spy.getMockImplementation()!;
  spy.mockImplementation(async (...args) => {
    if (args[1].kind === "video") throw new AppError(422, "refused", "No clip of this.");
    return real(...args);
  });
  await ana("POST", `/api/runs/${runId}/redo`, { tasks: [key], note: "Give him a red hat" });
  expect((await reach(runId, "paused")).message).toContain("No clip of this.");
  spy.mockImplementation(real);
  const picture = await assetOf(runId, key);
  expect(picture).not.toBe(old);
  await goOn(runId);
  await reach(runId, "succeeded");
  const id = `${runId}_${key.split(":")[1]}_picture`;
  const shot = clipsOf(await project(projectId), "main").find((c) => c.id === id);
  expect(shot).toMatchObject({ type: "image", assetId: picture });
}, 60_000);

test("after a picture was made again, the price of the rest still pays for all of it", async () => {
  const { runId } = await like(BLOCKY_JOKE);
  await reach(runId, "paused");
  await ana("POST", `/api/runs/${runId}/redo`, { tasks: ["frame:s01"], note: "A red hat" });
  const { spentUsd } = await reach(runId, "paused");
  const { restUsd } = (await ana("GET", `/api/runs/${runId}/tasks/look`)).body.output;
  const budgetUsd = spentUsd + restUsd;
  await ana("POST", `/api/runs/${runId}/resume`, { budgetUsd });
  const done = await reach(runId, "succeeded");
  expect(done.spentUsd).toBeGreaterThan(spentUsd);
  expect(done.spentUsd).toBeLessThanOrEqual(budgetUsd);
  expect(ordered("video")).toHaveLength(4);
}, 40_000);

/** The same joke, with shots of other lengths. */
function withLengths(...seconds: number[]): Recipe {
  const recipe = structuredClone(BLOCKY_JOKE);
  let at = 0;
  for (const [i, shot] of recipe.shots.entries()) {
    shot.startMs = at;
    at += seconds[i]! * 1000;
    shot.endMs = at;
  }
  return { ...recipe, durationMs: at };
}
test.each([
  ["shorter than others, with everybody in it", [4, 7, 5, 4], false],
  ["shorter than others, with one person in it", [4, 7, 5, 4], true],
  ["as long as any", [4.2, 3.5, 4.2, 2.1], false],
])(
  "after a first shot that is %s, the price of the rest pays for all of it",
  async (_, seconds, alone) => {
    const recipe = withLengths(...seconds);
    if (alone) {
      recipe.shots[0]!.cast = ["boaster"];
      recipe.shots[0]!.says = [{ who: "boaster", words: "I can jump over any house." }];
    }
    const { runId } = await like(recipe, { first: "shot" });
    const { spentUsd } = await reach(runId, "paused");
    const { restUsd } = (await ana("GET", `/api/runs/${runId}/tasks/look`)).body.output;
    await ana("POST", `/api/runs/${runId}/resume`, { budgetUsd: spentUsd + restUsd });
    await reach(runId, "succeeded");
    expect(ordered("video")).toHaveLength(4);
  },
  40_000,
);

test("after the look, a new picture of a stopped video leaves the other shots alone", async () => {
  const { runId } = await like(BLOCKY_JOKE);
  await reach(runId, "paused");
  provider.voice = () => Promise.reject(new TypeError("fetch failed"));
  await goOn(runId);
  await reach(runId, "failed");
  provider.voice = provider.say;
  orders.length = 0;
  await ana("POST", `/api/runs/${runId}/redo`, { tasks: ["frame:s03"] });
  await reach(runId, "succeeded");
  // It does not ask to look again, and s03 is the only picture.
  expect(ordered("image").map((o) => o.name)).toEqual(["s03 Part 3"]);
  expect(ordered("video").filter((o) => o.name?.startsWith("s03"))).toHaveLength(1);
}, 40_000);

test("the price is known before, and holds", async () => {
  const { id: projectId } = (await ana("POST", "/api/projects", { name: "Price" })).body;
  const asked = {
    ...{ projectId, brief: "A fountain that thinks it is a sea", media: "video" },
    recreate: { recipe: BLOCKY_JOKE },
  };
  const { status, body } = await ana("POST", "/api/runs/estimate", asked);
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body).toMatchObject({ shots: 4, mode: "single" });
  expect(body.parts.pictures).toBeCloseTo(0.07, 5);
  expect(body.picturesUsd).toBeLessThan(body.highUsd);
  expect(body.firstShotUsd).toBeLessThan(body.highUsd);
  const still = await ana("POST", "/api/runs/estimate", { ...asked, media: "images" });
  expect(still.body.highUsd).toBeLessThan(body.highUsd);
  const { runId } = await like(BLOCKY_JOKE, { first: "all" });
  const { spentUsd } = await reach(runId, "succeeded");
  expect(spentUsd).toBeLessThanOrEqual(body.highUsd);
}, 40_000);

/** A video that was read, as `Styles` leaves it behind. */
async function readVideo(recipe: Recipe | undefined) {
  const { body: style } = await ana("POST", "/api/styles", { name: "Blocky" });
  const { database } = world.services;
  const [row] = await database.db.select().from(styles).where(eq(styles.id, style.id));
  const id = newId("exm");
  const analysis = {
    recipe,
    measured: {},
  } as unknown as typeof styleExamples.$inferSelect.analysis;
  await database.db.insert(styleExamples).values({
    ...{
      id,
      ownerId: row!.ownerId,
      styleId: style.id,
      name: "Joke",
      keep: false,
      status: "ready",
      analysis,
    },
  });
  return `/api/styles/${style.id}/examples/${id}/make`;
}

test("a video that was read is made anew, once its first part was seen", async () => {
  replies.lead = () => story(BLOCKY_JOKE);
  const at = await readVideo(BLOCKY_JOKE);
  const cast = { boaster: { words: "A robot in a yellow raincoat" } };
  const asked = { mine: { about: "Who cooks best", cast }, first: "shot", budgetUsd: 20 };
  const price = await ana("POST", `${at}/estimate`, asked);
  expect(price.status, JSON.stringify(price.body)).toBe(200);
  expect(price.body.pictures).toBeLessThanOrEqual(price.body.all[1]);
  expect(price.body.shot).toBeLessThanOrEqual(price.body.all[1]);
  expect(price.body.parts.clips).toBe(0);
  expect(orders).toHaveLength(0);
  const projects = async () => (await ana("GET", "/api/projects")).body.length;
  const before = await projects();
  const once = { "idempotency-key": "one-video" };
  const { status, body } = await ana("POST", at, asked, once);
  expect(status, JSON.stringify(body)).toBe(201);
  // The answer got lost and it is asked again: the same video, and no empty project.
  expect((await ana("POST", at, asked, once)).body).toEqual(body);
  expect(await projects()).toBe(before + 1);
  // That project is gone, so asking again needs a new key. It must not say for ever that it is gone.
  const lost = { "idempotency-key": "lost-video" };
  const { projectId } = (await ana("POST", at, asked, lost)).body;
  expect((await ana("DELETE", `/api/projects/${projectId}`)).status).toBe(200);
  const gone = await ana("POST", at, asked, lost);
  expect([gone.status, gone.body.error.code]).toEqual([409, "key_used"]);
  expect(await projects()).toBe(before + 1);
  // Twice at once: whoever comes second gets the first one's video, and leaves no project.
  const { projects: service } = world.services;
  const create = service.create.bind(service);
  vi.spyOn(service, "create").mockImplementation(async (...args) => {
    await new Promise((done) => setTimeout(done, 300));
    return create(...args);
  });
  const twin = { "idempotency-key": "twins" };
  const [one, two] = await Promise.all([1, 2].map(() => ana("POST", at, asked, twin)));
  expect([one!.status, two!.status]).toEqual([201, 201]);
  expect(two!.body).toEqual(one!.body);
  expect(await projects()).toBe(before + 2);
  // The person reads the script before anything is made, unless they do not want to.
  const read = await reach(body.runId, "review");
  expect(read.message).toContain("You see one finished shot first");
  expect(orders).toHaveLength(0);
  const { version } = read.plan as Plan;
  expect((await ana("POST", `/api/runs/${body.runId}/resume`, { version })).status).toBe(200);
  const run = await reach(body.runId, "paused");
  expect(run.pausedBy).toBe("first_part");
  expect(run.message).toContain("the rest usually costs");
  const sure = await ana("POST", at, { ...asked, justMakeIt: true });
  expect((await reach(sure.body.runId, "paused")).pausedBy).toBe("first_part");
  await goOn(body.runId);
  await reach(body.runId, "succeeded");
  expect(clipsOf(await project(body.projectId), "main")[0]!.id).toBe(`${body.runId}_s01_picture`);

  const eve = await world.signUp("eve");
  expect((await eve("POST", at, asked)).status).toBe(404);
  expect((await eve("POST", `${at}/estimate`, asked)).status).toBe(404);
  const unread = await readVideo(undefined);
  expect((await ana("POST", unread, asked)).status).toBe(409);
}, 40_000);

test("what cannot be made is refused before anything is paid", async () => {
  const { id: projectId } = (await ana("POST", "/api/projects", { name: "No" })).body;
  const refused = async (recreate: object, extra = {}) => {
    const request = { projectId, brief: "Anything", media: "video", recreate, ...extra };
    const { status, body } = await ana("POST", "/api/runs", request);
    expect(status, JSON.stringify(body)).toBe(422);
    return body.error?.message ?? body.message;
  };
  const recipe = BLOCKY_JOKE;
  expect(await refused({ recipe }, { media: "none" })).toContain("Allow pictures or clips");
  expect(await refused({ recipe: { ...recipe, medium: "screen" } })).toContain("Record your own");
  expect(await refused({ recipe, cast: { nobody: {} } })).toContain("nobody");
  expect(await refused({ recipe, cast: { boaster: { pictures: ["ast_none"] } } })).toContain(
    "missing",
  );
  expect(await refused({ recipe, clipModel: "fal/muse-image-2" })).toContain("cannot make");
  world.services.config.LOCAL_VOICES = true;
  const voice = { model: "server-voice/phonon", voice: "finn" };
  const inHindi = await refused({ recipe }, { voice, language: "hi" });
  world.services.config.LOCAL_VOICES = false;
  expect(inHindi).toContain("cannot speak the language of this film");
});

test("the shots keep the lengths and parts of the reference", () => {
  const lengths = slotsFor(BLOCKY_JOKE, 14_000).map((s) => s.leastMs);
  expect(lengths).toEqual([4200, 3500, 4200, 2100]);
  const short = slotsFor(BLOCKY_JOKE, 10_000);
  expect(short.reduce((sum, s) => sum + s.leastMs, 0)).toBeCloseTo(10_000, -2);
  const long = slotsFor(BLOCKY_JOKE, 42_000);
  expect(long.length).toBeGreaterThan(9);
  expect(new Set(long.map((s) => s.beat)).size).toBe(
    new Set(slotsFor(BLOCKY_JOKE, 14_000).map((s) => s.beat)).size,
  );
});

const shotOf = (id: string, says: { who: string; words: string }[]): Scene => ({
  ...{ id, chapter: 0, headline: id, show: "A thing", templates: ["title"], mustShow: [] },
  ...{ narration: says.map((s) => s.words).join(" "), picture: "video", continues: false },
  shot: {
    ...{ leastMs: 1000, beat: "claim", framing: "Close", camera: "Still", cast: [], place: null },
    ...{ says, text: "", sound: "", into: "cut" },
  },
});
const narrator = (words: string) => [{ who: "narrator", words }];

test("a sentence over a cut is one recording, and is cut where the next shot begins", () => {
  const scenes = [
    shotOf("s01", narrator("[softly] It ran and")),
    shotOf("s02", narrator("ran.")),
    shotOf("s03", [{ who: "boaster", words: "Ha!" }]),
  ];
  const lines = linesOf(scenes);
  expect(lines.map((l) => l.parts.length)).toEqual([2, 1]);
  const words = ["It", "ran", "and", "ran."].map((text, i) => ({
    ...{ text, startMs: i * 500, endMs: i * 500 + 400 },
  }));
  const [first, second] = cutLine(lines[0]!.parts, words, 2100, null);
  expect(first).toMatchObject({ inMs: 0, durationMs: 1500, starts: true, ends: false });
  expect(second).toMatchObject({ inMs: 1500, durationMs: 600, starts: false, ends: true });
  expect(second!.times).toEqual([{ text: "ran.", startMs: 0, endMs: 400 }]);
  // In the middle of the sentence the shot follows the voice. After it, it lasts as in the reference.
  expect(voicedOf([first!], 4000)).toMatchObject({ durationMs: 1500, tailMs: 0 });
  expect(voicedOf([first!], 4000).leastMs).toBeUndefined();
  expect(voicedOf([second!], 4000)).toMatchObject({ headMs: 0, leastMs: 4000 });
  // A shot that has its voice is not spoken again with the others.
  expect(linesOf(scenes, new Set(["s02"])).map((l) => l.parts[0]!.scene)).toEqual(["s01", "s03"]);
});

test("words changed in the script go to whoever speaks", () => {
  const before = shotOf("s01", [{ who: "boaster", words: "Ha!" }]);
  const now = withEditedWords(before, { ...before, narration: "Ho!" });
  expect(now.shot!.says).toEqual([{ who: "boaster", words: "Ho!" }]);
  expect(withEditedWords(before, { ...before, narration: "" }).shot!.says).toEqual([]);
  const two = shotOf("s01", [...before.shot!.says, ...narrator("He said.")]);
  expect(() => withEditedWords(two, { ...two, narration: "Other" })).toThrow("Several people");
});

test("each medium has words of its own, and what would give it away", () => {
  const plan = (medium: "blocky-3d" | "anime" | "clay") => ({
    ...{ medium, look: BLOCKY_JOKE.look, wordsPerMinute: 150, places: [] },
    cast: [{ id: "tall-guard", role: "Guards", look: "Tall, red", pictures: [] }],
  });
  const scene = shotOf("s01", [{ who: "tall-guard", words: "Stop." }]);
  scene.shot!.cast = ["tall-guard"];
  const frames = (["blocky-3d", "anime", "clay"] as const).map((m) => framePrompt(plan(m), scene));
  expect(new Set(frames).size).toBe(3);
  expect(frames[0]).toContain("plain blocks");
  expect(frames[1]).toContain("ink lines");
  expect(frames[2]).toContain("fingerprints");
  const film = plan("clay");
  expect(castPrompt(film, film.cast[0]!)).toContain("Four views");
  expect(clipPrompt(film, scene, true)).toContain("moving mouth: tall guard");
  expect(canMake("graphics")).toBe(false);
});
