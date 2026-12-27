import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { assets as assetTable, usage } from "../src/db/schema.ts";
import { ffmpeg } from "../src/ffmpeg.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
/** Calls the "providers" received, and how each address answers. */
let calls: { method: string; url: string; body: string; file: Blob | null }[] = [];
let answers: Record<string, () => Response | Promise<Response>> = {};
const stored: Record<string, Buffer> = {};

const json = (body: unknown, status = 200, headers = {}) =>
  Response.json(body, { status, headers });
const FAL = "https://queue.fal.run";
const ticket = {
  status_url: `${FAL}/r/1/status`,
  response_url: `${FAL}/r/1`,
  cancel_url: `${FAL}/r/1/cancel`,
};
const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const falPicture = () => ({
  [`POST ${FAL}/fal-ai/flux/schnell`]: () => json(ticket),
  [`GET ${ticket.status_url}`]: () => json({ status: "COMPLETED" }),
  [`GET ${ticket.response_url}`]: () =>
    json({ images: [{ url: "https://v3.fal.media/a.png", content_type: "image/png" }] }),
  "GET https://v3.fal.media/a.png": () => new Response(PNG),
});

beforeAll(async () => {
  server = await testServer();
  const { config, jobs, assets } = server.services;
  config.FAL_KEY = "fal-secret";
  config.ELEVENLABS_API_KEY = "eleven-secret";
  ana = await server.signUp("ana");
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const file = init.body instanceof Blob ? init.body : null;
    calls.push({ method, url, body: String(init.body ?? ""), file });
    const answer = answers[`${method} ${url.split("?")[0]}`];
    if (!answer) throw new Error(`Unexpected call: ${method} ${url}`);
    return answer();
  });
  // Stands in for the media worker.
  jobs.handle("asset.ingest", async ({ job }) => {
    const { assetId, path } = job.payload as { assetId: string; path: string };
    stored[assetId] = await readFile(path);
    await assets.update(assetId, { status: "ready" });
    return {};
  });
  await jobs.start(2);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});
beforeEach(() => {
  calls = [];
  answers = falPicture();
});

const generate = (body: object) => ana("POST", "/api/generate", body);
const settled = (id: string) =>
  until(async () => {
    const { body } = await ana("GET", `/api/assets/${id}`);
    return ["ready", "failed"].includes(body.status) && body;
  }, 20_000);
/** The books for one asset: undefined when nothing was spent or set aside. */
const booked = async ({ id }: { id: string }) => {
  const { db } = server.services.database;
  const { generation } = await server.services.assets.get(id, ana.userId);
  const [row] = await db
    .select()
    .from(usage)
    .where(eq(usage.id, String(generation!.usageId)));
  return row;
};

test("makes a picture, stores it, and books what it cost", async () => {
  const { status, body } = await generate({
    kind: "image",
    prompt: "a red bicycle",
    aspect: "9:16",
  });
  expect(status).toBe(201);
  expect(body.status).toBe("processing");
  const asset = await settled(body.id);
  expect(asset).toMatchObject({ status: "ready", mime: "image/png", source: "generated" });
  expect(stored[asset.id]).toEqual(PNG);
  const sent = JSON.parse(calls[0]!.body);
  expect(sent.prompt).toBe("a red bicycle");
  expect(sent.image_size.height).toBeGreaterThan(sent.image_size.width);
  expect(sent.image_size.height * sent.image_size.width).toBeLessThanOrEqual(2 * 1024 * 1024);
  expect(await booked(asset)).toMatchObject({ status: "spent", costUsd: 0.006 });
});

test("the shape follows the project, unless the request names one", async () => {
  const project = await ana("POST", "/api/projects", {
    name: "Tall",
    canvas: { width: 1080, height: 1920 },
  });
  const { body } = await generate({
    kind: "image",
    prompt: "a cat",
    projectId: project.body.id,
  });
  expect(body.generation.request.aspect).toBe("9:16");
  await settled(body.id);
});

test("a refused prompt costs nothing and says what to do", async () => {
  answers[`GET ${ticket.status_url}`] = () =>
    json({ status: "COMPLETED", error: "content_policy_violation", error_type: "invalid" });
  const { body } = await generate({ kind: "image", prompt: "something bad" });
  const asset = await settled(body.id);
  expect(asset.status).toBe("failed");
  expect(asset.error).toBe("fal refused this content. Change the prompt.");
  expect(await booked(asset)).toBeUndefined();

  answers = falPicture();
  expect((await ana("POST", `/api/generate/${asset.id}/retry`)).status).toBe(200);
  const again = await settled(asset.id);
  expect(again.status).toBe("ready");
  expect((await booked(again))!.status).toBe("spent");
});

test("every provider error becomes one a person can act on, and never shows the key", async () => {
  const cases: [Response, string][] = [
    [json({ detail: "invalid key credentials" }, 401), "did not accept the key"],
    [
      json({ detail: "User is locked. Reason: Exhausted balance." }, 403),
      "Your fal balance is empty. Add credit at fal, then try again.",
    ],
    [json({ detail: [{ msg: "prompt is too short" }] }, 422), "prompt is too short"],
    [json({ detail: "boom" }, 500), "has a problem right now"],
  ];
  for (const [response, message] of cases) {
    answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => response;
    const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
    expect(asset.error).toContain(message);
    expect(JSON.stringify(asset)).not.toContain("fal-secret");
    expect(await booked(asset)).toBeUndefined();
  }
});

test("an empty balance or a missing plan is asked once, costs nothing, and is not our error", async () => {
  const music = "POST https://api.elevenlabs.io/v1/music";
  answers = {
    [`POST ${FAL}/fal-ai/flux/schnell`]: () =>
      json({ detail: "User is locked. Reason: Exhausted balance." }, 403),
    [music]: () =>
      json({ detail: { status: "paid_plan_required", message: "Upgrade to use the API" } }, 402),
  };
  const context = { ownerId: ana.userId, purpose: "test" };
  const cases = [
    ["image", 402, "Your fal balance is empty. Add credit at fal, then try again."],
    ["music", 422, "ElevenLabs music needs a paid plan."],
  ] as const;
  for (const [kind, status, message] of cases) {
    calls = [];
    const asset = await settled((await generate({ kind, prompt: "x" })).body.id);
    expect(asset).toMatchObject({ status: "failed", error: message });
    expect(calls).toHaveLength(1);
    expect(await booked(asset)).toBeUndefined();
    await expect(
      server.services.generate.makeNow(context, { kind, prompt: "x" }),
    ).rejects.toMatchObject({ status, message });
  }
});

test("without fal, voices and sounds still have a model, and pictures say what is missing", async () => {
  const { config } = server.services;
  const { FAL_KEY } = config;
  config.FAL_KEY = undefined;
  const model = async (kind: string) =>
    (await ana("POST", "/api/generate/estimate", { kind, prompt: "x" })).body.model;
  expect(await model("voice")).toMatch(/^elevenlabs/);
  expect(await model("sfx")).toMatch(/^elevenlabs/);
  const { status, body } = await generate({ kind: "image", prompt: "x" });
  config.FAL_KEY = FAL_KEY;
  expect(status).toBe(422);
  expect(body.error).toMatchObject({ code: "no_key", message: expect.stringContaining("fal") });
});

test("waits as long as a busy provider asks, then goes on", async () => {
  let busy = true;
  answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => {
    if (!busy) return json(ticket);
    busy = false;
    return json({ detail: "slow down" }, 429, { "retry-after": "0.2" });
  };
  const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect(asset.status).toBe("ready");
  expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
});

test("a second worker picks up a request that was already sent, without paying again", async () => {
  const { jobs, generate: service, database } = server.services;
  const asset = await service.start(
    { ownerId: ana.userId, purpose: "image" },
    { kind: "image", prompt: "a lighthouse" },
  );
  await settled(asset.id);
  // As if the first worker had died after sending the request.
  const sent = {
    status: ticket.status_url,
    response: ticket.response_url,
    cancel: ticket.cancel_url,
  };
  await database.db
    .update(assetTable)
    .set({ status: "processing", generation: { ...asset.generation, sent } })
    .where(eq(assetTable.id, asset.id));
  calls = [];
  await jobs.enqueue({ type: "generate", ownerId: ana.userId, payload: { assetId: asset.id } });
  expect((await settled(asset.id)).status).toBe("ready");
  expect(calls.some((c) => c.method === "POST")).toBe(false);
});

const cutOff = () => {
  throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });
};
const neverSent = () => {
  throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
};
const posts = () => calls.filter((c) => c.method === "POST");

test.each([
  ["image", `POST ${FAL}/fal-ai/flux/schnell`],
  ["music", "POST https://api.elevenlabs.io/v1/music"],
  [
    "voice",
    "POST https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb/with-timestamps",
  ],
])("%s: a call that may have arrived is counted, one that never left is not", async (kind, url) => {
  answers[url] = cutOff;
  const maybe = await settled((await generate({ kind, prompt: "Hello" })).body.id);
  expect(maybe.status).toBe("failed");
  expect(posts()).toHaveLength(1);
  expect((await booked(maybe))!.status).toBe("spent");

  calls = [];
  answers[url] = neverSent;
  const never = await settled((await generate({ kind, prompt: "Hello" })).body.id);
  expect(never.status).toBe("failed");
  expect(posts()).toHaveLength(1);
  expect(await booked(never)).toBeUndefined();
});

test("a crash while sending is counted, and not sent again", async () => {
  const { jobs, generate: service, database } = server.services;
  const asset = await service.start(
    { ownerId: ana.userId, purpose: "image" },
    { kind: "image", prompt: "a lighthouse" },
  );
  await settled(asset.id);
  const sent = { at: new Date().toISOString() };
  await database.db
    .update(assetTable)
    .set({ status: "processing", generation: { ...asset.generation, sent } })
    .where(eq(assetTable.id, asset.id));
  calls = [];
  await jobs.enqueue({ type: "generate", ownerId: ana.userId, payload: { assetId: asset.id } });
  expect((await settled(asset.id)).status).toBe("failed");
  expect(calls).toHaveLength(0);
  expect((await booked(asset as never))!.status).toBe("spent");
});

test.each([
  ["status", `GET ${ticket.status_url}`, () => json({ detail: "boom" }, 500)],
  ["result", `GET ${ticket.response_url}`, () => json({ detail: "boom" }, 500)],
  ["file", "GET https://v3.fal.media/a.png", cutOff],
])("fal cannot be reached for the %s: come back for the same request", async (_, url, broken) => {
  const works = answers[url]!;
  let tries = 0;
  answers[url] = () => (tries++ ? works() : broken());
  const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect(asset.status).toBe("ready");
  expect(tries).toBe(2);
  expect(posts()).toHaveLength(1);
  expect((await booked(asset))!.status).toBe("spent");
});

test("a Sarvam voice that fails after its sound was made is counted", async () => {
  server.services.config.SARVAM_API_KEY = "sarvam-secret";
  const request = { kind: "voice", model: "sarvam/bulbul-v4-flash", prompt: "Good morning" };
  answers["POST https://api.sarvam.ai/text-to-speech"] = () =>
    json({ audios: [Buffer.alloc(4800).toString("base64")] });
  answers["POST https://api.sarvam.ai/speech-to-text"] = () => json({ error: "bad" }, 500);
  const half = await settled((await generate(request)).body.id);
  expect(half.status).toBe("failed");
  expect((await booked(half))!.status).toBe("spent");

  answers["POST https://api.sarvam.ai/text-to-speech"] = () => json({ error: "bad" }, 500);
  const none = await settled((await generate(request)).body.id);
  expect(await booked(none)).toBeUndefined();
});

test("cancelling gives the money back and frees the asset", async () => {
  answers[`GET ${ticket.status_url}`] = () => json({ status: "IN_QUEUE", queue_position: 3 });
  answers[`PUT ${ticket.cancel_url}`] = () => json({ status: "CANCELLATION_REQUESTED" }, 202);
  const project = await ana("POST", "/api/projects", { name: "P" });
  const { body } = await generate({ kind: "image", prompt: "x", projectId: project.body.id });
  const [job] = (await ana("GET", `/api/projects/${project.body.id}/jobs`)).body;
  await until(async () => calls.some((c) => c.url === ticket.status_url));
  await ana("POST", `/api/jobs/${job.id}/cancel`);
  const asset = await settled(body.id);
  expect(asset.error).toBe("Cancelled.");
  expect(await booked(asset)).toBeUndefined();
});

test("say returns the asset with the time of every word", async () => {
  const text = "Hi [laughs] you";
  answers["POST https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb/with-timestamps"] =
    () =>
      json({
        audio_base64: Buffer.from("sound").toString("base64"),
        alignment: {
          characters: [...text],
          character_start_times_seconds: [...text].map((_, i) => i / 10),
          character_end_times_seconds: [...text].map((_, i) => (i + 1) / 10),
        },
      });
  const context = { ownerId: ana.userId, purpose: "voice" };
  const { asset, words } = await server.services.speech.say(context, { text });
  expect(words).toEqual([
    { text: "Hi", startMs: 0, endMs: 200 },
    { text: "you", startMs: 1200, endMs: 1500 },
  ]);
  expect((await settled(asset.id)).transcript.words).toEqual(words);
});

test("refuses what a model cannot do, with its limits", async () => {
  const cases: [object, string][] = [
    [{ kind: "video", prompt: "x", durationMs: 60_000 }, "1 to 15 seconds"],
    [{ kind: "image", prompt: "x", aspect: "7:1" }, "Choose one of"],
    [{ kind: "video", model: "fal/flux-schnell", prompt: "x" }, "does not make this"],
    [{ kind: "image", model: "fal/nothing", prompt: "x" }, "no model called"],
    [{ kind: "video", model: "fal/wan-2.7-edit", prompt: "x" }, "needs a video"],
  ];
  for (const [request, message] of cases) {
    const { status, body } = await generate(request);
    expect(status).toBe(422);
    expect(body.error.message).toContain(message);
  }
  expect(calls).toHaveLength(0);
});

test("other people cannot use, repeat, or vary an asset", async () => {
  const { body } = await generate({ kind: "image", prompt: "mine" });
  await settled(body.id);
  const bob = await server.signUp("bob");
  const attempts = [
    bob("POST", `/api/generate/${body.id}/retry`),
    bob("POST", `/api/generate/${body.id}/vary`, {}),
    bob("POST", `/api/generate/${body.id}/transcript`, {}),
    bob("POST", "/api/generate", { kind: "image", prompt: "x", referenceAssetIds: [body.id] }),
  ];
  for (const { status } of await Promise.all(attempts)) expect(status).toBe(404);
});

test("the price is known before anything is made, and matches the list", async () => {
  const price = async (request: object) =>
    (await ana("POST", "/api/generate/estimate", { prompt: "x", ...request })).body.usd;
  expect(await price({ kind: "video", durationMs: 5000 })).toBeCloseTo(0.4);
  expect(await price({ kind: "video", durationMs: 5000, resolution: "1080p" })).toBeCloseTo(0.8);
  expect(
    await price({ kind: "video", model: "fal/kling-v3-pro", params: { sound: false } }),
  ).toBeCloseTo(0.56);
  expect(await price({ kind: "voice", prompt: "x".repeat(1000) })).toBeCloseTo(0.04);
  expect(calls).toHaveLength(0);
});

const FFMPEG = process.env.FFMPEG_PATH ?? "ffmpeg";
test.skipIf(spawnSync(FFMPEG, ["-version"]).status !== 0)(
  "sends the chosen part of a clip, in a size and format the model takes",
  async () => {
    const { assets, config, storage } = server.services;
    const clip = join(config.DATA_DIR, "clip.mkv");
    const source = ["-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=6"];
    await ffmpeg(FFMPEG, [...source, "-c:v", "libx264", clip]);
    await storage.putFile("test/clip", clip, "video/x-matroska");
    const { id } = await assets.create({
      ownerId: ana.userId,
      kind: "video",
      name: "Clip",
      status: "ready",
      source: "upload",
      mime: "video/x-matroska",
      durationMs: 6000,
      files: { original: "test/clip" },
    });
    answers = {
      "POST https://rest.fal.ai/storage/upload/initiate": () =>
        json({ upload_url: "https://up.fal.media/1", file_url: "https://v3.fal.media/clip.mp4" }),
      "PUT https://up.fal.media/1": () => new Response("{}"),
      [`POST ${FAL}/fal-ai/wan/v2.7/edit-video`]: () => json(ticket),
      [`GET ${ticket.status_url}`]: () => json({ status: "COMPLETED" }),
      [`GET ${ticket.response_url}`]: () => json({ video: { url: "https://v3.fal.media/o.mp4" } }),
      "GET https://v3.fal.media/o.mp4": () => new Response("video"),
    };
    const request = {
      kind: "video",
      prompt: "make it snow",
      referenceAssetIds: [id],
      durationMs: 2000,
      params: { startMs: 3000 },
    };
    const { body } = await generate(request);
    const asset = await settled(body.id);
    expect(asset.error).toBeNull();
    const sent = JSON.parse(calls.find((c) => c.url.includes("wan"))!.body);
    expect(sent).toMatchObject({ video_url: "https://v3.fal.media/clip.mp4", duration: 2 });
    const file = calls.find((c) => c.method === "PUT")!.file!;
    const sentClip = join(config.DATA_DIR, "sent.mp4");
    await writeFile(sentClip, new Uint8Array(await file.arrayBuffer()));
    const frames = await ffmpeg(FFMPEG, [
      "-i",
      sentClip,
      "-pix_fmt",
      "gray",
      "-f",
      "rawvideo",
      "-",
    ]);
    expect(frames.length).toBe(1280 * 720 * 25 * 2);
    expect((await booked(asset))!.costUsd).toBeCloseTo(0.2);

    const late = { ...request, params: { startMs: 5000 } };
    expect((await generate(late)).body.error.message).toBe("Only 1 s of video is left there.");
  },
  30_000,
);
