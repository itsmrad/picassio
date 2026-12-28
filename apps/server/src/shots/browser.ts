import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import type { Config } from "../env.ts";
import { AppError, PlainError } from "../errors.ts";
import { memoryOf } from "../scenes/browser.ts";
import { pageCode, shotCode } from "./code.ts";

/**
 * Films shots that a model wrote as web pages. That is foreign code, so all of this holds it in:
 * a fresh browser that is locked in, without a network, without this server's secrets, and with limits
 * for time and memory that end the whole browser. Nothing that the page says is believed, and
 * pictures are taken by the browser, not by the page.
 */

/** Only a name: nothing ever leaves the browser. Every file is answered from the list below. */
const HOME = "http://shots.invalid";
const ARGUMENTS = [
  ...["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  ...["--disable-gpu-watchdog", "--js-flags=--max-old-space-size=512"],
  // There is no graphics card, so the processor paints best without acting as one. 3D still does.
  ...["--disable-gpu-compositing", "--disable-gpu-rasterization"],
  "--disable-accelerated-2d-canvas",
  // Even a page that got around the rules would find nobody: all of it goes to a closed door.
  ...["--proxy-server=http://127.0.0.1:1", "--proxy-bypass-list=<-loopback>"],
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
];
const START_MS = 60_000;
const WATCH_MS = 500;
/** One picture, on a busy machine too. */
const PICTURE_MS = 20_000;
/** What a page may say before it is taken to be a flood. */
const MOST_SAID = 500;
const SAID_LETTERS = 600;

const TOO_SLOW =
  "takes too long to draw one picture. Something in it may never end, or it draws too much";
const TOO_MUCH =
  "needs more memory than the server gives to one. Use a smaller canvas or fewer things";
const LEFT = "tried to leave its page. A shot can only draw";
const FLOOD = "writes too much to the console";
const NO_SANDBOX =
  "Web pages cannot be filmed on this server: its system does not let Chromium lock itself in. Whoever runs it finds how in docs/self-hosting.md.";
const noSandbox = () => new AppError(503, "no_sandbox", NO_SANDBOX);

export interface Size {
  width: number;
  height: number;
  /** 1 is full size. */
  scale: number;
}
export interface ShotToFilm {
  id: string;
  code: string;
  duration: number;
  words: { text: string; from: number; to: number }[];
  captions?: boolean;
}
type Settings = Pick<
  Config,
  "SCENES_CHROMIUM" | "SCENES_SANDBOX" | "SCENES_MEMORY_GB" | "NODE_ENV"
>;

const FONTS = dirname(
  fileURLToPath(new URL("../fonts/montserrat.woff2", import.meta.resolve("@picassio/render"))),
);
/** What a shot can write with. */
const FAMILIES: Record<string, string> = {
  Montserrat: "montserrat",
  Anton: "anton",
  Fraunces: "fraunces",
  "Space Grotesk": "space-grotesk",
  Caveat: "caveat",
};

const html = (nonce: string) => `<!doctype html><meta charset="utf-8">
<style>${Object.entries(FAMILIES)
  .map(
    ([name, file]) =>
      `@font-face{font-family:"${name}";src:url(/font/${file}.woff2);font-weight:100 900}`,
  )
  .join("")}
html,body{margin:0;overflow:hidden;background:#000;font-family:Montserrat}
#shot{position:fixed;inset:0;overflow:hidden}</style>
<div id="shot"></div>
<script nonce="${nonce}" src="/clock.js"></script>
<script nonce="${nonce}" type="module" src="/page.js"></script>`;

/** Always `close` it. */
export async function openShots(settings: Settings, size: Size, signal: AbortSignal) {
  signal.throwIfAborted();
  // Off is for our own toy scenes. A page that a model wrote opens so only in our tests.
  if (!settings.SCENES_SANDBOX && settings.NODE_ENV !== "test") throw noSandbox();
  const { clock, page } = await pageCode();
  const home = await mkdtemp(join(tmpdir(), "shots-"));
  const server = await chromium
    .launchServer({
      executablePath: settings.SCENES_CHROMIUM,
      ...{ args: ARGUMENTS, timeout: START_MS, host: "127.0.0.1" },
      chromiumSandbox: settings.SCENES_SANDBOX,
      env: { PATH: process.env.PATH ?? "", HOME: home },
      ...{ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false },
    })
    .catch(async (error: Error) => {
      await rm(home, { recursive: true, force: true });
      throw /No usable sandbox|setuid sandbox|sandbox_host/i.test(error.message)
        ? noSandbox()
        : error;
    });
  let ended: Error | undefined;
  let filming = "A shot";
  const end = (why: Error) => {
    ended ??= why;
    void server.kill().catch(() => {});
  };
  const endShot = (why: string) => end(new PlainError(`${filming} ${why}.`));
  const stop = () => end(signal.reason as Error);
  signal.addEventListener("abort", stop);
  const pid = server.process().pid!;
  const watch = setInterval(async () => {
    const used = await memoryOf(pid).catch(() => 0);
    if (used > settings.SCENES_MEMORY_GB * 1024 ** 3) endShot(TOO_MUCH);
  }, WATCH_MS);
  const close = async () => {
    clearInterval(watch);
    signal.removeEventListener("abort", stop);
    await server.kill().catch(() => {});
    await rm(home, { recursive: true, force: true });
  };
  /** A page that is busy answers nothing, not even a wish to close. So the whole browser ends. */
  const inTime = async <T>(work: () => Promise<T>, ms = PICTURE_MS): Promise<T> => {
    const limit = setTimeout(() => endShot(TOO_SLOW), ms);
    try {
      return await work();
    } catch (error) {
      throw ended ?? error;
    } finally {
      clearTimeout(limit);
    }
  };

  /** Opens one shot in a page of its own. Its times have to go up. */
  const open = async (shot: ShotToFilm) => {
    filming = `Shot ${shot.id}`;
    const code = await shotCode(shot.id, shot.code);
    const nonce = randomBytes(16).toString("hex");
    const policy = `default-src 'none'; script-src 'nonce-${nonce}' ${HOME}/shot.js ${HOME}/page.js; style-src 'unsafe-inline'; font-src ${HOME}/font/; img-src data: blob:; worker-src 'none'; base-uri 'none'; form-action 'none'`;
    const script = "text/javascript";
    const files: Record<string, { body: string | Buffer; type: string }> = {
      "/": { body: html(nonce), type: "text/html" },
      "/clock.js": { body: clock, type: script },
      "/page.js": { body: page, type: script },
      "/shot.js": { body: code.text, type: script },
    };
    for (const file of Object.values(FAMILIES))
      files[`/font/${file}.woff2`] = {
        body: await readFile(join(FONTS, `${file}.woff2`)),
        type: "font/woff2",
      };
    const browser = await chromium.connect(server.wsEndpoint());
    const context = await browser.newContext({
      ...{ offline: true, serviceWorkers: "block", acceptDownloads: false },
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.scale,
    });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      const file =
        url.origin === HOME && Object.hasOwn(files, url.pathname) ? files[url.pathname] : undefined;
      if (!file) return route.abort();
      return route.fulfill({
        ...{ body: file.body, contentType: file.type },
        headers: { "content-security-policy": policy },
      });
    });
    const tab = await context.newPage();
    context.on("page", (other) => void other.close().catch(() => {}));
    let said = 0;
    const problems: string[] = [];
    const keep = (text: string) => {
      if (problems.length < 5) problems.push(code.whereIn(text).slice(0, SAID_LETTERS));
    };
    tab.on("console", (message) => {
      if (++said > MOST_SAID) return endShot(FLOOD);
      if (message.type() === "error") keep(message.text());
    });
    tab.on("pageerror", (error) => keep(error.stack ?? error.message));
    tab.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
    tab.on("crash", () => endShot(TOO_MUCH));
    const eye = await context.newCDPSession(tab);
    /** Runs our own text, and takes nothing back but whether it went well. */
    const ask = async (text: string) => {
      const answer = await eye.send("Runtime.evaluate", {
        expression: `(async()=>{${text}})()`,
        awaitPromise: true,
      });
      const wrong = answer.exceptionDetails;
      if (!wrong) return;
      const why = String(wrong.exception?.description ?? wrong.text);
      throw new PlainError(
        `Shot ${shot.id} does not work: ${code.whereIn(why).slice(0, SAID_LETTERS)}`,
      );
    };
    const { duration, words, captions } = shot;
    const given = JSON.stringify({
      duration,
      words,
      captions,
      width: size.width,
      height: size.height,
    });
    await inTime(async () => {
      await tab.goto(HOME);
      tab.on("framenavigated", (frame) => frame === tab.mainFrame() && endShot(LEFT));
      await ask(`globalThis.show = await openShot("/shot.js", ${given})`);
    }, START_MS);
    return {
      problems,
      picture: (t: number, quality = 92) =>
        inTime(async () => {
          await ask(`await show(${Number(t)})`);
          const { data } = await eye.send("Page.captureScreenshot", {
            ...{ format: "jpeg", quality, optimizeForSpeed: true },
            clip: { ...{ x: 0, y: 0, scale: size.scale }, width: size.width, height: size.height },
          });
          return Buffer.from(data, "base64");
        }),
      close: () => inTime(() => browser.close()),
    };
  };
  return {
    open: (shot: ShotToFilm) => open(shot).catch((error) => Promise.reject(ended ?? error)),
    close,
    pid,
  };
}
