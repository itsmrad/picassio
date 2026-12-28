import { type Evidence, type Measures, measure } from "../fields.ts";
import { toHex } from "./color.ts";
import { clamp, median, mostCommon, quantile } from "./numbers.ts";
import { type Scan, TEXT_FPS } from "./scan.ts";
import { colorDistance, type Rgb, type TextBlock } from "./text.ts";

/** Turns the lettering seen frame by frame into a caption style and a count of other titles. */

interface Seen {
  atMs: number;
  block: TextBlock;
}
/** The same words staying in the same place. */
interface Cue {
  startMs: number;
  endMs: number;
  seen: Seen[];
}

const STEP_MS = 1000 / TEXT_FPS;

export function readCaptions(scans: Scan[], videoFields: { totalMs: number }): Measures {
  const places = groupByPlace(scans.flatMap((s) => s.text));
  const tracks = places.map((seen) => ({ seen, cues: findCues(seen) }));
  const captions = tracks
    .filter((t) => looksLikeCaptions(t.cues, t.seen.length * STEP_MS, videoFields.totalMs))
    .sort((a, b) => b.seen.length - a.seen.length)[0];
  const titles = tracks.filter((t) => t !== captions).flatMap((t) => t.cues.filter(isTitle));
  const opening = [...(captions?.cues.filter(lasts) ?? []), ...titles].filter(
    (cue) => cue.startMs < 2500,
  );
  return {
    "hook.text": measure(opening.length > 0, 0.7, moments(opening).slice(0, 1)),
    ...(captions ? describeCaptions(captions.cues.filter(lasts)) : {}),
    "captions.on": captions ? measure(true, 0.85, moments(captions.cues)) : measure(false, 0.6),
    "text.perMin": measure((titles.length * 60_000) / videoFields.totalMs, 0.4, moments(titles)),
    ...(titles.length && {
      "text.size": measure(median(titles.map((t) => middle(t).block.letter)), 0.5, moments(titles)),
    }),
  };
}

const lasts = (cue: Cue) => cue.endMs - cue.startMs >= 2 * STEP_MS;
/** Long enough to read, and laid over the picture. */
const isTitle = (cue: Cue) => cue.endMs - cue.startMs >= 700 && standsStill(cue);
/**
 * Lettering that is part of the scene, and texture that looks like it, moves with the picture, if
 * only a little. Lettering laid over it stands still once it has appeared.
 */
function standsStill({ seen }: Cue): boolean {
  const settled = seen.slice(Math.floor(seen.length / 3)).map(({ block }) => block);
  const steps = settled.slice(1).map((b, i) => {
    const a = settled[i]!;
    return Math.hypot((b.x0 + b.x1 - a.x0 - a.x1) / 2, b.y - a.y);
  });
  return steps.length > 0 && median(steps) < 0.0012;
}
const middle = (cue: Cue) => cue.seen[Math.floor(cue.seen.length / 2)]!;
const moments = (cues: Cue[]): Evidence[] =>
  [0.1, 0.4, 0.7].flatMap((q) => {
    const cue = cues[Math.floor(cues.length * q)];
    return cue ? [{ atMs: middle(cue).atMs }] : [];
  });

/** Lettering at about the same height on screen, of about the same size, belongs together. */
function groupByPlace(frames: Scan["text"]): Seen[][] {
  const all = frames.flatMap(({ atMs, blocks }) => blocks.map((block) => ({ atMs, block })));
  const places: Array<{ y: number; letter: number; seen: Seen[] }> = [];
  for (const seen of all) {
    const { y, letter } = seen.block;
    const place = places.find(
      (p) =>
        Math.abs(p.y - y) < 0.06 && Math.max(p.letter, letter) < 1.6 * Math.min(p.letter, letter),
    );
    if (place) {
      place.seen.push(seen);
      place.y += (y - place.y) / Math.min(place.seen.length, 20);
      place.letter += (letter - place.letter) / Math.min(place.seen.length, 20);
    } else places.push({ y, letter, seen: [seen] });
  }
  return places.filter((p) => p.seen.length >= 2).map((p) => p.seen);
}

function findCues(seen: Seen[]): Cue[] {
  const cues: Cue[] = [];
  for (const one of seen) {
    const cue = cues.at(-1);
    const last = cue?.seen.at(-1);
    if (cue && last && last.atMs === one.atMs) continue;
    if (cue && last && one.atMs - last.atMs <= 2.5 * STEP_MS && sameWords(last.block, one.block)) {
      cue.seen.push(one);
      cue.endMs = one.atMs + STEP_MS;
    } else cues.push({ startMs: one.atMs, endMs: one.atMs + STEP_MS, seen: [one] });
  }
  return cues;
}

/** Compares where words begin and end, measured from the middle, so growing text still matches. */
function sameWords(a: TextBlock, b: TextBlock): boolean {
  if (a.lines !== b.lines) return false;
  if (Math.abs(a.words.length - b.words.length) > 1) return false;
  const size = b.letter / a.letter;
  const center = (block: TextBlock) => (block.x0 + block.x1) / 2;
  const edges = (block: TextBlock, by: number) =>
    block.words.flatMap((w) => [(w.x0 - center(block)) * by, (w.x1 - center(block)) * by]);
  const [ea, eb] = [edges(a, size), edges(b, 1)];
  const near = eb.filter((x) => ea.some((y) => Math.abs(x - y) < 0.009)).length;
  return near / eb.length > 0.7;
}

/** Captions change every few moments and are there for a good part of the video. */
function looksLikeCaptions(cues: Cue[], seenMs: number, totalMs: number): boolean {
  const real = cues.filter(lasts);
  if (real.length < 3 || seenMs < totalMs * 0.2) return false;
  const typical = median(real.map((c) => c.endMs - c.startMs));
  const centers = real.map((c) => (middle(c).block.x0 + middle(c).block.x1) / 2);
  const steady = quantile(centers, 0.8) - quantile(centers, 0.2) < 0.12;
  const readable = real.filter((c) => c.seen.length >= 4);
  const laidOver = readable.filter(standsStill).length >= readable.length * 0.6;
  return typical < 4500 && steady && laidOver;
}

function describeCaptions(cues: Cue[]): Measures {
  const settled = cues.map((c) => middle(c).block);
  const all = cues.flatMap((c) => c.seen.map((s) => s.block));
  const sure = clamp(0.5 + cues.length / 40, 0, 0.9);
  const where = moments(cues);
  const main = usualColor(all.flatMap((b) => b.words.map((w) => w.color)));
  const highlight = readHighlight(cues, main);
  const outlined = all.filter((b) => b.outline).length / all.length;
  const boxes = all.flatMap((b) => (b.box ? [b.box] : []));
  const box = boxes.length > all.length * 0.6 ? usualColor(boxes) : null;
  const animation = readAnimation(cues);
  const capitals = settled.filter((b) => b.uppercase).length / settled.length;
  return {
    "captions.y": measure(median(settled.map((b) => b.y)), sure, where),
    "captions.size": measure(median(settled.map((b) => b.letter)), sure, where),
    "captions.color": measure(toHex(main), sure, where),
    "captions.outline": measure(
      outlined > 0.5 ? "#000000" : null,
      0.5 + Math.abs(outlined - 0.5) * 0.6,
    ),
    "captions.box": measure(box ? toHex(box) : null, 0.6),
    "captions.uppercase": measure(capitals > 0.5, 0.4 + Math.abs(capitals - 0.5)),
    "captions.wordsPerCue": measure(median(settled.map((b) => b.words.length)), sure * 0.8, where),
    "captions.highlight": measure(highlight.kind, highlight.sure, highlight.evidence),
    ...(highlight.color && {
      "captions.highlightColor": measure(
        toHex(highlight.color),
        highlight.sure,
        highlight.evidence,
      ),
    }),
    "captions.animation": animation,
  };
}

/** The colour most of the others are close to. */
function usualColor(colors: Rgb[]): Rgb {
  const sample = colors.filter((_, i) => i % Math.ceil(colors.length / 200) === 0);
  let best = { near: [] as Rgb[] };
  for (const color of sample) {
    const near = sample.filter((other) => colorDistance(color, other) < 40);
    if (near.length > best.near.length) best = { near };
  }
  return [0, 1, 2].map((c) => median(best.near.map((color) => color[c]!))) as Rgb;
}

interface Standing {
  atMs: number;
  how: "box" | "pop" | "karaoke" | "color";
  color: Rgb;
}

function readHighlight(cues: Cue[], main: Rgb) {
  const frames = cues.flatMap((c) => c.seen).filter((s) => s.block.words.length > 1);
  const standing = frames.flatMap(({ atMs, block }): Standing[] => {
    const { words } = block;
    const different = words.map((w) => colorDistance(w.color, main) > 80);
    const boxed = words.map((w) => w.box !== null && !block.box);
    const count = different.filter(Boolean).length;
    const alone = boxed.filter(Boolean).length;
    if (alone === 1 && words.length > 1) {
      const word = words[boxed.indexOf(true)]!;
      return [{ atMs, how: "box", color: word.box! }];
    }
    if (count === 0 || count === words.length) return [];
    const word = words[different.indexOf(true)]!;
    const others = median(words.filter((_, i) => !different[i]).map((w) => w.height));
    const fromStart = different.slice(0, count).every(Boolean);
    const how = word.height > others * 1.12 ? "pop" : count > 1 && fromStart ? "karaoke" : "color";
    return [{ atMs, how, color: word.color }];
  });
  const part = frames.length ? standing.length / frames.length : 0;
  if (part < 0.3) return { kind: "none" as const, sure: frames.length ? 0.6 : 0.2, evidence: [] };
  const karaoke = standing.filter((s) => s.how === "karaoke").length / standing.length > 0.25;
  const kind = karaoke ? "karaoke" : mostCommon(standing.map((s) => s.how))!.value;
  return {
    kind,
    color: usualColor(standing.map((s) => s.color)),
    sure: clamp(0.4 + part / 2),
    evidence: standing.slice(0, 3).map(({ atMs }) => ({ atMs })),
  };
}

/** Compares how a cue looks when it first shows with how it looks once it has settled. */
function readAnimation(cues: Cue[]): NonNullable<Measures["captions.animation"]> {
  const kinds = cues
    .filter((c) => c.seen.length >= 3)
    .map((cue) => {
      const [first, last] = [cue.seen[0]!.block, middle(cue).block];
      if (Math.abs(first.letter / last.letter - 1) > 0.1) return "pop" as const;
      if (first.y - last.y > last.letter * 0.18) return "rise" as const;
      if (Math.abs(first.x0 + first.x1 - last.x0 - last.x1) > 0.03) return "slide" as const;
      return "none" as const;
    });
  // Cues that keep gaining one word show the sentence word by word.
  const growing = cues
    .slice(1)
    .filter((c, i) => middle(c).block.words.length === middle(cues[i]!).block.words.length + 1);
  if (cues.length > 4 && growing.length / cues.length > 0.45) return measure("words", 0.6);
  const moving = kinds.filter((k) => k !== "none");
  const usual = moving.length > kinds.length * 0.35 ? mostCommon(moving)! : null;
  // Ten pictures a second miss the quickest animations.
  return measure(usual?.value ?? "none", usual ? 0.5 : 0.3);
}
