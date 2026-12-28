import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir, open, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
// First, because it turns off what the runtime below would send to its maker.
import "../env.ts";
import { InferenceSession } from "onnxruntime-node";
import { PlainError } from "../errors.ts";

/** Models and programs that run on this machine. All may be used commercially. */
const FILES = {
  /** Finds faces, eyes, and mouth corners. MIT. */
  faces: {
    file: "yunet.onnx",
    url: "https://github.com/opencv/opencv_zoo/raw/f12e12798e8314f7c074a6656816c048dcc95b7a/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    sha256: "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
  },
  /** Finds people, animals, and everyday things. Apache-2.0. */
  things: {
    file: "yolox-tiny.onnx",
    url: "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx",
    sha256: "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7",
  },
  /**
   * Finds which pixels belong to people. Apache-2.0, weights included. By the authors of MODNet, who
   * publish no file in this format, so this is a conversion of theirs by someone else.
   */
  people: {
    file: "modnet.onnx",
    url: "https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model.onnx",
    sha256: "07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9",
  },
  /** Program that takes noise out of speech, with its model inside. MIT or Apache-2.0. */
  denoiser: denoiser(),
};
export type ModelName = keyof typeof FILES;
export const MODEL_NAMES = Object.keys(FILES) as ModelName[];

function denoiser() {
  const builds: Record<string, [string, string]> = {
    "linux-x64": [
      "x86_64-unknown-linux-musl",
      "70775e251eee44c0f2451a1e833326cf8bcbbe304d3e7cd12851e6fce72ef7da",
    ],
    "linux-arm64": [
      "aarch64-unknown-linux-gnu",
      "14e02a1c0028f3ca0bdf83b62b3336e56ba0556894ef295a95e8573f06557166",
    ],
    "darwin-arm64": [
      "aarch64-apple-darwin",
      "4601e7f4e4c03e59a4c5b5000216ef3add3e808799cfccd95e14e83ea4611081",
    ],
    "darwin-x64": [
      "x86_64-apple-darwin",
      "d3be84003acb7c23e738ad7f70a158ec779a8d233a82e7fa3e717d112eb5b50f",
    ],
  };
  const [build, sha256] = builds[`${process.platform}-${process.arch}`] ?? ["unsupported", ""];
  const release = "https://github.com/Rikorose/DeepFilterNet/releases/download/v0.5.6";
  return { file: "deep-filter", url: `${release}/deep-filter-0.5.6-${build}`, sha256 };
}

const THREADS = 4;
/** A download that receives nothing for this long is given up. */
const STALLED_MS = 30_000;

export class Models {
  private readonly dir: string;
  private readonly files = new Map<ModelName, Promise<string>>();
  private readonly sessions = new Map<ModelName, Promise<InferenceSession>>();

  constructor(config: { MODELS_DIR: string }) {
    this.dir = config.MODELS_DIR;
  }

  /** The model, ready to run. Loaded once per process. */
  session(name: ModelName, signal?: AbortSignal): Promise<InferenceSession> {
    const load = async () =>
      InferenceSession.create(await this.path(name), {
        intraOpNumThreads: THREADS,
        logSeverityLevel: 3,
      });
    return unless(signal, once(this.sessions, name, load));
  }

  /** The file on this machine. Downloaded and checked the first time. */
  path(name: ModelName, signal?: AbortSignal): Promise<string> {
    return unless(
      signal,
      once(this.files, name, () => this.fetch(name)),
    );
  }

  private async fetch(name: ModelName): Promise<string> {
    const { file, url, sha256 } = FILES[name];
    if (!sha256) throw new PlainError("Clean voice does not work on this kind of computer.");
    const path = join(this.dir, file);
    if ((await stat(path).catch(() => null)) && (await hash(path)) === sha256) return path;
    const partial = `${path}.${randomUUID()}.partial`;
    const stalled = new AbortController();
    const timer = setTimeout(() => stalled.abort(), STALLED_MS);
    try {
      await mkdir(this.dir, { recursive: true });
      const response = await fetch(url, { signal: stalled.signal });
      if (!response.ok || !response.body) throw new Error(`${url} answered ${response.status}`);
      const out = await open(partial, "w");
      try {
        for await (const chunk of response.body) {
          timer.refresh();
          await out.write(chunk);
        }
      } finally {
        await out.close();
      }
      if ((await hash(partial)) !== sha256) throw new Error(`${file} is not the expected file`);
      await chmod(partial, 0o755);
      await rename(partial, path);
      return path;
    } catch (cause) {
      await rm(partial, { force: true });
      throw new PlainError(
        "A model this needs could not be downloaded. Check the connection and try again.",
        { cause },
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Stops waiting when `signal` does. The work itself goes on, because others may be waiting for it
 * too, and the next edit needs it anyway.
 */
function unless<T>(signal: AbortSignal | undefined, work: Promise<T>): Promise<T> {
  if (!signal) return work;
  const stopped = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  return Promise.race([work, stopped]);
}

/** Runs `make` once per key, and again only if it failed. */
function once<K, V>(cache: Map<K, Promise<V>>, key: K, make: () => Promise<V>): Promise<V> {
  let value = cache.get(key);
  if (!value) {
    value = make();
    cache.set(key, value);
    value.catch(() => cache.delete(key));
  }
  return value;
}

async function hash(path: string): Promise<string> {
  const sum = createHash("sha256");
  for await (const chunk of createReadStream(path)) sum.update(chunk);
  return sum.digest("hex");
}
