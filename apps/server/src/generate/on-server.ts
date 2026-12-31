import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "../env.ts";
import { AppError, PlainError } from "../errors.ts";
import { imageSize } from "./catalog.ts";
import type { Maker, Making, Reference } from "./maker.ts";

/** What `scripts/install-pictures` puts in its folder. */
const FILES = {
  program: "bin/sd-cli",
  pictures: "models/flux-2-klein-4b-Q4_K_M.gguf",
  words: "models/Qwen3-4B-Q4_K_M.gguf",
  decoder: "models/flux2-vae.safetensors",
};
export const missingFiles = (folder: string) =>
  Object.values(FILES).filter((file) => !existsSync(join(folder, file)));

/** This model was made for exactly so many. */
const STEPS = 4;
/** 512 by 896 pixels, and as many in other shapes. */
const MEGAPIXELS = 0.4375;
const LIMIT_MS = 30 * 60_000;
/** How much of the time has passed when the steps begin, and when they end. */
const STEPS_FROM = 0.05;
const STEPS_TO = 0.78;

type Limits = Pick<Config, "LOCAL_PICTURES_THREADS" | "LOCAL_PICTURES_MEMORY_GB">;

/** Pictures made by FLUX.2 klein (Apache 2.0) on this machine: free, slow, and one at a time. */
export function serverMaker(limits: Limits, limitMs = LIMIT_MS): Maker {
  const inTurn = line();
  return {
    async make(making) {
      const { ownerId, key, references, request, signal, progress } = making;
      const given = await references();
      const say = (before: number) =>
        progress(
          0,
          before === 1 ? "1 picture is before yours" : `${before} pictures are before yours`,
        );
      return inTurn(ownerId, signal, say, async () => {
        const work = await mkdtemp(join(tmpdir(), "picassio-picture-"));
        try {
          const words = join(work, "prompt.txt");
          // In "<lora:...>" the program would look for a file.
          await writeFile(words, request.prompt.replaceAll("<", " "));
          const picture = join(work, "picture.png");
          progress(0, "Reading your words");
          await draw(argumentsFor(key, making, given, words, picture, limits), {
            ...{ signal, limitMs, memoryGb: limits.LOCAL_PICTURES_MEMORY_GB },
            onStep: (done) =>
              progress(
                STEPS_FROM + ((STEPS_TO - STEPS_FROM) * done) / STEPS,
                done < STEPS ? `Drawing, step ${done + 1} of ${STEPS}` : "Finishing the picture",
              ),
          });
          return { mime: "image/png", source: await readFile(picture), costUsd: 0 };
        } finally {
          await rm(work, { recursive: true, force: true });
        }
      });
    },
  };
}

function argumentsFor(
  folder: string,
  { request }: Making,
  given: Reference[],
  words: string,
  picture: string,
  { LOCAL_PICTURES_THREADS }: Limits,
) {
  const { width, height } = imageSize(request.aspect ?? "16:9", MEGAPIXELS);
  const { program, pictures, words: reader, decoder } = FILES;
  return [
    join(folder, program),
    ...["--diffusion-model", join(folder, pictures), "--llm", join(folder, reader)],
    ...["--vae", join(folder, decoder), "--mmap", "--threads", String(LOCAL_PICTURES_THREADS)],
    ...["--prompt-file", words, ...given.flatMap(({ path }) => ["--ref-image", path])],
    ...["--width", String(width), "--height", String(height)],
    ...["--steps", String(STEPS), "--cfg-scale", "1"],
    ...["--seed", String(request.params.seed ?? randomInt(2 ** 31 - 1))],
    // They would tell everybody where our files are.
    ...["--disable-image-metadata", "--output", picture],
  ];
}

interface Drawing {
  signal: AbortSignal;
  limitMs: number;
  memoryGb: number;
  /** After each step. */
  onStep(done: number): void;
}

const PRLIMIT = "/usr/bin/prlimit";
/** What to put before a command so that it gets no more memory than this, where the system can do that. */
export const withMemory = (gigabytes: number) =>
  existsSync(PRLIMIT) ? [PRLIMIT, `--data=${Math.floor(gigabytes * 1024 ** 3)}`] : [];

/** Runs the program with the lowest priority, no shell, and none of our settings, which hold keys. */
async function draw(command: string[], { signal, limitMs, memoryGb, onStep }: Drawing) {
  signal.throwIfAborted();
  // The model itself is read from the disk as needed, and does not count.
  const [program, ...args] = [...withMemory(memoryGb), "nice", "-n", "19", ...command];
  const child = spawn(program!, args, {
    env: { PATH: process.env.PATH },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let late = false;
  const kill = () => void child.kill("SIGKILL");
  const timer = setTimeout(() => {
    late = true;
    kill();
  }, limitMs);
  signal.addEventListener("abort", kill, { once: true });
  let log = "";
  let done = 0;
  const read = (text: string) => {
    log = (log + text).slice(-20_000);
    // "| 2/4 - 34.16s/it". Its other bars count megabytes.
    const last = [...log.matchAll(/\| (\d+)\/\d+ - +[\d.]+(?:s\/it|it\/s)/g)].at(-1);
    if (last && Number(last[1]) > done) {
      done = Number(last[1]);
      onStep(done);
    }
  };
  child.stdout.setEncoding("utf8").on("data", read);
  child.stderr.setEncoding("utf8").on("data", read);
  try {
    // Until it is gone, its memory is not free for the next picture.
    const code = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject).on("close", resolve);
    }).catch((cause) => {
      throw new AppError(503, "unavailable", FAILED, { cause });
    });
    signal.throwIfAborted();
    if (late) {
      const message = "This picture took too long, so it was stopped. Try again later.";
      throw new AppError(503, "unavailable", message);
    }
    if (code !== 0) {
      const cause = new PlainError(`The program ended with ${code}: ${log.slice(-2000)}`);
      throw new AppError(503, "unavailable", FAILED, { cause });
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", kill);
  }
}
const FAILED = "This server could not make the picture. Try again, or choose another model.";

/**
 * One at a time. People take turns, and the work of one person goes first come, first served. Each one
 * that waits hears how many are before it.
 * shortcut: one line for each process, so several workers on one machine make several pictures at
 * once. Lock a row in the database if anyone runs them so.
 */
export function line() {
  interface Place {
    who: string;
    say(before: number): void;
    start(): void;
    told?: number;
  }
  let waiting: Place[] = [];
  let isWorking = false;
  /** Whose work was begun, the latest last. */
  let served: string[] = [];
  const nextOf = (places: Place[], before: string[]) =>
    places.reduce((a, b) => (before.indexOf(b.who) < before.indexOf(a.who) ? b : a));
  const after = (who: string, before: string[]) => [...before.filter((w) => w !== who), who];
  const move = () => {
    if (!isWorking && waiting.length) {
      const next = nextOf(waiting, served);
      waiting = waiting.filter((place) => place !== next);
      served = after(next.who, served).slice(-MOST_REMEMBERED);
      isWorking = true;
      next.start();
    }
    let [left, before] = [waiting, served];
    for (let count = 1; left.length; count++) {
      const next = nextOf(left, before);
      left = left.filter((place) => place !== next);
      before = after(next.who, before);
      if (next.told !== count) next.say(count);
      next.told = count;
    }
  };
  return async <T>(
    who: string,
    signal: AbortSignal,
    say: (before: number) => void,
    work: () => Promise<T>,
  ) => {
    signal.throwIfAborted();
    const turn = Promise.withResolvers<void>();
    const place: Place = { who, say, start: turn.resolve };
    const leave = () => {
      waiting = waiting.filter((other) => other !== place);
      turn.reject(signal.reason);
      move();
    };
    signal.addEventListener("abort", leave, { once: true });
    waiting.push(place);
    move();
    try {
      await turn.promise;
    } finally {
      signal.removeEventListener("abort", leave);
    }
    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      isWorking = false;
      move();
    }
  };
}
/** How many people a line knows the last turn of. */
const MOST_REMEMBERED = 1000;
