import { env, pipeline, Tensor } from "@huggingface/transformers";

/*
 * Runs the speech model in a process of its own. It blocks whatever it runs in for seconds, and
 * keeps over a gigabyte of memory until that process ends.
 */
const [folder, name] = process.argv.slice(2);
env.localModelPath = folder!;
// Otherwise it asks the internet for the newest settings on every start.
env.allowRemoteModels = false;
const model = pipeline("automatic-speech-recognition", name!, {
  device: "cpu",
  dtype: { encoder_model: "fp32", decoder_model_merged: "q4" },
  session_options: { intraOpNumThreads: 4 },
});

/** Everything the model may be asked about a piece of sound. */
export interface Question {
  samples: Float32Array;
  /** How likely each language is, instead of the words. */
  languages?: boolean;
}

process.on("message", async ({ samples, languages }: Question) => {
  const hear = await model;
  if (languages) return process.send!(await languagesOf(hear, samples));
  const { chunks } = await hear(samples, {
    return_timestamps: "word",
    language: "en",
    task: "transcribe",
  });
  process.send!(chunks ?? []);
});
/** The first thing the model writes about any sound is its language. */
async function languagesOf(
  { processor, model: whisper }: Awaited<typeof model>,
  samples: Float32Array,
): Promise<Record<string, number>> {
  const { input_features } = await processor(samples);
  const { decoder_start_token_id, lang_to_id } = whisper.generation_config as unknown as {
    decoder_start_token_id: number;
    lang_to_id: Record<string, number>;
  };
  const start = new Tensor("int64", [BigInt(decoder_start_token_id)], [1, 1]);
  const { logits } = await whisper({ input_features, decoder_input_ids: start });
  const marks = Object.entries(lang_to_id).map(([name, id]) => [name, logits.data[id]] as const);
  const highest = Math.max(...marks.map(([, value]) => value));
  const sum = marks.reduce((total, [, value]) => total + Math.exp(value - highest), 0);
  // "<|en|>" is "en".
  return Object.fromEntries(
    marks.map(([name, value]) => [name.slice(2, -2), Math.exp(value - highest) / sum]),
  );
}
// The server stopped.
process.on("disconnect", () => process.exit());
