import { CaptionStyle, Color, TextAnimation, TransitionType } from "@picassio/core";
import { z } from "zod";

/**
 * Everything a style is made of. This table is the only place that says which fields exist: the
 * analyser fills them in, the user edits them, `applyStyle` acts on them, and `distance` compares
 * them. Fractions of a size are fractions of the frame's height, unless the label says otherwise.
 */

const share = z.number().min(0).max(1);
const count = z.number().min(0);
const words = z.string().max(400);

/** How values from several examples become one. */
export type Combine = "median" | "vote" | "mix" | "curve" | "palette" | "first";

interface Field<T extends z.ZodType = z.ZodType> {
  label: string;
  schema: T;
  combine: Combine;
  /** Numbers this far apart count as completely different. */
  far?: number;
  /** How much the field matters when two styles are compared. 0 leaves it out. */
  weight: number;
}
const field = <T extends z.ZodType>(
  label: string,
  schema: T,
  combine: Combine,
  weight: number,
  far?: number,
): Field<T> => ({ label, schema, combine, weight, far });

export const CutKind = z.enum(["cut", ...TransitionType.options]);
export type CutKind = z.infer<typeof CutKind>;

export const FIELDS = {
  "format.aspect": field("Shape", z.enum(["16:9", "9:16", "1:1", "4:5", "other"]), "vote", 1.3),

  "pace.shotMs": field("Typical shot length", count, "median", 1.5, 1500),
  "pace.longShotMs": field("Longest usual shot", count, "median", 0.5, 4000),
  "pace.variety": field("Variety of shot lengths", count, "median", 0.4, 0.8),
  /** Ten equal parts of the video. 1 is the typical shot length, 0.5 is twice as fast. */
  "pace.curve": field("Pace from start to end", z.array(count).length(10), "curve", 0.8, 1),
  "pace.onBeat": field("Cuts on the beat", share, "median", 0.5, 0.5),

  "cuts.mix": field("Kinds of cut", z.partialRecord(CutKind, share), "mix", 1),
  "cuts.transitionMs": field("Transition length", count, "median", 0.4, 500),
  "cuts.jump": field("Jump cuts", share, "median", 0.6, 0.6),

  "zoom.punchesPerMin": field("Punch-ins a minute", count, "median", 1, 8),
  "zoom.punchScale": field("Punch-in size", z.number().min(1).max(4), "median", 0.4, 0.3),
  /** Percent bigger each second, on shots that drift. Negative moves away. */
  "zoom.drift": field("Slow zoom speed", z.number().min(-50).max(50), "median", 0.4, 4),
  "zoom.driftShare": field("Shots with a slow zoom", share, "median", 0.6, 0.6),
  "camera.mix": field(
    "Camera movement",
    z.partialRecord(z.enum(["still", "pan", "zoom", "shaky"]), share),
    "mix",
    0.5,
  ),

  "captions.on": field("Captions", z.boolean(), "vote", 1.3),
  "captions.y": field("Caption height on screen", share, "median", 1, 0.3),
  "captions.size": field("Caption letter height", share, "median", 1, 0.03),
  "captions.color": field("Caption colour", Color, "palette", 0.8),
  "captions.outline": field("Caption outline", Color.nullable(), "palette", 0.4),
  "captions.box": field("Box behind captions", Color.nullable(), "palette", 0.5),
  "captions.uppercase": field("Captions in capitals", z.boolean(), "vote", 0.4),
  "captions.wordsPerCue": field("Words at a time", z.number().min(1).max(20), "median", 1, 4),
  "captions.highlight": field(
    "Spoken word stands out by",
    CaptionStyle.shape.highlight.unwrap(),
    "vote",
    0.6,
  ),
  "captions.highlightColor": field("Highlight colour", Color, "palette", 0.5),
  "captions.animation": field("Captions appear with", TextAnimation, "vote", 0.4),

  "text.perMin": field("Titles and labels a minute", count, "median", 0.6, 10),
  "text.size": field("Title letter height", share, "median", 0.3, 0.06),
  "text.face": field(
    "Lettering",
    z.enum(["sans", "rounded", "condensed", "serif", "handwritten", "display", "mono"]),
    "vote",
    0.7,
  ),

  "color.palette": field("Main colours", z.array(Color).min(1).max(8), "palette", 1),
  "color.brightness": field("Brightness", share, "median", 0.8, 0.3),
  "color.contrast": field("Contrast", share, "median", 0.8, 0.4),
  "color.saturation": field("Colour strength", share, "median", 0.8, 0.3),
  "color.warmth": field("Warmth", z.number().min(-1).max(1), "median", 0.7, 0.2),
  "color.grain": field("Grain", share, "median", 0.3, 0.4),
  "color.vignette": field("Dark corners", share, "median", 0.3, 0.5),

  "frame.layout": field(
    "Layout",
    z.enum(["one person talking", "split screen", "footage", "drawings", "slides", "screen"]),
    "vote",
    0.7,
  ),
  "frame.subjectSize": field("Size of the person or character", share, "median", 0.4, 0.4),
  "frame.subjectX": field("Person or character, left to right", share, "median", 0.3, 0.3),

  "voice.share": field("Part of the video with speech", share, "median", 0.6, 0.5),
  "voice.wordsPerMin": field("Speaking pace", count, "median", 1, 60),
  "voice.pauseMs": field("Usual pause", count, "median", 0.8, 500),
  "voice.longPauseMs": field("Longest usual pause", count, "median", 0.6, 1000),

  "music.on": field("Music", z.boolean(), "vote", 0.8),
  "music.bpm": field("Music tempo", z.number().min(40).max(220), "median", 0.8, 30),
  "music.underVoiceDb": field("Music below the voice", count, "median", 0.8, 12),
  "music.duckDb": field("Music dips under speech by", count, "median", 0.5, 12),
  "sound.loudness": field("Loudness", z.number().min(-70).max(0), "median", 0.5, 8),
  "sound.range": field("Quiet to loud", count, "median", 0.3, 10),
  "sound.hitsOnCuts": field("Cuts with a sound effect", share, "median", 0.5, 0.5),

  "effects.perMin": field("Changes on screen a minute", count, "median", 0.8, 40),

  "hook.kind": field(
    "How it opens",
    z.enum(["question", "claim", "surprise", "preview", "story", "title", "other"]),
    "vote",
    0.6,
  ),
  "hook.cuts": field("Cuts in the first 3 seconds", count, "median", 0.6, 3),
  "hook.text": field("Text in the first 3 seconds", z.boolean(), "vote", 0.5),
  "hook.speechAtMs": field("First word", count, "median", 0.4, 1500),

  "story.beats": field("Order of parts", z.array(z.string().max(80)).max(12), "first", 0),
  "story.tone": field("Tone", words, "first", 0),
  "story.energy": field("Energy, 1 to 5", z.number().min(1).max(5), "median", 0.4, 3),
  "story.writing": field("How the script is written", words, "first", 0),
  "story.callToAction": field("Asks viewers to act", z.boolean(), "vote", 0.2),

  "look.kind": field("Made with", z.enum(["filmed", "animated", "mixed", "screen"]), "vote", 1),
  "look.lineWeight": field("Outline thickness", share, "median", 0.7, 0.006),
  "look.lineColor": field("Outline colour", Color, "palette", 0.3),
  "look.fill": field("Fills", z.enum(["flat", "gradient", "textured", "none"]), "vote", 0.6),
  "look.background": field("Backgrounds", z.enum(["plain", "simple", "detailed"]), "vote", 0.6),
  /** 12 means each drawing is held for two frames of a 24 fps video. */
  "look.drawingsPerSecond": field(
    "Drawings a second",
    z.number().min(0).max(60),
    "median",
    0.5,
    18,
  ),
  "look.easing": field("Movement", z.enum(["linear", "in", "out", "inOut", "spring"]), "vote", 0.3),
  "look.headsTall": field("Character height in heads", z.number().min(1).max(10), "median", 0.4, 3),
  "look.characters": field("How characters are drawn", words, "first", 0),
} satisfies Record<string, Field>;

export type FieldKey = keyof typeof FIELDS;
export const FIELD_KEYS = Object.keys(FIELDS) as FieldKey[];
export type FieldValue<K extends FieldKey> = z.infer<(typeof FIELDS)[K]["schema"]>;
export type StyleValues = { [K in FieldKey]?: FieldValue<K> };
/** Any text fits, so it may name somebody or quote a video. Every other value is a measurement. */
export const isFreeText = (key: FieldKey) =>
  ["any words", ["any words"]].some((text) => FIELDS[key].schema.safeParse(text).success);
export const describe = (key: FieldKey): Field => FIELDS[key];

/** A moment in an example that shows why a value was chosen. */
export interface Evidence {
  /** Which example, once examples are combined. */
  exampleId?: string;
  atMs: number;
  note?: string;
}
export interface Measure<T = unknown> {
  value: T;
  /** 0 is a guess, 1 is certain. */
  confidence: number;
  evidence: Evidence[];
}
export type Measures = { [K in FieldKey]?: Measure<FieldValue<K>> };

export const measure = <T>(value: T, confidence: number, evidence: Evidence[] = []) => ({
  value,
  confidence: Math.round(Math.min(1, Math.max(0, confidence)) * 100) / 100,
  evidence: evidence.slice(0, 5),
});
