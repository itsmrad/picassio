import { env, pipeline } from "@huggingface/transformers";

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

process.on("message", async (samples: Float32Array) => {
  const hear = await model;
  const { chunks } = await hear(samples, {
    return_timestamps: "word",
    language: "en",
    task: "transcribe",
  });
  process.send!(chunks ?? []);
});
// The server stopped.
process.on("disconnect", () => process.exit());
