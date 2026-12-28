import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Film, PlannedShot } from "@picassio/scenes";
import type { FilmPage } from "@picassio/scenes/page";
import { chromium, type Page } from "playwright-core";
import type { Config } from "../env.ts";
import { AppError, PlainError } from "../errors.ts";

/** Only a name: nothing ever leaves the browser. Every file it asks for is answered from here. */
const HOME = "http://scenes.invalid";
const SCENES = fileURLToPath(new URL(".", import.meta.resolve("@picassio/scenes")));
/** It belongs to the scenes, so it is found from there. */
const THREE = join(
  dirname(createRequire(import.meta.resolve("@picassio/scenes")).resolve("three")),
  "..",
);
const FONT = fileURLToPath(
  new URL("../fonts/montserrat.woff2", import.meta.resolve("@picassio/render")),
);

const NONCE = "scenes";
const HTML = `<!doctype html><meta charset="utf-8">
<style>@font-face{font-family:"Scene Sans";src:url(/font.woff2);font-weight:100 900}</style>
<script type="importmap" nonce="${NONCE}">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<body></body>`;
const POLICY = `default-src 'none'; script-src ${HOME} 'nonce-${NONCE}'; style-src 'unsafe-inline'; font-src ${HOME}; img-src data: blob:`;
const ARGUMENTS = [
  ...["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  "--disable-gpu-watchdog",
  // Even a page that got around the rules above would find nobody: all of it goes to a closed door.
  ...["--proxy-server=http://127.0.0.1:1", "--proxy-bypass-list=<-loopback>"],
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
];
const START_MS = 60_000;
const WATCH_MS = 1000;

export const NO_BROWSER =
  "Films with 3D toys cannot be made on this server yet: it has no Chromium. Whoever runs it finds how to install one in docs/self-hosting.md.";

export interface Size {
  width: number;
  height: number;
  shape: Film["shape"];
}
type Settings = Pick<Config, "SCENES_CHROMIUM" | "SCENES_SANDBOX" | "SCENES_MEMORY_GB">;

async function fileFor(path: string): Promise<{ body: string | Buffer; type: string } | undefined> {
  if (path === "/") return { body: HTML, type: "text/html" };
  if (path === "/font.woff2") return { body: await readFile(FONT), type: "font/woff2" };
  const [, root, ...rest] = path.split("/");
  if (rest.includes("..")) return;
  const type = "text/javascript";
  if (root === "three") return { body: await readFile(join(THREE, ...rest)), type };
  if (root !== "src" || extname(path) !== ".ts") return;
  return { body: stripTypeScriptTypes(await readFile(join(SCENES, ...rest), "utf8")), type };
}

/**
 * A browser that can draw scenes and do nothing else: it has no network, no window, and none of
 * this server's secrets. Always `close` it. When the signal says so, or when it takes too much
 * memory, it ends at once with everything that it started.
 */
export async function openCamera(settings: Settings, signal: AbortSignal) {
  signal.throwIfAborted();
  // It dies at once when it has nowhere to write.
  const home = await mkdtemp(join(tmpdir(), "scenes-"));
  const server = await chromium
    .launchServer({
      // Empty: the one that Playwright installed, if it did.
      executablePath: settings.SCENES_CHROMIUM,
      ...{ args: ARGUMENTS, timeout: START_MS, host: "127.0.0.1" },
      chromiumSandbox: settings.SCENES_SANDBOX,
      env: { PATH: process.env.PATH ?? "", HOME: home },
      ...{ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false },
    })
    .catch(async (error: Error) => {
      await rm(home, { recursive: true, force: true });
      if (/executable doesn't exist|ENOENT/i.test(error.message))
        throw new AppError(503, "no_browser", NO_BROWSER);
      throw /No usable sandbox|setuid sandbox|sandbox_host/i.test(error.message)
        ? new PlainError(NO_SANDBOX)
        : error;
    });
  let ended: Error | undefined;
  const end = (why: Error) => {
    ended ??= why;
    void server.kill().catch(() => {});
  };
  const stop = () => end(signal.reason as Error);
  signal.addEventListener("abort", stop);
  const pid = server.process().pid!;
  const watch = setInterval(async () => {
    const used = await memoryOf(pid).catch(() => 0);
    if (used > settings.SCENES_MEMORY_GB * 1024 ** 3) end(new PlainError(TOO_MUCH));
  }, WATCH_MS);
  const close = async () => {
    clearInterval(watch);
    signal.removeEventListener("abort", stop);
    await server.kill().catch(() => {});
    await rm(home, { recursive: true, force: true });
  };
  /** A browser that was ended says only that it is gone, and not why. */
  const orWhy = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work;
    } catch (error) {
      throw ended ?? error;
    }
  };
  try {
    await beLast(pid);
    const { tab, problems } = await orWhy(openPage(server.wsEndpoint()));
    return {
      ...{ tab, problems, pid, close },
      open: (shots: PlannedShot[], size: Size) =>
        orWhy(call(tab, (page, [a, b]) => page.open(a, b), [shots, size] as const)),
      sheet: (of: { shot: number; frame: number }[], columns: number) =>
        orWhy(call(tab, (page, [a, b]) => page.sheet(a, b), [of, columns] as const)),
      /** One picture as a JPEG. */
      picture: async (shot: number, frame: number, quality = 0.92) =>
        Buffer.from(
          await orWhy(
            call(tab, (page, [a, b, c]) => page.picture(a, b, c), [shot, frame, quality] as const),
          ),
          "base64",
        ),
    };
  } catch (error) {
    await close();
    throw error;
  }
}

let works = false;
/** Fails with the reason when this server cannot film, so that nobody writes a story in vain. */
export async function requireCamera(settings: Settings, signal: AbortSignal) {
  if (works) return;
  await (await openCamera(settings, signal)).close();
  works = true;
}
export type SceneCamera = Awaited<ReturnType<typeof openCamera>>;

const TOO_MUCH =
  "This scene needs more memory than the server gives to one. Use fewer props and people in a shot.";
const NO_SANDBOX =
  "Films with 3D toys cannot be made on this server yet: its system does not let Chromium lock itself in. Whoever runs it finds how in docs/self-hosting.md.";

async function openPage(address: string) {
  const browser = await chromium.connect(address);
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const file =
      url.origin === HOME ? await fileFor(url.pathname).catch(() => undefined) : undefined;
    if (!file) return route.abort();
    await route.fulfill({
      ...{ body: file.body, contentType: file.type },
      headers: { "content-security-policy": POLICY },
    });
  });
  const tab = await context.newPage();
  const problems: string[] = [];
  tab.on("pageerror", (error) => problems.push(error.message));
  tab.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  await tab.goto(HOME);
  await tab.evaluate(`document.fonts.load('900 40px "Scene Sans"')`);
  await tab.addScriptTag({ url: "/src/page.ts", type: "module" });
  await tab
    .waitForFunction(`"page" in globalThis`, undefined, { timeout: START_MS })
    .catch((error) => {
      throw new Error(problems.join("\n") || String(error));
    });
  return { tab, problems };
}

function call<T, A>(tab: Page, work: (page: FilmPage, given: A) => T, given: A) {
  const text = `(given) => (${work.toString()})(globalThis.page, given)`;
  return tab.evaluate(`(${text})(${JSON.stringify(given)})`) as Promise<Awaited<T>>;
}

const run = promisify(execFile);

/** Everything else on this machine goes first. What the browser starts later takes this over. */
async function beLast(group: number) {
  await run("renice", ["-n", "10", "-g", String(group)]).catch(() => {});
}

// shortcut: reads /proc, so elsewhere than on Linux there is no limit. Production is Linux.
/** What a group of processes holds in memory, in bytes. */
export async function memoryOf(group: number): Promise<number> {
  const sizes = await Promise.all(
    (await readdir("/proc"))
      .filter((name) => /^\d+$/.test(name))
      .map(async (pid) => {
        const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
        // After the name, which can hold anything: state, parent, group, and later the pages.
        const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        return Number(fields[2]) === group ? Number(fields[21]) * 4096 : 0;
      }),
  );
  return sizes.reduce((a, b) => a + b, 0);
}
