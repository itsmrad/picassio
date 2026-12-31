import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { AppError, PlainError } from "../errors.ts";
import type { Services } from "../services.ts";
import { inFolder } from "./index-page.ts";

/**
 * Pages that a model wrote run only in here: a container without a network, without rights, and with
 * nothing of this computer but the folder of one shot, which it can only read. There is no other way
 * to run them. What comes out is a stream with a largest size, so no file of ours can be reached.
 */
const LOCKED = [
  ...["--network", "none", "--read-only", "--user", "10001:10001", "--cap-drop", "ALL"],
  ...["--security-opt", "no-new-privileges", "--pids-limit", "1024"],
  ...["--memory", "6g", "--memory-swap", "6g", "--shm-size", "1g", "--oom-score-adj", "500"],
  ...["--ulimit", "core=0", "--ulimit", "nofile=8192"],
  ...["--tmpfs", "/tmp:rw,nosuid,nodev,size=3g,mode=1777", "--log-driver", "none"],
];
const MOST_CORES = 3;
const LOOK = { seconds: 90, maxBytes: 30_000_000 };
const FILM = { seconds: 15 * 60, maxBytes: 2 * 1024 ** 3 };
const PAGE = { seconds: 30, maxBytes: 200_000 };
const SOUNDS = { seconds: 45, maxBytes: 60_000_000 };
/** For the container to end by itself, before it is ended from here. */
const GRACE_SECONDS = 10;
const KEPT_LOG = 4000;

const PACKAGE = fileURLToPath(new URL("../../films/image/package.json", import.meta.url));
const SOUND_MAKER = new URL("../../films/sound.mjs", import.meta.url);
let image: Promise<string> | undefined;
const imageName = () => {
  image ??= readFile(PACKAGE, "utf8").then((text) => `picassio-films:${JSON.parse(text).version}`);
  return image;
};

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

/** Says in plain words what a person has to do before films can be made here. */
export async function needFilms({ config }: Pick<Services, "config">): Promise<{ cores: number }> {
  const docker = config.FILMS_DOCKER;
  const { code, text } = await textOf(docker, ["info", "--format", "{{.NCPU}}"]);
  const cores = Number(text.trim());
  const refuse = (what: string) => new AppError(503, "no_films", `${what}, then say go on.`);
  if (code === undefined) throw refuse("Films need Docker. Install it, open it");
  if (code || !cores) throw refuse("Films need Docker, and it is not running. Open it");
  const found = await textOf(docker, ["image", "inspect", "--format", "ok", await imageName()]);
  if (found.code) {
    throw refuse("Films are not set up yet. Run scripts/install-films in Picassio's folder once");
  }
  return { cores };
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

async function inContainer(
  { config, log }: Needs,
  { folder, args, entrypoint, seconds, maxBytes, to, signal = NEVER, heard }: Work,
) {
  const { cores } = await needFilms({ config });
  const name = `picassio-film-${randomBytes(8).toString("hex")}`;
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
        ...["run", "--rm", "--name", name, "--pull", "never", ...LOCKED],
        ...["--cpus", String(Math.min(MOST_CORES, cores))],
        ...(folder ? ["--mount", `type=bind,src=${folder},dst=/in,readonly`] : []),
        ...(entrypoint ? ["--entrypoint", entrypoint] : []),
        ...[await imageName(), ...args],
      ],
      limited,
      { signal: AbortSignal.any([signal, late]), heard },
    );
    if (code) {
      log.warn({ code, said }, "a film container failed");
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
  { signal, progress }: { signal: AbortSignal; progress: (share: number) => void },
) =>
  inContainer(needs, {
    ...{ folder, signal, ...FILM },
    ...{ args: ["film", String(FILM.seconds)], to: createWriteStream(path) },
    heard(log) {
      const last = [...log.matchAll(/"code":"capture","done":(\d+),"total":(\d+)/g)].at(-1);
      if (last) progress(Math.min(1, Number(last[1]) / Number(last[2])));
    },
  });

/** What is wrong with a shot, as HyperFrames says it, and its pictures. None of it is to be trusted. */
export async function lookAtShot(
  needs: Needs,
  folder: string,
  moments: number[],
  signal?: AbortSignal,
): Promise<{ checked: string; sheet: Buffer; small: Buffer }> {
  const chunks: Buffer[] = [];
  const at = moments.map((moment) => moment.toFixed(2));
  const args = ["look", String(LOOK.seconds), ...at];
  await inContainer(needs, { folder, args, ...LOOK, to: collect(chunks), signal });
  const { checked, sheet, small } = JSON.parse(Buffer.concat(chunks).toString());
  return { checked: String(checked), sheet: jpeg(String(sheet)), small: jpeg(String(small)) };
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
  signal?: AbortSignal,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const tile = `tile=${Math.min(count, columns)}x${Math.ceil(count / columns)}:padding=8`;
  const args = ["-v", "error", "-framerate", "1", "-i", "/in/%03d.jpg", "-vf", tile];
  await inContainer(needs, {
    ...{ folder, signal, ...PAGE, maxBytes: LOOK.maxBytes, entrypoint: "ffmpeg" },
    ...{ args: [...args, "-frames:v", "1", "-f", "mjpeg", "-"], to: collect(chunks) },
  });
  return jpeg(Buffer.concat(chunks).toString("base64"));
}

export interface WrittenSound {
  /** What a function does with an `OfflineAudioContext`. */
  code: string;
  seconds: number;
}

/** Makes sounds that a model wrote as code, each a WAV file or what is wrong with it. */
export async function makeSounds(
  services: Pick<Services, "config" | "database" | "log">,
  place: { ownerId: string; projectId: string },
  sounds: WrittenSound[],
  signal: AbortSignal,
): Promise<(Buffer | string)[]> {
  const chunks: Buffer[] = [];
  const script = await readFile(SOUND_MAKER, "utf8");
  const args = ["--input-type=module", "-e", script, String(SOUNDS.seconds)];
  const files = { "sounds.json": JSON.stringify(sounds) };
  await inFolder(services, place, files, (folder) =>
    inContainer(services, {
      ...{ folder, args, entrypoint: "node", ...SOUNDS, to: collect(chunks), signal },
    }),
  ).catch((error) => {
    if (!(error instanceof PlainError)) throw error;
    throw new PlainError("These sounds could not be made. Write them shorter and simpler.");
  });
  const made: { wav?: string; error?: string }[] = JSON.parse(Buffer.concat(chunks).toString());
  return sounds.map((_, i) => {
    const { wav, error } = made[i] ?? {};
    return wav ? Buffer.from(wav, "base64") : String(error ?? "It could not be made.");
  });
}

/** A file of the image, such as a page of the skills that come with HyperFrames. */
export async function imageFile(needs: Needs, name: string): Promise<string> {
  const chunks: Buffer[] = [];
  const args = [`/opt/films/${name}`];
  await inContainer(needs, { entrypoint: "cat", args, ...PAGE, to: collect(chunks) });
  return Buffer.concat(chunks).toString();
}
