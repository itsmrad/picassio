import { z } from "zod";

export const MediaKind = z.enum(["image", "video", "voice", "music", "sfx"]);
export type MediaKind = z.infer<typeof MediaKind>;

const Params = z.strictObject({
  /** The same seed and prompt give a similar picture or clip. */
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
  /** Video: false leaves out the sound. */
  sound: z.boolean().optional(),
  /** Video: the picture to end on. */
  endFrameAssetId: z.string().optional(),
  /** Changing a clip: where to start in it. `durationMs` says how much of it to use. */
  startMs: z.number().int().min(0).optional(),
  /** Music: words to sing. Without them the music has no singing. */
  lyrics: z.string().max(3500).optional(),
  /** Sound effects: make the end run into the start. */
  loop: z.boolean().optional(),
  /** Voice: "hi", "en". Only needed when the voice speaks several languages. */
  language: z.string().max(10).optional(),
  /** Voice: 1 is normal. */
  speed: z.number().min(0.7).max(1.2).optional(),
});

export const GenerateRequest = z.strictObject({
  kind: MediaKind,
  /** An id from the list of models. Without it, the first one that has a key. */
  model: z.string().max(100).optional(),
  prompt: z.string().trim().min(1).max(50_000),
  projectId: z.string().optional(),
  name: z.string().trim().min(1).max(300).optional(),
  aspect: z.string().max(10).optional(),
  durationMs: z.number().int().min(1).optional(),
  resolution: z.string().max(10).optional(),
  voice: z.string().max(100).optional(),
  referenceAssetIds: z.array(z.string()).max(14).optional(),
  params: Params.optional(),
});
export type GenerateRequest = z.infer<typeof GenerateRequest>;

/** A request that has been checked against its model, with every default filled in. */
export type FinalRequest = GenerateRequest &
  Required<Pick<GenerateRequest, "model" | "referenceAssetIds" | "params">>;
