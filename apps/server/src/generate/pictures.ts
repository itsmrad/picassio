import { readFile } from "node:fs/promises";
import { callProvider, cutShort, ProviderError } from "../ai/http.ts";
import { IMAGE_SIZES, imageSize, TOKEN_PRICES } from "./catalog.ts";
import type { Maker, Reference } from "./maker.ts";

/** Room for the largest picture, written as text. */
const LONGEST_ANSWER = 100e6;
/** Large pictures can take several minutes. */
const timeoutMs = 600_000;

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
    const { data, usage } = (await cutShort(response, LONGEST_ANSWER).json()) as {
      data?: { b64_json?: string }[];
      usage?: {
        output_tokens: number;
        input_tokens_details: { image_tokens: number; text_tokens: number };
      };
    };
    const picture = data?.[0]?.b64_json;
    if (!picture) throw noPicture("OpenAI");
    const { text, image, made } = TOKEN_PRICES.openai;
    const input = usage?.input_tokens_details;
    return {
      mime: "image/png",
      source: Buffer.from(picture, "base64"),
      ...(input && {
        costUsd: text * input.text_tokens + image * input.image_tokens + made * usage.output_tokens,
      }),
    };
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
          store: false,
        }),
        signal,
        timeoutMs,
      },
    );
    const { steps, usage } = (await cutShort(response, LONGEST_ANSWER).json()) as {
      steps?: { type: string; content?: { type: string; data?: string; mime_type?: string }[] }[];
      usage?: {
        total_input_tokens?: number;
        total_output_tokens?: number;
        total_thought_tokens?: number;
        output_tokens_by_modality?: { modality: string; tokens: number }[];
      };
    };
    const picture = steps
      ?.filter((step) => step.type === "model_output")
      .flatMap((step) => step.content ?? [])
      .findLast((part) => part.type === "image" && part.data);
    if (!picture) throw noPicture("Google Gemini");
    const { input, thought, made } = TOKEN_PRICES.google;
    const drawn = usage?.output_tokens_by_modality?.find((o) => o.modality === "image")?.tokens;
    return {
      mime: picture.mime_type ?? "image/png",
      source: Buffer.from(picture.data!, "base64"),
      ...(usage &&
        drawn && {
          costUsd:
            input * (usage.total_input_tokens ?? 0) +
            thought * (usage.total_thought_tokens ?? 0) +
            thought * Math.max(0, (usage.total_output_tokens ?? drawn) - drawn) +
            made * drawn,
        }),
    };
  },
};

/** It answered, so it is paid for. */
const noPicture = (label: string) =>
  new ProviderError("refused", `${label} made no picture. Change the prompt.`, true);
