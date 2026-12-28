import { readFile } from "node:fs/promises";
import { callProvider, cutShort, ProviderError, providerError } from "../ai/http.ts";
import type { ProviderId } from "../ai/providers.ts";
import { AppError } from "../errors.ts";
import { IMAGE_SIZES, imageSize, TOKEN_PRICES } from "./catalog.ts";
import type { Made, Maker, Making, Reference } from "./maker.ts";

/** Room for the largest picture, written as text. */
const LONGEST_ANSWER = 100e6;
/** Large pictures can take minutes. Node itself stops waiting for an answer after five. */
const timeoutMs = 290_000;

const asText = async ({ path }: Reference) => (await readFile(path)).toString("base64");

export const openaiMaker: Maker = {
  async make({ key, request, references, signal }) {
    const { aspect, model, prompt, resolution } = request;
    const given = await references();
    const { width, height } = imageSize(aspect ?? "16:9", IMAGE_SIZES[resolution!]!);
    const images = given.map(async (r) => ({
      image_url: `data:${r.mime};base64,${await asText(r)}`,
    }));
    const response = await callProvider(
      "openai",
      `https://api.openai.com/v1/images/${given.length ? "edits" : "generations"}`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: model.split("/")[1],
          prompt,
          quality: "medium",
          // Without a shape, an edit chooses it from the pictures.
          size: aspect || !given.length ? `${width}x${height}` : "auto",
          ...(given.length && { images: await Promise.all(images) }),
        }),
        signal,
        timeoutMs,
      },
    );
    return readAnswer("openai", response, signal, ({ data, usage }: OpenaiAnswer) => {
      const { text, image, made } = TOKEN_PRICES.openai;
      const input = usage?.input_tokens_details;
      const costUsd =
        input && text * input.text_tokens + image * input.image_tokens + made * usage.output_tokens;
      const picture = data?.[0]?.b64_json;
      if (!picture) throw noPicture("OpenAI", costUsd);
      const requestId = response.headers.get("x-request-id") ?? undefined;
      return { mime: "image/png", source: Buffer.from(picture, "base64"), costUsd, requestId };
    });
  },
};

export const googleMaker: Maker = {
  async make({ key, request, references, signal }) {
    const { aspect, model, prompt, resolution } = request;
    const images = (await references()).map(async (r) => ({
      type: "image",
      mime_type: r.mime,
      data: await asText(r),
    }));
    const response = await callProvider(
      "google",
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        headers: {
          "x-goog-api-key": key,
          "content-type": "application/json",
          "api-revision": "2026-05-20",
        },
        body: JSON.stringify({
          model: model.split("/")[1],
          input: [{ type: "text", text: prompt }, ...(await Promise.all(images))],
          response_format: { type: "image", aspect_ratio: aspect, image_size: resolution },
          // Thinking costs money, and there is no way to limit it further.
          generation_config: { thinking_level: "minimal" },
          store: false,
        }),
        signal,
        timeoutMs,
      },
    );
    return readAnswer("google", response, signal, (answer: GoogleAnswer) => {
      const { status, errors, steps } = answer;
      const picture = steps
        ?.filter((step) => step.type === "model_output")
        .flatMap((step) => step.content ?? [])
        .findLast((part) => part.type === "image" && part.data);
      const costUsd = googleCost(answer, !!picture);
      if (picture) {
        const source = Buffer.from(picture.data!, "base64");
        return { mime: picture.mime_type ?? "image/png", source, costUsd, requestId: answer.id };
      }
      if (!status || status === "completed") throw noPicture("Google Gemini", costUsd);
      // It says that it failed, and why, in an answer that looks like any other.
      const { reason, message } = providerError("google", 500, JSON.stringify({ errors }), key);
      throw new ProviderError(reason, message, true, response.status, costUsd);
    });
  },
};

interface OpenaiAnswer {
  data?: { b64_json?: string }[];
  usage?: {
    output_tokens: number;
    input_tokens_details?: { image_tokens: number; text_tokens: number };
  };
}
interface GoogleAnswer {
  id?: string;
  status?: string;
  errors?: { code?: string; message?: string }[];
  steps?: { type: string; content?: { type: string; data?: string; mime_type?: string }[] }[];
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    total_thought_tokens?: number;
    output_tokens_by_modality?: { modality: string; tokens: number }[];
  };
}

/** Undefined when the answer does not say enough. */
function googleCost({ usage }: GoogleAnswer, hasPicture: boolean): number | undefined {
  const { total_input_tokens: given, total_output_tokens: answered } = usage ?? {};
  if (given === undefined || answered === undefined) return undefined;
  const drawn = usage!.output_tokens_by_modality?.find((o) => o.modality === "image")?.tokens;
  // Pictures cost more than words, so it must say how much of it was the picture.
  if (drawn === undefined && hasPicture) return undefined;
  const { input, thought, made } = TOKEN_PRICES.google;
  const words = (usage!.total_thought_tokens ?? 0) + Math.max(0, answered - (drawn ?? 0));
  return input * given + thought * words + made * (drawn ?? 0);
}

/** What `read` finds in the answer. It may be paid for, even when it makes no sense. */
async function readAnswer<T extends object>(
  provider: ProviderId,
  response: Response,
  signal: Making["signal"],
  read: (answer: T) => Made,
): Promise<Made> {
  try {
    return read((await cutShort(response, LONGEST_ANSWER).json()) as T);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof AppError) throw error;
    throw providerError(provider, response.status, "", "");
  }
}

/** It answered, so it is paid for. */
const noPicture = (label: string, costUsd?: number) =>
  new ProviderError("refused", `${label} made no picture. Change the prompt.`, true, 200, costUsd);
