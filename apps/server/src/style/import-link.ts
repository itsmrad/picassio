import { spawn } from "node:child_process";
import { lookup } from "node:dns/promises";
import { readdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { type AddressInfo, BlockList, connect, isIP } from "node:net";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { AppError } from "../errors.ts";
import { PermanentError } from "../jobs/queue.ts";

/** Fetches one video from a link a person pasted. Only YouTube and Instagram, and only one video. */

export interface VideoLink {
  site: "YouTube" | "Instagram";
  /** Built from the video's id, so nothing else the person typed is ever opened. */
  url: string;
}

export const MAX_MINUTES = 30;
/** What is enough to learn a style from. */
const EXAMPLE = {
  maxMinutes: MAX_MINUTES,
  maxBytes: 500 * 1024 ** 2,
  timeoutMs: 10 * 60_000,
  height: 720,
};
/** Where these sites keep their pages and videos. */
const HOSTS = [
  ["youtube.com", "youtu.be", "youtube-nocookie.com", "googlevideo.com", "ytimg.com"],
  ["youtubei.googleapis.com", "instagram.com", "cdninstagram.com", "fbcdn.net"],
].flat();

export function readLink(text: string): VideoLink {
  const refuse = () =>
    new AppError(422, "bad_link", "Paste the link of one YouTube or Instagram video.");
  const unknownSite = () =>
    new AppError(
      422,
      "unknown_site",
      "We can get videos only from YouTube and Instagram. Download this one yourself and upload the file instead.",
    );
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    throw refuse();
  }
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) throw refuse();
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const path = url.pathname.split("/").filter(Boolean);
  if (host === "youtube.com" || host === "youtu.be") {
    const id =
      host === "youtu.be"
        ? path[0]
        : path[0] === "watch"
          ? url.searchParams.get("v")
          : ["shorts", "live", "embed"].includes(path[0] ?? "")
            ? path[1]
            : null;
    if (!id || !/^[\w-]{11}$/.test(id)) throw refuse();
    return { site: "YouTube", url: `https://www.youtube.com/watch?v=${id}` };
  }
  if (host === "instagram.com") {
    const at = path.findIndex((p) => ["reel", "reels", "p", "tv"].includes(p));
    const id = path[at + 1];
    if (at < 0 || at > 1 || !id || !/^[\w-]{5,40}$/.test(id)) throw refuse();
    // The id in a "share" link is not the video's own, and "reels/audio" is a list.
    if (path[0] === "share" || id === "audio") throw refuse();
    return { site: "Instagram", url: `https://www.instagram.com/reel/${id}/` };
  }
  throw unknownSite();
}

interface Options {
  /** The yt-dlp program. */
  program: string;
  ffmpeg: string;
  /** Cookies of a signed-in account, for servers these sites do not trust. */
  cookies?: string;
  /** An empty folder that the caller removes. */
  dir: string;
  signal?: AbortSignal;
  /** Without these, the limits of a style example. */
  maxMinutes?: number;
  maxBytes?: number;
  timeoutMs?: number;
  /** The picture to prefer, by its shorter side. */
  height?: number;
  /** From 0 to 1, while it downloads. */
  progress?(fraction: number): void;
}

export async function importLink(link: VideoLink, wanted: Options) {
  const options = { ...EXAMPLE, ...wanted };
  const TOO_LONG = `This video is too long or too large. Use one of up to ${lengthOf(options.maxMinutes)}.`;
  options.signal?.throwIfAborted();
  const gate = await openGate();
  try {
    const { code, output, errors, tooLarge } = await download(link, gate.port, options);
    if (tooLarge) throw new PermanentError(TOO_LONG);
    if (code === STILL_LIVE) {
      throw new PermanentError("This video is still live. Add its link again when it has ended.");
    }
    if (code !== 0) throw new PermanentError(explain(link, errors));
    // The program ends normally when the video is over a limit. When only the picture is, its sound
    // is left under a longer name, such as "video.f140.m4a".
    const file = (await readdir(options.dir)).find((name) => /^video\.\w+$/.test(name));
    if (!file) throw new PermanentError(TOO_LONG);
    const path = join(options.dir, file);
    return { path, title: output.trim().split("\n")[0]?.slice(0, 200) || link.site };
  } finally {
    gate.close();
  }
}

/** What the program ends with when a video is one that `--break-match-filters` leaves out. */
const STILL_LIVE = 101;
/** Before each line that says how far it is, to tell them from the title. */
const DONE = "picassio-progress:";

function download(link: VideoLink, gatePort: number, options: Options & typeof EXAMPLE) {
  const { program, ffmpeg, cookies, dir, signal, maxBytes, maxMinutes, height } = options;
  const args = [
    ...["--ignore-config", "--no-playlist", "--no-cache-dir", "--no-warnings"],
    ...["--progress", "--newline", "--progress-template", `download:${DONE}%(progress._percent)s`],
    ...["--use-extractors", link.site.toLowerCase(), "--proxy", `http://127.0.0.1:${gatePort}`],
    ...["--js-runtimes", `node:${process.execPath}`, "--downloader", "native"],
    ...["--socket-timeout", "20", "--retries", "2", "--extractor-retries", "1"],
    ...["--match-filters", `duration<=?${maxMinutes * 60}`],
    ...["--break-match-filters", "!is_live"],
    ...["--max-filesize", String(maxBytes), "--playlist-items", "1"],
    ...["-f", "bv*[height<=1080]+ba/b[height<=1080]/b", "-S", `res:${height},vcodec:h264`],
    ...["--merge-output-format", "mp4", "-o", "video.%(ext)s", "-P", dir],
    ...["--no-simulate", "--print", "%(title)s"],
    ...(isAbsolute(ffmpeg) ? ["--ffmpeg-location", ffmpeg] : []),
    ...(cookies ? ["--cookies", cookies] : []),
    ...["--", link.url],
  ];
  interface Ended {
    code: number | null;
    output: string;
    errors: string;
    tooLarge: boolean;
  }
  return new Promise<Ended>((resolve, reject) => {
    const child = spawn(program, args, {
      cwd: dir,
      env: { PATH: process.env.PATH, HOME: dir, LANG: "C.UTF-8" },
      stdio: ["ignore", "pipe", "pipe"],
      // A process group of its own, so that the programs it starts can be stopped with it.
      detached: true,
    });
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // It has ended already, or never started.
      }
    };
    signal?.addEventListener("abort", kill);
    const timer = setTimeout(kill, options.timeoutMs);
    // A site that does not say how large its file is gets past the program's own limit.
    let tooLarge = false;
    const watch = setInterval(async () => {
      if ((await largestFile(dir)) <= maxBytes) return;
      tooLarge = true;
      kill();
    }, 500);
    const stopWatching = () => {
      clearTimeout(timer);
      clearInterval(watch);
      signal?.removeEventListener("abort", kill);
    };
    let [output, errors, done] = ["", "", 0];
    createInterface(child.stdout).on("line", (line) => {
      if (!line.startsWith(DONE)) {
        output = `${output}${line}\n`.slice(0, 10_000);
        return;
      }
      // Picture and sound can come one after the other, each from 0 to 100. The picture is most of it.
      done = Math.max(done, Number.parseFloat(line.slice(DONE.length)) || 0);
      options.progress?.(Math.min(1, done / 100));
    });
    child.stderr.setEncoding("utf8").on("data", (text) => {
      errors = (errors + text).slice(-10_000);
    });
    child.on("error", () => {
      stopWatching();
      reject(new PermanentError(NOT_SET_UP));
    });
    child.on("close", async (code) => {
      stopWatching();
      if (signal?.aborted) return reject(signal.reason);
      tooLarge ||= (await largestFile(dir)) > maxBytes;
      resolve({ code, output, errors, tooLarge });
    });
  });
}

async function largestFile(dir: string): Promise<number> {
  const names = await readdir(dir).catch(() => []);
  const sizes = names.map((name) => stat(join(dir, name)).then((s) => s.size));
  return Math.max(0, ...(await Promise.all(sizes.map((size) => size.catch(() => 0)))));
}

const NOT_SET_UP =
  "This server cannot fetch links. Download the video and upload the file instead.";
const lengthOf = (minutes: number) =>
  minutes < 120 ? `${minutes} minutes` : `${minutes / 60} hours`;

/** The first that fits counts: a private video, for one, also asks to sign in. */
const REASONS: [RegExp, (site: string) => string][] = [
  [/No such file|not found: node|env: /i, () => NOT_SET_UP],
  [
    /rate.?limit|HTTP Error 429|too many requests/i,
    (site) =>
      `${site} gets too many requests from our server right now. Try again in an hour, or upload the file instead.`,
  ],
  [
    /private|who follow this account/i,
    () => "This video is private. Ask its owner for the file, and upload that instead.",
  ],
  [
    // Instagram answers the same for a post that is hidden and one that is gone.
    /empty media/i,
    (site) =>
      `${site} does not show this video without an account, or it was removed. Check the link, or upload the file instead.`,
  ],
  [
    /confirm your age|age.restricted|members|log.?in|registered users/i,
    (site) =>
      `${site} shows this video only to people who sign in. Download it yourself and upload the file instead.`,
  ],
  [
    /not a bot|sign in|cookies|not granting|HTTP Error 403|in your country|from your location/i,
    (site) =>
      `${site} does not let our server fetch this video. Download it yourself and upload the file instead.`,
  ],
  [
    /no video in this post|no video formats|only images/i,
    () => "There is no video behind this link. Paste the link of a video.",
  ],
  [
    /live event will|premieres in/i,
    () => "This video has not started yet. Add its link again when it has ended.",
  ],
  [
    // A format that is not available says nothing about the video, which is still there.
    /unavailable|(?<!format is )not available|removed|does not exist|terminated|HTTP Error 404/i,
    () => "This video is no longer there. Check the link, or upload the file instead.",
  ],
];

function explain({ site }: VideoLink, errors: string): string {
  // What follows is advice to whoever runs the program, with words such as "cookies" in it.
  const said = errors.replace(/\.? *Use --cookies[\s\S]*/, "");
  const reason = REASONS.find(([pattern]) => pattern.test(said))?.[1];
  return reason?.(site) ?? `We could not fetch this video from ${site}. Upload the file instead.`;
}

/**
 * The only way out for the download program: a proxy on this machine that connects to the listed
 * sites and nothing else. It also covers redirects, and names that lead to an internal address.
 */
export async function openGate() {
  const server = createServer((_, response) => response.writeHead(403).end());
  server.on("connect", async (request, client, head) => {
    client.on("error", () => client.destroy());
    const [host = "", port] = (request.url ?? "").split(":");
    const address = port === "443" ? await publicAddress(host).catch(() => null) : null;
    if (!address) return client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    const upstream = connect({ host: address, port: 443 }, () => {
      client.write("HTTP/1.1 200 Connection established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client).pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    client.on("close", () => upstream.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

/** An address of a listed host that is on the public internet, or null. */
export async function publicAddress(
  host: string,
  resolve: (host: string) => Promise<Array<{ address: string }>> = (name) =>
    lookup(name, { all: true }),
): Promise<string | null> {
  const name = host.toLowerCase();
  if (!HOSTS.some((allowed) => name === allowed || name.endsWith(`.${allowed}`))) return null;
  const addresses = (await resolve(name)).map((a) => a.address);
  return addresses.length && addresses.every(isPublic) ? addresses[0]! : null;
}

const internal = new BlockList();
for (const [network, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  internal.addSubnet(network, bits, "ipv4");
}
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");

export function isPublic(address: string): boolean {
  if (isIP(address) === 4) return !internal.check(address, "ipv4");
  // Tunnels and translated addresses can carry an internal IPv4 address inside.
  return publicV6.check(address, "ipv6") && !/^(2002|2001:0?:)/i.test(address);
}
