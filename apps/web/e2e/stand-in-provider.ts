import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, MockAgent } from "../../server/node_modules/undici/index.js";
import { FFMPEG } from "./ffmpeg.ts";

/**
 * Loaded into the test server before it starts. Answers in place of fal, which costs money. All
 * the rest is real: the queue, the prices, the download, and the checks of the file.
 * The models and programs that run on this machine are free, so they are really downloaded. Every
 * other address is refused, so that no test can spend money.
 * The stock sources are stood in for too, because their free searches are few.
 * A prompt with "slow" never gets its turn, and one with "forbidden" is refused the first time.
 */
const QUEUE = "https://queue.fal.run";
const FILES = "https://v3.fal.media";
const prompts: string[] = [];
const refused = new Set<string>();

const SOURCES = { png: "testsrc2=s=640x360", mp4: "testsrc2=s=640x360:d=2", wav: "sine=330:d=2" };
type Ending = keyof typeof SOURCES;
function madeFile(ending: Ending): Buffer<ArrayBuffer> {
  const path = join(mkdtempSync(join(tmpdir(), "picassio-made-")), `file.${ending}`);
  const one = ending === "png" ? ["-frames:v", "1"] : [];
  execFileSync(FFMPEG, ["-loglevel", "error", "-f", "lavfi", "-i", SOURCES[ending], ...one, path]);
  return readFileSync(path);
}

const STOCK_FILES = "https://upload.wikimedia.org";
const stockItem = (name: string, more: object) => ({
  ...{
    id: name.toLowerCase(),
    title: name,
    creator: "Asha",
    foreign_landing_url: `${STOCK_FILES}/about/${name}`,
  },
  ...{
    license: "by",
    license_version: "4.0",
    license_url: "https://creativecommons.org/licenses/by/4.0/",
  },
  ...more,
});
/** As Wikimedia Commons writes them. */
const commonsPage = (name: string, pageid: number, about = name) => ({
  ...{ pageid, index: pageid, title: `File:${name}.png` },
  videoinfo: [
    {
      ...{ url: `${STOCK_FILES}/hill.png`, mime: "image/png", width: 640, height: 360 },
      descriptionurl: `${STOCK_FILES}/about/${about}`,
      thumburl: `${STOCK_FILES}/thumb/${pageid}`,
      extmetadata: {
        LicenseShortName: { value: "CC BY 4.0" },
        LicenseUrl: { value: "https://creativecommons.org/licenses/by/4.0/" },
        Artist: { value: "<b>Asha</b>" },
      },
    },
  ],
});
const HILLS = Array.from({ length: 21 }, (_, i) => commonsPage(`Hill-${i + 1}`, i + 1));
/** Two pictures of one thing, on one page. */
const COIN = [commonsPage("Front", 101, "coin"), commonsPage("Back", 102, "coin")];
const RAIN = stockItem("Rain", { url: `${STOCK_FILES}/rain.wav`, filetype: "wav", duration: 2000 });
const PEXELS_CLIP = {
  ...{ id: 7, width: 640, height: 360, duration: 2, user: { name: "Joey" } },
  ...{ url: "https://www.pexels.com/video/7/", image: "https://images.pexels.com/7.png" },
  video_files: [
    { file_type: "video/mp4", width: 640, height: 360, link: "https://videos.pexels.com/7.mp4" },
  ],
};
const PEXELS_PHOTO = {
  ...{ id: 8, width: 640, height: 360, alt: "Green hill", photographer: "Joey" },
  url: "https://www.pexels.com/photo/8/",
  src: { original: `${STOCK_FILES}/hill.png`, medium: "https://images.pexels.com/8.png" },
};
/** Answers to searches, as each source writes them. */
function stockAnswer({ hostname, pathname, searchParams }: URL): unknown {
  if (hostname === "api.pexels.com") {
    return pathname.includes("/videos") ? { videos: [PEXELS_CLIP] } : { photos: [PEXELS_PHOTO] };
  }
  if (hostname === "api.openverse.org") {
    return pathname.startsWith("/v1/audio") ? { page_count: 1, results: [RAIN] } : undefined;
  }
  if (hostname === "en.wikipedia.org") return { batchcomplete: true };
  if (hostname !== "commons.wikimedia.org") return;
  const id = Number(searchParams.get("pageids"));
  if (id) return { query: { pages: [...HILLS, ...COIN].filter((page) => page.pageid === id) } };
  const words = searchParams.get("gsrsearch") ?? "";
  if (words.startsWith("coin ")) return { query: { pages: COIN } };
  if (!words.startsWith("hill ")) return { batchcomplete: true };
  const from = Number(searchParams.get("gsroffset"));
  const next = from + 20;
  const pages = HILLS.slice(from, next);
  return { query: { pages }, ...(HILLS.length > next && { continue: { gsroffset: next } }) };
}
// Their files are not fetched with `fetch`, because they can be anywhere.
const files = new MockAgent();
files.disableNetConnect();
for (const [path, ending] of [
  ["/hill.png", "png"],
  ["/rain.wav", "wav"],
] as const) {
  files
    .get(STOCK_FILES)
    .intercept({ path })
    .reply(200, () => madeFile(ending))
    .persist();
}
const dispatch = Agent.prototype.dispatch;
Agent.prototype.dispatch = function (options, handler) {
  const { origin, hostname } = new URL(String(options.origin));
  if (origin === STOCK_FILES) return files.get(STOCK_FILES).dispatch(options, handler);
  // Whether this machine may be reached is for the app to decide.
  if (hostname === "localhost") return dispatch.call(this, options, handler);
  // The free models: `fetch` comes through here too, and GitHub sends it on to its file hosts.
  if (hostname === "github.com" || hostname.endsWith(".githubusercontent.com"))
    return dispatch.call(this, options, handler);
  throw new Error(`The test server may not call ${origin}.`);
};

const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "localhost") return real(input, init);
  if (url.hostname === "github.com") return real(input, init);
  if (url.pathname.startsWith("/storage/upload/initiate"))
    return Response.json({ upload_url: `${FILES}/put`, file_url: `${FILES}/given.png` });
  if (url.href === `${FILES}/put`) return new Response();
  if (url.origin === FILES) {
    const ending = url.pathname.split(".").at(-1) as Ending;
    const type = { png: "image/png", mp4: "video/mp4", wav: "audio/wav" }[ending];
    return new Response(madeFile(ending), { headers: { "content-type": type } });
  }
  const stock = stockAnswer(url);
  if (stock) return Response.json(stock);
  // Checking a key. One with "wrong" in it is refused.
  if (url.pathname === "/v1/user/subscription") {
    const key = new Headers(init?.headers).get("xi-api-key")!;
    if (key.includes("wrong"))
      return Response.json({ detail: { status: "invalid_api_key" } }, { status: 401 });
    return Response.json({ tier: "creator", character_count: 1000, character_limit: 100_000 });
  }
  if (url.origin !== QUEUE) throw new Error(`The test server may not call ${url.origin}.`);

  const [, place, id, what] = url.pathname.split("/");
  if (place !== "ticket") {
    const number = prompts.push(JSON.parse(String(init?.body)).prompt) - 1;
    const ticket = `${QUEUE}/ticket/${number}-${url.pathname.slice(1).replaceAll("/", "_")}`;
    return Response.json({
      status_url: `${ticket}/status`,
      response_url: ticket,
      cancel_url: `${ticket}/cancel`,
    });
  }
  const prompt = prompts[Number.parseInt(id!, 10)]!;
  if (what === "cancel") return Response.json({ status: "CANCELLATION_REQUESTED" });
  if (what === "status") {
    const waits = prompt.includes("slow");
    return Response.json(
      waits ? { status: "IN_QUEUE", queue_position: 3 } : { status: "COMPLETED" },
    );
  }
  if (prompt.includes("forbidden") && !refused.has(prompt)) {
    refused.add(prompt);
    const detail = [{ type: "content_policy_violation", msg: "Not allowed" }];
    return Response.json({ detail }, { status: 422 });
  }
  const file = (ending: Ending) => ({ url: `${FILES}/made.${ending}` });
  if (id!.includes("video")) return Response.json({ video: file("mp4") });
  if (id!.includes("sound")) return Response.json({ audio_file: file("wav") });
  return Response.json({ images: [file("png")] });
};
