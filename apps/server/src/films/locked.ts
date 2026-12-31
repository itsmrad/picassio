import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { AppError, PlainError } from "../errors.ts";
import type { Services } from "../services.ts";
import { imageName } from "./image-name.ts";
import { containers, MOST_CORES, MOST_GB, type Waiting } from "./line.ts";

/**
 * Pages that a model wrote run only in here: a container without a network, without rights, and with
 * nothing of this computer but the folder of one shot, which it can only read. There is no other way
 * to run them. What comes out is a stream with a largest size, so no file of ours can be reached.
 */
const LOCKED = [
  ...["--network", "none", "--read-only", "--user", "10001:10001", "--cap-drop", "ALL"],
  ...["--security-opt", "no-new-privileges", "--pids-limit", "1024"],
  ...[
    "--memory",
    `${MOST_GB}g`,
    "--memory-swap",
    `${MOST_GB}g`,
    "--shm-size",
    "1g",
    "--oom-score-adj",
    "500",
  ],
  ...["--ulimit", "core=0", "--ulimit", "nofile=8192"],
  ...["--tmpfs", "/tmp:rw,nosuid,nodev,size=3g,mode=1777", "--log-driver", "none"],
];
const LOOK = { seconds: 90, maxBytes: 30_000_000 };
const FILM = { seconds: 15 * 60, maxBytes: 500_000_000 };
const PAGE = { seconds: 30, maxBytes: 200_000 };
const LIBRARY_WAITS_MS = 20_000;
const LIBRARY = { seconds: 30, maxBytes: 20_000_000 };
/** For the container to end by itself, before it is ended from here. */
const GRACE_SECONDS = 10;
const KEPT_LOG = 4000;

/** On every container: which server started it, so that this one can tidy up after a crash. */
export const labelOf = ({ DATA_DIR }: Needs["config"]) =>
  `picassio.films=${createHash("sha256").update(DATA_DIR).digest("hex").slice(0, 16)}`;
/** Begins the names of what this run of the server starts. */
const OURS = `picassio-film-${randomBytes(4).toString("hex")}-`;

type Needs = Pick<Services, "config" | "log">;
const NEVER = new AbortController().signal;

/** Ends with its code, or `undefined` when there is no such program. */
function run(
  program: string,
  args: string[],
  to: Writable,
  { signal = NEVER, heard }: { signal?: AbortSignal; heard?: (text: string) => void } = {},
) {
  const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], signal });
  let log = "";
  child.stderr.on("data", (data) => {
    log = (log + data).slice(-KEPT_LOG);
    heard?.(log);
  });
  const code = new Promise<number | null | undefined>((resolve, reject) => {
    child.on("close", resolve);
    child.on("error", (error: NodeJS.ErrnoException) =>
      error.code === "ENOENT" ? resolve(undefined) : reject(error),
    );
  });
  return Promise.all([code, pipeline(child.stdout, to)]).then(([ended]) => ({ code: ended, log }));
}

async function textOf(program: string, args: string[]) {
  const chunks: Buffer[] = [];
  const { code } = await run(program, args, collect(chunks));
  return { code, text: Buffer.concat(chunks).toString() };
}
const collect = (chunks: Buffer[]) =>
  new Writable({
    write(chunk, _encoding, done) {
      chunks.push(chunk);
      done();
    },
  });

const noFilms = (what: string) => new AppError(503, "no_films", `${what}, then say go on.`);
/** Says in plain words what a person has to do before films can be made here. */
export async function needFilms({ config }: Pick<Services, "config">): Promise<{ cores: number }> {
  const docker = config.FILMS_DOCKER;
  const { code, text } = await textOf(docker, ["info", "--format", "{{.NCPU}}"]);
  const cores = Number(text.trim());
  if (code === undefined) throw noFilms("Films need Docker. Install it, open it");
  if (code || !cores) throw noFilms("Films need Docker, and it is not running. Open it");
  const found = await textOf(docker, ["image", "inspect", "--format", "ok", await imageName()]);
  if (found.code) {
    throw noFilms("Films are not set up yet. Run scripts/install-films in Picassio's folder once");
  }
  return { cores };
}

/** After a crash, containers go on alone for up to 15 minutes, while their shots are filmed again. */
export async function removeLeft({ config, log }: Needs) {
  const docker = config.FILMS_DOCKER;
  const filter = `label=${labelOf(config)}`;
  const { text } = await textOf(docker, [
    "ps",
    "--all",
    "--filter",
    filter,
    "--format",
    "{{.Names}}",
  ]);
  const left = text.split("\n").filter((name) => name && !name.startsWith(OURS));
  if (!left.length) return;
  await textOf(docker, ["rm", "--force", ...left]);
  log.info({ count: left.length }, "removed film containers of an earlier run");
}

interface Work {
  /** The folder of one shot. */
  folder?: string;
  args: string[];
  entrypoint?: string;
  seconds: number;
  maxBytes: number;
  to: Writable;
  signal?: AbortSignal;
  /** Gets the end of the log whenever there is more. */
  heard?: (text: string) => void;
}

const inContainer = (needs: Needs, { patience, waits, ...work }: Work & Waiting) =>
  containers.in(() => alone(needs, work), { signal: work.signal, patience, waits });

async function alone(
  { config, log }: Needs,
  { folder, args, entrypoint, seconds, maxBytes, to, signal = NEVER, heard }: Work,
) {
  const { cores } = await needFilms({ config });
  const name = OURS + randomBytes(8).toString("hex");
  const late = AbortSignal.timeout((seconds + GRACE_SECONDS) * 1000);
  let size = 0;
  const limited = new Transform({
    transform(chunk, _encoding, done) {
      size += chunk.length;
      done(size > maxBytes ? new PlainError("The result is too large.") : null, chunk);
    },
  });
  const written = pipeline(limited, to);
  written.catch(() => {});
  try {
    const { code, log: said } = await run(
      config.FILMS_DOCKER,
      [
        ...[
          "run",
          "--rm",
          "--name",
          name,
          "--label",
          labelOf(config),
          "--pull",
          "never",
          ...LOCKED,
        ],
        ...["--cpus", String(Math.min(MOST_CORES, cores))],
        ...(folder ? ["--mount", `type=bind,src=${folder},dst=/in,readonly`] : []),
        ...(entrypoint ? ["--entrypoint", entrypoint] : []),
        ...[await imageName(), ...args],
      ],
      limited,
      { signal: AbortSignal.any([signal, late]), heard },
    );
    if (code) {
      log.warn({ code }, "a film container failed");
      // Holds words of the page, which are the person's.
      log.debug({ said }, "what a film container said");
      // Docker's own code, before any page was opened.
      if (code === 125)
        throw noFilms("Docker could not start the container for films. Start Docker again");
      const why =
        code === 124
          ? "It took too long. Draw less in each picture"
          : code === 137
            ? "It needed too much memory. Draw less in each picture"
            : "Its page could not be opened";
      throw new PlainError(`${why}.`);
    }
    await written;
  } catch (error) {
    signal.throwIfAborted();
    if (late.aborted) throw new PlainError("It took too long. Draw less in each picture.");
    throw error;
  } finally {
    // Ending the command leaves its container running.
    await textOf(config.FILMS_DOCKER, ["rm", "--force", name]);
  }
}

/** Films one shot, without sound. `progress` hears how many of its pictures are done. */
export const filmShot = (
  needs: Needs,
  folder: string,
  path: string,
  { progress, ...waiting }: Waiting & { progress: (share: number) => void },
) =>
  inContainer(needs, {
    ...{ folder, ...waiting, ...FILM },
    ...{ args: ["film", String(FILM.seconds)], to: createWriteStream(path) },
    heard(log) {
      const last = [
        ...log.matchAll(/"code":"capture","done":(\d{1,6}),"total":([1-9]\d{0,5})/g),
      ].at(-1);
      if (last) progress(Math.min(1, Number(last[1]) / Number(last[2])));
    },
  });

/** What is wrong with a shot, as HyperFrames says it, and its pictures. None of it is to be trusted. */
export async function lookAtShot(
  needs: Needs,
  folder: string,
  moments: number[],
  waiting: Waiting = {},
): Promise<{ checked: string; sheet: Buffer; small: Buffer; share: number }> {
  const chunks: Buffer[] = [];
  const at = moments.map((moment) => moment.toFixed(2));
  const args = ["look", String(LOOK.seconds), ...at];
  await inContainer(needs, { folder, args, ...LOOK, to: collect(chunks), ...waiting });
  const { checked, sheet, small, share } = answerOf(Buffer.concat(chunks).toString());
  return { checked, sheet: jpeg(sheet), small: jpeg(small), share };
}

/** `small` is kept in the database, for each shot. `share` is how much of the processor it got. */
const Looked = z.object({
  checked: z.string().max(5_000_000),
  sheet: z.string(),
  small: z.string().max(280_000),
  share: z.number().min(0).max(1),
});
function answerOf(text: string) {
  try {
    return Looked.parse(JSON.parse(text));
  } catch {
    throw new PlainError("Its page could not be looked at. Make it simpler.");
  }
}

/** The model gets a picture as it is, and nothing here opens it. */
function jpeg(base64: string) {
  const picture = Buffer.from(base64, "base64");
  if (picture[0] !== 0xff || picture[1] !== 0xd8)
    throw new PlainError("Its page showed no picture.");
  return picture;
}

/** Small pictures of one size beside each other. They are 001.jpg, 002.jpg, and so on. */
export async function besideEachOther(
  needs: Needs,
  folder: string,
  { count, columns }: { count: number; columns: number },
  waiting: Waiting = {},
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const tile = `tile=${Math.min(count, columns)}x${Math.ceil(count / columns)}:padding=8`;
  const args = ["-v", "error", "-framerate", "1", "-i", "/in/%03d.jpg", "-vf", tile];
  await inContainer(needs, {
    ...{ folder, ...waiting, ...PAGE, maxBytes: LOOK.maxBytes, entrypoint: "ffmpeg" },
    ...{ args: [...args, "-frames:v", "1", "-f", "mjpeg", "-"], to: collect(chunks) },
  });
  return jpeg(Buffer.concat(chunks).toString("base64"));
}

/** A file of the image, such as a page of the skills that come with HyperFrames. */
export async function imageFile(needs: Needs, name: string, waiting: Waiting = {}) {
  const chunks: Buffer[] = [];
  const args = [`/opt/films/${name}`];
  await inContainer(needs, { entrypoint: "cat", args, ...PAGE, to: collect(chunks), ...waiting });
  return Buffer.concat(chunks).toString();
}

const READ_LIBRARY = `const fs = require("fs"), films = "/opt/films/", hyperframes = films + "node_modules/hyperframes/dist/";
const names = { "film.js": films + "film.js", "world.js": films + "world.js", "runtime.js": hyperframes + "hyperframe.runtime.iife.js",
  "anime.js": films + "node_modules/animejs/dist/bundles/anime.umd.min.js" };
const fonts = hyperframes + fs.readdirSync(hyperframes).find((name) => name.startsWith("fontData.generated"));
import(fonts).then(({ EMBEDDED_FONT_DATA }) => {
  const files = Object.fromEntries(Object.entries(names).map(([name, path]) => [name, fs.readFileSync(path, "utf8")]));
  files["fonts.css"] = [...EMBEDDED_FONT_DATA].map(([name, data]) => {
    const [family, weight, style] = name.split("/")[1].split(":");
    return '@font-face{font-family:"' + family.replaceAll("-", " ") + '";font-weight:' + weight + ";font-style:" + style + ";src:url(" + data + ")}";
  }).join("\\n");
  process.stdout.write(JSON.stringify(files));
});`;

/** What the page of a shot loads when it is filmed: our helpers, anime.js, HyperFrames, and the fonts. */
export async function filmLibrary(needs: Needs): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  const args = ["-e", READ_LIBRARY];
  const patience = AbortSignal.timeout(LIBRARY_WAITS_MS);
  await inContainer(needs, { entrypoint: "node", args, ...LIBRARY, to: collect(chunks), patience });
  return JSON.parse(Buffer.concat(chunks).toString());
}
