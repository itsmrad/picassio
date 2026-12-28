import { z } from "zod";

/**
 * The project document. The UI, the agents, the preview, and the renderer all read this one shape,
 * and only operations in ops.ts change it.
 *
 * Times are integer milliseconds on the timeline. Clips on one track never overlap.
 */

/** A project beyond one of these cannot be read again, so every edit is held to them. */
export const MAX_MS = 86_400_000;
export const MAX_CLIPS = 5000;
export const MAX_TRACKS = 100;
export const MAX_MARKERS = 1000;

const id = z.string().min(1).max(64);
const ms = z.number().int().min(0).max(MAX_MS);
const durationMs = z.number().int().min(1).max(MAX_MS);
const unit = z.number().min(0).max(1);
export const Color = z
  .string()
  .regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "use #rrggbb or #rrggbbaa");

export const Easing = z.enum(["linear", "in", "out", "inOut", "back", "spring", "hold"]);
export type Easing = z.infer<typeof Easing>;

export const Keyframe = z.object({
  /** Milliseconds from the start of the clip. */
  atMs: ms,
  value: z.number(),
  /** Easing used to arrive at this keyframe from the previous one. */
  ease: Easing.default("inOut"),
});
export type Keyframe = z.infer<typeof Keyframe>;

export const AnimatableProp = z.enum(["x", "y", "scale", "rotation", "opacity"]);
export type AnimatableProp = z.infer<typeof AnimatableProp>;

export const Transform = z.object({
  /** Centre of the clip as a fraction of the canvas: 0.5, 0.5 is the middle. */
  x: z.number().min(-2).max(3).default(0.5),
  y: z.number().min(-2).max(3).default(0.5),
  /** 1 means the size `fit` produces. */
  scale: z.number().min(0.01).max(20).default(1),
  /** Degrees clockwise. */
  rotation: z.number().min(-3600).max(3600).default(0),
  opacity: unit.default(1),
  flipX: z.boolean().default(false),
  flipY: z.boolean().default(false),
  fit: z.enum(["cover", "contain"]).default("contain"),
  /** What shows behind a picture that does not fill the canvas: a blurred copy of it, or nothing. */
  backdrop: z.enum(["none", "blur"]).default("none"),
  /** Fractions trimmed off each side of the source. */
  crop: z
    .object({
      left: z.number().min(0).max(0.95).default(0),
      top: z.number().min(0).max(0.95).default(0),
      right: z.number().min(0).max(0.95).default(0),
      bottom: z.number().min(0).max(0.95).default(0),
    })
    .prefault({}),
  /** Corner radius as a fraction of the shorter side. */
  radius: z.number().min(0).max(0.5).default(0),
  keyframes: z.partialRecord(AnimatableProp, z.array(Keyframe).max(200)).default({}),
});
export type Transform = z.infer<typeof Transform>;

/** Colour adjustments. 0 is unchanged for every field. */
export const ColorAdjust = z.object({
  brightness: z.number().min(-1).max(1).default(0),
  contrast: z.number().min(-1).max(1).default(0),
  saturation: z.number().min(-1).max(1).default(0),
  temperature: z.number().min(-1).max(1).default(0),
  vignette: unit.default(0),
  grain: unit.default(0),
  /** Pixels at 1080p height. */
  blur: z.number().min(0).max(100).default(0),
});
export type ColorAdjust = z.infer<typeof ColorAdjust>;

/** Makes one colour of a picture see-through, such as the green behind a person. */
export const RemoveColor = z.object({
  /** The usual green of a studio wall. */
  color: Color.default("#00b140"),
  /** How far a colour may be from the chosen one and still go completely. */
  amount: unit.default(0.4),
  /** 0 cuts hard. Higher keeps more of thin hair and blurred movement, half see-through. */
  softness: unit.default(0.5),
  /** How much of the colour's shine is taken off what stays. */
  spill: unit.default(1),
});
export type RemoveColor = z.infer<typeof RemoveColor>;

export const TransitionType = z.enum([
  "crossfade",
  "fadeBlack",
  "fadeWhite",
  "slideLeft",
  "slideRight",
  "slideUp",
  "slideDown",
  "wipe",
  "zoom",
  "blur",
  "iris",
  "dots",
  "ink",
]);
export type TransitionType = z.infer<typeof TransitionType>;

/** Plays over the first `durationMs` of a clip, from the clip that ends where this one starts. */
export const Transition = z.object({
  type: TransitionType,
  durationMs: z.number().int().min(50).max(5000),
});
export type Transition = z.infer<typeof Transition>;

export const FontFamily = z.string().min(1).max(60);

export const TextStyle = z.object({
  font: FontFamily.default("Inter"),
  /** Fraction of canvas height. */
  size: z.number().min(0.005).max(1).default(0.06),
  weight: z.number().int().min(100).max(900).default(700),
  italic: z.boolean().default(false),
  color: Color.default("#ffffff"),
  align: z.enum(["left", "center", "right"]).default("center"),
  /** Multiple of the font size. */
  lineHeight: z.number().min(0.7).max(3).default(1.15),
  letterSpacing: z.number().min(-0.2).max(1).default(0),
  uppercase: z.boolean().default(false),
  /** Maximum line width as a fraction of canvas width. */
  maxWidth: z.number().min(0.05).max(1).default(0.8),
  background: z
    .object({ color: Color, padding: z.number().min(0).max(2), radius: z.number().min(0).max(2) })
    .nullable()
    .default(null),
  stroke: z
    .object({ color: Color, width: z.number().min(0).max(0.5) })
    .nullable()
    .default(null),
  shadow: z.boolean().default(false),
});
export type TextStyle = z.infer<typeof TextStyle>;

export const TextAnimation = z.enum([
  "none",
  "fade",
  "rise",
  "pop",
  "slide",
  "typewriter",
  "words",
]);
export type TextAnimation = z.infer<typeof TextAnimation>;

export const CaptionStyle = z.object({
  text: TextStyle.prefault({ size: 0.045, weight: 800, stroke: { color: "#000000", width: 0.08 } }),
  /** How the word being spoken stands out. With "reveal", words appear as they are spoken. */
  highlight: z.enum(["none", "color", "box", "pop", "karaoke", "reveal"]).default("color"),
  highlightColor: Color.default("#ffd84d"),
  /** Vertical centre as a fraction of canvas height. */
  y: unit.default(0.8),
  wordsPerCue: z.number().int().min(1).max(12).default(5),
});
export type CaptionStyle = z.infer<typeof CaptionStyle>;

export const CaptionWord = z.object({
  text: z.string().min(1).max(80),
  /** Relative to the start of the clip. */
  startMs: ms,
  endMs: ms,
  /** A key word: always drawn in the highlight colour. */
  emphasis: z.boolean().optional(),
});
export type CaptionWord = z.infer<typeof CaptionWord>;

const clipBase = {
  id,
  name: z.string().max(200).default(""),
  startMs: ms,
  durationMs,
};
const visual = {
  /** How much of the clip's own animation has already played when it starts. Splits and trims set it. */
  offsetMs: ms.default(0),
  transform: Transform.prefault({}),
  color: ColorAdjust.prefault({}),
  transitionIn: Transition.nullable().default(null),
};
const picture = {
  ...visual,
  removeColor: RemoveColor.nullable().default(null),
};
const audible = {
  gainDb: z.number().min(-60).max(24).default(0),
  muted: z.boolean().default(false),
  fadeInMs: ms.default(0),
  fadeOutMs: ms.default(0),
};
const sourced = {
  assetId: id,
  /**
   * Where playback starts inside the source file. Not always whole: a cut in a fast or slow clip
   * falls between milliseconds, and rounding there would add up from cut to cut.
   */
  inMs: z.number().min(0).max(86_400_000).default(0),
  speed: z.number().min(0.1).max(10).default(1),
};

export const VideoClip = z.object({
  type: z.literal("video"),
  ...clipBase,
  ...sourced,
  ...picture,
  ...audible,
});
export const ImageClip = z.object({
  type: z.literal("image"),
  ...clipBase,
  assetId: id,
  ...picture,
});
export const AudioClip = z.object({
  type: z.literal("audio"),
  ...clipBase,
  ...sourced,
  ...audible,
});
export const TextClip = z.object({
  type: z.literal("text"),
  ...clipBase,
  ...visual,
  text: z.string().min(1).max(2000),
  style: TextStyle.prefault({}),
  animateIn: TextAnimation.default("none"),
  animateOut: TextAnimation.default("none"),
});
/** One caption cue. Its look comes from the track's `captionStyle`, so restyling is one edit. */
export const CaptionClip = z.object({
  type: z.literal("caption"),
  ...clipBase,
  words: z.array(CaptionWord).min(1).max(60),
  /** Where only this one stands, such as off a face. Without it, where its track says. */
  y: unit.optional(),
});
/** Motion graphic. `graphic` is validated by the graphics module, which owns its schema. */
export const GraphicClip = z.object({
  type: z.literal("graphic"),
  ...clipBase,
  ...visual,
  graphic: z.record(z.string(), z.unknown()),
  /**
   * How long the whole animation lasts, once a trim or split has cut its end off. null while the
   * clip shows all of it: then a new `durationMs` makes the animation itself longer or shorter.
   */
  lengthMs: durationMs.nullable().default(null),
});

export const Clip = z.discriminatedUnion("type", [
  VideoClip,
  ImageClip,
  AudioClip,
  TextClip,
  CaptionClip,
  GraphicClip,
]);
export type Clip = z.infer<typeof Clip>;
export type ClipInput = z.input<typeof Clip>;
export type ClipType = Clip["type"];
export type ClipOf<T extends ClipType> = Extract<Clip, { type: T }>;

export const TrackKind = z.enum(["visual", "audio"]);
/** What a track is for. Ducking lowers `music` under `voice`. */
export const TrackRole = z.enum(["main", "overlay", "captions", "voice", "music", "sfx"]);
export type TrackRole = z.infer<typeof TrackRole>;

export const Track = z.object({
  id,
  kind: TrackKind,
  role: TrackRole,
  name: z.string().max(100),
  muted: z.boolean().default(false),
  hidden: z.boolean().default(false),
  locked: z.boolean().default(false),
  gainDb: z.number().min(-60).max(24).default(0),
  captionStyle: CaptionStyle.nullable().default(null),
  /** Sorted by startMs, never overlapping. */
  clips: z.array(Clip).max(MAX_CLIPS).default([]),
});
export type Track = z.infer<typeof Track>;
export type TrackInput = z.input<typeof Track>;

export const AssetKind = z.enum(["video", "image", "audio"]);
export type AssetKind = z.infer<typeof AssetKind>;

/** The part of an asset that editing and drawing need. File locations stay in the database. */
export const AssetRef = z.object({
  id,
  kind: AssetKind,
  name: z.string().max(300),
  /** null for images. */
  durationMs: z.number().int().min(0).nullable(),
  width: z.number().int().min(0).nullable(),
  height: z.number().int().min(0).nullable(),
  hasAudio: z.boolean(),
});
export type AssetRef = z.infer<typeof AssetRef>;

export const Canvas = z.object({
  width: z.number().int().min(16).max(7680).multipleOf(2),
  height: z.number().int().min(16).max(7680).multipleOf(2),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]),
  background: Color,
  /** Nobody has chosen the shape yet, so the first picture may. Choosing a size turns it off. */
  auto: z.boolean().optional(),
});
export type Canvas = z.infer<typeof Canvas>;

export const Ducking = z.object({
  enabled: z.boolean().default(true),
  /** How far music drops while someone speaks. */
  amountDb: z.number().min(-40).max(0).default(-14),
  attackMs: z.number().int().min(0).max(3000).default(200),
  releaseMs: z.number().int().min(0).max(5000).default(500),
});
export type Ducking = z.infer<typeof Ducking>;

/** A named point on the timeline where a scene begins. It lasts until the next marker. */
export const Marker = z.object({
  id,
  atMs: ms,
  name: z.string().max(200),
  notes: z.string().max(4000).default(""),
});
export type Marker = z.infer<typeof Marker>;

export const ProjectDoc = z.object({
  schema: z.literal(1),
  canvas: Canvas,
  /** Drawn first to last: the last track is on top. */
  tracks: z.array(Track).max(MAX_TRACKS),
  assets: z.record(z.string(), AssetRef),
  markers: z.array(Marker).max(MAX_MARKERS),
  audio: z.object({ masterGainDb: z.number().min(-60).max(24), ducking: Ducking }),
});
export type ProjectDoc = z.infer<typeof ProjectDoc>;
