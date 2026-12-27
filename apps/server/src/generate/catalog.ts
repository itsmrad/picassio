import type { ProviderId } from "../ai/providers.ts";
import { VOICES, type Voice } from "../speech/voices.ts";
import type { FinalRequest, MediaKind } from "./request.ts";

/** What a person can choose, and what it costs. Safe to send to a browser. */
export interface MediaModel {
  /** `provider/model`, as used everywhere in the app. */
  id: string;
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
  references?: { image?: { min: number; max: number }; video?: boolean };
  /** Can end a video on a given picture. */
  endFrame?: boolean;
  /** Can add sound to a video, or leave it out. */
  sound?: boolean;
  /** Can sing given words. */
  lyrics?: boolean;
  voices?: Voice[];
  /** For people: "$0.05 a second". */
  price: string;
  /** How long it usually takes. */
  seconds: number;
}

interface PricedModel extends MediaModel {
  /** Dollars for one request. On the high side where the provider's own rounding is not known. */
  cost(request: FinalRequest): number;
}

export const PRICES_CHECKED = "2026-12-27";
/** Fixed, and a little dear for us, because Sarvam charges in rupees. */
const USD_PER_RUPEE = 1 / 85;

const seconds = ({ durationMs }: FinalRequest) => (durationMs ?? 0) / 1000;
const minutes = (request: FinalRequest) => seconds(request) / 60;
const thousandCharacters = ({ prompt }: FinalRequest) => prompt.length / 1000;
const pick = (prices: Record<string, number>, { resolution }: FinalRequest) => prices[resolution!]!;

const WIDE_FIRST = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "4:5", "5:4", "21:9"];
/** Megapixels for each size name. */
export const IMAGE_SIZES: Record<string, number> = { "1K": 1, HD: 2 };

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
    price: "$0.003 a megapixel",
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
    references: { image: { min: 0, max: 8 } },
    price: "$0.03, then $0.015 for each extra megapixel in or out",
    seconds: 15,
    // Reference pictures are made to fit in two megapixels before they are sent.
    cost: (r) => 0.03 + 0.015 * (pick(IMAGE_SIZES, r) - 1 + 2 * r.referenceAssetIds.length),
  },
  {
    id: "fal/nano-banana-2",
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
  // Video ----------------------------------------------------------------------------------------
  {
    id: "fal/h3-max",
    kind: "video",
    provider: "fal",
    label: "MiniMax H3 Max",
    note: "Good motion at a low price. Starts from words or a picture.",
    maxPrompt: 50_000,
    aspects: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    resolutions: ["768p", "480p", "1080p"],
    durationMs: { min: 1000, max: 15_000, default: 5000 },
    references: { image: { min: 0, max: 1 } },
    endFrame: true,
    sound: true,
    price: "$0.08 a second, $0.05 in 480p, $0.16 in 1080p",
    seconds: 60,
    cost: (r) => pick({ "480p": 0.05, "768p": 0.08, "1080p": 0.16 }, r) * seconds(r),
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
    note: "The best picture, with several shots in one clip. Expensive.",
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
    cost: (r) => 0.04 * thousandCharacters(r),
  },
  {
    id: "elevenlabs/eleven_v4",
    kind: "voice",
    provider: "elevenlabs",
    label: "Eleven v4",
    note: "The most expressive. Reads directions such as [whispers].",
    maxPrompt: 10_000,
    voices: VOICES.elevenlabs,
    price: "$0.08 for 1,000 characters",
    seconds: 10,
    cost: (r) => 0.08 * thousandCharacters(r),
  },
  {
    id: "sarvam/bulbul-v4-flash",
    kind: "voice",
    provider: "sarvam",
    label: "Bulbul v4 Flash",
    note: "Indian voices for ten Indian languages and English.",
    maxPrompt: 10_000,
    voices: VOICES.sarvam,
    price: "About $0.03 for 1,000 characters",
    seconds: 10,
    // Two rupees for the voice, and half a rupee a minute to find when each word is said.
    cost: (r) => (2 + 0.49 * 1.5) * USD_PER_RUPEE * thousandCharacters(r),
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
