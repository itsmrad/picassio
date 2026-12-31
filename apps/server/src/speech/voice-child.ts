import { join } from "node:path";
import { InferenceSession, Tensor } from "onnxruntime-node";
import { ENGINES } from "./engines.ts";

/*
 * Speaks, and listens to what it said, in a process of its own: both block whatever they run in,
 * and keep their memory until that process ends.
 */
const [folder, engine] = process.argv.slice(2) as [string, string];

const EAR_RATE = 16_000;
const EAR_THREADS = 2;

export interface Wish {
  /** Its name in `ENGINES`. */
  engine: string;
  text: string;
  /** The id of the voice. */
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

const models = Promise.all([
  ENGINES[engine]!.load(join(folder, engine)),
  InferenceSession.create(join(folder, "ear.onnx"), {
    intraOpNumThreads: EAR_THREADS,
    logSeverityLevel: 3,
  }),
]);

async function say({ text, voice, seed }: Wish): Promise<Said> {
  const [speak, ear] = await models;
  const { samples, rate } = await speak(text, voice, seed);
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
