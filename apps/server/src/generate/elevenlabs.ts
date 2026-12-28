import { callProvider, ProviderError } from "../ai/http.ts";
import type { Maker } from "./maker.ts";

export const elevenlabsMaker: Maker = {
  async make({ key, request }) {
    const { kind, prompt, durationMs, params, model } = request;
    const model_id = model.split("/")[1];
    const [path, body] =
      kind === "music"
        ? [
            "music",
            { prompt, model_id, music_length_ms: durationMs, force_instrumental: !params.lyrics },
          ]
        : [
            "sound-generation",
            { text: prompt, model_id, duration_seconds: durationMs! / 1000, loop: params.loop },
          ];
    const response = await callProvider(
      "elevenlabs",
      `https://api.elevenlabs.io/v1/${path}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: { "xi-api-key": key, "content-type": "application/json" },
        body: JSON.stringify(body),
        timeoutMs: 600_000,
      },
    ).catch((error) => {
      if (kind !== "music" || error.reason !== "plan") throw error;
      throw new ProviderError("plan", "ElevenLabs music needs a paid plan.");
    });
    return {
      mime: "audio/mpeg",
      source: new Uint8Array(await response.arrayBuffer()),
      requestId: response.headers.get("request-id") ?? undefined,
    };
  },
};
