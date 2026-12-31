import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { MockAgent } from "undici";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { jobs as jobTable } from "../src/db/schema.ts";
import { publicFetch, publicFetchVia } from "../src/public-fetch.ts";
import { testServer, until } from "./helpers.ts";

/*
 * No key for Pexels or Pixabay was at hand, so their answers here are the examples from their
 * documents. Openverse answers are cut down from real ones.
 */
const PEXELS = "https://api.pexels.com/v1";
const PIXABAY = "https://pixabay.com/api/";
const OPENVERSE = "https://api.openverse.org/v1";
const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const MP4 = Buffer.from("\0\0\0\x20ftypisom");
const MP3 = Buffer.from("ID3\x04\0\0");

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let calls: { url: string; headers: Headers; body: string }[] = [];
let answers: Record<string, () => Response> = {};
const json = (body: unknown, status = 200) => Response.json(body, { status });

const photo = {
  id: 2014422,
  width: 3024,
  height: 3024,
  url: "https://www.pexels.com/photo/brown-rocks-2014422/",
  photographer: "Joey Farina",
  src: {
    original: "https://images.pexels.com/photos/2014422/a.jpeg",
    medium: "https://images.pexels.com/photos/2014422/a.jpeg?h=350",
  },
  alt: "Brown Rocks During Golden Hour",
};
const file = (height: number, type = "video/mp4") => ({
  file_type: type,
  width: Math.round((height * 16) / 9),
  height,
  link: `https://videos.pexels.com/${height}.mp4`,
});
const clip = {
  id: 2499611,
  width: 3840,
  height: 2160,
  url: "https://www.pexels.com/video/2499611/",
  image: "https://images.pexels.com/videos/2499611/free.jpeg",
  duration: 22,
  user: { name: "Joey Farina" },
  video_files: [file(2160), file(1080), file(360), file(720, "application/x-mpegURL")],
};
const pixabayClip = {
  id: 125,
  pageURL: "https://pixabay.com/videos/id-125/",
  tags: "flowers, yellow, blossom",
  duration: 12,
  user: "Coverr-Free-Footage",
  videos: {
    large: { url: "", width: 0, height: 0, thumbnail: "" },
    medium: {
      url: "https://cdn.pixabay.com/m.mp4",
      width: 1920,
      height: 1080,
      thumbnail: "https://cdn.pixabay.com/m.jpg",
    },
    small: { url: "https://cdn.pixabay.com/s.mp4", width: 1280, height: 720, thumbnail: "" },
    tiny: { url: "https://cdn.pixabay.com/t.mp4", width: 960, height: 540, thumbnail: "" },
  },
};
const rain = {
  id: "8624ba61-57f1-4f98-8a85-ece206c319cf",
  title: "Rain on a roof",
  creator: "Asha",
  license: "by",
  license_version: "4.0",
  license_url: "https://creativecommons.org/licenses/by/4.0/",
  foreign_landing_url: "https://sounds.example.org/rain",
  url: "https://files.example.org/rain.mp3",
  filetype: "mp3",
  thumbnail: null,
  duration: 27_000,
};
const openverse = (results: object[]) => () => json({ page_count: 1, results });

/** Stands in for the media worker, which begins once `before` has ended. */
const importsWait = (before?: Promise<void>) =>
  server.services.jobs.handle("asset.ingest", async ({ job }) => {
    await before;
    await server.services.assets.update(String(job.payload.assetId), { status: "ready" });
    return {};
  });

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, headers: new Headers(init.headers), body: String(init.body ?? "") });
    const answer = answers[url.split("?")[0]!];
    if (!answer) throw new Error(`Unexpected call: ${url}`);
    return answer();
  });
  importsWait();
  await server.services.jobs.start(1);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});
beforeEach(() => {
  calls = [];
  answers = {};
  const { config, stock } = server.services;
  config.PEXELS_API_KEY = "pexels-secret-key";
  config.PIXABAY_API_KEY = "123-pixabay-secret";
  config.OPENVERSE_CLIENT_ID = undefined;
  config.OPENVERSE_CLIENT_SECRET = undefined;
  stock.fetch = fetch;
});

const search = (values: Record<string, string>) =>
  ana("GET", `/api/stock?${new URLSearchParams(values)}`);
const add = (source: string, kind: string, id: string) =>
  ana("POST", "/api/stock", { source, kind, id });
const settled = (id: string) =>
  until(async () => {
    const { body } = await ana("GET", `/api/assets/${id}`);
    return body.status !== "processing" && body;
  }, 20_000);

test("Pexels: photos and clips, with who made them", async () => {
  answers[`${PEXELS}/search`] = () => json({ photos: [photo], next_page: "https://more" });
  answers[`${PEXELS}/videos/search`] = () => json({ videos: [clip] });
  const photos = (await search({ query: "rocks", kind: "image" })).body;
  expect(photos).toMatchObject({ source: "pexels", more: true });
  expect(photos.items[0]).toMatchObject({
    title: photo.alt,
    author: "Joey Farina",
    license: "Pexels License",
    sourceUrl: photo.url,
    width: 3024,
  });
  const clips = (await search({ query: "rocks", kind: "video" })).body;
  expect(clips).toMatchObject({ source: "pexels", more: false });
  expect(clips.items[0]).toMatchObject({
    durationMs: 22_000,
    previewUrl: "https://videos.pexels.com/360.mp4",
  });
  expect(calls[0]!.headers.get("authorization")).toBe("pexels-secret-key");

  // The full file is the Full HD one, not 4K, and not a playlist.
  answers[`${PEXELS}/videos/videos/2499611`] = () => json(clip);
  answers["https://videos.pexels.com/1080.mp4"] = () =>
    new Response(MP4, { headers: { "content-type": "video/mp4" } });
  const { body } = await add("pexels", "video", "2499611");
  expect(body.attribution).toMatchObject({ source: "pexels", id: "2499611" });
  expect(body).toMatchObject({ status: "processing", source: "stock", kind: "video" });
  expect(await settled(body.id)).toMatchObject({ status: "ready", sizeBytes: MP4.length });
});

test("a source that needs a key is named, and an unsafe page address is left out", async () => {
  answers[`${PEXELS}/search`] = () =>
    json({
      photos: [
        { ...photo, url: "javascript:alert(1)" },
        { ...photo, id: 2 },
      ],
    });
  const { body } = await search({ query: "unsafe", kind: "image", source: "pexels" });
  expect(body.items.map((item: { id: string }) => item.id)).toEqual(["2"]);
  server.services.config.PIXABAY_API_KEY = undefined;
  const refused = await search({ query: "hill", kind: "image", source: "pixabay" });
  expect(refused.body.error).toMatchObject({
    code: "no_key",
    message: "Add a free Pixabay key in Settings to search there.",
  });
});

test("Pixabay: the same search is asked once a day, and the key stays here", async () => {
  answers[`${PIXABAY}videos/`] = () => json({ totalHits: 41, hits: [pixabayClip] });
  const values = { query: "Yellow flowers", kind: "video", source: "pixabay" };
  const { body } = await search(values);
  expect(body.more).toBe(true);
  expect(body.items[0]).toMatchObject({
    author: "Coverr-Free-Footage",
    license: "Pixabay Content License",
    previewUrl: "https://cdn.pixabay.com/t.mp4",
    width: 1920,
  });
  expect((await search({ ...values, query: "yellow flowers " })).body).toEqual(body);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toContain("safesearch=true");

  answers[`${PIXABAY}videos/`] = () =>
    new Response("[ERROR 400] Bad key 123-pixabay-secret", { status: 400 });
  const failed = await search({ ...values, query: "red" });
  expect(failed.status).toBeGreaterThanOrEqual(400);
  expect(JSON.stringify([body, failed.body])).not.toContain("pixabay-secret");
});

test("Openverse: only what may be changed and sold, and only safe links", async () => {
  answers[`${OPENVERSE}/audio/`] = openverse([
    { ...rain, id: "1" },
    { ...rain, id: "2", license: "by-nc" },
    { ...rain, id: "3", license: "by-nd" },
    { ...rain, id: "4", foreign_landing_url: "javascript:alert(1)" },
    // We would refuse to download this one, and this one gives no name to credit.
    { ...rain, id: "5", url: "http://files.example.org/rain.mp3" },
    { ...rain, id: "6", creator: null },
  ]);
  const { body } = await search({ query: "rain", kind: "audio" });
  expect(body.source).toBe("openverse");
  expect(body.items).toHaveLength(1);
  expect(body.items[0]).toMatchObject({ author: "Asha", license: "CC BY 4.0", durationMs: 27_000 });
  expect(new URL(calls[0]!.url).searchParams.get("license")).toBe("cc0,pdm,by");
  expect(calls[0]!.headers.has("authorization")).toBe(false);
});

test("Openverse: an account is used when there is one, and a full day is explained", async () => {
  const { config } = server.services;
  config.OPENVERSE_CLIENT_ID = "id";
  config.OPENVERSE_CLIENT_SECRET = "secret";
  answers[`${OPENVERSE}/auth_tokens/token/`] = () =>
    json({ access_token: "pass", expires_in: 36_000 });
  answers[`${OPENVERSE}/images/`] = openverse([]);
  for (const query of ["one", "two"]) await search({ query, kind: "image", source: "openverse" });
  expect(calls.map((c) => c.headers.get("authorization"))).toEqual([
    null,
    "Bearer pass",
    "Bearer pass",
  ]);
  expect(calls[0]!.body).toContain("grant_type=client_credentials");

  answers[`${OPENVERSE}/images/`] = () => json({ detail: "Request was throttled." }, 429);
  const { status, body } = await search({ query: "three", kind: "image", source: "openverse" });
  expect(status).toBe(429);
  expect(body.error.message).toContain("add a free Pexels or Pixabay key");
});

test("the author and the licence come from the source, not from the browser", async () => {
  answers[`${OPENVERSE}/audio/${rain.id}/`] = () => json(rain);
  answers[rain.url] = () => new Response(MP3, { headers: { "content-type": "audio/mpeg" } });
  const sound = { source: "openverse", kind: "audio", id: rain.id };
  const claims = { ...sound, author: "Me", license: "CC0" };
  expect((await ana("POST", "/api/stock", claims)).status).toBe(400);
  const { status, body } = await ana("POST", "/api/stock", sound);
  expect(status).toBe(201);
  expect((await settled(body.id)).attribution).toEqual({
    source: "openverse",
    id: rain.id,
    title: "Rain on a roof",
    author: "Asha",
    license: "CC BY 4.0",
    licenseUrl: rain.license_url,
    sourceUrl: rain.foreign_landing_url,
  });

  answers[`${OPENVERSE}/audio/${rain.id}/`] = () => json({ ...rain, license: "by-nc" });
  expect((await add("openverse", "audio", rain.id)).status).toBe(404);
});

test("one person cannot use up the searches that everybody shares", async () => {
  const bob = await server.signUp("bob");
  const cat = { ...rain, id: "cat", title: "Cat" };
  answers[`${OPENVERSE}/audio/`] = openverse([cat]);
  answers[rain.url] = () => new Response(MP3);
  const look = (who: typeof ana, query: string) =>
    who("GET", `/api/stock?${new URLSearchParams({ query, kind: "audio" })}`);
  const seen = await Promise.all([1, 2, 3, 4, 5].map((n) => look(bob, `cat ${n}`)));
  expect(seen.map((s) => s.status)).toEqual([200, 200, 200, 200, 200]);
  const { status, body } = await look(bob, "cat 6");
  expect(status).toBe(429);
  expect(body.error.message).toContain("Try again tomorrow, or add a free Pexels");

  // What was already found costs nothing: to see again, or to take.
  expect((await look(bob, "cat 1")).status).toBe(200);
  expect(
    (await bob("POST", "/api/stock", { source: "openverse", kind: "audio", id: "cat" })).status,
  ).toBe(201);
  expect(calls.filter((c) => c.url.startsWith(OPENVERSE))).toHaveLength(5);
  expect((await look(await server.signUp("cid"), "cat 7")).status).toBe(200);
});

test("a file that is gone, or is a page, fails with a reason", async () => {
  answers[`${PEXELS}/photos/2014422`] = () => json(photo);
  const get = async (answer: () => Response) => {
    answers[photo.src.original] = answer;
    return settled((await add("pexels", "image", "2014422")).body.id);
  };
  expect(await get(() => new Response("", { status: 404 }))).toMatchObject({
    status: "failed",
    error: "This file is no longer there. Choose another one.",
  });
  const page = new Response("<html>", { headers: { "content-type": "text/html" } });
  expect((await get(() => page)).status).toBe("failed");
  // The host says it is a picture, but it is a sound.
  const sound = new Response(MP3, { headers: { "content-type": "image/jpeg" } });
  expect((await get(() => sound)).error).toBe(
    "This file is not what it should be. Choose another one.",
  );
  // Nothing of them stays on the disk.
  const { assets } = server.services;
  const { id: refused } = (await get(() => new Response("<html>"))) as { id: string };
  const path = assets.uploadPath(refused);
  expect(await readdir(dirname(path))).not.toContain(basename(path));

  // Nor of one for which there is no space left.
  const { config } = server.services;
  const usual = config.STORAGE_LIMIT_GB;
  config.STORAGE_LIMIT_GB = 1e-9;
  const full = await get(() => new Response(PNG, { headers: { "content-type": "image/png" } }));
  config.STORAGE_LIMIT_GB = usual;
  expect(full).toMatchObject({ status: "failed", error: expect.stringContaining("does not fit") });
  expect(await readdir(dirname(path))).not.toContain(full.id);

  // "Try again" on the job works.
  const { jobs, database } = server.services;
  const hers = and(eq(jobTable.ownerId, ana.userId), eq(jobTable.status, "failed"));
  const [failed] = await database.db.select().from(jobTable).where(hers);
  answers[photo.src.original] = () =>
    new Response(PNG, { headers: { "content-type": "image/png" } });
  await jobs.retry(failed!.id, ana.userId);
  const id = String(failed!.payload.assetId);
  await until(async () => (await ana("GET", `/api/assets/${id}`)).body.status === "ready");
});

test("a file is never left waiting for a job that was not made", async () => {
  const { assets, jobs } = server.services;
  answers[`${PEXELS}/photos/2014422`] = () => json(photo);
  const before = await assets.list(ana.userId, {});
  const stops = vi.spyOn(jobs, "enqueue").mockRejectedValueOnce(new Error("It stopped here."));
  expect((await add("pexels", "image", "2014422")).status).toBe(500);
  stops.mockRestore();
  expect(await assets.list(ana.userId, {})).toHaveLength(before.length);
});

test("a second try does not touch a file that is being imported", async () => {
  const { assets, database } = server.services;
  let goOn = () => {};
  importsWait(
    new Promise((resolve) => {
      goOn = resolve;
    }),
  );
  try {
    answers[`${PEXELS}/photos/2014422`] = () => json(photo);
    answers[photo.src.original] = () =>
      new Response(PNG, { headers: { "content-type": "image/png" } });
    const { id } = (await add("pexels", "image", "2014422")).body;
    const done = async () => {
      const [job] = await database.db
        .select()
        .from(jobTable)
        .where(
          sql`${eq(jobTable.type, "asset.stock")} and ${jobTable.payload}->>'assetId' = ${id}`,
        );
      return job!.status === "succeeded" && job;
    };
    const job = await until(done);
    // Its worker died after it had handed the file over, and before it could say so.
    await database.db
      .update(jobTable)
      .set({ status: "running", workerId: "gone", leaseUntil: new Date(0), finishedAt: null })
      .where(eq(jobTable.id, job.id));
    calls = [];
    // Asking again would fail, and take the file away.
    answers[photo.src.original] = () => new Response("", { status: 404 });
    expect((await until(done)).attempts).toBe(2);
    expect(calls).toEqual([]);
    expect(existsSync(assets.uploadPath(id))).toBe(true);
    goOn();
    expect((await settled(id)).status).toBe("ready");
    const { ownerId } = job;
    const imports = await database.db.$count(
      jobTable,
      sql`${eq(jobTable.ownerId, ownerId)} and ${eq(jobTable.type, "asset.ingest")}
        and ${jobTable.payload}->>'assetId' = ${id}`,
    );
    expect(imports).toBe(1);
  } finally {
    goOn();
    importsWait();
  }
});

test("files that arrive together cannot pass the storage limit together", async () => {
  const { assets, config, jobs, stock } = server.services;
  const eve = await server.signUp("eve");
  const file = Buffer.concat([PNG, Buffer.alloc(60_000 - PNG.length)]);
  let waiting = 0;
  let open = () => {};
  const allHere = new Promise<void>((resolve) => {
    open = resolve;
  });
  stock.fetch = async () => {
    if (++waiting === 6) open();
    await allHere;
    return new Response(file, { headers: { "content-type": "image/png" } });
  };
  const usual = config.STORAGE_LIMIT_GB;
  config.STORAGE_LIMIT_GB = 100_000 / 1024 ** 3;
  try {
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const { id } = await assets.create({
        ...{ ownerId: eve.userId, kind: "image", name: `${i}`, mime: "image/png" },
        ...{ status: "processing", source: "stock" },
      });
      const payload = { assetId: id, url: "https://images.pexels.com/a.png" };
      await jobs.enqueue({ type: "asset.stock", ownerId: eve.userId, payload });
      ids.push(id);
    }
    const all = await until(async () => {
      const found = await assets.getMany(ids, eve.userId);
      return found.every(({ status }) => status !== "processing") && found;
    }, 20_000);
    expect(all.filter(({ status }) => status === "ready")).toHaveLength(1);
    expect(await assets.usedBytes(eve.userId)).toBe(file.length);
  } finally {
    config.STORAGE_LIMIT_GB = usual;
  }
});

test("a file can never come from inside our network", async () => {
  const { stock } = server.services;
  stock.fetch = publicFetch;
  const from = async (url: string) => {
    answers[`${OPENVERSE}/audio/${rain.id}/`] = () => json({ ...rain, url });
    return (await settled((await add("openverse", "audio", rain.id)).body.id)).error;
  };
  const refused = "This file is at an address we do not open. Choose another one.";
  expect(await from("https://169.254.169.254/latest/meta-data")).toBe(refused);
  expect(await from("https://localhost/a.mp3")).toBe(refused);

  // Nor through a redirect.
  const agent = new MockAgent();
  agent.disableNetConnect();
  const pool = agent.get("https://files.example.org");
  const to = (location: string) => ({ headers: { location } });
  pool.intercept({ path: "/rain.mp3" }).reply(302, "", to("https://10.0.0.1/a.mp3"));
  pool.intercept({ path: "/moved.mp3" }).reply(302, "", to("/here.mp3"));
  const type = { headers: { "content-type": "audio/mpeg" } };
  pool.intercept({ path: "/here.mp3" }).reply(200, MP3, type);
  stock.fetch = publicFetchVia(agent);
  expect(await from("https://files.example.org/rain.mp3")).toBe(refused);
  expect(await from("https://files.example.org/moved.mp3")).toBeNull();
});

test("without a key, says what to add, and never asks for something strange", async () => {
  const { config } = server.services;
  config.PEXELS_API_KEY = undefined;
  config.PIXABAY_API_KEY = undefined;
  const { status, body } = await search({ query: "sea", kind: "video", source: "pexels" });
  expect(status).toBe(422);
  expect(body.error.message).toContain("Add a free Pexels key");
  expect((await search({ query: "sea", kind: "video", source: "openverse" })).status).toBe(422);
  expect((await add("openverse", "audio", "../images/1")).status).toBe(400);
  expect((await server.anonymous("GET", "/api/stock?query=a&kind=image")).status).toBe(401);
  expect(calls).toHaveLength(0);
});

test("people can save their own free keys", async () => {
  answers[`${PEXELS}/curated`] = () => json({ photos: [] });
  answers[PIXABAY] = () =>
    new Response("[ERROR 400] Invalid or missing API key (https://pixabay.com/api/docs/).", {
      status: 400,
    });
  const save = (id: string) =>
    ana("PUT", `/api/providers/${id}/key`, { key: "my-own-long-key-0001" });
  expect((await save("pexels")).body.lastFour).toBe("0001");
  const { body } = await save("pixabay");
  expect(body.error).toMatchObject({ code: "bad_key" });

  answers[`${PEXELS}/search`] = () => json({ photos: [] });
  await search({ query: "own key", kind: "image" });
  expect(calls.at(-1)!.headers.get("authorization")).toBe("my-own-long-key-0001");
  await ana("DELETE", "/api/providers/pexels/key");
});
