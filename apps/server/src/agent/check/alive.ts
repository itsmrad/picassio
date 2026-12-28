import { type Clip, clipEnd, type ProjectDoc, projectDurationMs, type Range } from "@picassio/core";
import { TEMPLATES } from "@picassio/graphics";
import { sec, span } from "../time.ts";
import { type Fault, type Frame, isEmpty, runs, shownClips } from "./faults.ts";
import { isOver } from "./moments.ts";

/** Whether somebody speaks in a film, and whether enough happens in it. */

/** The user's own words for a film in which nobody speaks. */
const NO_VOICE =
  /\b(no|without|remove|skip|minus)\b[^.!?\n]{0,20}\b(voice|voice-?over|narrat\w*|speech|talking|speaking)\b|\b(silent (video|film|reel|clip)|music only|only music|just music|to (the )?music)\b|\bohne (stimme|sprecher)\b|\b(bina|बिना) (awa+z|आवाज़?)/iu;

export interface Speaking {
  /** Somebody is heard, or a voice lies on the timeline. */
  isHeard: boolean;
  /** What the user wrote, or undefined for a program that has no messages of a user. */
  given: string | undefined;
  /** The user's own files, by id. */
  own: Set<string>;
  /** A voice can be made with what is connected. */
  canSpeak: boolean;
}

/** Fails a film made from a message in which nobody speaks. Photos and footage of the user go to music. */
export function voiceFaults(doc: ProjectDoc, { isHeard, given, own, canSpeak }: Speaking): Fault[] {
  if (isHeard || given === undefined || NO_VOICE.test(given)) return [];
  const clips = shownClips(doc);
  const lengthOf = (some: Clip[]) => some.reduce((sum, clip) => sum + clip.durationMs, 0);
  const isOwn = (clip: Clip) => "assetId" in clip && own.has(clip.assetId);
  if (!clips.length || lengthOf(clips.filter(isOwn)) > lengthOf(clips) / 2) return [];
  return [
    {
      atMs: 0,
      what: canSpeak
        ? "Nobody speaks in this film."
        : "Nobody speaks in this film, because no voice can be made here yet. A key for a voice, under Settings, Your keys, changes that.",
      fix: canSpeak
        ? "Write what is said, make the voice with generate_media, and give each picture the length of its sentence."
        : "Nothing repairs this here, so go on with the rest. Say it plainly in your answer.",
      isSure: true,
    },
  ];
}

/** The longest that one picture may stay as it is, at the start, for photos, and everywhere else. */
const LONGEST = { opening: 1500, photo: 3000, rest: 2500 };
const OPENING_UNTIL_MS = 6000;
/** Times in a project are never exact to the frame. */
const SLACK_MS = 150;

/** When the parts of a graphic arrive, as `Stage.moment` places them. */
function arrivals(clip: Clip): number[] {
  if (clip.type !== "graphic") return [];
  const { template, content, beats } = clip.graphic as {
    template: string;
    content: unknown;
    beats?: number[];
  };
  if (beats?.length) return beats.map((ms) => clip.startMs + ms);
  const count = Object.hasOwn(TEMPLATES, template)
    ? (TEMPLATES[template]!.items?.(content).length ?? 0)
    : 0;
  const first = Math.min(450, clip.durationMs * 0.2);
  const last = Math.max(first, clip.durationMs - Math.max(1300, clip.durationMs * 0.28));
  return Array.from(
    { length: count },
    (_, i) => clip.startMs + first + (count < 2 ? 0 : ((last - first) * i) / (count - 1)),
  );
}

/** What fills the frame, for telling whether two shots in a row look alike. */
function framingOf(clip: Clip): string {
  if (clip.type === "graphic") {
    const { template, variant } = clip.graphic as { template: string; variant?: string };
    // A drawing is another picture each time.
    return template === "drawing" ? clip.id : `${template} ${variant ?? ""}`;
  }
  if (clip.type !== "video" && clip.type !== "image") return clip.id;
  const { x, y, scale } = clip.transform;
  const from = clip.type === "video" ? clip.inMs : 0;
  return [clip.assetId, from, x, y, scale].join(" ");
}

/** Pictures that stay too long without anything new. Reads only the project, so it is instant. */
export function stillFaults(doc: ProjectDoc, own: Set<string> = new Set()): Fault[] {
  const length = projectDurationMs(doc);
  const clips = shownClips(doc);
  const events = [
    ...new Set([0, length, ...clips.flatMap((c) => [c.startMs, clipEnd(c), ...arrivals(c)])]),
  ]
    .filter((ms) => ms >= 0 && ms <= length)
    .sort((a, b) => a - b);
  const long = events.slice(1).flatMap((to, i): Range[] => {
    const from = events[i]!;
    const there = clips.filter((c) => isOver(c, from));
    // Filmed pictures move by themselves, which only the drafts can tell.
    if (!there.length || there.some((c) => c.type === "video")) return [];
    const isPhoto = there.some((c) => "assetId" in c && own.has(c.assetId));
    const isLong = isPhoto
      ? to - from > LONGEST.photo + SLACK_MS
      : to - from > LONGEST.rest + SLACK_MS ||
        Math.min(to, OPENING_UNTIL_MS) - from > LONGEST.opening + SLACK_MS;
    return isLong ? [[from, to]] : [];
  });
  const main = doc.tracks.find((t) => t.role === "main")?.clips ?? [];
  const alike = main.filter((clip, i) => i > 0 && framingOf(clip) === framingOf(main[i - 1]!));
  return [
    ...(long.length
      ? [
          {
            atMs: long[0]![0],
            what: `Nothing new happens for too long: ${listOf(long)}.`,
            fix: "Let something happen at least every 2.5s, and every 1.5s in the first 6s: another picture, a closer one, or a next step in the drawing.",
            isSure: true,
          },
        ]
      : []),
    ...(alike.length
      ? [
          {
            atMs: alike[0]!.startMs,
            what: `The picture is built like the one before it at ${firstOf(alike.map((c) => `${sec(c.startMs)}s`))}.`,
            fix: "Never use the same kind of picture twice in a row: change the framing, the template, or the picture.",
            isSure: true,
          },
        ]
      : []),
  ];
}

/** Less of a picture than this in motion is not seen on a phone. */
const LEAST_MOVED = 0.004;
/** A rest before a punchline is meant. Longer is a slide. */
const REST_MS = 1000;

/** Where nothing moves, as measured in the small pictures of `sweep`. */
export function movementFaults(frames: Frame[], fps: number, doc: ProjectDoc): Fault[] {
  const at = (i: number) => Math.round((i * 1000) / fps);
  const clips = shownClips(doc);
  // Where there is no picture at all, that is what is wrong.
  const rests = runs(
    frames.map((frame, i) => i > 0 && !isEmpty(frame) && frame.moved < LEAST_MOVED),
  )
    .map(([from, to]): Range => [at(from - 1), at(to)])
    // Somebody who only moves their lips moves little of a small picture.
    .filter(([a]) => !clips.some((c) => c.type === "video" && isOver(c, a)))
    .filter(([a, b]) => b - a > REST_MS);
  if (!rests.length) return [];
  return [
    {
      atMs: rests[0]![0],
      what: `Nothing moves: ${listOf(rests)}.`,
      fix: "Let the thing itself move there, not only the words, or end the shot sooner. A photo can have a slow_zoom.",
      isSure: true,
    },
  ];
}

const firstOf = (all: string[]) =>
  `${all.slice(0, 5).join(", ")}${all.length > 5 ? ` and ${all.length - 5} more times` : ""}`;
const listOf = (ranges: Range[]) => firstOf(ranges.map(([a, b]) => `${span(a, b)}s`));
