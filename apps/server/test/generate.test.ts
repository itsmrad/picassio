import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { currentAsker } from "../src/access/current.ts";
import { PER_MINUTE } from "../src/access/limits.ts";
import {
  assets as assetTable,
  generationRecords,
  jobs as jobTable,
  usage,
} from "../src/db/schema.ts";
import { gptImageTokens } from "../src/generate/catalog.ts";
import { PATIENCE } from "../src/generate/fal.ts";
import type { Listener } from "../src/speech/types.ts";
import { localWhisper } from "../src/speech/whisper.ts";
import { saveKey, testServer, until } from "./helpers.ts";
import { findsNobody } from "./provider.ts";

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
const FILE = "https://v3.fal.media/a.png";
const falPicture = () => ({
  [`POST ${FAL}/fal-ai/flux/schnell`]: () => json(ticket),
  [`GET ${ticket.status_url}`]: () => json({ status: "COMPLETED" }),
  [`GET ${ticket.response_url}`]: () =>
    json({ images: [{ url: "https://v3.fal.media/a.png", content_type: "image/png" }] }),
  "GET https://v3.fal.media/a.png": () => new Response(PNG),
});

beforeAll(async () => {
  // More than a person sends in a minute.
  PER_MINUTE.generate = 1000;
  server = await testServer();
  const { config, jobs, assets } = server.services;
  config.FAL_KEY = "fal-secret";
  config.ANTHROPIC_API_KEY = "claude-secret";
  config.ELEVENLABS_API_KEY = "eleven-secret";
  ana = await server.signUp("ana");
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const checked = findsNobody(url, init);
    if (checked) return checked;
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
  PATIENCE.firstWaitMs = 20;
  PATIENCE.longestMs = 30 * 60_000;
  calls = [];
  answers = falPicture();
});

const generate = (body: object) => ana("POST", "/api/generate", body);
const settled = (id: string) =>
  until(async () => {
    const { body } = await ana("GET", `/api/assets/${id}`);
    if (!["ready", "failed"].includes(body.status)) return false;
    // What the server keeps for itself is not in the answer.
    const { generation } = await server.services.assets.get(id, ana.userId);
    return { ...body, generation };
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

test("with no storage left, nothing is ordered and no money is set aside", async () => {
  const { assets, config, database } = server.services;
  const eve = await server.signUp("eve");
  const wish = { kind: "image", prompt: "a red bicycle" };
  const usual = config.STORAGE_LIMIT_GB;
  config.STORAGE_LIMIT_GB = 1000 / 1024 ** 3;
  try {
    const { id } = await assets.create({
      ...{ ownerId: eve.userId, kind: "image", name: "full", mime: "image/png", sizeBytes: 1000 },
      ...{ status: "ready", source: "upload" },
    });
    const refused = await eve("POST", "/api/generate", wish);
    expect([refused.status, refused.body.error.code]).toEqual([413, "storage_full"]);
    expect(calls).toEqual([]);
    expect(await database.db.$count(usage, eq(usage.ownerId, eve.userId))).toBe(0);
    // One byte is enough to begin, because the size is known only at the end.
    await assets.update(id, { sizeBytes: 999 });
    expect((await eve("POST", "/api/generate", wish)).status).toBe(201);
    await until(async () => (await eve("GET", "/api/assets")).body[0].status === "ready");
  } finally {
    config.STORAGE_LIMIT_GB = usual;
  }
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
  expect((await settled(body.id)).generation.request.aspect).toBe("9:16");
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
    [json({ detail: "cannot parse fal-secret" }, 422), "cannot parse [key]"],
    [json({ detail: "Blocked by content_policy" }, 403), "refused this content"],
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
    at: new Date().toISOString(),
    status: ticket.status_url,
    response: ticket.response_url,
    cancel: ticket.cancel_url,
  };
  await database.db
    .update(assetTable)
    .set({ status: "processing", sizeBytes: 0, generation: { ...asset.generation, sent } })
    .where(eq(assetTable.id, asset.id));
  calls = [];
  await jobs.enqueue({
    type: "generate",
    ownerId: ana.userId,
    payload: { assetId: asset.id, tryId: (asset.generation as { tryId: string }).tryId },
  });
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
  expect((await booked(maybe))!.status).toBe("unknown");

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
    .set({ status: "processing", sizeBytes: 0, generation: { ...asset.generation, sent } })
    .where(eq(assetTable.id, asset.id));
  calls = [];
  await jobs.enqueue({
    type: "generate",
    ownerId: ana.userId,
    payload: { assetId: asset.id, tryId: (asset.generation as { tryId: string }).tryId },
  });
  expect((await settled(asset.id)).status).toBe("failed");
  expect(calls).toHaveLength(0);
  expect((await booked(asset as never))!.status).toBe("spent");
});

/** Lets one worker stand still where it calls `pass`, while a second one takes over its job. */
function standstill() {
  const here = Promise.withResolvers<void>();
  const wake = Promise.withResolvers<void>();
  let first = true;
  const pass = async () => {
    if (!first) return;
    first = false;
    here.resolve();
    await wake.promise;
  };
  const { db } = server.services.database;
  const takeOver = async (type: string) => {
    await here.promise;
    // As when the first worker has not renewed its lease for 30 seconds.
    const first = and(eq(jobTable.type, type), eq(jobTable.attempts, 1));
    const running = and(first, eq(jobTable.status, "running"));
    await until(async () => {
      const ended = { leaseUntil: new Date(0) };
      return !(await db.update(jobTable).set(ended).where(running).returning()).length;
    });
  };
  const goOn = async () => {
    wake.resolve();
    await new Promise((resolve) => setTimeout(resolve, 300));
  };
  return { pass, takeOver, goOn };
}
/** Stands still in a job, right before the money is marked as sent, which is right before sending. */
function stallBeforeSending(pass: () => Promise<void>) {
  const { spending } = server.services;
  const resume = spending.resume.bind(spending);
  return vi.spyOn(spending, "resume").mockImplementation((id) => {
    const reservation = resume(id);
    return {
      ...reservation,
      sent: () => (currentAsker() ? reservation.sent() : pass().then(reservation.sent)),
    };
  });
}

test("a worker that stood still while another took its job does not send it again", async () => {
  const { pass, takeOver, goOn } = standstill();
  const spy = stallBeforeSending(pass);
  try {
    const done = answers[`GET ${ticket.status_url}`]!;
    answers[`GET ${ticket.status_url}`] = () => json({ status: "IN_PROGRESS" });
    const { body } = await generate({ kind: "image", prompt: "x" });
    await takeOver("generate");
    // The second worker has sent it and still waits for fal when the first one wakes.
    await until(async () => posts().length === 1);
    await goOn();
    expect(posts()).toHaveLength(1);
    answers[`GET ${ticket.status_url}`] = done;
    const asset = await settled(body.id);
    expect(asset.status).toBe("ready");
    expect(posts()).toHaveLength(1);
    expect(await booked(asset)).toMatchObject({ status: "spent", costUsd: 0.006 });
  } finally {
    spy.mockRestore();
  }
});

test("a worker that lost its job right after it marked the money cannot make it free", async () => {
  const { assets, database, generate: service, jobs, spending } = server.services;
  const asset = await service.start(
    { ownerId: ana.userId, purpose: "image" },
    { kind: "image", prompt: "a lighthouse" },
  );
  await settled(asset.id);
  // It said "sent" and stood still before the asset knew: only the money tells.
  const { tryId, usageId } = asset.generation as { tryId: string; usageId: string };
  await database.db.update(usage).set({ status: "sent" }).where(eq(usage.id, usageId));
  await assets.update(asset.id, {
    status: "processing",
    sizeBytes: 0,
    generation: { ...asset.generation },
  });
  calls = [];
  const payload = { assetId: asset.id, tryId };
  await jobs.enqueue({ type: "generate", ownerId: ana.userId, payload });
  expect((await settled(asset.id)).status).toBe("failed");
  expect(calls).toHaveLength(0);
  expect((await booked(asset))!.status).toBe("unknown");
  await expect(spending.resume(usageId).sent()).rejects.toMatchObject({ code: "stopped" });
});

test.each([
  ["status", `GET ${ticket.status_url}`, () => json({ detail: "boom" }, 500), 6],
  ["result", `GET ${ticket.response_url}`, () => json({ detail: "boom" }, 500), 6],
  ["file", `GET ${FILE}`, cutOff, 3],
] as const)(
  "fal cannot be reached for the %s: keep asking about the same request",
  async (_, url, broken, times) => {
    const works = answers[url]!;
    let tries = 0;
    answers[url] = () => (tries++ < times ? broken() : works());
    const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
    expect(asset.status).toBe("ready");
    expect(tries).toBe(times + 1);
    expect(posts()).toHaveLength(1);
    expect((await booked(asset))!.status).toBe("spent");
  },
);

test("when looking for a result has to stop, it is counted, and retry finds it without paying again", async () => {
  PATIENCE.longestMs = 0;
  answers[`GET ${ticket.status_url}`] = () => json({ status: "IN_PROGRESS" });
  const late = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect(late.error).toContain("taking very long");
  expect(await booked(late)).toMatchObject({ status: "unknown" });

  // A key that stopped working says nothing about the request either.
  answers[`GET ${ticket.status_url}`] = () => json({ detail: "bad key" }, 401);
  await ana("POST", `/api/generate/${late.id}/retry`);
  expect((await settled(late.id)).error).toContain("did not accept the key");

  answers = falPicture();
  await ana("POST", `/api/generate/${late.id}/retry`);
  const found = await settled(late.id);
  expect(found.status).toBe("ready");
  expect(posts()).toHaveLength(1);
  expect(found.generation.usageId).toBe(late.generation.usageId);
  expect((await booked(found))!.units).toEqual({ count: 1 });
});

test("trying again is a new wish, so the budget of the message before does not refuse it", async () => {
  const { generate: service } = server.services;
  // It may have been charged, so it goes on counting for the message.
  answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => json({ detail: "busy" }, 504);
  // Just enough for one picture and its check.
  const { usd: runLimitUsd } = await service.estimate({ kind: "image", prompt: "x" }, ana.userId);
  const message = { runId: "run_message-media", runLimitUsd };
  const context = { ownerId: ana.userId, purpose: "image", ...message };
  const { id } = await service.start(context, { kind: "image", prompt: "x" });
  expect(await booked(await settled(id))).toMatchObject({ status: "unknown", costUsd: 0.006 });

  answers = falPicture();
  expect((await ana("POST", `/api/generate/${id}/retry`)).status).toBe(200);
  const made = await settled(id);
  expect(made.status).toBe("ready");
  expect(await booked(made)).toMatchObject({ status: "spent", runId: null });
  // The chat still finds what it started.
  expect(made.generation.context).toMatchObject(message);
});

test("two retries at once start one try and set money aside once", async () => {
  const refused = () => json({ detail: "no" }, 422);
  answers[`POST ${FAL}/fal-ai/flux/schnell`] = refused;
  const { id } = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  const { db } = server.services.database;
  const pictures = () => db.select().from(usage).where(eq(usage.purpose, "image"));
  const before = (await pictures()).length;
  answers = falPicture();
  calls = [];
  const tries = await Promise.all(
    Array.from({ length: 5 }, () => ana("POST", `/api/generate/${id}/retry`)),
  );
  expect(tries.map((t) => t.status).sort()).toEqual([200, 409, 409, 409, 409]);
  expect((await settled(id)).status).toBe("ready");
  expect(posts()).toHaveLength(1);
  const rows = await pictures();
  expect(rows).toHaveLength(before + 1);
  expect(rows.some((r) => r.status === "reserved")).toBe(false);
});

test("a job left over from an earlier try does nothing", async () => {
  const { jobs } = server.services;
  const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  await server.services.database.db
    .update(assetTable)
    .set({ status: "processing" })
    .where(eq(assetTable.id, asset.id));
  calls = [];
  const payload = { assetId: asset.id, tryId: "tsk_old" };
  const old = await jobs.enqueue({ type: "generate", ownerId: ana.userId, payload });
  await until(async () => (await jobs.get(old.id, ana.userId)).status === "succeeded");
  expect(calls).toHaveLength(0);
  expect((await ana("GET", `/api/assets/${asset.id}`)).body.status).toBe("processing");
});

describe("addresses in fal's answers", () => {
  const LOCAL = "http://127.0.0.1:9999/x";
  const localCalls = () => calls.filter((c) => c.url.includes("127.0.0.1"));

  test.each(["status_url", "response_url", "cancel_url"])(
    "%s must be fal's own, or the key would go elsewhere",
    async (name) => {
      for (const bad of [
        LOCAL,
        "https://queue.fal.run.example.com/x",
        "https://a@queue.fal.run/",
      ]) {
        calls = [];
        answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => json({ ...ticket, [name]: bad });
        const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
        expect(asset.error).toContain("not its own");
        expect(calls).toHaveLength(1);
        expect((await booked(asset))!.status).toBe("unknown");
      }
    },
  );
  test("a file is not fetched from elsewhere, not even after a redirect", async () => {
    const to = (location: string) => () =>
      new Response(null, { status: 302, headers: { location } });
    answers[`GET ${ticket.response_url}`] = () => json({ images: [{ url: LOCAL }] });
    let asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
    expect(asset.status).toBe("failed");
    answers = { ...falPicture(), [`GET ${FILE}`]: to(LOCAL) };
    asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
    expect(asset.status).toBe("failed");
    expect(localCalls()).toHaveLength(0);

    answers = { ...falPicture(), [`GET ${FILE}`]: to("https://v3b.fal.media/b.png") };
    answers["GET https://v3b.fal.media/b.png"] = () => new Response(PNG);
    asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
    expect(asset.status).toBe("ready");
  });
  test("only media is kept", async () => {
    for (const type of ["text/html", "image/svg+xml", "application/json"]) {
      answers[`GET ${FILE}`] = () => new Response("<x>", { headers: { "content-type": type } });
      const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
      expect(asset.error, type).toContain("not media");
      expect((await booked(asset))!.status).toBe("spent");
    }
  });
});

test.each([403, 404, 408, 410, 429])(
  "the file host answers %i: the paid request is kept, and retry does not pay again",
  async (status) => {
    answers[`GET ${FILE}`] = () => json({ detail: "no" }, status);
    const { body } = await generate({ kind: "image", prompt: "x" });
    const lost = await settled(body.id);
    expect(lost.error).toContain(`did not arrive (${status})`);
    expect(await booked(lost)).toMatchObject({ status: "spent", units: { count: 1 } });
    answers = falPicture();
    expect((await ana("POST", `/api/generate/${lost.id}/retry`)).status).toBe(200);
    expect((await settled(lost.id)).status).toBe("ready");
    expect(posts()).toHaveLength(1);
  },
  30_000,
);

test("a 404 for the status may be a hiccup, and never leads to a second payment", async () => {
  let tries = 0;
  answers[`GET ${ticket.status_url}`] = () =>
    tries++ ? json({ status: "COMPLETED" }) : json({ detail: "not found" }, 404);
  expect((await settled((await generate({ kind: "image", prompt: "x" })).body.id)).status).toBe(
    "ready",
  );
  calls = [];
  answers[`GET ${ticket.status_url}`] = () => json({ detail: "not found" }, 404);
  const gone = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect(gone.status).toBe("failed");
  expect((await booked(gone))!.status).toBe("unknown");
  await ana("POST", `/api/generate/${gone.id}/retry`);
  await settled(gone.id);
  expect(posts()).toHaveLength(1);
});

test("a refused address keeps the paid request and names the place", async () => {
  answers[`GET ${ticket.response_url}`] = () =>
    json({ images: [{ url: "https://storage.googleapis.com/someone-else/a.png" }] });
  const lost = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect(lost.error).toContain("(storage.googleapis.com)");
  // fal's own bucket is fine.
  const url = "https://storage.googleapis.com/falserverless/a.png";
  answers[`GET ${ticket.response_url}`] = () =>
    json({ images: [{ url, content_type: "image/png" }] });
  answers[`GET ${url}`] = () => new Response(PNG);
  await ana("POST", `/api/generate/${lost.id}/retry`);
  expect((await settled(lost.id)).status).toBe("ready");
  expect(posts()).toHaveLength(1);
});

test("a job is not over until its clean-up is, so a quick retry is booked too", async () => {
  const { assets, jobs } = server.services;
  const { db } = server.services.database;
  const project = await ana("POST", "/api/projects", { name: "Quick" });
  const getMany = assets.getMany.bind(assets);
  // The clean-up reads twice. It stops for a moment between the second read and what it does next.
  let reads = 0;
  const slow = vi.spyOn(assets, "getMany").mockImplementation(async (ids, ownerId) => {
    const found = await getMany(ids, ownerId);
    if (ids.length && ++reads % 2 === 0) await new Promise((resolve) => setTimeout(resolve, 300));
    return found;
  });
  for (let i = 0; i < 3; i++) {
    answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => json({ detail: "no" }, 422);
    const body = { kind: "image", prompt: "x", projectId: project.body.id };
    const { id } = (await generate(body)).body;
    const [job] = await jobs.list(ana.userId, project.body.id, "generate");
    await until(async () => (await jobs.get(job!.id, ana.userId)).status === "failed");
    const done = Date.now() + 600;
    answers = falPicture();
    answers[`GET ${ticket.status_url}`] = () =>
      json({ status: Date.now() < done ? "IN_PROGRESS" : "COMPLETED" });
    await jobs.retry(job!.id, ana.userId);
    const asset = await until(async () => {
      const now = await assets.get(id, ana.userId);
      return now.status === "ready" && now;
    }, 20_000);
    const [row] = await db
      .select()
      .from(usage)
      .where(eq(usage.id, (asset.generation as { usageId: string }).usageId));
    expect(row).toMatchObject({ status: "spent", costUsd: 0.006 });
  }
  slow.mockRestore();
}, 60_000);

test("a worker that dies right after a failure does not send again by itself", async () => {
  const { jobs } = server.services;
  answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => json({ detail: "no" }, 422);
  const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  calls = [];
  answers = falPicture();
  const payload = { assetId: asset.id, tryId: asset.generation.tryId };
  // Its second attempt: the first cleaned up, but never said that it ended.
  const { id } = await jobs.enqueue({
    type: "generate",
    ownerId: ana.userId,
    payload,
    attempts: 1,
  } as never);
  await until(async () => (await jobs.get(id, ana.userId)).status === "failed");
  expect(calls).toHaveLength(0);
});

test.each([502, 503, 504])("%i for a submit: fal may have it, so it is counted", async (status) => {
  answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => json({ detail: "busy" }, status);
  const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect(posts()).toHaveLength(1);
  expect(await booked(asset)).toMatchObject({ status: "unknown" });
});

test("only 422 for a result makes it free", async () => {
  answers[`GET ${ticket.response_url}`] = () => json({ detail: "cannot do this" }, 422);
  const free = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect(await booked(free)).toBeUndefined();
  for (const status of [400, 402, 403, 404]) {
    answers[`GET ${ticket.response_url}`] = () => json({ detail: "cannot do this" }, status);
    const kept = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
    expect((await booked(kept))!.status, String(status)).toBe("unknown");
  }
});

test("counted while nobody knew, then free once fal says it failed", async () => {
  PATIENCE.longestMs = 0;
  answers[`GET ${ticket.status_url}`] = () => json({ status: "IN_PROGRESS" });
  const late = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect((await booked(late))!.costUsd).toBe(0.006);
  answers[`GET ${ticket.status_url}`] = () =>
    json({ status: "COMPLETED", error: "Runner crashed", error_type: "runner_error" });
  await ana("POST", `/api/generate/${late.id}/retry`);
  await settled(late.id);
  expect((await booked(late))!.costUsd).toBe(0);
});

test("the person's own words in an error are not taken for the reason", async () => {
  const prompt = "a safety helmet, no subscription, moderation meeting";
  const cases: [object, number, string][] = [
    [
      { detail: [{ type: "value_error", msg: "The size is wrong", input: { prompt } }] },
      422,
      "The size is wrong",
    ],
    [{ detail: `Could not read the words: ${prompt}` }, 422, "Could not read the words"],
    [
      { detail: [{ type: "content_policy_violation", msg: "Blocked", input: prompt }] },
      422,
      "refused this content",
    ],
    [{ detail: "Flagged by our safety system." }, 403, "refused this content"],
  ];
  for (const [body, status, message] of cases) {
    answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => json(body, status);
    const asset = await settled((await generate({ kind: "image", prompt })).body.id);
    expect(asset.error).toContain(message);
  }
});

test("with another key, retry asks for a new one: only the old key can see the old request", async () => {
  const { config } = server.services;
  PATIENCE.longestMs = 0;
  answers[`GET ${ticket.status_url}`] = () => json({ status: "IN_PROGRESS" });
  const late = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect(JSON.stringify(late)).not.toContain("fal-secret");
  answers = falPicture();
  config.FAL_KEY = "fal-another";
  await ana("POST", `/api/generate/${late.id}/retry`);
  expect((await settled(late.id)).status).toBe("ready");
  config.FAL_KEY = "fal-secret";
  expect(posts()).toHaveLength(2);
});

test("only 429 makes us send a request again", async () => {
  answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => json({ detail: "busy" }, 503);
  const asset = await settled((await generate({ kind: "image", prompt: "x" })).body.id);
  expect(asset.status).toBe("failed");
  expect(posts()).toHaveLength(1);
});

test("this server's ElevenLabs key speaks only with the voices we list", async () => {
  const { status, body } = await generate({ kind: "voice", prompt: "Hi", voice: "someoneElse" });
  expect(status).toBe(422);
  expect(body.error.message).toContain("no voice called someoneElse");
  expect(calls).toHaveLength(0);
});

describe("a voice that is not on our list", () => {
  const VOICE = "myOwnVoice1";
  const about = `GET https://api.elevenlabs.io/v1/voices/${VOICE}`;
  const speak = `POST https://api.elevenlabs.io/v1/text-to-speech/${VOICE}/with-timestamps`;
  const verified = {
    voice_id: VOICE,
    is_owner: true,
    category: "professional",
    voice_verification: { requires_verification: true, is_verified: true },
  };
  const ask = { kind: "voice", prompt: "Hello", voice: VOICE };
  let eve: typeof ana;
  beforeAll(async () => {
    eve = await server.signUp("eve");
    await saveKey(server.services, eve.userId, "elevenlabs", "eve-own-key");
  });

  test("speaks when ElevenLabs says that it is theirs and verified", async () => {
    answers[about] = () => json(verified);
    answers[speak] = () =>
      json({ audio_base64: Buffer.from("sound").toString("base64"), alignment: null });
    const { status, body } = await eve("POST", "/api/generate", ask);
    expect(status).toBe(201);
    await until(async () => stored[body.id]);
    // Once when it is asked for, and once right before it is paid for.
    expect(calls.map((c) => `${c.method} ${c.url.split("?")[0]}`)).toEqual([about, about, speak]);
  });

  test.each([
    ["a quick clone", { ...verified, category: "cloned" }],
    ["somebody else's", { ...verified, is_owner: false }],
    ["nobody's", { ...verified, is_owner: null }],
    ["not verified", { ...verified, voice_verification: { is_verified: false } }],
    ["without a verification", { ...verified, voice_verification: null }],
    ["another voice", { ...verified, voice_id: "other" }],
    ["an answer without fields", {}],
  ])("is refused when it is %s", async (_, answer) => {
    answers[about] = () => json(answer);
    for (const path of ["/api/generate", "/api/generate/estimate"]) {
      const { status, body } = await eve("POST", path, ask);
      expect(status).toBe(422);
      expect(body.error.code).toBe("voice_not_verified");
      expect(body.error.message).toContain("Choose one from the list");
    }
    expect(posts()).toHaveLength(0);
  });

  test("is refused when ElevenLabs does not know it, or does not answer", async () => {
    answers[about] = () => json({ detail: { status: "voice_not_found", message: "No" } }, 400);
    expect((await eve("POST", "/api/generate", ask)).body.error.code).toBe("voice_not_verified");
    answers[about] = () => json({}, 500);
    expect((await eve("POST", "/api/generate", ask)).status).toBe(502);
    answers[about] = () => new Response("not JSON");
    expect((await eve("POST", "/api/generate", ask)).body.error.message).toContain("Try again");
    expect(posts()).toHaveLength(0);
  });

  test("is not paid for when it stops being verified while it waits", async () => {
    let asked = 0;
    answers[about] = () => json({ ...verified, is_owner: asked++ === 0 });
    const { body } = await eve("POST", "/api/generate", ask);
    const failed = await until(async () => {
      const [asset] = await server.services.assets.getMany([body.id], eve.userId);
      return asset?.status === "failed" && asset;
    });
    expect(failed.error).toContain("This voice cannot be used");
    expect(posts()).toHaveLength(0);
    const { db } = server.services.database;
    expect(
      await db
        .select()
        .from(usage)
        .where(eq(usage.id, String(failed.generation!.usageId))),
    ).toEqual([]);
  });
});

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

describe("the record of what was made", () => {
  const recordsOf = (ownerId: string) =>
    server.services.database.db
      .select()
      .from(generationRecords)
      .where(eq(generationRecords.ownerId, ownerId))
      .orderBy(desc(generationRecords.createdAt));

  test("names the request and the file, and stays when the asset is gone", async () => {
    answers[`POST ${FAL}/fal-ai/flux/schnell`] = () => json({ ...ticket, request_id: "fal-7" });
    const { body } = await generate({ kind: "image", prompt: "a lamp for the record" });
    await settled(body.id);
    await server.services.assets.erase(await server.services.assets.get(body.id, ana.userId));
    const [record] = await recordsOf(ana.userId);
    expect(record).toMatchObject({
      ...{ assetId: body.id, kind: "image", model: "fal/flux-schnell", outcome: "made" },
      ...{ prompt: "a lamp for the record", requestId: "fal-7", madeSha256: sha(PNG) },
      ...{ givenSha256: [], reason: null },
    });
  });

  test("says why something failed", async () => {
    answers[`GET ${ticket.status_url}`] = () =>
      json({ status: "COMPLETED", error: "content_policy_violation", error_type: "invalid" });
    const { body } = await generate({ kind: "image", prompt: "a lamp that is refused" });
    await settled(body.id);
    const [record] = await recordsOf(ana.userId);
    expect(record).toMatchObject({ assetId: body.id, outcome: "failed", madeSha256: null });
    expect(record!.reason).toContain("fal refused this content");
  });

  test("holds a voice that was made, and one that was refused", async () => {
    const mia = await server.signUp("mia");
    const say = { kind: "voice", prompt: "Hello" };
    const spoken = json({ audio_base64: "c291bmQ=", alignment: null }, 200, {
      "request-id": "eleven-7",
    });
    const voice = server.services.generate.models("voice").find((m) => m.provider === "elevenlabs")!
      .voices![0]!.id;
    answers[`POST https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps`] = () =>
      spoken;
    const { body } = await mia("POST", "/api/generate", { ...say, voice });
    await until(async () => stored[body.id]);
    const refused = await mia("POST", "/api/generate", { ...say, voice: "someoneElse" });
    expect(refused.body.error.code).toBe("voice_not_listed");
    // Asking for the price is not asking for the voice.
    await mia("POST", "/api/generate/estimate", { ...say, voice: "someoneElse" });
    expect(await recordsOf(mia.userId)).toMatchObject([
      { voice: "someoneElse", outcome: "refused", requestId: null },
      { voice, outcome: "made", requestId: "eleven-7", madeSha256: sha(stored[body.id]!) },
    ]);
  });
});

test("a video cannot be the end picture, and only one clip can be changed", async () => {
  const add = async (kind: "video" | "image") => {
    const mime = `${kind}/x`;
    const row = { ownerId: ana.userId, kind, name: kind, mime, durationMs: 5000 };
    const asset = await server.services.assets.create({
      ...row,
      status: "ready",
      source: "upload",
    });
    return asset.id;
  };
  const [clip, other, picture] = [await add("video"), await add("video"), await add("image")];
  const two = await generate({ kind: "video", prompt: "x", referenceAssetIds: [clip, other] });
  expect(two.body.error.message).toBe("Only one clip can be changed at a time.");
  const end = { referenceAssetIds: [picture], params: { endFrameAssetId: clip } };
  const { body } = await generate({ kind: "video", prompt: "x", ...end });
  expect(body.error.message).toContain("End on a picture");
});

test("a Sarvam voice that fails after its sound was made is counted", async () => {
  server.services.config.SARVAM_API_KEY = "sarvam-secret";
  const request = { kind: "voice", model: "sarvam/bulbul-v4-flash", prompt: "Good morning" };
  answers["POST https://api.sarvam.ai/text-to-speech"] = () =>
    json({ audios: [Buffer.alloc(4800).toString("base64")] });
  answers["POST https://api.sarvam.ai/speech-to-text"] = () => json({ error: "bad" }, 500);
  const half = await settled((await generate(request)).body.id);
  expect(half.status).toBe("failed");
  expect((await booked(half))!.status).toBe("unknown");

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

test("cancelling something that has just started is counted", async () => {
  let cancelled = false;
  answers[`GET ${ticket.status_url}`] = () =>
    json({ status: cancelled ? "IN_PROGRESS" : "IN_QUEUE" });
  answers[`PUT ${ticket.cancel_url}`] = () => {
    cancelled = true;
    return json({ status: "CANCELLATION_REQUESTED" }, 202);
  };
  const project = await ana("POST", "/api/projects", { name: "P" });
  const { body } = await generate({ kind: "image", prompt: "x", projectId: project.body.id });
  const [job] = (await ana("GET", `/api/projects/${project.body.id}/jobs`)).body;
  await until(async () => calls.some((c) => c.url === ticket.status_url));
  await ana("POST", `/api/jobs/${job.id}/cancel`);
  expect((await booked(await settled(body.id)))!.status).toBe("unknown");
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

test("a pause is cut into the sound, and no direction is in its words or its name", async () => {
  const { ffmpeg, speech } = server.services;
  const tone = ["-f", "lavfi", "-i", "sine=frequency=300:duration=1.5:sample_rate=44100"];
  const mp3 = (await ffmpeg.run([...tone, "-f", "mp3", "pipe:1"])).stdout;
  const sent = "[sad] He left. [happy] Rain.";
  answers["POST https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb/with-timestamps"] =
    () =>
      json({
        audio_base64: mp3.toString("base64"),
        alignment: {
          characters: [...sent],
          character_start_times_seconds: [...sent].map((_, i) => i / 20),
          character_end_times_seconds: [...sent].map((_, i) => (i + 1) / 20),
        },
      });
  const context = { ownerId: ana.userId, purpose: "voice" };
  const text = "[sad] He left. [happy, pause 0.8] Rain.";
  const { asset, words } = await speech.say(context, { text });
  expect(JSON.parse(calls[0]!.body).text).toBe(sent);
  // It was quiet for 450 ms already.
  expect(words).toEqual([
    { text: "He", startMs: 300, endMs: 400 },
    { text: "left.", startMs: 450, endMs: 700 },
    { text: "Rain.", startMs: 1500, endMs: 1750 },
  ]);
  const { name, transcript } = await settled(asset.id);
  expect(name).toBe("He left. Rain.");
  expect(transcript.words).toEqual(words);
  const path = join(server.services.config.DATA_DIR, "paused.wav");
  await writeFile(path, stored[asset.id]!);
  const { durationMs } = await ffmpeg.probe(path);
  expect(durationMs).toBeGreaterThan(1840);
  expect(durationMs).toBeLessThan(1920);
});

test("a line with a direction, a number, and a pause is sent and paid for as it is said", async () => {
  const { ffmpeg, speech } = server.services;
  const tone = ["-f", "lavfi", "-i", "sine=frequency=300:duration=6:sample_rate=44100"];
  const mp3 = (await ffmpeg.run([...tone, "-f", "mp3", "pipe:1"])).stdout;
  const sent = "[sad] It was four hundred fifty dollars. [happy] three hundred people paid.";
  answers["POST https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb/with-timestamps"] =
    () =>
      json({
        audio_base64: mp3.toString("base64"),
        alignment: {
          characters: [...sent],
          character_start_times_seconds: [...sent].map((_, i) => i / 20),
          character_end_times_seconds: [...sent].map((_, i) => (i + 1) / 20),
        },
      });
  const context = { ownerId: ana.userId, purpose: "voice" };
  const text = "[sad] It was $450. [happy, pause 0.8] 300 people paid.";
  const { words } = await speech.say(context, { text });
  expect(JSON.parse(calls[0]!.body).text).toBe(sent);
  expect(words.map((word) => word.text)).toEqual(["It", "was", "$450.", "300", "people", "paid."]);
  // The silence lies between the two numbers.
  const [, , price, count] = words;
  expect(count!.startMs - price!.endMs).toBe(800);
});

test("a voice whose sound cannot be opened is kept as it came", async () => {
  const sent = "Rain.";
  answers["POST https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb/with-timestamps"] =
    () =>
      json({
        audio_base64: Buffer.from("sound").toString("base64"),
        alignment: {
          characters: [...sent],
          character_start_times_seconds: [...sent].map((_, i) => i / 20),
          character_end_times_seconds: [...sent].map((_, i) => (i + 1) / 20),
        },
      });
  const context = { ownerId: ana.userId, purpose: "voice" };
  const { asset } = await server.services.speech.say(context, { text: "[pause 0.8] Rain." });
  await until(async () => stored[asset.id]);
  expect(stored[asset.id]!.toString()).toBe("sound");
});

test("a voice is sent words for signs and numbers, and the captions keep what is written", async () => {
  const spoken = "Only four hundred ninety-nine rupees now";
  const url = "https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb/with-timestamps";
  answers[`POST ${url}`] = () =>
    json({
      audio_base64: Buffer.from("sound").toString("base64"),
      alignment: {
        characters: [...spoken],
        character_start_times_seconds: [...spoken].map((_, i) => i / 10),
        character_end_times_seconds: [...spoken].map((_, i) => (i + 1) / 10),
      },
    });
  const context = { ownerId: ana.userId, purpose: "voice" };
  const { asset, words } = await server.services.speech.say(context, { text: "Only ₹499 now 🔥" });
  expect(JSON.stringify(calls.find((c) => c.url.startsWith(url)))).toContain(spoken);
  expect(words).toEqual([
    { text: "Only", startMs: 0, endMs: 400 },
    { text: "₹499", startMs: 500, endMs: 3600 },
    { text: "now", startMs: 3700, endMs: 3925 },
    { text: "🔥", startMs: 3925, endMs: 4000 },
  ]);
  // Paid for by what was sent.
  expect((await booked(asset))!.units).toEqual({ characters: spoken.length });
});

test("refuses what a model cannot do, with its limits", async () => {
  const cases: [object, string][] = [
    [{ kind: "video", prompt: "x", durationMs: 60_000 }, "1 to 15 seconds"],
    [{ kind: "image", prompt: "x", aspect: "7:1" }, "Choose one of"],
    [{ kind: "video", model: "fal/flux-schnell", prompt: "x" }, "does not make this"],
    [{ kind: "image", model: "fal/nothing", prompt: "x" }, "no model called"],
    [{ kind: "voice", prompt: "[sad, pause 1]" }, "no words to say"],
    [{ kind: "video", model: "fal/wan-2.7-edit", prompt: "x" }, "needs a video"],
  ];
  for (const [request, message] of cases) {
    const { status, body } = await generate(request);
    expect(status).toBe(422);
    expect(body.error.message).toContain(message);
  }
  expect(calls).toHaveLength(0);
});

test("money for something that a job started is not given back when that job ends", async () => {
  const { generate: service, spending } = server.services;
  let answer = () => {};
  const open = new Promise<void>((resolve) => {
    answer = resolve;
  });
  answers[`GET ${ticket.status_url}`] = async () => {
    await open;
    return json({ status: "COMPLETED" });
  };
  const context = { ownerId: ana.userId, purpose: "scene", jobId: "tsk_ended" };
  const asset = await service.start(context, { kind: "image", prompt: "x" });
  await spending.closeJobs("tsk_ended");
  answer();
  expect((await settled(asset.id)).status).toBe("ready");
  expect(await booked(asset as never)).toMatchObject({ status: "spent", jobId: null });
});

describe("pictures straight from OpenAI and Google", () => {
  const OPENAI = "POST https://api.openai.com/v1/images";
  const GOOGLE = "POST https://generativelanguage.googleapis.com/v1beta/interactions";
  const flare = {
    kind: "image" as const,
    model: "openai/gpt-image-2.5-flare",
    prompt: "a red bicycle",
  };
  const banana = { ...flare, model: "google/gemini-nano-banana-2.1" };
  // As in their documents.
  const drawn = {
    created: 0,
    data: [{ b64_json: PNG.toString("base64") }],
    output_format: "png",
    usage: {
      input_tokens: 510,
      input_tokens_details: { image_tokens: 500, text_tokens: 10 },
      output_tokens: 367,
      total_tokens: 877,
    },
  };
  const interaction = (content: object[]) => ({
    object: "interaction",
    status: "completed",
    steps: [{ type: "thought" }, { type: "model_output", content }],
    usage: {
      total_input_tokens: 10,
      total_output_tokens: 1120,
      total_thought_tokens: 200,
      output_tokens_by_modality: [{ modality: "image", tokens: 1120 }],
    },
  });
  const picture = { type: "image", mime_type: "image/jpeg", data: PNG.toString("base64") };

  beforeAll(() => {
    const { config } = server.services;
    Object.assign(config, { OPENAI_API_KEY: "openai-secret", GEMINI_API_KEY: "google-secret" });
  });
  afterAll(() => {
    const { config } = server.services;
    Object.assign(config, { OPENAI_API_KEY: undefined, GEMINI_API_KEY: undefined });
  });

  test("a picture arrives, and the books hold what the answer says it cost", async () => {
    answers = {
      [`${OPENAI}/generations`]: () => json(drawn),
      [GOOGLE]: () => json(interaction([{ type: "text", text: "Here" }, picture])),
    };
    const one = await settled((await generate({ ...flare, aspect: "9:16" })).body.id);
    expect(one).toMatchObject({ status: "ready", mime: "image/png" });
    expect(stored[one.id]).toEqual(PNG);
    expect(JSON.parse(calls[0]!.body)).toEqual({
      model: "gpt-image-2.5-flare",
      prompt: "a red bicycle",
      quality: "medium",
      size: "1072x1920",
    });
    const cost = 10 * 5e-6 + 500 * 8e-6 + 367 * 30e-6;
    expect((await booked(one))!.costUsd).toBeCloseTo(cost, 8);

    calls = [];
    const two = await settled((await generate({ ...banana, resolution: "2K" })).body.id);
    expect(two).toMatchObject({ status: "ready", mime: "image/jpeg" });
    expect(stored[two.id]).toEqual(PNG);
    expect(JSON.parse(calls[0]!.body)).toEqual({
      model: "gemini-nano-banana-2.1",
      input: [{ type: "text", text: "a red bicycle" }],
      response_format: { type: "image", aspect_ratio: "16:9", image_size: "2K" },
      generation_config: { thinking_level: "minimal" },
      store: false,
    });
    const thought = 10 * 1.5e-6 + 200 * 7.5e-6 + 1120 * 30e-6;
    expect((await booked(two))!.costUsd).toBeCloseTo(thought, 8);
  });

  test("thinking has its own room in the books, and the shown price stays the usual one", async () => {
    const held = Promise.withResolvers<Response>();
    answers = { [GOOGLE]: () => held.promise as unknown as Response };
    // Without the check for real people, which has a price of its own.
    const price = await server.services.generate.price(banana);
    expect(price.usd).toBeCloseTo(0.041, 3);
    const { body } = await generate(banana);
    await until(async () => calls.length === 1);
    expect((await booked(body))!.costUsd).toBeCloseTo(0.0336 + 32_768 * 7.5e-6, 3);
    // Without its token counts, nobody knows what it cost.
    held.resolve(json({ ...interaction([picture]), usage: undefined }));
    const asset = await settled(body.id);
    expect(asset.status).toBe("ready");
    expect((await booked(asset))!.costUsd).toBeCloseTo(0.0336 + 32_768 * 7.5e-6, 3);
    const { body: models } = await ana("GET", "/api/generate/models");
    expect(JSON.stringify(models)).not.toContain("mostCost");
  });

  test("a broken answer is counted and says so, and a failed one costs what it says", async () => {
    const stopped = "stopped in the middle. Try again.";
    const cutInTheMiddle = () =>
      new ReadableStream({ pull: (controller) => controller.error(new Error("cut")) });
    const usage = { total_input_tokens: 10, total_output_tokens: 0, total_thought_tokens: 100 };
    const failed = (code: string, message: string) => () =>
      json({ status: "failed", errors: [{ code, message }], usage });
    const cases: [object, () => Response, string, number | undefined][] = [
      [flare, () => new Response("<html>"), stopped, undefined],
      [flare, () => new Response(""), stopped, undefined],
      [flare, () => new Response('{"data": [{"b64_'), stopped, undefined],
      [flare, () => new Response(cutInTheMiddle()), stopped, undefined],
      [banana, () => json(null), stopped, undefined],
      [banana, () => json({ status: "completed", steps: {} }), stopped, undefined],
      [banana, failed("internal", "Something broke"), "has a problem right now", 765e-6],
      [banana, failed("prohibited_content", "Not this"), "refused this content", 765e-6],
    ];
    for (const [request, answer, message, costUsd] of cases) {
      calls = [];
      answers = { [`${OPENAI}/generations`]: answer, [GOOGLE]: answer };
      const asset = await settled((await generate(request)).body.id);
      expect(asset.error).toContain(message);
      expect(posts()).toHaveLength(1);
      const books = (await booked(asset))!;
      expect(books.status).toBe(costUsd ? "spent" : "unknown");
      if (costUsd) expect(books.costUsd).toBeCloseTo(costUsd, 8);
    }
  });

  test("given pictures are sent along, small when they can be, and keep their shape", async () => {
    const { assets, config, ffmpeg, storage } = server.services;
    const ids: string[] = [];
    for (const color of ["red", "red@0.5"]) {
      const file = join(config.DATA_DIR, `given-${ids.length}.png`);
      const source = `color=${color}:size=64x32,format=rgba`;
      await ffmpeg.run(["-f", "lavfi", "-i", source, "-frames:v", "1", file]);
      await storage.putFile(`test/given-${ids.length}`, file, "image/png");
      const { id } = await assets.create({
        ownerId: ana.userId,
        kind: "image",
        name: "Given",
        status: "ready",
        source: "upload",
        mime: "image/png",
        files: { original: `test/given-${ids.length}` },
      });
      ids.push(id);
    }
    answers = {
      [`${OPENAI}/edits`]: () => json(drawn),
      [GOOGLE]: () => json(interaction([picture])),
    };
    const given = { referenceAssetIds: ids };
    expect((await settled((await generate({ ...flare, ...given })).body.id)).status).toBe("ready");
    const edit = JSON.parse(calls[0]!.body);
    expect(edit.size).toBe("auto");
    expect(edit.images).toEqual([
      { image_url: expect.stringMatching(/^data:image\/jpeg;base64,\/9j\//) },
      { image_url: expect.stringMatching(/^data:image\/png;base64,iVBOR/) },
    ]);

    calls = [];
    expect((await settled((await generate({ ...banana, ...given })).body.id)).status).toBe("ready");
    const { input, response_format } = JSON.parse(calls[0]!.body);
    expect(input[2]).toMatchObject({
      type: "image",
      mime_type: "image/png",
      data: expect.stringMatching(/^iVBOR/),
    });
    expect(response_format).not.toHaveProperty("aspect_ratio");
  });

  test("a refusal is free, no picture is paid for, and a cut connection is counted", async () => {
    const blocked = { type: "image_generation_user_error", code: "moderation_blocked" };
    const verify = "Your organization must be verified to use this model.";
    const cases: [object, string, () => Response, string, string | undefined][] = [
      [flare, "generations", () => json({ error: blocked }, 400), "OpenAI refused", undefined],
      [
        flare,
        "generations",
        () => json({ error: { message: verify } }, 403),
        "Your OpenAI plan or key does not include this.",
        undefined,
      ],
      [flare, "generations", () => json({ data: [] }), "OpenAI made no picture", "spent"],
      [flare, "generations", cutOff, "OpenAI did not answer", "unknown"],
      [
        banana,
        "",
        () => json({ error: { code: "blocklist", message: "Input blocked: a word" } }, 400),
        "Google Gemini refused",
        undefined,
      ],
      [
        banana,
        "",
        () => json(interaction([{ type: "text", text: "Which one?" }])),
        "Google Gemini made no picture",
        "spent",
      ],
      [banana, "", cutOff, "Google Gemini did not answer", "unknown"],
    ];
    for (const [request, path, answer, message, status] of cases) {
      calls = [];
      answers = { [path ? `${OPENAI}/${path}` : GOOGLE]: answer };
      const asset = await settled((await generate(request)).body.id);
      expect(asset.status).toBe("failed");
      expect(asset.error).toContain(message);
      expect(posts()).toHaveLength(1);
      expect((await booked(asset))?.status).toBe(status);
    }
  });

  test("the size of a picture counts as many tokens as in OpenAI's price list", () => {
    expect(gptImageTokens({ width: 1024, height: 1024 })).toBe(439);
    expect(gptImageTokens({ width: 1536, height: 1024 })).toBe(343);
    expect(gptImageTokens({ width: 1024, height: 1536 })).toBe(343);
  });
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

test("a voice can be heard for free, and is fetched once", async () => {
  const id = "EXAVITQu4vr4xnSDxMaL";
  const about = `https://api.elevenlabs.io/v1/voices/${id}`;
  const preview = "https://storage.googleapis.com/eleven-public-prod/a.mp3";
  answers[`GET ${about}`] = () => json({ preview_url: preview });
  answers[`GET ${preview}`] = () => new Response(null, { status: 404 });
  const listen = (voice: string) => ana("GET", `/api/generate/voices/${voice}/sample`);
  expect((await listen(id)).body.error.message).toBe("The sample did not arrive. Try again.");
  calls = [];
  answers[`GET ${preview}`] = () => new Response("sound");
  for (let i = 0; i < 2; i++) {
    const { status, headers, body } = await listen(id);
    expect(status).toBe(200);
    expect(headers.get("content-type")).toBe("audio/mpeg");
    expect(body).toBe("sound");
  }
  expect(calls.map((call) => call.url)).toEqual([about, preview]);
  const { voices } = (await ana("GET", "/api/generate/models?kind=voice")).body[0];
  expect(voices[0]).toMatchObject({ name: "George", sample: true });
  // Only voices from our list, so nothing else can be asked for.
  expect((await listen("somebody")).status).toBe(404);
  expect((await listen("shubh_en_narration")).status).toBe(404);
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

const brokenAfter = (text: string) =>
  new ReadableStream({
    start: (to) => to.enqueue(new TextEncoder().encode(text)),
    pull: (to) => to.error(new Error("cut")),
  });
describe("pictures with a role, and a finished voice", () => {
  const hashes: Record<string, string> = {};
  const recordOf = async (asset: Awaited<ReturnType<typeof settled>>) => {
    const { db } = server.services.database;
    const id = String(asset.generation!.usageId);
    return (await db.select().from(generationRecords).where(eq(generationRecords.id, id)))[0];
  };
  const add = async (name: string, input: string[], row: object) => {
    const { assets, config, ffmpeg, storage } = server.services;
    const path = join(config.DATA_DIR, name);
    await ffmpeg.run([...input, path]);
    const sha256 = sha(await readFile(path));
    await storage.putFile(`test/${name}`, path, "application/octet-stream");
    const { id } = await assets.create({
      ...{ ownerId: ana.userId, kind: "image", name, status: "ready", source: "upload" },
      ...{ mime: "image/png", files: { original: `test/${name}` }, ...row },
    });
    hashes[id] = sha256;
    return id;
  };
  const drawn = (color: string, size: string) => {
    const [width, height] = size.split("x").map(Number);
    const input = ["-f", "lavfi", "-i", `color=${color}:size=${size}`, "-frames:v", "1"];
    return add(`${color}.png`, input, { width, height });
  };
  let mira: string;
  let bakery: string;
  let opening: string;
  let voice: string;
  let song: string;

  beforeAll(async () => {
    mira = await drawn("red", "64x64");
    bakery = await drawn("green", "64x64");
    opening = await drawn("blue", "36x64");
    const sine = ["-f", "lavfi", "-i", "sine=duration=2.5"];
    const sound = { kind: "audio", mime: "audio/mpeg", durationMs: 2500 };
    voice = await add("voice.mp3", sine, {
      ...{ ...sound, source: "generated" },
      generation: { request: { kind: "voice", prompt: "Not again." } },
    });
    song = await add("song.mp3", sine, sound);
  });

  /** Answers for `endpoint`. Each file that is uploaded gets the next number as its address. */
  const making = (endpoint: string, result: object) => {
    let uploads = 0;
    answers = {
      "POST https://rest.fal.ai/storage/upload/initiate": () => {
        const n = ++uploads;
        const file_url = `https://v3.fal.media/${n}`;
        return json({ upload_url: "https://up.fal.media/1", file_url });
      },
      "PUT https://up.fal.media/1": () => new Response("{}"),
      [`POST ${FAL}/${endpoint}`]: () => json(ticket),
      [`GET ${ticket.status_url}`]: () => json({ status: "COMPLETED" }),
      [`GET ${ticket.response_url}`]: () => json(result),
      "GET https://v3.fal.media/o.mp4": () =>
        new Response("video", { headers: { "content-type": "video/mp4" } }),
      [`GET ${FILE}`]: () => new Response(PNG),
    };
    return () => JSON.parse(calls.find((c) => c.url.endsWith(endpoint))!.body);
  };
  const clip = { video: { url: "https://v3.fal.media/o.mp4" } };
  const cast = () => [
    { assetId: opening, role: "firstFrame" },
    { assetId: mira, role: "character", name: "Mira" },
    { assetId: bakery, role: "place", name: "the bakery" },
  ];

  test("H3 Max gets a first frame, the cast, and our voice, and the answer sets the price", async () => {
    const sent = making("minimax/h3-max/reference-to-video", { ...clip, reference_tokens: 5096 });
    const request = {
      ...{ kind: "video", prompt: "Mira sighs.", references: cast() },
      params: { soundAssetId: voice },
    };
    const asset = await settled((await generate(request)).body.id);
    expect(asset.error).toBeNull();
    expect(sent()).toMatchObject({
      ...{ target_audio_url: "https://v3.fal.media/1", image_url: "https://v3.fal.media/4" },
      reference_image_urls: ["https://v3.fal.media/2", "https://v3.fal.media/3"],
      // As long as the voice.
      duration: 2.5,
      prompt: expect.stringMatching(
        /^Image 1 is Mira\..*\nImage 2 is the bakery\..*\n\nMira sighs\.$/,
      ),
    });
    expect(sent()).not.toHaveProperty("aspect_ratio");
    expect((await booked(asset))!.costUsd).toBeCloseTo(2.5 * 0.08 + 0.02, 6);
    // The person's own words are kept, without what we added.
    expect(asset.generation!.request).toMatchObject({ prompt: "Mira sighs." });
    // The record holds what was really sent: all the words, and every file.
    expect(await recordOf(asset)).toMatchObject({
      ...{ prompt: sent().prompt, outcome: "made" },
      givenSha256: [voice, mira, bakery, opening].map((id) => hashes[id]),
    });

    // "Make another" keeps the roles.
    calls = [];
    const again = await ana("POST", `/api/generate/${asset.id}/vary`, { prompt: "Mira laughs." });
    expect((await settled(again.body.id)).status).toBe("ready");
    expect(sent().prompt).toContain("Image 1 is Mira.");
  }, 30_000);

  test("Muse Video 2 is told the shape of the first frame, and to keep our voice", async () => {
    const sent = making("meta/muse-video-2/reference-to-video", clip);
    const request = {
      ...{ kind: "video", model: "fal/muse-video-2", prompt: "Mira sighs." },
      ...{ referenceAssetIds: [opening], params: { soundAssetId: voice } },
    };
    const asset = await settled((await generate(request)).body.id);
    expect(asset.error).toBeNull();
    expect(sent()).toMatchObject({
      ...{ aspect_ratio: "9:16", duration: 4 },
      reference_audio_urls: ["https://v3.fal.media/1"],
      reference_image_urls: ["https://v3.fal.media/2"],
      prompt: expect.stringMatching(
        /^The video opens on @Image1\.[\s\S]*Copy the audio from @Audio1/,
      ),
    });
    const voiceFile = calls.find((c) => c.method === "PUT")!.file!;
    const { config, ffmpeg } = server.services;
    const path = join(config.DATA_DIR, "sent.mp3");
    await writeFile(path, new Uint8Array(await voiceFile.arrayBuffer()));
    const { stdout } = await ffmpeg.run([
      "-i",
      path,
      "-f",
      "s16le",
      "-ar",
      "8000",
      "-ac",
      "1",
      "-",
    ]);
    // Filled with silence to the length of the clip.
    expect(stdout.length / 16_000).toBeCloseTo(4, 0);

    // Another first frame brings its own shape, unless the person asks for one.
    const wide = await drawn("white", "64x36");
    for (const [more, shape] of [
      [{}, "16:9"],
      [{ aspect: "1:1" }, "1:1"],
    ] as const) {
      calls = [];
      const changes = { referenceAssetIds: [wide], ...more };
      const { body } = await ana("POST", `/api/generate/${asset.id}/vary`, changes);
      expect((await settled(body.id)).error).toBeNull();
      expect(sent().aspect_ratio).toBe(shape);
    }
  }, 30_000);

  test("Nano Banana 3 changes one picture to fit the others, and says what it cost", async () => {
    const sent = making("google/nano-banana-3/edit", {
      images: [{ url: FILE, content_type: "image/png" }],
      usage: { cost: 0.0423 },
    });
    const references = [
      { assetId: mira, role: "character", name: "Mira" },
      { assetId: opening, role: "base" },
    ];
    const request = { kind: "image", model: "fal/nano-banana-3", prompt: "Add Mira.", references };
    const asset = await settled((await generate(request)).body.id);
    expect(asset.error).toBeNull();
    expect(sent().image_urls).toHaveLength(2);
    expect(sent().prompt).toMatch(/^Image 1 is the picture to change/);
    expect(sent().aspect_ratio).toBe("auto");
    expect((await booked(asset))!.costUsd).toBeCloseTo(0.0423, 6);
  }, 30_000);

  test("the record holds the first and the last frame", async () => {
    making("fal-ai/kling-video/v3/pro/image-to-video", clip);
    const references = [
      { assetId: opening, role: "firstFrame" },
      { assetId: mira, role: "lastFrame" },
    ];
    const request = { kind: "video", model: "fal/kling-v3-pro", prompt: "A sigh.", references };
    const asset = await settled((await generate(request)).body.id);
    expect(asset.error).toBeNull();
    expect((await recordOf(asset))!.givenSha256).toEqual([hashes[opening], hashes[mira]]);
  }, 30_000);

  test("what does not fit is refused before anything is paid", async () => {
    const [first, character] = cast();
    const last = { assetId: mira, role: "lastFrame" };
    const video = { kind: "video", prompt: "x" };
    const muse = { ...video, model: "fal/muse-video-2" };
    const kling = { ...video, model: "fal/kling-4.5-preview" };
    const h3 = { ...video, model: "fal/h3-max" };
    const cases: [object, string][] = [
      [{ ...video, references: cast(), referenceAssetIds: [mira] }, "or none of them"],
      [{ ...video, references: [first, first] }, "one first frame"],
      [{ ...video, references: [{ assetId: mira, role: "base" }] }, "Only a picture"],
      [{ kind: "image", prompt: "x", references: [first] }, "Only a video has"],
      [{ ...h3, references: [last] }, "Add a picture to start from"],
      [{ ...h3, references: Array(10).fill(character) }, "up to 9 pictures"],
      // Without a model, the one that can keep the most answers.
      [{ ...video, references: Array(20).fill(character) }, "Muse Video 2 can keep up to 19"],
      [{ ...video, references: [last] }, "Add a picture to start from"],
      [
        { kind: "image", prompt: "x", references: Array(15).fill(character) },
        "Nano Banana 3 can keep up to 14",
      ],
      [{ ...muse, references: [first, last] }, "cannot end on"],
      [{ ...kling, references: cast() }, "but not both"],
      [{ ...kling, params: { soundAssetId: voice } }, "cannot use a finished voice"],
      [{ ...video, model: "fal/kling-v3-pro", references: cast() }, "cannot keep to pictures"],
      [{ ...h3, params: { soundAssetId: voice, sound: false } }, "Leave the sound on"],
      [{ ...h3, params: { soundAssetId: voice }, durationMs: 2000 }, "The voice is 2.5 s long"],
      [{ ...h3, params: { soundAssetId: voice }, durationMs: 1000 }, "2 to 15 seconds"],
      // Anybody could be speaking in a file from outside.
      [{ ...h3, params: { soundAssetId: song } }, "not a voice that was made here"],
    ];
    answers = {};
    for (const [request, message] of cases) {
      const { status, body } = await generate(request);
      expect([status, body.error.message]).toEqual([422, expect.stringContaining(message)]);
    }
    expect(calls).toHaveLength(0);
    const bob = await server.signUp("roles-bob");
    for (const request of [
      { ...h3, references: cast() },
      { ...h3, params: { soundAssetId: voice } },
    ]) {
      expect((await bob("POST", "/api/generate", request)).status).toBe(404);
    }
  });

  test("a whole video is priced before its pictures are there", async () => {
    const references = Array.from({ length: 3 }, (_, n) => ({
      ...{ assetId: `later-${n}`, role: "character" as const },
    }));
    const { generate: service } = server.services;
    const price = await service.price({ kind: "video", prompt: "x", references });
    expect(price).toMatchObject({ model: "fal/h3-max", usd: expect.closeTo(0.42752, 5) });
    // Square ones that are there are known to be free.
    const there = references.map((r) => ({ ...r, assetId: mira }));
    const known = { kind: "video" as const, prompt: "x", references: there };
    expect((await service.price(known, ana.userId)).usd).toBeCloseTo(0.4, 6);
  });
});

test("a model that was replaced still works, but is never chosen", async () => {
  const { body: models } = await ana("GET", "/api/generate/models?kind=image");
  const old = models.filter((m: { old?: boolean }) => m.old).map((m: { id: string }) => m.id);
  expect(old).toEqual(["fal/nano-banana-2"]);
  answers = {
    ...falPicture(),
    [`POST ${FAL}/fal-ai/nano-banana-2`]: () => json(ticket),
  };
  const model = "fal/nano-banana-2";
  const asset = await settled((await generate({ kind: "image", model, prompt: "x" })).body.id);
  expect(asset.status).toBe("ready");
  expect((await booked(asset))!.costUsd).toBeCloseTo(0.08);
  const gone = await generate({ kind: "image", model: "fal/gone", prompt: "x" });
  expect(gone.body.error.message).toContain("shut down. Choose another");
});

test("sends the chosen part of a clip, in a size and format the model takes", async () => {
  const { assets, config, ffmpeg, storage } = server.services;
  const clip = join(config.DATA_DIR, "clip.mkv");
  const source = ["-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=6"];
  await ffmpeg.run([...source, "-c:v", "libx264", clip]);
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
    "GET https://v3.fal.media/o.mp4": () =>
      new Response("video", { headers: { "content-type": "video/mp4" } }),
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
  const { stdout: frames } = await ffmpeg.run([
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
}, 30_000);

test("without a key, English is written down here for free, and other languages are not", async () => {
  const { assets, config, database, ffmpeg, jobs, speech, storage } = server.services;
  const { local } = speech;
  const { ELEVENLABS_API_KEY, SARVAM_API_KEY } = config;
  Object.assign(config, { ELEVENLABS_API_KEY: undefined, SARVAM_API_KEY: undefined });
  const heard: Parameters<Listener["listen"]>[] = [];
  const words = [{ text: "Hello", startMs: 0, endMs: 400 }];
  const finish = Promise.withResolvers<void>();
  speech.local = {
    model: "stand-in",
    usdPerMinute: 0,
    listen: async (...given) => {
      heard.push(given);
      await finish.promise;
      return { language: "en", words };
    },
  };
  try {
    const sound = join(config.DATA_DIR, "free.wav");
    await ffmpeg.run(["-f", "lavfi", "-i", "sine=duration=1", sound]);
    await storage.putFile("test/free", sound, "audio/wav");
    const { body: project } = await ana("POST", "/api/projects", { name: "Talk" });
    const { id } = await assets.create({
      ownerId: ana.userId,
      projectId: project.id,
      kind: "audio",
      name: "Tone",
      status: "ready",
      source: "upload",
      mime: "audio/wav",
      durationMs: 1000,
      files: { original: "test/free" },
    });
    const ask = (body: object) => ana("POST", `/api/generate/${id}/transcript`, body);
    const hindi = await ask({ language: "hi" });
    expect(hindi.status).toBe(422);
    expect(hindi.body.error.message).toBe(
      "Free transcripts are only for English. Add a key for Sarvam or ElevenLabs in Settings for this language.",
    );
    await database.db.delete(usage);
    // Other languages would come out as made-up English, so it is not guessed.
    expect((await ask({})).body.error.code).toBe("choose_language");
    const price = await ana("POST", `/api/generate/${id}/transcript/estimate`, { language: "en" });
    expect(price.body).toEqual({ provider: null, model: "stand-in", usd: 0, seconds: 6 });
    const presses = await Promise.all([1, 2, 3].map(() => ask({ language: "en" })));
    const { body } = presses[0]!;
    await until(async () => heard.length > 0);
    presses.push(await ask({ language: "en" }));
    expect(new Set(presses.map((press) => press.body.id)).size).toBe(1);
    // With a key other languages are possible, but not while this one is being written down.
    config.ELEVENLABS_API_KEY = "test";
    const other = await ask({ language: "hi" });
    expect(other.status).toBe(409);
    expect(other.body.error.message).toBe(
      "A transcript is being made. Stop it first to change the language.",
    );
    expect((await ask({})).body.id).toBe(body.id);
    config.ELEVENLABS_API_KEY = undefined;
    // The editor asks for this after a reload, to show what is still running.
    const list = (type: string) => ana("GET", `/api/projects/${project.id}/jobs?type=${type}`);
    expect((await list("asset.transcribe")).body).toMatchObject([{ id: body.id, assetId: id }]);
    expect((await list("asset.trans")).body).toEqual([]);
    finish.resolve();
    await until(async () => (await jobs.get(body.id, ana.userId)).status === "succeeded");
    expect(heard).toHaveLength(1);
    expect((await assets.get(id, ana.userId)).transcript).toEqual({ language: "en", words });
    expect(heard[0]![1].samples).toBe(16_000);
    expect(await database.db.select().from(usage)).toHaveLength(0);

    speech.local = null;
    expect((await ask({ language: "en" })).body.error.message).toBe(
      "Add a key for ElevenLabs in Settings for this language.",
    );
  } finally {
    speech.local = local;
    Object.assign(config, { ELEVENLABS_API_KEY, SARVAM_API_KEY });
  }
});

test("the free speech model is fetched when first needed, and only the right one is kept", async () => {
  const folder = join(server.services.config.DATA_DIR, "models-test");
  const said: string[] = [];
  const sound = { path: "", samples: 16_000, rate: 16_000 };
  const listen = (signal?: AbortSignal) =>
    localWhisper(folder).listen("", sound, { signal, say: (message) => said.push(message) });
  await expect(listen()).rejects.toThrow("could not be downloaded. Try again.");
  expect(said).toEqual(["Downloading the free speech model (210 MB, only once)"]);
  // Always the same version, whatever happens to its page.
  const { url } = calls[0]!;
  expect(url).toMatch(/\/resolve\/[0-9a-f]{40}\/config\.json$/);

  // The sign-in page of a public Wi-Fi, shorter and longer than the real file.
  for (const page of ["<html>Sign in</html>", "<html>".repeat(1000)]) {
    answers[`GET ${url}`] = () => new Response(page);
    await expect(listen()).rejects.toThrow(/Something else arrived|too large/);
  }
  answers[`GET ${url}`] = () => new Response(brokenAfter("{"));
  await expect(listen()).rejects.toThrow("The download was cut off. Try again.");
  expect(await readdir(join(folder, "whisper-base-608c49e"))).toEqual([]);

  // Cancelled while it downloads.
  const stop = new AbortController();
  answers[`GET ${url}`] = () => {
    setTimeout(() => stop.abort(), 20);
    return new Response(new ReadableStream());
  };
  await expect(listen(stop.signal)).rejects.toThrow();
  expect(await readdir(join(folder, "whisper-base-608c49e"))).toEqual([]);
});

test("a transcript that may have been made is counted, and never made twice", async () => {
  const { assets, config, database, ffmpeg, jobs, storage } = server.services;
  const { db } = database;
  const sound = join(config.DATA_DIR, "tone.wav");
  await ffmpeg.run(["-f", "lavfi", "-i", "sine=duration=2", sound]);
  await storage.putFile("test/tone", sound, "audio/wav");
  const { id } = await assets.create({
    ownerId: ana.userId,
    kind: "audio",
    name: "Tone",
    status: "ready",
    source: "upload",
    mime: "audio/wav",
    durationMs: 2000,
    files: { original: "test/tone" },
  });
  const url = "POST https://api.elevenlabs.io/v1/speech-to-text";
  const transcript = async () => {
    calls = [];
    await db.delete(usage);
    const { body } = await ana("POST", `/api/generate/${id}/transcript`, {});
    return body.id as string;
  };
  const end = (jobId: string) =>
    until(async () => {
      const job = await jobs.get(jobId, ana.userId);
      return ["succeeded", "failed"].includes(job.status) && job;
    }, 20_000);
  const books = () => db.select().from(usage);

  // Asked for on a person's own key, which is gone by the time it starts, or by an older version.
  calls = [];
  for (const chosen of [{ provider: "elevenlabs", paidBy: "user" }, {}]) {
    const { id: moved } = await jobs.enqueue({
      type: "asset.transcribe",
      ownerId: ana.userId,
      payload: { assetId: id, ...chosen },
    });
    expect(await end(moved)).toMatchObject({
      status: "failed",
      error: "The key for transcripts changed. Start it again.",
    });
  }
  const { body: price } = await ana("POST", `/api/generate/${id}/transcript/estimate`, {});
  expect(price).toMatchObject({ provider: "elevenlabs", usd: expect.any(Number) });
  // Asking for the price costs nothing.
  expect(calls).toHaveLength(0);

  // Cut off before, or in the middle of, the answer.
  for (const cut of [cutOff, () => new Response('{"words": [')]) {
    answers[url] = cut;
    expect((await end(await transcript())).status).toBe("failed");
    expect(calls).toHaveLength(1);
    expect(await books()).toMatchObject([{ status: "unknown" }]);
  }
  // Turned down: free.
  answers[url] = () => json({ detail: "bad file" }, 422);
  const failed = await end(await transcript());
  expect(await books()).toEqual([]);

  // As if the worker had died while listening.
  calls = [];
  const job = await db.transaction(async (tx) => {
    const payload = { assetId: id, provider: "elevenlabs", paidBy: "platform", sent: true };
    const made = await jobs.enqueue({ type: "asset.transcribe", ownerId: ana.userId, payload }, tx);
    await tx.insert(usage).values({
      id: "tsk_cut",
      ownerId: ana.userId,
      jobId: made.id,
      purpose: "transcript",
      provider: "elevenlabs",
      model: "scribe_v2",
      paidBy: "platform",
      status: "sent",
      costUsd: 0.01,
    });
    return made;
  });
  expect((await end(job.id)).error).toContain("server stopped");
  expect(calls).toHaveLength(0);
  expect(await books()).toMatchObject([{ status: "unknown" }]);

  // Trying again starts afresh, until the words are there.
  answers[url] = () =>
    json({ language_code: "eng", words: [{ text: "Hi", start: 0, end: 0.5, type: "word" }] });
  for (const again of [job.id, failed.id]) {
    await jobs.retry(again, ana.userId);
    expect((await end(again)).status).toBe("succeeded");
  }
  const paid = (await books()).filter((row) => row.status === "spent");
  expect(paid).toHaveLength(1);
  expect(price.usd).toBeGreaterThan(0);
  for (const { costUsd } of paid) expect(costUsd).toBeCloseTo(price.usd, 6);
  expect((await assets.get(id, ana.userId)).transcript!.words).toHaveLength(1);
}, 30_000);

test("a stopped transcript is paid for, and does not take the place of the next one", async () => {
  const { assets, config, database, ffmpeg, jobs, storage } = server.services;
  const sound = join(config.DATA_DIR, "stopped.wav");
  await ffmpeg.run(["-f", "lavfi", "-i", "sine=duration=1", sound]);
  await storage.putFile("test/stopped", sound, "audio/wav");
  const { id } = await assets.create({
    ownerId: ana.userId,
    kind: "audio",
    name: "Tone",
    status: "ready",
    source: "upload",
    mime: "audio/wav",
    durationMs: 1000,
    files: { original: "test/stopped" },
  });
  const said = (language_code: string, text: string) =>
    json({ language_code, words: [{ text, start: 0, end: 0.5, type: "word" }] });
  const english = Promise.withResolvers<Response>();
  const french = Promise.withResolvers<Response>();
  const replies = [english.promise, french.promise];
  answers["POST https://api.elevenlabs.io/v1/speech-to-text"] = () =>
    replies.shift() as unknown as Response;
  const ask = async (language: string): Promise<string> =>
    (await ana("POST", `/api/generate/${id}/transcript`, { language })).body.id;
  const ended = (jobId: string) =>
    until(async () => {
      const { status, error } = await jobs.get(jobId, ana.userId);
      return ["succeeded", "failed", "cancelled"].includes(status) && { status, error };
    }, 20_000);
  await database.db.delete(usage);
  calls = [];

  const first = await ask("en");
  await until(async () => calls.length === 1);
  await jobs.cancel(first, ana.userId);
  const second = await ask("fr");
  await until(async () => calls.length === 2);
  // An old one that is tried again meanwhile would be paid for as well.
  const old = await jobs.enqueue({
    type: "asset.transcribe",
    ownerId: ana.userId,
    createdAt: new Date(Date.now() - 60_000),
    payload: { assetId: id, provider: "elevenlabs", paidBy: "platform" },
  } as Parameters<typeof jobs.enqueue>[0]);
  expect(await ended(old.id)).toEqual({
    status: "failed",
    error: "Another transcript of this file is being made.",
  });
  french.resolve(said("fra", "Bonjour"));
  expect((await ended(second)).status).toBe("succeeded");
  english.resolve(said("eng", "Hello"));
  expect((await ended(first)).status).toBe("cancelled");

  const { transcript } = await assets.get(id, ana.userId);
  expect(transcript!.words.map((word) => word.text)).toEqual(["Bonjour"]);
  expect(calls).toHaveLength(2);
  const books = await database.db.select().from(usage);
  expect(books.map((row) => row.status)).toEqual(["spent", "spent"]);
}, 30_000);

test("asking for the same transcript many times at once is paid for once", async () => {
  const { assets, config, database, ffmpeg, jobs, storage } = server.services;
  const sound = join(config.DATA_DIR, "twice.wav");
  await ffmpeg.run(["-f", "lavfi", "-i", "sine=duration=1", sound]);
  await storage.putFile("test/twice", sound, "audio/wav");
  const { id } = await assets.create({
    ...{ ownerId: ana.userId, kind: "audio", name: "Tone", status: "ready", source: "upload" },
    ...{ mime: "audio/wav", durationMs: 1000, files: { original: "test/twice" } },
  });
  let answer = () => {};
  const asked = new Promise<void>((resolve) => {
    answer = resolve;
  });
  answers["POST https://api.elevenlabs.io/v1/speech-to-text"] = async () => {
    await asked;
    return json({
      language_code: "eng",
      words: [{ text: "Hi", start: 0, end: 0.5, type: "word" }],
    });
  };
  await database.db.delete(usage);
  const ask = (body = {}) => ana("POST", `/api/generate/${id}/transcript`, body);
  const all = await Promise.all(Array.from({ length: 5 }, () => ask()));
  const ids = new Set(all.map(({ body }) => body.id));
  expect(ids.size).toBe(1);
  // Also when a run asks for it. Another language has to wait until this one is stopped or done.
  const forRun = await server.services.speech.transcribe(id, ana.userId, { runId: "run_twice" });
  expect(ids.has(forRun.id)).toBe(true);
  expect((await ask({ language: "hi" })).body.error.code).toBe("already_running");
  const done = (jobId: string) =>
    until(async () => (await jobs.get(jobId, ana.userId)).finishedAt, 20_000);
  answer();
  await done(all[0]!.body.id);
  expect(await database.db.select().from(usage)).toHaveLength(1);
  // Once it is over, asking again is free, in its language or in none.
  const price = async (body: object) =>
    (await ana("POST", `/api/generate/${id}/transcript/estimate`, body)).body.usd;
  const books = () => database.db.$count(usage);
  for (const body of [{}, { language: "en" }]) {
    expect(await price(body)).toBe(0);
    const { body: free } = await ask(body);
    await done(free.id);
    expect(await jobs.get(free.id, ana.userId)).toMatchObject({
      status: "succeeded",
      result: { assetId: id, language: "en", words: 1 },
    });
  }
  expect(await books()).toBe(1);
  // Unless the person wants it to listen again, or wants another language.
  for (const [i, body] of [{ again: true }, { language: "hi" }].entries()) {
    expect(await price(body)).toBeGreaterThan(0);
    await done((await ask(body)).body.id);
    expect(await books()).toBe(i + 2);
  }
}, 60_000);

test("one person's slow videos do not hold up what others wait for", async () => {
  answers[`GET ${ticket.status_url}`] = () => json({ status: "IN_PROGRESS" });
  const bob = await server.signUp("bob");
  const { jobs, spending } = server.services;
  Object.assign(spending, { platformLimit: 100 });
  let ran = false;
  jobs.handle(
    "test.urgent",
    async () => {
      ran = true;
      return {};
    },
    { waits: true },
  );
  const made = await Promise.all(
    Array.from({ length: 18 }, () => generate({ kind: "image", prompt: "x" })),
  );
  expect(made.map(({ status }) => status)).toEqual(Array(18).fill(201));
  const busy = and(eq(jobTable.type, "generate"), eq(jobTable.status, "running"));
  const { db } = server.services.database;
  await until(async () => (await db.$count(jobTable, busy)) >= 8);
  // Time to start more, if it were allowed.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(await db.$count(jobTable, busy)).toBe(8);
  await jobs.enqueue({ type: "test.urgent", ownerId: bob.userId, payload: {}, priority: 20 });
  await until(async () => ran, 5000);
  answers = falPicture();
  await Promise.all(made.map(({ body }) => settled(body.id)));
}, 60_000);

test.each(["before it is written down", "right before sending"])(
  "a transcript is sent once when a worker stands still %s",
  async (where) => {
    const { assets, config, database, ffmpeg, jobs, spending, storage } = server.services;
    const sound = join(config.DATA_DIR, "still.wav");
    await ffmpeg.run(["-f", "lavfi", "-i", "sine=duration=1", sound]);
    await storage.putFile("test/still", sound, "audio/wav");
    const { id } = await assets.create({
      ownerId: ana.userId,
      kind: "audio",
      name: "Tone",
      status: "ready",
      source: "upload",
      mime: "audio/wav",
      durationMs: 1000,
      files: { original: "test/still" },
    });
    const url = "https://api.elevenlabs.io/v1/speech-to-text";
    answers[`POST ${url}`] = () =>
      json({ language_code: "eng", words: [{ text: "Hi", start: 0, end: 0.5, type: "word" }] });
    await database.db.delete(usage);
    const { pass, takeOver, goOn } = standstill();
    const early = where.startsWith("before");
    const reserve = spending.reserve.bind(spending);
    const spy = early
      ? vi.spyOn(spending, "reserve").mockImplementation(async (...given) => {
          const reservation = await reserve(...given);
          await pass();
          return reservation;
        })
      : stallBeforeSending(pass);
    try {
      const { body } = await ana("POST", `/api/generate/${id}/transcript`, {});
      await takeOver("asset.transcribe");
      const job = await until(async () => {
        const now = await jobs.get(body.id, ana.userId);
        return ["succeeded", "failed"].includes(now.status) && now;
      }, 20_000);
      await goOn();
      const sent = calls.filter((c) => c.url === url).length;
      const books = await database.db.select().from(usage);
      // Once it is written down that it may have been sent, nobody sends it again by themselves.
      if (early) {
        expect([job.status, sent]).toEqual(["succeeded", 1]);
        expect(books).toMatchObject([{ status: "spent" }]);
      } else {
        expect([job.status, sent]).toEqual(["failed", 0]);
        expect(books).toEqual([]);
      }
    } finally {
      spy.mockRestore();
    }
  },
  30_000,
);

test("a request sent again with its key makes and pays for one picture", async () => {
  const { database, config } = server.services;
  await database.db.delete(usage);
  const wish = { kind: "image", prompt: "a blue door" };
  const send = (body: object, key: string, who = ana) =>
    who("POST", "/api/generate", body, { "idempotency-key": key });
  const all = await Promise.all(Array.from({ length: 5 }, () => send(wish, "door")));
  expect(all.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
  const [id, ...others] = new Set(all.map((r) => r.body.id));
  expect(others).toEqual([]);
  await settled(id);
  expect((await send(wish, "door")).body).toMatchObject({ id, status: "ready" });
  expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  // Requests that arrive together may each be checked for real people first.
  const paid = (await database.db.select().from(usage)).filter((row) => row.purpose !== "check");
  expect(paid).toHaveLength(1);

  // The key belongs to this request, and to this person.
  const changes: object[] = [
    ...[{ prompt: "a red door" }, { model: "fal/flux-2-pro" }, { aspect: "9:16" }, { name: "x" }],
    ...[{ kind: "voice" }, { kind: "voice", voice: "a" }, { params: { seed: 1 } }],
  ];
  for (const change of changes) {
    const other = await send({ ...wish, ...change }, "door");
    expect([change, other.status, other.body.error?.code]).toEqual([change, 409, "key_used"]);
  }
  expect((await send(wish, "x".repeat(201))).status).toBe(400);
  expect((await send(wish, "")).status).toBe(400);
  const bob = await server.signUp("bob");
  expect((await send(wish, "door", bob)).body.id).not.toBe(id);

  // One that was refused before it started can be sent again.
  config.FAL_KEY = undefined;
  expect((await send(wish, "later")).status).toBe(422);
  config.FAL_KEY = "fal-secret";
  expect((await send(wish, "later")).status).toBe(201);
});

test("another version ordered twice with one key is made once", async () => {
  const first = await settled((await generate({ kind: "image", prompt: "a hill" })).body.id);
  calls = [];
  const vary = (key: string, changes = {}) =>
    ana("POST", `/api/generate/${first.id}/vary`, changes, { "idempotency-key": key });
  const all = await Promise.all([vary("again"), vary("again"), vary("again")]);
  expect(all.map((r) => r.status)).toEqual([201, 201, 201]);
  const [id, ...others] = new Set(all.map((r) => r.body.id));
  expect(others).toEqual([]);
  expect(id).not.toBe(first.id);
  await settled(id);
  expect(posts()).toHaveLength(1);
  expect((await vary("again", { prompt: "a lake" })).status).toBe(409);
  expect((await vary("more")).body.id).not.toBe(id);

  // An answer must not be something that is no longer there.
  await ana("DELETE", `/api/assets/${id}`);
  const gone = await vary("again");
  expect([gone.status, gone.body.error.code]).toEqual([409, "key_used"]);
});

test("a retry sent again with its key is one try, however that ended", async () => {
  const picture = `POST ${FAL}/fal-ai/flux/schnell`;
  answers[picture] = () => json({ detail: "no" }, 422);
  const wish = { kind: "image", prompt: "x" };
  const start = () => ana("POST", "/api/generate", wish, { "idempotency-key": "start" });
  const { id } = await settled((await start()).body.id);
  calls = [];
  const retry = (key: string) =>
    ana("POST", `/api/generate/${id}/retry`, undefined, { "idempotency-key": key });
  const tries = await Promise.all([retry("one"), retry("one"), retry("one")]);
  expect(tries.map((t) => t.status)).toEqual([200, 200, 200]);
  await settled(id);
  expect((await retry("one")).body.status).toBe("failed");
  expect(posts()).toHaveLength(1);

  answers = falPicture();
  expect((await retry("two")).status).toBe(200);
  await settled(id);
  expect((await retry("two")).body.status).toBe("ready");
  expect((await retry("three")).status).toBe(409);
  expect(posts()).toHaveLength(2);
  // The first request still knows its own.
  expect((await start()).body).toMatchObject({ id, status: "ready" });
});
