import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { assets, jobs, styleExamples, usage } from "../../src/db/schema.ts";
import { AppError } from "../../src/errors.ts";
import { PermanentError } from "../../src/jobs/queue.ts";
import { type Look, readLook } from "../../src/style/measure/look.ts";
import { lookAtShots, type Seen } from "../../src/style/read-recipe.ts";
import { testServer, until } from "../helpers.ts";
import { INK, makeReference } from "./references.ts";

/** What happens when something goes wrong while a video is measured. No real model is called. */

vi.mock("../../src/style/read-recipe.ts", async (real) => ({
  ...(await real()),
  lookAtShots: vi.fn(),
}));
vi.mock("../../src/style/measure/look.ts", async (real) => ({
  ...(await real()),
  readLook: vi.fn(),
}));
const LOOK: Look = {
  ...{ madeWith: "animated", layout: "drawings", subjectSize: 0.4, subjectX: 0.5, fill: "flat" },
  ...{ hasCaptions: false, lettering: "sans", background: "plain", characterHeads: 3, sure: 0.8 },
  ...{ characters: "", opening: "story", beats: ["problem"], tone: "dry", energy: 3, writing: "" },
  callToAction: false,
};

type Server = Awaited<ReturnType<typeof testServer>>;
let server: Server;
let ann: Awaited<ReturnType<Server["signUp"]>>;
let dir: string;
let video: Buffer;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "picassio-fails-"));
  const path = await makeReference(dir, "ink", { ...INK, shots: INK.shots.slice(0, 1) });
  video = await readFile(path);
  const program = join(dir, "fetch");
  await writeFile(program, `#!/bin/sh\necho 'A linked video'\ncp '${path}' video.mp4\n`);
  await chmod(program, 0o755);
  server = await testServer();
  server.services.config.YTDLP_PATH = program;
  server.services.styles.registerJobs();
  await server.services.jobs.start(2);
  ann = await server.signUp("ann");
}, 60_000);
afterAll(async () => {
  await server?.close();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  vi.mocked(readLook).mockReset().mockResolvedValue(LOOK);
});

/** A file of its own, so that no earlier test has measured it already. */
async function upload() {
  const data = Buffer.concat([video, Buffer.from(`\0\0\0\x18free${Math.random().toFixed(14)}`)]);
  const about = { name: "clip.mp4", mime: "video/mp4", sizeBytes: data.length, reference: true };
  const { body } = await ann("POST", "/api/assets", about);
  await ann("PUT", `/api/assets/${body.asset.id}/upload?offset=0`, new Uint8Array(data));
  return (await ann("POST", `/api/assets/${body.asset.id}/upload/finish`)).body.id as string;
}
const newStyle = async () => (await ann("POST", "/api/styles", { name: "S" })).body.id as string;
const add = (style: string, input: object) => ann("POST", `/api/styles/${style}/examples`, input);
const settled = (style: string, n = 1) =>
  until(async () => {
    const { body } = await ann("GET", `/api/styles/${style}`);
    const over = body.examples.filter((e: { status: string }) => /ready|failed/.test(e.status));
    return over.length === n && body;
  }, 40_000);
const references = () =>
  server.services.database.db.select().from(assets).where(eq(assets.source, "reference"));

test("a storage failure does not pay again, or leave a file behind", async () => {
  const { storage } = server.services;
  const putFile = vi.spyOn(storage, "putFile").mockRejectedValueOnce(new Error("no storage"));
  const style = await newStyle();
  await add(style, { url: "https://youtu.be/dQw4w9WgXcQ", keep: true });
  const { examples } = await settled(style);
  expect(examples[0].status).toBe("ready");
  expect(putFile).toHaveBeenCalledTimes(2);
  expect(readLook).toHaveBeenCalledTimes(1);
  expect(await references()).toHaveLength(1);
  await ann("DELETE", `/api/styles/${style}`);
  expect(await references()).toHaveLength(0);
  putFile.mockRestore();
}, 60_000);

test("a linked video that does not fit in the storage limit is not kept", async () => {
  const { config } = server.services;
  const before = config.STORAGE_LIMIT_GB;
  config.STORAGE_LIMIT_GB = 1 / 1024 ** 3;
  try {
    const style = await newStyle();
    await add(style, { url: "https://youtu.be/dQw4w9WgXcQ", keep: true });
    const { examples } = await settled(style);
    expect(examples[0]).toMatchObject({ status: "failed", assetId: null });
    expect(examples[0].error).toMatch(/does not fit/);
    expect(await references()).toHaveLength(0);
    await ann("DELETE", `/api/styles/${style}`);
  } finally {
    config.STORAGE_LIMIT_GB = before;
  }
}, 60_000);

test("a video that could not be queued is not left waiting", async () => {
  const style = await newStyle();
  const enqueue = vi.spyOn(server.services.jobs, "enqueue").mockRejectedValueOnce(new Error("no"));
  expect((await add(style, { url: "https://youtu.be/dQw4w9WgXcQ" })).status).toBe(500);
  expect((await ann("GET", `/api/styles/${style}`)).body.examples).toEqual([]);
  enqueue.mockRestore();
});

test("a failed look is tried again when the video is added again", async () => {
  vi.mocked(readLook).mockRejectedValueOnce(new Error("no answer"));
  const [first, second] = [await newStyle(), await newStyle()];
  await add(first, { url: "https://youtu.be/dQw4w9WgXcQ" });
  const without = await settled(first);
  await add(second, { url: "https://youtu.be/dQw4w9WgXcQ" });
  const withLook = await settled(second);
  expect(without.values["frame.layout"]).toBeUndefined();
  expect(withLook.values["frame.layout"]).toBe("drawings");
}, 60_000);

test("a failed video is tried again in its own place, and says what it has cost", async () => {
  const { config } = server.services;
  const before = config.STORAGE_LIMIT_GB;
  config.STORAGE_LIMIT_GB = 1 / 1024 ** 3;
  const style = await newStyle();
  const added = await add(style, { url: "https://youtu.be/dQw4w9WgXcQ", keep: true });
  const id = added.body.id as string;
  expect(added.body.costUsd).toBe(0);
  const failed = await settled(style).finally(() => {
    config.STORAGE_LIMIT_GB = before;
  });
  expect(failed.examples[0].status).toBe("failed");
  const again = () => ann("POST", `/api/styles/${style}/examples/${id}/retry`);
  const { db } = server.services.database;
  const spent = { provider: "p", model: "m", purpose: "style", paidBy: "platform" as const };
  await db.insert(usage).values(
    [0.004, 0.01].map((costUsd, i) => ({
      ...{
        ...spent,
        id: `tsk_${id}${i}`,
        ownerId: ann.userId,
        runId: id,
        status: "spent" as const,
      },
      costUsd,
    })),
  );
  const tries = await Promise.all([again(), again()]);
  expect(tries.map((t) => t.status).sort()).toEqual([202, 409]);
  const { examples } = await settled(style);
  expect(examples).toMatchObject([{ id, status: "ready", error: null, costUsd: 0.014 }]);
  const bob = await server.signUp("bob");
  const stranger = await bob("POST", `/api/styles/${style}/examples/${id}/retry`);
  expect(stranger.status).toBe(404);
  expect((await again()).status).toBe(409);
  await ann("DELETE", `/api/styles/${style}`);
}, 60_000);

test("pictures that were not described are described later, without the video", async () => {
  vi.mocked(readLook).mockRejectedValue(new AppError(402, "run_limit", "Stopped at the budget."));
  const style = await newStyle();
  const { body } = await add(style, { assetId: await upload() });
  const url = `/api/styles/${style}/examples/${body.id}`;
  const shown = async () => (await ann("GET", url)).body;
  const again = () => ann("POST", `${url}/retry`);
  const ended = (id: string) =>
    until(async () => {
      const job = await server.services.jobs.get(id, ann.userId);
      return ["succeeded", "failed"].includes(job.status) && job;
    }, 20_000);

  const before = await settled(style);
  expect(before.examples).toMatchObject([{ status: "ready", canRetry: true }]);
  expect(before.examples[0].notes.join()).toContain("could not be described");
  // Large, and of no use to anyone else.
  expect((await shown()).analysis.unseen).toBeUndefined();
  await ended(body.jobId);
  expect(await references()).toHaveLength(0);

  // Refused again: it says why, once, and what was measured stays.
  const refused = await again();
  expect(await ended(refused.body.jobId)).toMatchObject({
    ...{ status: "failed", error: "Stopped at the budget.", attempts: 1 },
  });
  expect(await shown()).toMatchObject({ status: "ready", canRetry: true });

  let answer = () => {};
  vi.mocked(readLook).mockImplementation(() => new Promise((done) => (answer = () => done(LOOK))));
  const calls = vi.mocked(readLook).mock.calls.length;
  const tries = await Promise.all([again(), again()]);
  expect(tries.map((t) => t.status).sort()).toEqual([202, 409]);
  await until(async () => vi.mocked(readLook).mock.calls.length > calls, 20_000);
  answer();
  await ended(tries.find((t) => t.status === 202)!.body.jobId);
  const [, context, sheet, about] = vi.mocked(readLook).mock.lastCall!;
  // The same limit as the first time, and the same pictures.
  expect(context).toMatchObject({ runId: body.id, runLimitUsd: 0.1 });
  expect(sheet).toEqual(vi.mocked(readLook).mock.calls[0]![2]);
  expect(about).toEqual(vi.mocked(readLook).mock.calls[0]![3]);
  const after = (await ann("GET", `/api/styles/${style}`)).body;
  expect(after.examples).toMatchObject([{ status: "ready", canRetry: false }]);
  expect(after.examples[0].notes.join()).not.toContain("could not be described");
  expect(after.values).toMatchObject({ ...before.values, "frame.layout": "drawings" });
  expect((await again()).status).toBe(409);
  await ann("DELETE", `/api/styles/${style}`);
}, 60_000);

test("a job that ended does not stop the next try at its video", async () => {
  const { styles, jobs: queue } = server.services;
  let goOn = () => {};
  const waits = new Promise<void>((done) => {
    goOn = done;
  });
  vi.mocked(readLook).mockImplementationOnce(() => waits.then(() => LOOK));
  const style = await newStyle();
  const { body } = await add(style, { assetId: await upload() });
  await until(async () => vi.mocked(readLook).mock.calls.length === 1, 40_000);
  const now = await queue.get(body.jobId, ann.userId);
  const stop = Reflect.get(styles, "stopExample").bind(styles) as (
    job: typeof now,
  ) => Promise<void>;
  await stop({ ...now, id: "job_before", status: "failed" });
  const { examples } = (await ann("GET", `/api/styles/${style}`)).body;
  goOn();
  expect(examples).toMatchObject([{ status: "analysing", error: null }]);
  expect((await settled(style)).examples).toMatchObject([{ status: "ready", error: null }]);
  await ann("DELETE", `/api/styles/${style}`);
}, 60_000);

test("money for the look belongs to its job: a stopped one gets none, a crashed one frees it", async () => {
  const { database, spending } = server.services;
  const call = { provider: "anthropic", model: "m", paidBy: "platform", maxUsd: 0.01 } as const;
  const heard: unknown[] = [];
  let countedFor: string | undefined;
  vi.mocked(readLook).mockImplementationOnce(async (_, context) => {
    countedFor = context.runId;
    await spending.reserve(context, call);
    const ofJob = eq(usage.jobId, context.jobId!);
    heard.push((await database.db.select().from(usage).where(ofJob)).length);
    // What the queue does when the process behind a job dies.
    await spending.closeJobs(context.jobId);
    heard.push((await database.db.select().from(usage).where(ofJob)).length);
    const run = eq(jobs.id, context.jobId!);
    await database.db.update(jobs).set({ cancelRequested: true }).where(run);
    heard.push(await spending.reserve(context, call).catch((error) => error.code));
    await database.db.update(jobs).set({ cancelRequested: false }).where(run);
    const late = { ...context, workerId: "an earlier run" };
    heard.push(await spending.reserve(late, call).catch((error) => error.code));
    return LOOK;
  });
  const style = await newStyle();
  const added = await add(style, { assetId: await upload() });
  await settled(style);
  expect(heard).toEqual([1, 0, "stopped", "stopped"]);
  // The cost counts for the video, so that trying again does not start a new limit.
  expect(countedFor).toBe(added.body.id);
}, 60_000);

test("ready means the video is gone, also when the server stopped in between", async () => {
  const { assets: files } = server.services;
  const style = await newStyle();
  const real = files.discardReference.bind(files);
  const seen: string[] = [];
  const discard = vi.spyOn(files, "discardReference").mockImplementationOnce(async (asset) => {
    seen.push((await ann("GET", `/api/styles/${style}`)).body.examples[0].status);
    await real(asset);
    throw new Error("the server stopped");
  });
  await add(style, { assetId: await upload() });
  const { examples, values } = await settled(style);
  expect(seen).toEqual(["analysing"]);
  expect(examples[0].status).toBe("ready");
  expect(values["look.kind"]).toBe("animated");
  expect(readLook).toHaveBeenCalledTimes(1);
  expect(await references()).toHaveLength(0);
  discard.mockRestore();
}, 60_000);

test("trying again does what is missing, and says so when the video for it is gone", async () => {
  const { assets: files } = server.services;
  const real = files.discardReference.bind(files);
  for (const left of ["the video", "its pictures", "nothing"]) {
    vi.mocked(readLook).mockReset().mockResolvedValue(LOOK).mockRejectedValueOnce(new Error("no"));
    const discard = vi.spyOn(files, "discardReference").mockImplementationOnce(async (asset) => {
      if (left !== "the video") await real(asset);
      throw new PermanentError("The server stopped.");
    });
    const style = await newStyle();
    const { body } = await add(style, { assetId: await upload() });
    expect((await settled(style)).examples[0].status).toBe("failed");
    if (left === "nothing") {
      const mine = eq(styleExamples.id, body.id);
      await server.services.database.db.update(styleExamples).set({ analysis: null }).where(mine);
    }
    const again = () => ann("POST", `/api/styles/${style}/examples/${body.id}/retry`);
    expect((await again()).status).toBe(202);
    const { examples, values } = await settled(style);
    expect(examples[0]).toMatchObject(
      {
        "the video": { status: "ready", error: null, canRetry: false },
        "its pictures": { status: "ready", error: null, canRetry: true },
        nothing: { status: "failed", error: "The video is gone. Add it again." },
      }[left]!,
    );
    expect(values["frame.layout"]).toBe(left === "the video" ? "drawings" : undefined);
    expect(readLook).toHaveBeenCalledTimes(left === "the video" ? 2 : 1);
    if (left === "its pictures") {
      await until(async () => (await again()).status === 202, 20_000);
      await until(async () => {
        const { body: now } = await ann("GET", `/api/styles/${style}`);
        return now.values["frame.layout"] === "drawings";
      }, 20_000);
    }
    expect(await references()).toHaveLength(0);
    discard.mockRestore();
    await ann("DELETE", `/api/styles/${style}`);
  }
}, 90_000);

test("the same file added twice at once is looked at once", async () => {
  const id = await upload();
  const path = server.services.assets.uploadPath(id);
  const copy = await upload();
  await writeFile(server.services.assets.uploadPath(copy), await readFile(path));
  const style = await newStyle();
  await Promise.all([id, copy].map((assetId) => add(style, { assetId })));
  const { examples } = await settled(style, 2);
  expect(examples.map((e: { status: string }) => e.status)).toEqual(["ready", "ready"]);
  expect(readLook).toHaveBeenCalledTimes(1);
}, 60_000);

test("cancelling before the work starts ends the example", async () => {
  const quiet = await testServer();
  quiet.services.styles.registerJobs();
  const bob = await quiet.signUp("bob");
  const { body: style } = await bob("POST", "/api/styles", { name: "S" });
  const url = `/api/styles/${style.id}`;
  const link = { url: "https://youtu.be/dQw4w9WgXcQ" };
  const { body: example } = await bob("POST", `${url}/examples`, link);
  await bob("POST", `/api/jobs/${example.jobId}/cancel`);
  const { body } = await bob("GET", url);
  expect(body.examples[0]).toMatchObject({ status: "failed", error: "Stopped." });
  await quiet.close();
}, 30_000);

test("deleting an uploaded reference deletes its file", async () => {
  const id = await upload();
  const path = server.services.assets.uploadPath(id);
  expect(existsSync(path)).toBe(true);
  expect((await ann("DELETE", `/api/assets/${id}`)).status).toBe(200);
  expect(existsSync(path)).toBe(false);
  expect(await references()).toHaveLength(0);
});

test("API keys reach styles only with the right scope, and not when made for one project", async () => {
  const { body: project } = await ann("POST", "/api/projects", { name: "P" });
  const style = await newStyle();
  const withKey = async (scopes: string[], projectId?: string) => {
    const { body } = await ann("POST", "/api/api-keys", { name: "k", scopes, projectId });
    return async (method: string, path: string, json?: object) => {
      const headers = { authorization: `Bearer ${body.key}`, "content-type": "application/json" };
      const init = { method, headers, ...(json && { body: JSON.stringify(json) }) };
      return (await server.app.request(path, init)).status;
    };
  };
  const reader = await withKey(["read"]);
  expect(await reader("GET", `/api/styles/${style}`)).toBe(200);
  expect(await reader("PATCH", `/api/styles/${style}`, { name: "x" })).toBe(403);
  const editor = await withKey(["read", "edit"]);
  expect(await editor("PATCH", `/api/styles/${style}`, { name: "x" })).toBe(200);
  const link = { url: "https://youtu.be/dQw4w9WgXcQ" };
  expect(await editor("POST", `/api/styles/${style}/examples`, link)).toBe(403);
  const narrow = await withKey(["read", "edit"], project.id);
  expect(await narrow("GET", `/api/styles/${style}`)).toBe(403);
});

test("one person's videos are watched one at a time, so that others get their turn", async () => {
  let answer = () => {};
  const asked = new Promise<void>((resolve) => {
    answer = resolve;
  });
  vi.mocked(readLook).mockImplementation(() => asked.then(() => LOOK));
  const style = await newStyle();
  for (const assetId of [await upload(), await upload()]) await add(style, { assetId });
  await until(async () => vi.mocked(readLook).mock.calls.length, 40_000);
  const { db } = server.services.database;
  const busy = and(eq(jobs.type, "style.example"), eq(jobs.status, "running"));
  // Time to start the other, if it were allowed.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(await db.$count(jobs, busy)).toBe(1);
  answer();
  const { examples } = await settled(style, 2);
  expect(examples.map((e: { status: string }) => e.status)).toEqual(["ready", "ready"]);
}, 90_000);

const sure = { sure: 0.9, shot: "s01", unclear: "" };
const SEEN: Seen = {
  cast: [{ id: "ball", role: "Rolls", look: "A red ball", voice: "", bestShot: "s01" }],
  places: [{ id: "desk", look: "A white desk", bestShot: "s01" }],
  shots: [
    {
      ...{ id: "s01", framing: "All of it", camera: "Still", moves: true, cast: ["ball"] },
      ...{ place: "desk", action: "It rolls", text: "", sound: "", layout: "full", beside: "" },
    },
  ],
  ...{ speakers: [], wordsFit: true, medium: "cartoon-2d", kind: "A drawn ball rolls." },
  look: {
    ...{ rendering: "Flat", lighting: "", lens: "", colours: "", background: "" },
    imperfections: "",
  },
  format: {
    ...{ hook: "It moves", turn: "", ending: "It stops", loops: false },
    beats: [{ name: "rolling", startsAtSecond: 0 }],
  },
  ...{ narratorManner: "", musicMood: "" },
  sure: {
    ...{ kind: sure, medium: sure, look: sure, cast: sure, places: sure, format: sure },
    ...{ shots: sure, speakers: sure },
  },
};

test("a recipe that could not be read is read later without the video, and can be corrected", async () => {
  vi.mocked(lookAtShots).mockRejectedValueOnce(new AppError(402, "run_limit", "Too much."));
  const style = await newStyle();
  const { body } = await add(style, { assetId: await upload(), recipe: true, language: "en" });
  const url = `/api/styles/${style}/examples/${body.id}`;
  const shown = async () => (await ann("GET", url)).body;
  await settled(style);
  const before = await shown();
  expect(before).toMatchObject({ status: "ready", canRetry: true, hasRecipe: false });
  expect(before.notes.join()).toContain("no recipe yet");
  expect(before.analysis.unread).toBeUndefined();
  expect(await references()).toHaveLength(0);

  vi.mocked(lookAtShots).mockResolvedValue(SEEN);
  // "Ready" shows a moment before its job has ended, and until then nothing can be retried.
  await until(async () => (await ann("POST", `${url}/retry`)).status === 202);
  const after = await until(async () => {
    const now = await shown();
    return now.hasRecipe && now;
  }, 20_000);
  expect(after).toMatchObject({ canRetry: false, notes: before.notes.slice(0, -1) });
  const { recipe } = after.analysis;
  expect(recipe).toMatchObject({ medium: "cartoon-2d", cast: [{ id: "ball" }] });
  expect(after.analysis.shotPictures).toBeUndefined();
  const see = (shot: string, cookie = ann.cookie, tag = "") =>
    server.app.request(`${url}/shots/${shot}`, { headers: { cookie, "if-none-match": tag } });
  for (const { id } of recipe.shots) {
    const picture = await see(id);
    expect(picture.headers.get("content-type")).toBe("image/jpeg");
    expect(picture.headers.get("cache-control")).toBe("private, no-cache");
    expect([...new Uint8Array(await picture.arrayBuffer()).slice(0, 2)]).toEqual([0xff, 0xd8]);
    expect((await see(id, ann.cookie, picture.headers.get("etag")!)).status).toBe(304);
  }
  expect((await see("s99")).status).toBe(404);
  const guess = async (query: string) =>
    (await ann("GET", `/api/styles/recipe/estimate${query}`)).body;
  expect(await guess("?durationMs=66100&shots=6")).toEqual({
    ...{ usd: { low: 0.05, high: 0.09 }, mostUsd: 0.8, lengthKnown: true },
  });
  expect(await guess("")).toMatchObject({ usd: { low: 0.02, high: 0.16 }, lengthKnown: false });
  // The first try and this one share one limit, which is higher than for a style alone.
  const [, context, material] = vi.mocked(lookAtShots).mock.lastCall!;
  expect(context).toMatchObject({ runId: body.id, runLimitUsd: 0.8 });
  expect(material.sheets.length).toBe(recipe.shots.length);

  const wrong = await ann("PATCH", `${url}/recipe`, { places: [], medium: "steam" });
  expect(wrong.status).toBe(400);
  const gone = await ann("PATCH", `${url}/recipe`, { kind: "A ball.", cast: [] });
  expect(gone.body.shots[0].cast).toEqual([]);
  expect((await shown()).analysis.recipe).toMatchObject({
    ...{ kind: "A ball.", cast: [], sure: { kind: { sure: 1 }, places: { sure: 0.9 } } },
  });
  const bob = await server.signUp("bob-recipe");
  expect((await bob("PATCH", `${url}/recipe`, { kind: "Mine" })).status).toBe(404);
  expect((await see("s01", bob.cookie)).status).toBe(404);
  await ann("DELETE", `/api/styles/${style}`);
  expect((await see("s01")).status).toBe(404);
}, 60_000);

test("a video that is added again is read again only for another language", async () => {
  vi.mocked(lookAtShots).mockReset().mockResolvedValue(SEEN);
  const again = async (more: object) => {
    const style = await newStyle();
    await add(style, { url: "https://youtu.be/dQw4w9WgXcQ", recipe: true, ...more });
    expect((await settled(style)).examples[0]).toMatchObject({ status: "ready", hasRecipe: true });
    return vi.mocked(lookAtShots).mock.calls.length;
  };
  expect(await again({})).toBe(1);
  expect(await again({})).toBe(1);
  expect(await again({ language: "de" })).toBe(2);
}, 90_000);
