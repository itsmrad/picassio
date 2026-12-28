import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { InferenceSession, Tensor } from "onnxruntime-node";
import * as speech from "phonon-tts/raw";

/*
 * Speaks, and listens to what it said, in a process of its own: both block whatever they run in,
 * and keep their memory until that process ends.
 */
const folder = process.argv[2]!;
const read = (file: string) => new Uint8Array(readFileSync(join(folder, file)));

/** How freely it speaks. Lower is flatter, and higher gets more words wrong. */
const TEMPERATURE = 0.7;
const EAR_RATE = 16_000;
const EAR_THREADS = 2;

export interface Wish {
  text: string;
  /** The file of the voice. */
  voice: string;
  /** Another number says the same words in another way. */
  seed: number;
}
export interface Said {
  samples: Float32Array;
  rate: number;
  /** The likeliest letter of each moment, for `wordsFromLetters`. */
  letters: Uint8Array;
}

async function load() {
  const program = createRequire(import.meta.url).resolve("phonon-tts/wasm/phonon_tts_simd_bg.wasm");
  await speech.default({ module_or_path: readFileSync(program) });
  const files = [read("voice.gguf"), read("tokenizer.json"), read("config.json")] as const;
  const [mouth, ear] = await Promise.all([
    speech.Model.load(...files, "q8", "en", null, null, "cpu"),
    InferenceSession.create(join(folder, "ear.onnx"), {
      intraOpNumThreads: EAR_THREADS,
      logSeverityLevel: 3,
    }),
  ]);
  return { mouth, ear };
}
const models = load();
const voices = new Map<string, number>();

async function say({ text, voice, seed }: Wish): Promise<Said> {
  const { mouth, ear } = await models;
  if (!voices.has(voice)) voices.set(voice, mouth.add_voice(read(voice)));
  mouth.start_generation(voices.get(voice)!, text, TEMPERATURE, BigInt(seed));
  const parts: Float32Array[] = [];
  while (mouth.next_chunk() !== undefined) {
    for (;;) {
      const part = await mouth.generation_step();
      if (!part) break;
      parts.push(part.slice());
    }
  }
  const samples = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    samples.set(part, at);
    at += part.length;
  }
  const rate = mouth.sample_rate();
  return { samples, rate, letters: await listen(ear, samples, rate) };
}

async function listen(ear: InferenceSession, samples: Float32Array, rate: number) {
  const heard = forEar(samples, rate);
  const input = new Tensor("float32", heard, [1, heard.length]);
  const output = (await ear.run({ [ear.inputNames[0]!]: input }))[ear.outputNames[0]!]!;
  const [, moments, letters] = output.dims as [number, number, number];
  const scores = output.data as Float32Array;
  return Uint8Array.from({ length: moments }, (_, i) => {
    let best = 0;
    for (let k = 1; k < letters; k++) {
      if (scores[i * letters + k]! > scores[i * letters + best]!) best = k;
    }
    return best;
  });
}

/** At the rate, and with the loudness, that the listening model was made for. */
function forEar(samples: Float32Array, rate: number) {
  const step = rate / EAR_RATE;
  const out = new Float32Array(Math.floor(samples.length / step));
  let sum = 0;
  for (let i = 0; i < out.length; i++) {
    // The mean of what lies around this moment, so that high sounds do not come back as low ones.
    const [from, to] = [Math.floor(i * step), Math.min(samples.length, Math.ceil((i + 1) * step))];
    for (let j = from; j < to; j++) out[i]! += samples[j]! / (to - from);
    sum += out[i]!;
  }
  const mean = sum / out.length;
  const spread = Math.sqrt(out.reduce((all, v) => all + (v - mean) ** 2, 0) / out.length + 1e-7);
  return out.map((v) => (v - mean) / spread);
}

process.on("message", async (wish: Wish) => {
  process.send!(await say(wish));
});
// The server stopped.
process.on("disconnect", () => process.exit());
