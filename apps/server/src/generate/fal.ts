import { readFile } from "node:fs/promises";
import type { ReadableStream } from "node:stream/web";
import { setTimeout as sleep } from "node:timers/promises";
import { createFalClient } from "@fal-ai/client";
import { callProvider, ProviderError, providerError } from "../ai/http.ts";
import { AppError, PlainError } from "../errors.ts";
import { IMAGE_SIZES, imageSize, MEDIA_MODELS } from "./catalog.ts";
import type { Maker, Reference } from "./maker.ts";
import type { FinalRequest } from "./request.ts";

/** Where fal keeps a request. Its addresses are not predictable, so they are stored as given. */
interface Ticket {
  /** When it was sent. */
  at: string;
  /** What fal calls it. Older ones do not have it. */
  id: string;
  status: string;
  response: string;
  cancel: string;
}
interface Links {
  images: string[];
  video?: string;
  firstFrame?: string;
  endFrame?: string;
  sound?: string;
}
type Input = Record<string, unknown>;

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
  "fal/nano-banana-3": (r, { images }) => [
    images.length ? "google/nano-banana-3/edit" : "google/nano-banana-3",
    {
      aspect_ratio: r.aspect ?? "auto",
      resolution: r.resolution,
      num_images: 1,
      limit_generations: true,
      // Thinking costs money.
      thinking_level: "minimal",
      ...(images.length && { image_urls: images }),
    },
  ],
  "fal/muse-image-2": (r, { images }) => [
    images.length ? "meta/muse-image-2/edit" : "meta/muse-image-2",
    {
      aspect_ratio: r.aspect,
      num_images: 1,
      output_format: "png",
      ...(images.length && { image_urls: images }),
    },
  ],
  "fal/h3-max": (r, { images, firstFrame, endFrame, sound }) => [
    `minimax/h3-max/${images.length ? "reference" : firstFrame || endFrame ? "image" : "text"}-to-video`,
    {
      duration: r.durationMs! / 1000,
      resolution: r.resolution!.toUpperCase(),
      generate_audio: r.params.sound ?? true,
      ...(images.length && { reference_image_urls: images }),
      ...(firstFrame && { image_url: firstFrame }),
      ...(endFrame && { end_image_url: endFrame }),
      ...(sound && { target_audio_url: sound }),
      // Otherwise it takes the shape of the frame.
      ...(!firstFrame && (images.length || !endFrame) && { aspect_ratio: r.aspect }),
    },
  ],
  "fal/muse-video-2": (r, { images, firstFrame, sound }) => {
    const base = { duration: wholeSeconds(r), resolution: r.resolution, aspect_ratio: r.aspect };
    if (!images.length && !sound) {
      return firstFrame
        ? ["meta/muse-video-2/image-to-video", { ...base, image_url: firstFrame }]
        : ["meta/muse-video-2/text-to-video", base];
    }
    // The prompt says which one is the first frame, see `fullPrompt`.
    const pictures = [...images, ...(firstFrame ? [firstFrame] : [])];
    return [
      "meta/muse-video-2/reference-to-video",
      {
        ...base,
        ...(pictures.length && { reference_image_urls: pictures }),
        ...(sound && { reference_audio_urls: [sound] }),
      },
    ];
  },
  "fal/kling-4.5-preview": (r, { images, firstFrame, endFrame }) => {
    const base = { duration: wholeSeconds(r), resolution: r.resolution };
    if (firstFrame || endFrame) {
      const frames = { start_image_url: firstFrame, end_image_url: endFrame };
      return ["kling/v4.5-preview/image-to-video", { ...base, ...frames }];
    }
    return [
      `kling/v4.5-preview/${images.length ? "reference" : "text"}-to-video`,
      { ...base, aspect_ratio: r.aspect, ...(images.length && { image_urls: images }) },
    ];
  },
  "fal/kling-v3-pro": (r, { firstFrame, endFrame }) => [
    `fal-ai/kling-video/v3/pro/${firstFrame ? "image" : "text"}-to-video`,
    {
      duration: String(wholeSeconds(r)),
      generate_audio: r.params.sound ?? true,
      ...(firstFrame
        ? { start_image_url: firstFrame, ...(endFrame && { end_image_url: endFrame }) }
        : { aspect_ratio: r.aspect }),
    },
  ],
  "fal/seedance-2.5": (r, { firstFrame, endFrame }) => [
    `bytedance/seedance-2.5/us/${firstFrame ? "image" : "text"}-to-video`,
    {
      duration: String(wholeSeconds(r)),
      resolution: r.resolution,
      generate_audio: r.params.sound ?? true,
      ...(firstFrame
        ? { image_url: firstFrame, ...(endFrame && { end_image_url: endFrame }) }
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

const SEEDLESS = /kling|seedance|muse|music|sfx/;

/** What fal is asked for: which of its models, and with what. */
export function falRequest(request: FinalRequest, links: Links): [endpoint: string, Input] {
  const [endpoint, input] = ENDPOINTS[request.model]!(request, links);
  const seed = SEEDLESS.test(request.model) ? undefined : request.params.seed;
  return [endpoint, { prompt: request.prompt, ...(seed !== undefined && { seed }), ...input }];
}

/** How long to look for a result. Can be shorter in tests. */
export const PATIENCE = { longestMs: 30 * 60_000, firstWaitMs: 1000 };

/** Its documents promise fal.media. The bucket is also fal's, and some models show results there. */
const FILE_PLACES =
  /^(([\w-]+\.)*fal\.media|([\w-]+\.)*fal\.(ai|run)|storage\.googleapis\.com\/falserverless)\//;

/** An address that fal gave us. Anything but fal's own is refused, so nothing else gets the key. */
export function falAddress(address: unknown, what: "queue" | "file"): string {
  const url = URL.parse(String(address));
  const place = `${url?.hostname}${url?.pathname}`;
  const own = what === "queue" ? /^queue\.fal\.run\// : FILE_PLACES;
  if (url?.protocol !== "https:" || url.port || url.username || !own.test(place)) {
    const where = url?.hostname ? ` (${url.hostname})` : "";
    const message = `fal answered with an address that is not its own${where}, so we did not open it.`;
    throw new ProviderError("invalid", message, true);
  }
  return url.href;
}

/** Opens a finished file. Follows redirects only within fal, and takes only media. */
export async function openFalFile(
  file: { url: string; mime?: string },
  signal: AbortSignal,
): Promise<{ body: ReadableStream; mime: string }> {
  let address = file.url;
  for (let hops = 0; hops < 5; hops++) {
    const url = falAddress(address, "file");
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(600_000)]),
    });
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      address = new URL(next, url).href;
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      const { status } = response;
      const message = `fal finished this, but its file did not arrive (${status}). Try again to look once more.`;
      // A plain error is tried again soon. The others are left to the person.
      if (status === 408 || status === 429 || status >= 500) throw new PlainError(message);
      throw new AppError(502, "file_missing", message);
    }
    const told = response.headers.get("content-type")?.split(";")[0] ?? OCTETS;
    const mime = told === OCTETS ? (file.mime ?? OCTETS) : told;
    if (!/^(image|video|audio)\/(?!svg)/.test(mime)) {
      throw new ProviderError("invalid", "fal answered with something that is not media.", true);
    }
    return { body: response.body as ReadableStream, mime };
  }
  throw new ProviderError("invalid", "fal sent us from one address to the next.", true);
}
const OCTETS = "application/octet-stream";

export const falMaker: Maker = {
  async make({ key, request, seconds, references, sent, save, signal, progress }) {
    const headers = { authorization: `Key ${key}`, "content-type": "application/json" };
    const deadline = Date.now() + PATIENCE.longestMs;
    const wait = (ms: number) => sleep(ms, undefined, { signal });

    /**
     * Asks about a request that fal has taken. It goes on working when it cannot be reached, so
     * keep asking. Only its own "this failed" means that it does not charge: 422 for a `result`.
     */
    const ask = async <T>(address: string, result = false): Promise<T> => {
      const url = falAddress(address, "queue");
      for (let unknown = 0; ; ) {
        try {
          return (await (await callProvider("fal", url, { headers, signal })).json()) as T;
        } catch (error) {
          signal.throwIfAborted();
          if (error instanceof ProviderError) {
            const { reason, message, answered } = error;
            if (result && answered === 422) throw error;
            const away = reason === "unavailable" || reason === "rate_limit";
            // One 404 can be a hiccup, so ask a few more times.
            if (!away && !(reason === "invalid" && ++unknown < 5)) {
              throw new ProviderError(reason, message, true);
            }
          }
          if (Date.now() > deadline) throw late();
          await wait(PATIENCE.firstWaitMs);
        }
      }
    };

    let ticket = sent as Ticket | null;
    if (!ticket) {
      progress(0.02, "Sending");
      const links = await upload(key, await references());
      const [endpoint, input] = falRequest(request, links);
      signal.throwIfAborted();
      // If the server stops before the answer is saved, fal may still have the request.
      const at = new Date().toISOString();
      await save({ at });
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
        at,
        id: made.request_id ?? "",
        status: falAddress(made.status_url, "queue"),
        response: falAddress(made.response_url, "queue"),
        cancel: falAddress(made.cancel_url, "queue"),
      };
      await save({ ...ticket });
    }

    const started = Date.now();
    let working = false;
    try {
      for (let pause = PATIENCE.firstWaitMs; ; pause = Math.min(pause * 1.3, 5000)) {
        const state = await ask<State>(ticket.status);
        if (state.status === "COMPLETED") {
          if (state.error) throw providerError("fal", 422, JSON.stringify(state), key);
          break;
        }
        if (Date.now() > deadline) throw late();
        working = state.status === "IN_PROGRESS";
        // It reports no progress, so show the time that has passed against the usual time.
        const share = (Date.now() - started) / (seconds * 1000);
        progress(
          0.05 + 0.85 * (1 - Math.exp(-1.5 * share)),
          working ? "Making it" : waitingIn(state.queue_position),
        );
        await wait(pause);
      }
    } catch (error) {
      if (signal.reason === "cancelled" && !working && (await leftTheLine(ticket, headers))) {
        await save(null);
      }
      throw error;
    }
    const result = await ask<Input>(ticket.response, true);
    const model = MEDIA_MODELS.find((m) => m.id === request.model);
    const costUsd = model?.realCost?.(request, result);
    return { mime: MIMES[request.kind]!, source: findFile(result), costUsd };
  },
};

interface State {
  status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";
  queue_position?: number;
  error?: string;
  error_type?: string;
}

const late = () =>
  new ProviderError("unavailable", "fal is taking very long. Try again to look once more.", true);

/** Cancels a request, and says whether it was still in line, so that nothing was made or charged. */
async function leftTheLine(ticket: Ticket, headers: Record<string, string>): Promise<boolean> {
  const call = (address: string, method: string) =>
    fetch(falAddress(address, "queue"), {
      method,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  try {
    if (!(await call(ticket.cancel, "PUT")).ok) return false;
    // It may have started since we last looked.
    const response = await call(ticket.status, "GET");
    if (response.status === 404) return true;
    const { status, error } = (await response.json()) as State;
    return response.ok && (status === "IN_QUEUE" || (status === "COMPLETED" && !!error));
  } catch {
    return false;
  }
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
    const { status = 500, body } = error as { status?: number; body?: unknown };
    const { reason, message } = providerError("fal", status, JSON.stringify(body ?? ""), key);
    // Nothing has been asked for yet, so nothing can be charged.
    throw new ProviderError(reason, message);
  }
  return links;
}
