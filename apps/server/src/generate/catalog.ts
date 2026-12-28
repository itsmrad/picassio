import type { ProviderId } from "../ai/providers.ts";
import { forEleven } from "../speech/directions.ts";
import { FREE_VOICES } from "../speech/free-voices.ts";
import { PHONON } from "../speech/phonon.ts";
import { USD_PER_RUPEE } from "../speech/rupees.ts";
import { VOICES, type Voice } from "../speech/voices.ts";
import { type FinalRequest, keptPictures, type MediaKind } from "./request.ts";

/** What a person can choose, and what it costs. Safe to send to a browser. */
export interface MediaModel {
  /** `provider/model`, as used everywhere in the app. */
  id: string;
  /** Replaced by a newer one. It still works, and is not offered. */
  old?: boolean;
  kind: MediaKind;
  provider: ProviderId;
  label: string;
  /** What it is good at, in a few words. */
  note: string;
  maxPrompt: number;
  /** The first of each list is used when the request does not say. */
  aspects?: string[];
  resolutions?: string[];
  durationMs?: { min: number; max: number; default: number; whole?: boolean };
  /** Media it can start from. `video` models change an existing clip. */
  references?: {
    image?: { min: number; max: number };
    video?: boolean;
    /** How many pictures it keeps to: characters, places, styles. */
    roles?: number;
    /** Takes either those, or a first and a last frame. */
    rolesWithoutFrames?: boolean;
  };
  /** Can end a video on a given picture. */
  endFrame?: boolean;
  /** Can add sound to a video, or leave it out. */
  sound?: boolean;
  /** Can use a finished voice as the sound of a video. */
  ownSound?: boolean;
  /** Can sing given words. */
  lyrics?: boolean;
  voices?: Voice[];
  /** The languages that a voice model speaks. Left out: many. */
  languages?: string[];
  /** A voice model that acts out directions such as [whispers]. */
  directions?: boolean;
  /** For people: "$0.05 a second". */
  price: string;
  /** How long it usually takes. */
  seconds: number;
  /** How many are made at the same time. The rest wait. Left out: as many as are asked for. */
  atOnce?: number;
}

/** How many times longer than short each picture is, by its id. */
export type Shapes = ReadonlyMap<string, number>;

interface PricedModel extends MediaModel {
  /** Dollars for one request. On the high side where the provider's own rounding is not known. */
  cost(request: FinalRequest, shapes?: Shapes): number;
  /** The most it can cost, set aside until the answer says more. The same as `cost` when left out. */
  mostCost?(request: FinalRequest, shapes?: Shapes): number;
  /** What it cost, from the provider's answer. Undefined when the answer does not say. */
  realCost?(request: FinalRequest, answer: Record<string, unknown>): number | undefined;
}

const seconds = ({ durationMs }: FinalRequest) => (durationMs ?? 0) / 1000;
const minutes = (request: FinalRequest) => seconds(request) / 60;
const thousandCharacters = ({ prompt }: FinalRequest) => prompt.length / 1000;
/** Directions are counted like words. */
const elevenThousands = ({ prompt, params }: FinalRequest) =>
  forEleven(prompt, params.speed).length / 1000;
const pick = (prices: Record<string, number>, { resolution }: FinalRequest) => prices[resolution!]!;

/** How many pictures a picture is made from. */
const pictures = (r: FinalRequest) => r.referenceAssetIds.length + (r.references?.length ?? 0);

const WIDE_FIRST = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9"];
/** Megapixels for each size name. */
export const IMAGE_SIZES: Record<string, number> = { "1K": 1, HD: 2 };

/** Sizes in steps of 16 pixels that stay within so many megapixels. */
export function imageSize(aspect: string, megapixels: number) {
  const [w, h] = aspect.split(":").map(Number) as [number, number];
  const scale = Math.sqrt((megapixels * 1024 * 1024) / (w * h));
  const step = (side: number) => Math.floor((side * scale) / 16) * 16;
  return { width: step(w), height: step(h) };
}

/** Dollars for one token. Checked on 2026-12-28. */
export const TOKEN_PRICES = {
  openai: { text: 5e-6, image: 8e-6, made: 30e-6 },
  google: { input: 1.5e-6, thought: 7.5e-6, made: 30e-6 },
};

/** The tokens of one picture from GPT Image 2.5 in medium quality. Gives the numbers in OpenAI's price list. */
export function gptImageTokens({ width, height }: { width: number; height: number }) {
  const long = 24;
  const short = Math.round((long * Math.min(width, height)) / Math.max(width, height));
  return Math.ceil((long * short * (2_000_000 + width * height)) / 4_000_000);
}

/** Tokens in one answer, at most. Google's documents do not say whether the picture is among them. */
const GEMINI_LONGEST_ANSWER = 32_768;
/** What a picture costs without the thinking. */
const geminiPicture = (r: FinalRequest) =>
  TOKEN_PRICES.google.made * pick({ "1K": 1120, "2K": 1680, "4K": 3780 }, r) +
  TOKEN_PRICES.google.input * (r.prompt.length + 1120 * pictures(r));
/** What fal takes for Google's tokens, against Google's own price. */
const FAL_FOR_GOOGLE = 1 / 0.85;

const H3_PRICES = { "480p": 0.05, "768p": 0.08, "1080p": 0.16 };
/** For pictures to keep to. `usual` is 16:9 and `most` the widest, for shapes that are not known. */
const H3_TOKENS = { free: 4096, usd: 0.02 / 1000, usual: 1824, most: 2560 };
/** Gives the numbers of its price list: 1024 for a square one, 1376 for 4:3, 1824 for 16:9. */
const h3Picture = (shape: number) => Math.min(H3_TOKENS.most, 32 * Math.ceil(32 * shape));
/** For a first or last frame next to those, in the widest shape. */
const H3_FRAME = { "480p": 560, "768p": 1344, "1080p": 2720 };
const h3Cost = (r: FinalRequest, tokens: number) =>
  pick(H3_PRICES, r) * seconds(r) + H3_TOKENS.usd * Math.max(0, tokens - H3_TOKENS.free);
function h3Tokens(r: FinalRequest, unknown: number, shapes?: Shapes) {
  const kept = keptPictures(r).map(({ assetId }) => {
    const shape = shapes?.get(assetId);
    return shape ? h3Picture(shape) : unknown;
  });
  const frames = (r.references?.length ?? 0) - kept.length;
  return kept.length && kept.reduce((sum, n) => sum + n, pick(H3_FRAME, r) * frames);
}

function numberIn(from: unknown, name: string): number | undefined {
  const value = (from as Record<string, unknown> | null | undefined)?.[name];
  return typeof value === "number" && value >= 0 ? value : undefined;
}

/** One second of the machine in deploy/modal/video.py. Modal billed $0.0011 on 2026-12-28. */
const USD_PER_SECOND = 0.0012;
/** It waits this long for another clip before it stops. */
const STOP_SECONDS = 30;

/** Machines at the same time: max_containers in deploy/modal/video.py. */
export const MODAL_AT_ONCE = 3;

/** What it costs when it ran for so many seconds. */
export const modalCost = (seconds: number) => USD_PER_SECOND * (seconds + STOP_SECONDS);
/** A minute to start, which only the first clip on each machine needs, and the work. A little more than we measured. */
export const modalSeconds = (request: FinalRequest) => 60 + 18 * seconds(request);

/** Prices checked on 2026-12-28. */
export const MEDIA_MODELS: PricedModel[] = [
  // Pictures -------------------------------------------------------------------------------------
  {
    id: "fal/flux-schnell",
    kind: "image",
    provider: "fal",
    label: "FLUX schnell",
    note: "Fast and very cheap. Good for drafts and backgrounds.",
    maxPrompt: 5000,
    aspects: WIDE_FIRST,
    resolutions: ["HD", "1K"],
    price: "$0.003 a picture, $0.006 in HD",
    seconds: 4,
    cost: (r) => 0.003 * pick(IMAGE_SIZES, r),
  },
  {
    id: "fal/flux-2-pro",
    kind: "image",
    provider: "fal",
    label: "FLUX.2 pro",
    note: "Sharp, realistic pictures. Also changes a picture you give it.",
    maxPrompt: 10_000,
    aspects: WIDE_FIRST,
    resolutions: ["HD", "1K"],
    references: { image: { min: 0, max: 8 }, roles: 8 },
    price: "$0.03 a picture, $0.045 in HD, $0.03 more for each one you give it",
    seconds: 15,
    // Reference pictures are made to fit in two megapixels before they are sent.
    cost: (r) => 0.03 + 0.015 * (pick(IMAGE_SIZES, r) - 1 + 2 * pictures(r)),
  },
  {
    id: "fal/muse-image-2",
    kind: "image",
    provider: "fal",
    label: "Muse Image 2",
    note: "Very cheap drafts, also from pictures you give it.",
    maxPrompt: 32_000,
    aspects: WIDE_FIRST,
    references: { image: { min: 0, max: 10 }, roles: 10 },
    price: "$0.01 a picture",
    seconds: 15,
    cost: () => 0.01,
  },
  {
    id: "fal/nano-banana-3",
    kind: "image",
    provider: "fal",
    label: "Nano Banana 3",
    note: "Keeps characters the same, writes text well, and combines many pictures.",
    maxPrompt: 50_000,
    aspects: WIDE_FIRST,
    resolutions: ["1K", "2K", "4K"],
    references: { image: { min: 0, max: 14 }, roles: 14 },
    price: "About $0.05 a picture, $0.07 in 2K, $0.14 in 4K",
    seconds: 25,
    // It thinks first, if only a little. The real cost is in the answer.
    cost: (r) => FAL_FOR_GOOGLE * (geminiPicture(r) + TOKEN_PRICES.google.thought * 1000),
    mostCost: (r) =>
      FAL_FOR_GOOGLE * (geminiPicture(r) + TOKEN_PRICES.google.thought * GEMINI_LONGEST_ANSWER),
    realCost: (_, { usage }) => numberIn(usage, "cost"),
  },
  {
    id: "fal/nano-banana-2",
    old: true,
    kind: "image",
    provider: "fal",
    label: "Nano Banana 2",
    note: "Follows long instructions, writes text well, and combines many pictures.",
    maxPrompt: 50_000,
    aspects: WIDE_FIRST,
    resolutions: ["1K", "2K", "4K"],
    references: { image: { min: 0, max: 14 } },
    price: "$0.08 a picture, $0.12 in 2K, $0.16 in 4K",
    seconds: 25,
    cost: (r) => pick({ "1K": 0.08, "2K": 0.12, "4K": 0.16 }, r),
  },
  {
    id: "openai/gpt-image-2.5-flare",
    kind: "image",
    provider: "openai",
    label: "GPT Image 2.5 Flare",
    note: "Cheap and good all round. Follows instructions, writes text, and changes pictures.",
    maxPrompt: 32_000,
    aspects: WIDE_FIRST,
    resolutions: ["HD", "1K"],
    references: { image: { min: 0, max: 14 }, roles: 14 },
    price: "About $0.01 a picture, and up to $0.05 for each picture you give it",
    seconds: 20,
    // What a given picture costs is not published. This is the most that earlier models counted.
    // The real cost is in the answer.
    cost: (r) =>
      TOKEN_PRICES.openai.made *
        gptImageTokens(imageSize(r.aspect ?? "1:1", pick(IMAGE_SIZES, r))) +
      TOKEN_PRICES.openai.text * r.prompt.length +
      TOKEN_PRICES.openai.image * 6500 * pictures(r),
  },
  {
    id: "google/gemini-nano-banana-2.1",
    kind: "image",
    provider: "google",
    label: "Gemini Nano Banana 2.1",
    note: "Writes text well, keeps people the same, and combines many pictures.",
    maxPrompt: 50_000,
    aspects: WIDE_FIRST,
    resolutions: ["1K", "2K", "4K"],
    references: { image: { min: 0, max: 14 }, roles: 14 },
    price: "About $0.04 a picture, $0.06 in 2K, $0.12 in 4K",
    seconds: 25,
    // It thinks first, if only a little. The real cost is in the answer.
    cost: (r) => geminiPicture(r) + TOKEN_PRICES.google.thought * 1000,
    mostCost: (r) => geminiPicture(r) + TOKEN_PRICES.google.thought * GEMINI_LONGEST_ANSWER,
  },
  // Last, so that nobody with a key gets the slow one without choosing it.
  {
    id: "server/flux-2-klein-4b",
    kind: "image",
    provider: "server",
    label: "Free pictures on this server",
    note: "Free and slow. One picture at a time, about 900 pixels on its longer side.",
    // It reads about 500 words.
    maxPrompt: 2000,
    aspects: WIDE_FIRST,
    references: { image: { min: 0, max: 3 }, roles: 3 },
    price: "Free, slow: about 3 minutes a picture",
    seconds: 180,
    atOnce: 1,
    cost: () => 0,
  },
  // Video ----------------------------------------------------------------------------------------
  {
    id: "fal/h3-max",
    kind: "video",
    provider: "fal",
    label: "MiniMax H3 Max",
    note: "Good motion at a low price. Keeps characters and places the same from pictures.",
    maxPrompt: 50_000,
    aspects: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    resolutions: ["768p", "480p", "1080p"],
    durationMs: { min: 1000, max: 15_000, default: 5000 },
    references: { image: { min: 0, max: 1 }, roles: 9 },
    endFrame: true,
    sound: true,
    ownSound: true,
    price:
      "$0.08 a second, $0.05 in 480p, $0.16 in 1080p. Characters and places: 2 to 4 are free, then up to $0.05 each",
    seconds: 60,
    cost: (r, shapes) => h3Cost(r, h3Tokens(r, H3_TOKENS.usual, shapes)),
    mostCost: (r, shapes) => h3Cost(r, h3Tokens(r, H3_TOKENS.most, shapes)),
    realCost: (r, answer) => {
      const tokens = numberIn(answer, "reference_tokens");
      return tokens === undefined ? undefined : h3Cost(r, tokens);
    },
  },
  {
    id: "fal/muse-video-2",
    kind: "video",
    provider: "fal",
    label: "Muse Video 2",
    note: "Scenes in which people talk. Always with sound. Keeps many characters the same.",
    maxPrompt: 31_964,
    aspects: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    resolutions: ["720p"],
    durationMs: { min: 4000, max: 30_000, default: 5000, whole: true },
    references: { image: { min: 0, max: 1 }, roles: 19 },
    ownSound: true,
    price: "$0.08 a second",
    seconds: 120,
    cost: (r) => 0.08 * seconds(r),
  },
  {
    id: "fal/kling-4.5-preview",
    kind: "video",
    provider: "fal",
    label: "Kling 4.5 (preview)",
    note: "The best picture. A preview, so it can change or stop. Try it in 480p first.",
    // It takes 52,000 letters in English, and 22,000 in other scripts.
    maxPrompt: 22_000,
    aspects: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    resolutions: ["1080p", "480p"],
    durationMs: { min: 3000, max: 45_000, default: 5000, whole: true },
    references: { image: { min: 0, max: 1 }, roles: 9, rolesWithoutFrames: true },
    endFrame: true,
    price: "$0.246 a second, $0.066 in 480p",
    seconds: 240,
    cost: (r) => pick({ "480p": 0.066, "1080p": 0.246 }, r) * seconds(r),
  },
  {
    id: "fal/kling-v3-pro",
    kind: "video",
    provider: "fal",
    label: "Kling 3 Pro",
    note: "Natural people and camera moves. Starts from words or a picture.",
    maxPrompt: 2500,
    aspects: ["16:9", "9:16", "1:1"],
    durationMs: { min: 3000, max: 15_000, default: 5000, whole: true },
    references: { image: { min: 0, max: 1 } },
    endFrame: true,
    sound: true,
    price: "$0.112 a second, $0.168 with sound",
    seconds: 180,
    cost: (r) => (r.params.sound === false ? 0.112 : 0.168) * seconds(r),
  },
  {
    id: "fal/seedance-2.5",
    kind: "video",
    provider: "fal",
    label: "Seedance 2.5",
    note: "Several shots in one clip, and fast action. Expensive.",
    maxPrompt: 10_000,
    aspects: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    resolutions: ["720p", "480p", "1080p", "4k"],
    durationMs: { min: 4000, max: 30_000, default: 5000, whole: true },
    references: { image: { min: 0, max: 1 } },
    endFrame: true,
    sound: true,
    price: "$0.47 a second, $0.22 in 480p, $1.16 in 1080p, $1.84 in 4K",
    seconds: 180,
    cost: (r) =>
      pick({ "480p": 0.2205, "720p": 0.473, "1080p": 1.164, "4k": 1.84 }, r) * seconds(r),
  },
  {
    id: "modal/ltx-2.3",
    kind: "video",
    provider: "modal",
    label: "LTX-2.3",
    note: "Talks, with sound, on your own Modal account. Write what is said in quotes, and its language.",
    maxPrompt: 5000,
    aspects: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    durationMs: { min: 2000, max: 10_000, default: 5000, whole: true },
    references: { image: { min: 0, max: 1 } },
    sound: true,
    price: "About $0.20 for 5 seconds, and half for each clip right after it. $30 a month is free",
    seconds: 180,
    atOnce: MODAL_AT_ONCE,
    cost: (r) => modalCost(modalSeconds(r)),
  },
  {
    id: "fal/wan-2.7-edit",
    kind: "video",
    provider: "fal",
    label: "Wan 2.7 Edit",
    note: "Changes the look or the content of a clip of 2 to 10 seconds.",
    maxPrompt: 5000,
    resolutions: ["720p", "1080p"],
    durationMs: { min: 2000, max: 10_000, default: 5000, whole: true },
    references: { video: true, image: { min: 0, max: 1 } },
    price: "$0.10 a second, $0.15 in 1080p",
    seconds: 180,
    cost: (r) => pick({ "720p": 0.1, "1080p": 0.15 }, r) * seconds(r),
  },
  {
    id: "fal/kling-o3-edit",
    kind: "video",
    provider: "fal",
    label: "Kling O3 Edit",
    note: "Careful changes to a clip of 3 to 15 seconds. Keeps its sound.",
    maxPrompt: 2500,
    durationMs: { min: 3000, max: 15_000, default: 5000, whole: true },
    references: { video: true, image: { min: 0, max: 4 } },
    price: "$0.168 a second",
    seconds: 240,
    cost: (r) => 0.168 * seconds(r),
  },
  // Voice ----------------------------------------------------------------------------------------
  {
    id: "elevenlabs/eleven_v4_turbo",
    kind: "voice",
    provider: "elevenlabs",
    label: "Eleven v4 Turbo",
    note: "Natural voices in many languages, at half the price of v4.",
    maxPrompt: 10_000,
    voices: VOICES.elevenlabs,
    price: "$0.04 for 1,000 characters",
    seconds: 5,
    cost: (r) => 0.04 * elevenThousands(r),
  },
  {
    id: "elevenlabs/eleven_v4",
    kind: "voice",
    provider: "elevenlabs",
    label: "Eleven v4",
    note: "The most expressive. Follows directions such as [sad, slow] best.",
    directions: true,
    maxPrompt: 10_000,
    voices: VOICES.elevenlabs,
    price: "$0.08 for 1,000 characters",
    seconds: 10,
    cost: (r) => 0.08 * elevenThousands(r),
  },
  {
    id: "sarvam/bulbul-v4-flash",
    kind: "voice",
    provider: "sarvam",
    label: "Bulbul v4 Flash",
    note: "Indian voices for ten Indian languages and English.",
    maxPrompt: 10_000,
    voices: VOICES.sarvam,
    price: "About $0.04 for 1,000 characters",
    seconds: 10,
    // Two rupees for the voice, and half a rupee a minute to find when each word is said.
    cost: (r) => (2 + 0.49 * 1.5) * USD_PER_RUPEE * thousandCharacters(r),
  },
  // Last, so that nobody with a key gets it without choosing it.
  {
    id: "server-voice/phonon",
    kind: "voice",
    provider: "server-voice",
    label: "Free voices",
    note: "Draft voices, spoken on this server in English only. They need no key.",
    maxPrompt: 10_000,
    voices: FREE_VOICES,
    languages: PHONON.languages,
    directions: PHONON.directions,
    price: "Free",
    seconds: 10,
    atOnce: 1,
    cost: () => 0,
  },
  // Music and sounds -----------------------------------------------------------------------------
  {
    id: "elevenlabs/music_v2_5",
    kind: "music",
    provider: "elevenlabs",
    label: "Eleven Music",
    note: "Music of an exact length. Needs a paid ElevenLabs plan.",
    maxPrompt: 4000,
    durationMs: { min: 3000, max: 600_000, default: 30_000 },
    price: "$0.15 a minute",
    seconds: 30,
    cost: (r) => 0.15 * minutes(r),
  },
  {
    id: "fal/minimax-music-2.6",
    kind: "music",
    provider: "fal",
    label: "MiniMax Music 2.6",
    note: "A whole track, with or without singing. It chooses the length.",
    maxPrompt: 2000,
    lyrics: true,
    price: "$0.15 a track",
    seconds: 90,
    cost: () => 0.15,
  },
  {
    id: "elevenlabs/eleven_text_to_sound_v3",
    kind: "sfx",
    provider: "elevenlabs",
    label: "Eleven Sound Effects",
    note: "Detailed sound effects, and loops for backgrounds.",
    maxPrompt: 2000,
    durationMs: { min: 500, max: 30_000, default: 3000 },
    price: "$0.12 a minute",
    seconds: 8,
    cost: (r) => 0.12 * minutes(r),
  },
  {
    id: "fal/cassette-sfx",
    kind: "sfx",
    provider: "fal",
    label: "CassetteAI Sound Effects",
    note: "Quick, simple sound effects.",
    maxPrompt: 2000,
    durationMs: { min: 1000, max: 30_000, default: 3000, whole: true },
    price: "$0.01 a sound",
    seconds: 10,
    cost: () => 0.01,
  },
];
