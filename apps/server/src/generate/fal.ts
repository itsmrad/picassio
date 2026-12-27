import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createFalClient } from "@fal-ai/client";
import { callProvider, ProviderError, providerError } from "../ai/http.ts";
import { IMAGE_SIZES } from "./catalog.ts";
import type { Maker, Reference } from "./maker.ts";
import type { FinalRequest } from "./request.ts";

/** Where fal keeps a request. Its addresses are not predictable, so they are stored as given. */
interface Ticket {
  status: string;
  response: string;
  cancel: string;
}
interface Links {
  images: string[];
  video?: string;
  endFrame?: string;
}
type Input = Record<string, unknown>;

/** Sizes in steps of 16 pixels that stay within the megapixels fal charges for. */
export function imageSize(aspect: string, megapixels: number) {
  const [w, h] = aspect.split(":").map(Number) as [number, number];
  const scale = Math.sqrt((megapixels * 1024 * 1024) / (w * h));
  const step = (side: number) => Math.floor((side * scale) / 16) * 16;
  return { width: step(w), height: step(h) };
}

const wholeSeconds = (r: FinalRequest) => Math.round(r.durationMs! / 1000);
const fluxSize = (r: FinalRequest) => imageSize(r.aspect ?? "16:9", IMAGE_SIZES[r.resolution!]!);

const ENDPOINTS: Record<string, (r: FinalRequest, links: Links) => [endpoint: string, Input]> = {
  "fal/flux-schnell": (r) => ["fal-ai/flux/schnell", { image_size: fluxSize(r) }],
  "fal/flux-2-pro": (r, { images }) => [
    images.length ? "fal-ai/flux-2-pro/edit" : "fal-ai/flux-2-pro",
    {
      // Without a shape, an edit keeps the shape of the first picture.
      ...((r.aspect || !images.length) && { image_size: fluxSize(r) }),
      ...(images.length && { image_urls: images }),
      output_format: "png",
    },
  ],
  "fal/nano-banana-2": (r, { images }) => [
    images.length ? "fal-ai/nano-banana-2/edit" : "fal-ai/nano-banana-2",
    {
      aspect_ratio: r.aspect ?? "auto",
      resolution: r.resolution,
      num_images: 1,
      limit_generations: true,
      ...(images.length && { image_urls: images }),
    },
  ],
  "fal/h3-max": (r, { images, endFrame }) => [
    images.length || endFrame ? "minimax/h3-max/image-to-video" : "minimax/h3-max/text-to-video",
    {
      duration: r.durationMs! / 1000,
      resolution: r.resolution!.toUpperCase(),
      generate_audio: r.params.sound ?? true,
      ...(images[0] && { image_url: images[0] }),
      ...(endFrame && { end_image_url: endFrame }),
      ...(!images.length && !endFrame && { aspect_ratio: r.aspect }),
    },
  ],
  "fal/kling-v3-pro": (r, { images, endFrame }) => [
    `fal-ai/kling-video/v3/pro/${images.length ? "image" : "text"}-to-video`,
    {
      duration: String(wholeSeconds(r)),
      generate_audio: r.params.sound ?? true,
      ...(images[0]
        ? { start_image_url: images[0], ...(endFrame && { end_image_url: endFrame }) }
        : { aspect_ratio: r.aspect }),
    },
  ],
  "fal/seedance-2.5": (r, { images, endFrame }) => [
    `bytedance/seedance-2.5/us/${images.length ? "image" : "text"}-to-video`,
    {
      duration: String(wholeSeconds(r)),
      resolution: r.resolution,
      generate_audio: r.params.sound ?? true,
      ...(images[0]
        ? { image_url: images[0], ...(endFrame && { end_image_url: endFrame }) }
        : { aspect_ratio: r.aspect }),
    },
  ],
  "fal/wan-2.7-edit": (r, { images, video }) => [
    "fal-ai/wan/v2.7/edit-video",
    {
      video_url: video,
      resolution: r.resolution,
      duration: wholeSeconds(r),
      audio_setting: r.params.sound === false ? "auto" : "origin",
      ...(images[0] && { reference_image_url: images[0] }),
    },
  ],
  "fal/kling-o3-edit": (r, { images, video }) => [
    "fal-ai/kling-video/o3/pro/video-to-video/edit",
    {
      video_url: video,
      keep_audio: r.params.sound ?? true,
      ...(images.length && { image_urls: images }),
    },
  ],
  "fal/minimax-music-2.6": (r) => [
    "fal-ai/minimax-music/v2.6",
    r.params.lyrics ? { lyrics: r.params.lyrics } : { is_instrumental: true },
  ],
  "fal/cassette-sfx": (r) => ["cassetteai/sound-effects-generator", { duration: wholeSeconds(r) }],
};

const SEEDLESS = /kling|seedance|music|sfx/;

/** What fal is asked for: which of its models, and with what. */
export function falRequest(request: FinalRequest, links: Links): [endpoint: string, Input] {
  const [endpoint, input] = ENDPOINTS[request.model]!(request, links);
  const seed = SEEDLESS.test(request.model) ? undefined : request.params.seed;
  return [endpoint, { prompt: request.prompt, ...(seed !== undefined && { seed }), ...input }];
}

export const falMaker: Maker = {
  async make({ key, request, seconds, references, sent, save, signal, progress }) {
    const headers = { authorization: `Key ${key}`, "content-type": "application/json" };
    const get = async <T>(url: string): Promise<T> => {
      try {
        return (await (await callProvider("fal", url, { headers, signal })).json()) as T;
      } catch (error) {
        throw afterSending(error);
      }
    };

    let ticket = sent as Ticket | null;
    if (!ticket) {
      progress(0.02, "Sending");
      const links = await upload(key, await references());
      const [endpoint, input] = falRequest(request, links);
      signal.throwIfAborted();
      // If the server stops before the answer is saved, fal may still have the request.
      await save({ at: new Date().toISOString() });
      const response = await callProvider("fal", `https://queue.fal.run/${endpoint}`, {
        method: "POST",
        headers: {
          ...headers,
          "x-fal-object-lifecycle-preference": '{"expiration_duration_seconds":86400}',
        },
        body: JSON.stringify(input),
      });
      const made = (await response.json()) as Record<string, string>;
      ticket = {
        status: made.status_url!,
        response: made.response_url!,
        cancel: made.cancel_url!,
      };
      await save({ ...ticket });
    }

    const started = Date.now();
    let working = false;
    try {
      for (let wait = 1000; ; wait = Math.min(wait * 1.3, 5000)) {
        const state = await get<{
          status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";
          queue_position?: number;
          error?: string;
          error_type?: string;
        }>(ticket.status);
        if (state.status === "COMPLETED") {
          if (state.error) throw providerError("fal", 422, JSON.stringify(state), key);
          break;
        }
        working = state.status === "IN_PROGRESS";
        // It reports no progress, so show the time that has passed against the usual time.
        const share = (Date.now() - started) / (seconds * 1000);
        progress(
          0.05 + 0.85 * (1 - Math.exp(-1.5 * share)),
          working ? "Making it" : waitingIn(state.queue_position),
        );
        await sleep(wait, undefined, { signal });
      }
    } catch (error) {
      if (signal.reason === "cancelled") {
        const stopped = await fetch(ticket.cancel, { method: "PUT", headers }).catch(() => null);
        // Stopped while still in line: nothing was made, so nothing is charged.
        if (stopped?.ok && !working) await save(null);
      }
      throw error;
    }
    return { mime: MIMES[request.kind]!, source: findFile(await get<Input>(ticket.response)) };
  },
};

/**
 * fal has the request, and charges for it unless fal itself turned it down. When fal cannot be
 * reached, a plain error makes the queue come back later for the same request.
 */
export function afterSending(error: unknown): unknown {
  if (!(error instanceof ProviderError)) return error;
  const { reason, message } = error;
  if (reason === "invalid" || reason === "refused") return error;
  if (reason === "unavailable" || reason === "rate_limit")
    return new Error(message, { cause: error });
  return new ProviderError(reason, message, true);
}

const waitingIn = (ahead?: number) => (ahead ? `Waiting, ${ahead} ahead` : "Waiting to start");

/** Only a first guess: the media worker looks at the file itself. */
const MIMES: Partial<Record<FinalRequest["kind"], string>> = {
  image: "image/png",
  video: "video/mp4",
  music: "audio/mpeg",
  sfx: "audio/wav",
};

type File = { url: string; content_type?: string };
export function findFile(result: Input): { url: string; mime?: string } {
  const file = (result.video ??
    result.audio ??
    result.audio_file ??
    (result.images as File[] | undefined)?.[0]) as File | undefined;
  if (!file?.url) throw new ProviderError("unavailable", "fal finished without a file.", true);
  // Pictures that break the rules come back black instead of as an error.
  if ((result.has_nsfw_concepts as boolean[] | undefined)?.[0]) {
    throw new ProviderError("refused", "fal refused this content. Change the prompt.", true);
  }
  return { url: file.url, mime: file.content_type };
}

async function upload(key: string, references: Reference[]): Promise<Links> {
  const { storage } = createFalClient({ credentials: key });
  const links: Links = { images: [] };
  try {
    for (const { role, path, mime } of references) {
      const file = new Blob([new Uint8Array(await readFile(path))], { type: mime });
      const url = await storage.upload(file, { lifecycle: { expiresIn: "1d" } });
      if (role === "image") links.images.push(url);
      else links[role] = url;
    }
  } catch (error) {
    const { status = 502, body } = error as { status?: number; body?: unknown };
    throw providerError("fal", status, JSON.stringify(body ?? ""), key);
  }
  return links;
}
