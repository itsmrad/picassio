import { z } from "zod";

export const MediaKind = z.enum(["image", "video", "voice", "music", "sfx"]);
export type MediaKind = z.infer<typeof MediaKind>;

export const PictureRole = z.enum([
  "character",
  "place",
  "style",
  "base",
  "firstFrame",
  "lastFrame",
]);

const GivenPicture = z.strictObject({
  assetId: z.string(),
  role: PictureRole.describe(
    "character, place, and style are kept to. base is a picture to change. A video can open on firstFrame and end on lastFrame.",
  ),
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('What the prompt calls it, such as "Mira" or "the bakery".'),
});
export type GivenPicture = z.infer<typeof GivenPicture>;

const Params = z.strictObject({
  seed: z
    .number()
    .int()
    .min(0)
    .max(2_147_483_647)
    .optional()
    .describe("The same seed and prompt give a similar picture or clip."),
  sound: z.boolean().optional().describe("Video: false leaves out the sound."),
  endFrameAssetId: z.string().optional().describe("Video: the picture to end on."),
  soundAssetId: z
    .string()
    .optional()
    .describe("Video: a finished voice that was made here. The clip gets it as its sound."),
  startMs: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Changing a clip: where to start in it. durationMs says how much of it to use."),
  lyrics: z
    .string()
    .max(3500)
    .optional()
    .describe("Music: words to sing. Without them the music has no singing."),
  loop: z.boolean().optional().describe("Sound effects: make the end run into the start."),
  language: z
    .string()
    .max(10)
    .optional()
    .describe('Voice: "hi", "en". Only needed when the voice speaks several languages.'),
  speed: z.number().min(0.7).max(1.2).optional().describe("Voice: 1 is normal."),
  before: z
    .string()
    .max(2000)
    .optional()
    .describe(
      "Voice: what the same voice says before this. It is not said, and keeps the tone even.",
    ),
  after: z.string().max(2000).optional().describe("Voice: what the same voice says after this."),
});

export const GenerateRequest = z.strictObject({
  kind: MediaKind,
  model: z
    .string()
    .max(100)
    .optional()
    .describe("An id from the list of models. Without it, the first one that has a key."),
  prompt: z.string().trim().min(1).max(50_000),
  projectId: z.string().optional(),
  name: z.string().trim().min(1).max(300).optional(),
  aspect: z.string().max(10).optional(),
  durationMs: z.number().int().min(1).optional(),
  resolution: z.string().max(10).optional(),
  voice: z.string().max(100).optional(),
  referenceAssetIds: z
    .array(z.string())
    .max(14)
    .optional()
    .describe("Files to start from. For a video, one picture is its first frame."),
  references: z
    .array(GivenPicture)
    .max(20)
    .optional()
    .describe(
      "Pictures with a role, instead of referenceAssetIds and endFrameAssetId. Use their names in the prompt.",
    ),
  params: Params.optional(),
});
export type GenerateRequest = z.infer<typeof GenerateRequest>;

/** A request that has been checked against its model, with every default filled in. */
export type FinalRequest = GenerateRequest &
  Required<Pick<GenerateRequest, "model" | "referenceAssetIds" | "params">>;

export const isFrame = ({ role }: GivenPicture) => role === "firstFrame" || role === "lastFrame";

/** The pictures that are not frames, in the order in which they are sent and numbered. */
export const keptPictures = ({ references = [] }: Pick<GenerateRequest, "references">) => [
  ...references.filter((r) => r.role === "base"),
  ...references.filter((r) => r.role !== "base" && !isFrame(r)),
];

/** Says which picture is which, because models only know them by number. */
function introduce({ role, name }: GivenPicture, picture: string): string {
  if (role === "base") return `${picture} is the picture to change. Keep the rest of it.`;
  if (role === "style") {
    return `${picture} shows the style${name ? ` "${name}"` : ""}. Follow its look, not its content.`;
  }
  return role === "place"
    ? `${picture} is ${name ?? "the place"}. Keep this place the same.`
    : `${picture} is ${name ?? "a character"}. Keep the same face, body, clothes, and colours.`;
}

/** The words that a model gets: who is who in the pictures, and then the prompt. */
export function fullPrompt(request: FinalRequest): string {
  const { model, params, prompt, referenceAssetIds, references = [] } = request;
  const tag = /muse-video|kling/.test(model) ? "@Image" : "Image ";
  const kept = keptPictures(request);
  const lines = kept.map((given, i) => introduce(given, `${tag}${i + 1}`));
  const isMuse = model === "fal/muse-video-2";
  const hasFirst = !!referenceAssetIds.length || references.some((r) => r.role === "firstFrame");
  // It has no field for a first frame next to other files, so it is asked for in words.
  if (isMuse && hasFirst && (kept.length || params.soundAssetId)) {
    lines.push(`The video opens on ${tag}${kept.length + 1}.`);
  }
  const intro = lines.length ? `${lines.join("\n")}\n\n` : "";
  const voice = "\n\nCopy the audio from @Audio1 exactly without any changes.";
  return `${intro}${prompt}${isMuse && params.soundAssetId ? voice : ""}`;
}
