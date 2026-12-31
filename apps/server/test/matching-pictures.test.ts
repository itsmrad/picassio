import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { isSamePicture, keptShare, lookOver, sharedWords, suits } from "../src/stock/rank.ts";
import { stockSources } from "../src/stock/sources.ts";
import { testServer } from "./helpers.ts";

/* Wikimedia is stood in for. Its answers are cut down from real ones. The pictures are real files. */
const TALL = { width: 1080, height: 1920 };

/** A grey picture with one thing in it, whose middle is at `x` (0 to 1). Every `seed` looks different. */
function drawn(x: number, seed = 0, width = 330, height = 220) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, width, height);
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = (seed >> i) & 1 ? "#ffffff" : i % 2 ? "#102040" : "#c02020";
    const side = height / 5;
    ctx.fillRect(
      x * width + ((i % 3) - 1.5) * side,
      height / 5 + Math.floor(i / 3) * side,
      side,
      side,
    );
  }
  return canvas;
}

interface Made {
  id: number;
  name: string;
  license?: string;
  more?: Record<string, string>;
  size?: [number, number];
}
const page = ({ id, name, license = "CC BY 4.0", more = {}, size = [3000, 2000] }: Made) => ({
  ...{ pageid: id, index: id, title: `File:${name}.jpg` },
  videoinfo: [
    {
      ...{ url: `https://upload.wikimedia.org/full/${id}.jpg`, mime: "image/jpeg" },
      ...{ width: size[0], height: size[1] },
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${id}`,
      thumburl: `https://upload.wikimedia.org/thumb/${id}.jpg`,
      extmetadata: Object.fromEntries(
        Object.entries({
          ...{ LicenseShortName: license, Artist: '<a href="//x">Asha &amp; Bo</a>', ...more },
        }).map(([key, value]) => [key, { value }]),
      ),
    },
  ],
});

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
let asked: { host: string; words: URLSearchParams; agent: string | null }[] = [];
let files: Record<string, Made[]> = {};
let articles: Record<string, Made[]> = {};
let isBusy = false;
/** How many more times they answer that we ask too often. */
let refusals = 0;
let waitFor = "1";

const all = () => [...Object.values(files), ...Object.values(articles)].flat();
function wikimedia(host: string, words: URLSearchParams): object {
  const query = (words.get("gsrsearch") ?? "").split(" filetype:")[0]!;
  const titles = words.get("titles")?.split("|");
  if (host === "en.wikipedia.org") {
    const images = (articles[query] ?? []).map(({ name }) => ({ title: `File:${name}.jpg` }));
    return { query: { pages: [{ index: 1, images: [{ title: "File:Map.svg" }, ...images] }] } };
  }
  if (titles) {
    const known = all().map(page);
    return { query: { pages: known.filter(({ title }) => titles.includes(title)) } };
  }
  if (words.has("pageids")) {
    const found = all().filter(({ id }) => id === Number(words.get("pageids")));
    return { query: { pages: found.map(page) } };
  }
  if (isBusy) return { error: { code: "cirrussearch-too-busy-error" } };
  return { query: { pages: (files[query] ?? []).map(page) } };
}

beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  const answer = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const agent = new Headers(init.headers).get("user-agent");
    asked.push({ host: url.hostname, words: url.searchParams, agent });
    if (url.hostname !== "upload.wikimedia.org") {
      if (refusals && refusals--) {
        return new Response("", { status: 429, headers: { "retry-after": waitFor } });
      }
      return Response.json(wikimedia(url.hostname, url.searchParams));
    }
    const id = Number(/(\d+)\.jpg$/.exec(url.pathname)![1]);
    const { size: [width, height] = [3000, 2000] } = all().find((made) => made.id === id)!;
    const small = url.pathname.startsWith("/thumb") ? 10 : 1;
    // The thing is on the left, where the middle of a tall frame would miss it.
    const picture = drawn(0.2, id * 37, width / small, height / small);
    const headers = { "content-type": "image/jpeg" };
    return new Response(new Uint8Array(picture.toBuffer("image/jpeg", 90)), { headers });
  };
  vi.stubGlobal("fetch", answer);
  server.services.stock.fetch = answer as typeof fetch;
  registerMediaJobs(server.services);
  await server.services.jobs.start(2);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});
beforeEach(() => {
  asked = [];
  files = {};
  articles = {};
  isBusy = false;
  refusals = 0;
  // So that it does not remember being told to wait.
  const { config, stock } = server.services;
  stock["sources"].commons = stockSources(config).commons;
});

const search = async (query: string) =>
  (await ana("GET", `/api/stock?${new URLSearchParams({ query, kind: "image" })}`)).body;

test("without a key: only what may be changed and sold, with who made it", async () => {
  files["old bridge"] = [
    { id: 1, name: "Old bridge" },
    { id: 2, name: "Share alike", license: "CC BY-SA 4.0" },
    { id: 3, name: "Not for sale", license: "CC BY-NC 2.0" },
    { id: 4, name: "A brand", more: { Restrictions: "trademarked" } },
    { id: 5, name: "Marked", more: { Categories: "Bridges|Images with watermarks" } },
    { id: 6, name: "Nobody", more: { Artist: "" } },
    { id: 8, name: "Bridges of old (Page 15)" },
    { id: 7, name: "Museum", license: "CC0", more: { Artist: "" } },
  ];
  const { source, items } = await search("old bridge");
  expect(source).toBe("commons");
  expect(items.map((item: { title: string }) => item.title)).toEqual(["Old bridge", "Museum"]);
  expect(items[0]).toMatchObject({ author: "Asha & Bo", license: "CC BY 4.0", id: "1" });
  // They refuse programs that do not say whose they are.
  expect(asked[0]!.agent).toBe("Picassio/1.0 (http://localhost:5173)");
});

test("when the search is too busy, the pictures of the articles about it are used", async () => {
  isBusy = true;
  articles["bee dance"] = [
    { id: 11, name: "A hive", more: { Categories: "Bees|Dance language" } },
    { id: 12, name: "Bee dance" },
    { id: 14, name: "Jet in flight", more: { Categories: "Aircraft" } },
  ];
  const { items } = await search("bee dance");
  expect(items.map((item: { title: string }) => item.title)).toEqual(["Bee dance", "A hive"]);
  asked = [];
  articles.fox = [{ id: 13, name: "Fox" }];
  await search("fox");
  // It is left alone for a while.
  expect(asked.filter(({ words }) => words.has("gsrsearch")).map(({ host }) => host)).toEqual([
    "en.wikipedia.org",
  ]);
});

test("a search that was too busy is not taken for one that found nothing", async () => {
  isBusy = true;
  files.wren = [{ id: 16, name: "Wren" }];
  expect((await search("wren")).error.message).toContain("Try again in a minute");
  isBusy = false;
  server.services.stock["sources"].commons = stockSources(server.services.config).commons;
  expect((await search("wren")).items).toHaveLength(1);
});

test("when they ask to wait, nothing is asked meanwhile", async () => {
  files.owl = [{ id: 15, name: "Owl" }];
  refusals = 1;
  const started = Date.now();
  expect((await search("owl")).items).toHaveLength(1);
  expect(Date.now() - started).toBeGreaterThanOrEqual(4900);

  refusals = 1;
  waitFor = "60";
  asked = [];
  expect((await search("heron")).error.message).toContain("Try again in a minute");
  expect((await search("stork")).error.message).toContain("Try again in a minute");
  expect(asked).toHaveLength(1);
}, 20_000);

test("a script is answered in time, with what was found until then", async () => {
  files = { crow: [{ id: 31, name: "Crow" }], swan: [{ id: 32, name: "Swan" }] };
  const { stock } = server.services;
  const find = (ms: number) =>
    stock.forShots(ana.userId, [{ see: ["crow"], kind: "image" }], {
      ...{ frame: { ...TALL, fps: 30, background: "#000000" }, taken: new Set<string>() },
      signal: AbortSignal.timeout(ms),
    });
  refusals = 1;
  waitFor = "3";
  const started = Date.now();
  expect(await find(500)).toEqual([undefined]);
  expect(Date.now() - started).toBeLessThan(3000);
  const [found] = await find(20_000);
  expect(found!.offers.map(({ item }) => item.title)).toEqual(["Crow"]);
}, 30_000);

test("ranking: words, shape, and size", () => {
  expect(sharedWords("great white sharks", "The Great White Shark (2)")).toBe(1);
  expect(sharedWords("shark", "Harbour")).toBe(0);
  expect(keptShare({ width: 1080, height: 1920 }, TALL)).toBe(1);
  expect(keptShare({ width: 1920, height: 1080 }, TALL)).toBeCloseTo(0.316, 2);
  const at = { query: "shark", place: 0, frame: TALL };
  const tall = suits({ title: "Shark", width: 2000, height: 3000 }, at)!;
  const wide = suits({ title: "Shark", width: 3000, height: 2000 }, at)!;
  const other = suits({ title: "Harbour", width: 3000, height: 2000 }, at)!;
  expect(tall).toBeGreaterThan(wide);
  expect(wide).toBeGreaterThan(other);
  expect(suits({ title: "Shark", width: 1600, height: 900 }, at)).toBeUndefined();
  // Clips are rarely larger than this.
  expect(suits({ title: "Shark", width: 1920, height: 1080 }, at)).toBeDefined();
});

test("the frame goes to where the thing is, and a smaller copy is the same picture", () => {
  const left = lookOver(drawn(0.2), TALL);
  const right = lookOver(drawn(0.8), TALL);
  expect(left.focus).toBeLessThan(0.3);
  expect(right.focus).toBeGreaterThan(0.7);
  expect(left.clear).toBeGreaterThan(0.6);
  expect(isSamePicture(left.print, lookOver(drawn(0.2, 0, 165, 110), TALL).print)).toBe(true);
  expect(isSamePicture(left.print, right.print)).toBe(false);
});

test("a whole script: one search, sheets to look at, one edit, and no picture twice", async () => {
  const shark = { id: 21, name: "White shark" };
  files = {
    "white shark": [shark, { id: 22, name: "Shark near a boat" }],
    "shark underwater": [shark, { id: 23, name: "Shark underwater", license: "CC0" }],
    "old press": [{ id: 24, name: "Small press", size: [500, 400] }],
  };
  const { projects, assets } = server.services;
  const { id: projectId } = await projects.create(ana.userId, "Facts");
  const session = await EditSession.open(server.services, {
    ...{ ownerId: ana.userId, projectId, groupId: crypto.randomUUID() },
  });
  const { width, height } = session.doc.canvas;
  const use = async (name: string, input: object) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return tool.run(session, tool.input.parse(input));
  };
  const { text, images } = await use("find_pictures", {
    shots: [{ see: ["white shark"] }, { see: ["shark underwater"] }, { see: ["old press"] }],
  });
  expect(images).toHaveLength(1);
  expect(images![0]!.caption).toBe("Shots 1, 2:");
  const sheet = await loadImage(images![0]!.data);
  expect(sheet.width).toBeGreaterThan(1300);
  expect(text).toContain('1a commons-21 "White shark"');
  expect(text).toContain('2a commons-23 "Shark underwater"');
  expect(text.match(/commons-21/g)).toHaveLength(1);
  // Too small for the frame.
  expect(text).toContain('Shot 3, "old press": nothing fits. Draw a graphic');

  const chosen = [
    { picture: "commons-21", at: 0, seconds: 3 },
    { picture: "commons-23", at: 3, seconds: 2 },
  ];
  await expect(
    use("place_pictures", { pictures: [chosen[0], { ...chosen[0], at: 5 }] }),
  ).rejects.toThrow("in the film twice");
  const before = session.revision;
  const placed = await use("place_pictures", { pictures: chosen });
  expect(placed.text).toContain("Placed 2 pictures");
  // Only the licence that asks for a name gets one.
  expect(placed.text).toContain('"White shark" by Asha & Bo, https://commons.wikimedia.org/wiki/');
  expect(placed.text).not.toContain('"Shark underwater" by');
  expect(session.revision).toBe(before + 1);
  const clips = session.doc.tracks.find((t) => t.role === "main")!.clips;
  expect(clips.map((c) => [c.type, c.startMs, c.durationMs])).toEqual([
    ["image", 0, 3000],
    ["image", 3000, 2000],
  ]);
  if (width < height) {
    const [first] = clips;
    expect(first!.type === "image" && first!.transform.x).toBeGreaterThan(0.6);
  }
  const [asset] = await assets.getMany(Object.keys(session.doc.assets), ana.userId);
  expect(asset!.attribution).toMatchObject({ source: "commons" });

  await expect(use("place_pictures", { pictures: [{ ...chosen[0], at: 8 }] })).rejects.toThrow(
    "Choose another picture",
  );
  // What the film has is not offered again.
  const again = await use("find_pictures", { shots: [{ see: ["white shark"] }] });
  expect(again.text).not.toContain("commons-21");
}, 60_000);

test("a clip starts where the sheet showed it, unless another second is named", async () => {
  const { ffmpeg, projects, stock } = server.services;
  const { stdout } = await ffmpeg.run(
    "-f lavfi -i testsrc=s=320x180:r=10:d=10 -c:v libvpx -deadline realtime -f webm pipe:1".split(
      " ",
    ),
  );
  const { fetch } = stock;
  const url = "https://upload.wikimedia.org/clip.webm";
  stock.fetch = (async (input, init) =>
    String(input) === url
      ? new Response(new Uint8Array(stdout), { headers: { "content-type": "video/webm" } })
      : fetch(input, init)) as typeof fetch;
  const clip = page({ id: 41, name: "Bee", size: [1920, 1080] });
  Object.assign(clip.videoinfo[0]!, {
    ...{ mime: "video/webm", duration: 10 },
    derivatives: [{ src: url, type: "video/webm", width: 1920, height: 1080 }],
  });
  const all = vi.spyOn(server.services.stock["sources"].commons, "get");
  const known = stockSources(server.services.config).commons;
  vi.stubGlobal("fetch", async () => Response.json({ query: { pages: [clip] } }));
  all.mockImplementation((...asked) => known.get(...asked));

  const { id: projectId } = await projects.create(ana.userId, "Clips");
  const place = async (more: object) => {
    const session = await EditSession.open(server.services, {
      ...{ ownerId: ana.userId, projectId, groupId: crypto.randomUUID() },
    });
    const tool = agentTools(server.services).find((t) => t.name === "place_pictures")!;
    const pictures = [{ picture: "commons-41", kind: "video", at: 0, seconds: 4, ...more }];
    const { text } = await tool.run(session, tool.input.parse({ pictures }));
    return { text, clips: session.doc.tracks.find((t) => t.role === "main")!.clips };
  };
  expect((await place({ file_from: 9.9 })).text).toContain("start it earlier");
  const { clips } = await place({});
  expect(clips).toMatchObject([{ type: "video", durationMs: 4000, muted: true }]);
  expect(clips[0]!.type === "video" && clips[0]!.inMs).toBeCloseTo(3000, -2);
}, 60_000);
