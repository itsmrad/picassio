import {
  applyOps,
  type Canvas,
  type Clip,
  type ClipOf,
  clipEnd,
  newId,
  type Op,
  type ProjectDoc,
  sourceAfter,
  type Track,
} from "@picassio/core";
import {
  findPairs,
  findsNothing,
  type Move,
  type Pair,
  planCamera,
  type Size,
  windowSize,
} from "./camera.ts";
import type { Look } from "./look.ts";

export const ASPECTS = { "9:16": 9 / 16, "4:5": 4 / 5, "1:1": 1, "4:3": 4 / 3, "16:9": 16 / 9 };
export type Aspect = keyof typeof ASPECTS;
type PictureClip = ClipOf<"video"> | ClipOf<"image">;

const SECOND_PERSON = "Second person";

/** A clip has at most 200 keyframes per property, so busier ones are cut into pieces. */
const MOVES_PER_CLIP = 190;

/** Same quality, new shape: the shorter side stays as long as it was. */
export function canvasFor(canvas: Canvas, aspect: Aspect): Size {
  const short = Math.min(canvas.width, canvas.height);
  const even = (value: number) => 2 * Math.round(value / 2);
  const ratio = ASPECTS[aspect];
  return ratio < 1
    ? { width: short, height: even(short / ratio) }
    : { width: even(short * ratio), height: short };
}

/** Clips that fill the frame. Smaller pictures placed on top keep their place. */
export function clipsToReframe(doc: ProjectDoc): { clip: PictureClip; track: Track }[] {
  return doc.tracks
    .filter((track) => track.kind === "visual" && !track.locked && !track.hidden)
    .flatMap((track) =>
      track.clips
        .filter((clip): clip is PictureClip => clip.type === "video" || clip.type === "image")
        .filter((clip) => track.role === "main" || fillsFrame(clip))
        .map((clip) => ({ clip, track })),
    );
}

const fillsFrame = ({ transform: t }: PictureClip) =>
  t.fit === "cover" || (t.x === 0.5 && t.y === 0.5 && t.scale >= 1);

/** The part of the source a clip plays. An image has only one moment. */
export const sourceRange = (clip: PictureClip) =>
  clip.type === "image"
    ? { startMs: 0, endMs: 1 }
    : { startMs: clip.inMs, endMs: clip.inMs + clip.durationMs * clip.speed };

/**
 * Edits that give a project a new shape and keep the people in it in view. `looks` holds what was
 * seen in each asset; one that is missing is shown from its middle. `nobody` counts the clips that
 * lose a part of their picture and had nobody and nothing else to follow.
 */
export function reframeOps(
  original: ProjectDoc,
  looks: Map<string, Look>,
  options: { aspect: Aspect; people: "speaker" | "split" },
): { ops: Op[]; nobody: number } {
  const undoing = undoSplit(original);
  const doc = applyOps(original, undoing);
  const frame = canvasFor(doc.canvas, options.aspect);
  const ops: Op[] = [
    ...undoing,
    { type: "project.update", canvas: { width: frame.width, height: frame.height } },
    ...resizeText(doc, frame),
  ];
  const beside: Clip[] = [];
  let nobody = 0;
  for (const { clip } of clipsToReframe(doc)) {
    const asset = doc.assets[clip.assetId];
    if (!asset?.width || !asset.height) continue;
    const { crop } = clip.transform;
    const upright = {
      width: asset.width * (1 - crop.left - crop.right),
      height: asset.height * (1 - crop.top - crop.bottom),
    };
    const turns = quarterTurns(clip);
    const source = turns % 2 ? { width: upright.height, height: upright.width } : upright;
    /** `fit` measures the picture before it is turned, so a turned one needs another scale. */
    const scaleFor = (fit: "cover" | "contain") => {
      const size = ({ width, height }: Size) =>
        Math[fit === "cover" ? "max" : "min"](frame.width / width, frame.height / height);
      return size(source) / size(upright);
    };
    const look = inside(looks.get(clip.assetId) ?? { sights: [], cuts: [] }, crop);
    const window = windowSize(source, frame);
    // Filling a wide frame with a tall picture would leave only a slice of it.
    if (window.h < 0.5) {
      const middle = still({ x: 0.5, y: 0.5, zoom: scaleFor("contain") });
      ops.push(update(clip.id, { ...middle, fit: "contain", backdrop: "blur" }));
      continue;
    }
    const range = sourceRange(clip);
    if (Math.min(window.w, window.h) < 0.99 && findsNothing(look, range)) nobody++;
    const pairs =
      options.people === "split" && clip.type === "video" && !turns
        ? findPairs(look, range, source, frame).filter((p) => p.endMs - p.startMs >= 1000)
        : [];
    const moves = planCamera(asShown(look, clip), range, source, frame);
    for (const piece of cutUp(clip, moves, pairs, ops)) {
      if (piece.pair) {
        const [first, second] = piece.pair.people;
        ops.push(update(piece.id, half(first, "top", source, frame, crop)));
        beside.push({
          ...(clip as ClipOf<"video">),
          id: newId("clip"),
          startMs: piece.startMs,
          durationMs: piece.endMs - piece.startMs,
          inMs: sourceAfter(clip as ClipOf<"video">, piece.startMs - clip.startMs),
          muted: true,
          transitionIn: null,
          transform: {
            ...clip.transform,
            ...half(second, "bottom", source, frame, crop),
          } as PictureClip["transform"],
        });
      } else ops.push(update(piece.id, place(clip, piece.moves, source, frame, scaleFor("cover"))));
    }
  }
  if (beside.length) {
    const above = doc.tracks.findIndex((t) => t.role === "main") + 1;
    ops.push({
      type: "track.add",
      index: above,
      track: {
        id: newId("trk"),
        kind: "visual",
        role: "overlay",
        name: SECOND_PERSON,
        muted: false,
        hidden: false,
        locked: false,
        gainDb: 0,
        captionStyle: null,
        clips: beside,
      },
    });
  }
  return { ops, nobody };
}

/**
 * Takes an earlier split screen apart, so its tight crops are not mistaken for the person's own.
 * shortcut: a crop made before the split is lost, store it on the clip if people miss it.
 */
function undoSplit(doc: ProjectDoc): Op[] {
  const track = doc.tracks.find((t) => t.name === SECOND_PERSON && !t.locked);
  const main = doc.tracks.find((t) => t.role === "main");
  if (!track || !main || main.locked) return [];
  const whole = { crop: { left: 0, right: 0, top: 0, bottom: 0 } };
  const ops: Op[] = [];
  const halves = new Set<string>();
  for (const clip of main.clips) {
    if (clip.type !== "video") continue;
    const other = track.clips.filter(
      (c) =>
        c.type === "video" &&
        c.assetId === clip.assetId &&
        c.startMs < clipEnd(clip) &&
        clipEnd(c) > clip.startMs,
    );
    if (other.length) ops.push(update(clip.id, whole));
    for (const { id } of other) halves.add(id);
  }
  if (!halves.size) return [];
  // Anything else someone put on this track stays.
  if (halves.size === track.clips.length) ops.push({ type: "track.remove", trackId: track.id });
  else ops.push({ type: "clip.remove", clipIds: [...halves], ripple: "none" });
  return ops;
}

const update = (clipId: string, transform: Record<string, unknown>): Op => ({
  type: "clip.update",
  clipId,
  patch: { transform },
});

const toSource = (clip: PictureClip, atMs: number) =>
  clip.type === "image" ? 0 : clip.inMs + (atMs - clip.startMs) * clip.speed;
const toTimeline = (clip: PictureClip, sourceMs: number) =>
  clip.type === "image"
    ? clip.startMs
    : Math.round(clip.startMs + (sourceMs - clip.inMs) / clip.speed);

interface Piece {
  id: string;
  startMs: number;
  endMs: number;
  moves: Move[];
  pair?: Pair;
}

/** Splits a clip where the layout changes, or where one clip could not hold all its keyframes. */
function cutUp(clip: PictureClip, moves: Move[], pairs: Pair[], ops: Op[]): Piece[] {
  const edges = new Set<number>();
  for (const pair of pairs) edges.add(pair.startMs).add(pair.endMs);
  let held = 0;
  for (const move of moves) {
    if (++held <= MOVES_PER_CLIP) continue;
    edges.add(move.atMs);
    held = 1;
  }
  const cuts = [...edges]
    .map((sourceMs) => toTimeline(clip, sourceMs))
    .filter((at) => at > clip.startMs && at < clipEnd(clip))
    .sort((a, b) => a - b);
  const pieces: Piece[] = [];
  let id = clip.id;
  [...cuts, clipEnd(clip)].forEach((endMs, i) => {
    const startMs = i ? cuts[i - 1]! : clip.startMs;
    const here = moves.filter((m) => {
      const at = toTimeline(clip, m.atMs);
      // A glide that ends with the piece still belongs to it.
      return at >= startMs && (at < endMs || (at === endMs && !m.jump));
    });
    const before = moves.findLast((m) => toTimeline(clip, m.atMs) <= startMs);
    const first = here[0] && toTimeline(clip, here[0].atMs) === startMs;
    if (before && !first) here.unshift({ ...before, atMs: toSource(clip, startMs), jump: true });
    const middle = toSource(clip, (startMs + endMs) / 2);
    const pair = pairs.find((p) => p.startMs <= middle && p.endMs > middle);
    pieces.push({ id, startMs, endMs, moves: here, ...(pair && { pair }) });
    if (endMs < clipEnd(clip)) {
      id = newId("clip");
      ops.push({ type: "clip.split", clipId: pieces.at(-1)!.id, atMs: endMs, newClipId: id });
    }
  });
  return pieces;
}

const round = (value: number) => Math.round(value * 1e4) / 1e4;

function still(at: { x: number; y: number; zoom: number }) {
  return {
    x: round(at.x),
    y: round(at.y),
    scale: round(at.zoom),
    keyframes: { x: [], y: [], scale: [] },
  };
}

/** Where the clip has to sit so that each view is what the frame shows. */
function place(clip: PictureClip, moves: Move[], source: Size, frame: Size, scale: number) {
  const window = windowSize(source, frame);
  const spots = moves.map((move) => ({
    atMs: Math.max(
      0,
      // One millisecond early, because the first frame of a shot may be drawn just before its time.
      Math.round(clip.offsetMs + toTimeline(clip, move.atMs) - clip.startMs - (move.jump ? 1 : 0)),
    ),
    ease: move.jump ? ("hold" as const) : ("linear" as const),
    x: 0.5 + ((0.5 - move.x) * move.zoom) / window.w,
    y: 0.5 + ((0.5 - move.y) * move.zoom) / window.h,
    zoom: move.zoom * scale,
  }));
  const first = spots[0] ?? { x: 0.5, y: 0.5, zoom: scale };
  const whole = moves.some((move) => move.zoom < 0.99);
  const placed = { ...still(first), fit: "cover", backdrop: whole ? "blur" : "none" };
  if (spots.length < 2) return placed;
  const keyframes = (key: "x" | "y" | "zoom") =>
    spots.every((s) => Math.abs(s[key] - first[key]) < 1e-3)
      ? []
      : spots.map((s) => ({ atMs: s.atMs, value: round(s[key]), ease: s.ease }));
  return {
    ...placed,
    keyframes: { x: keyframes("x"), y: keyframes("y"), scale: keyframes("zoom") },
  };
}

/** One person in the top or bottom half of the frame. */
function half(
  person: { x: number; y: number; h: number },
  side: "top" | "bottom",
  source: Size,
  frame: Size,
  crop: PictureClip["transform"]["crop"],
) {
  const window = windowSize(source, { width: frame.width, height: frame.height / 2 });
  // A head and shoulders is about three faces high.
  const zoom = Math.min(2.2, Math.max(1, window.h / (person.h * 3)));
  const [w, h] = [window.w / zoom, window.h / zoom];
  const from = (centre: number, size: number) => Math.min(1 - size, Math.max(0, centre - size / 2));
  const left = from(person.x, w);
  const top = from(person.y + h * 0.08, h);
  const across = 1 - crop.left - crop.right;
  const down = 1 - crop.top - crop.bottom;
  return {
    ...still({ x: 0.5, y: side === "top" ? 0.25 : 0.75, zoom: 1 }),
    fit: "contain",
    backdrop: "none",
    crop: {
      left: round(crop.left + left * across),
      right: round(crop.right + (1 - left - w) * across),
      top: round(crop.top + top * down),
      bottom: round(crop.bottom + (1 - top - h) * down),
    },
  };
}

/** What was seen, as fractions of the part of the picture that the clip shows. */
function inside(look: Look, crop: PictureClip["transform"]["crop"]): Look {
  const w = 1 - crop.left - crop.right;
  const h = 1 - crop.top - crop.bottom;
  if (w === 1 && h === 1) return look;
  const move = <T extends { x: number; y: number; w: number; h: number }>(box: T): T => ({
    ...box,
    x: (box.x - crop.left) / w,
    y: (box.y - crop.top) / h,
    w: box.w / w,
    h: box.h / h,
  });
  const visible = (box: { x: number; y: number }) =>
    box.x > 0 && box.x < 1 && box.y > 0 && box.y < 1;
  return {
    cuts: look.cuts,
    sights: look.sights.map((s) => ({
      ...s,
      faces: s.faces.map(move).filter(visible),
      things: s.things.map(move).filter(visible),
    })),
  };
}

/** How often a clip is turned by 90 degrees to the right: 0 to 3. Smaller angles do not count. */
const quarterTurns = ({ transform }: PictureClip) =>
  ((Math.round(transform.rotation / 90) % 4) + 4) % 4;

/** What was seen, at the place where it is after the clip is mirrored and turned. */
function asShown(look: Look, clip: PictureClip): Look {
  const { flipX, flipY } = clip.transform;
  const turns = quarterTurns(clip);
  if (!flipX && !flipY && !turns) return look;
  const move = <T extends { x: number; y: number; w: number; h: number }>(box: T): T => {
    let { x, y, w, h } = box;
    if (flipX) x = 1 - x;
    if (flipY) y = 1 - y;
    for (let i = 0; i < turns; i++) [x, y, w, h] = [1 - y, x, h, w];
    return { ...box, x, y, w, h };
  };
  return {
    cuts: look.cuts,
    sights: look.sights.map((sight) => ({
      ...sight,
      faces: sight.faces.map(move),
      things: sight.things.map(move),
    })),
  };
}

/** Text is measured against the height, so a taller frame would make it far too wide. */
function resizeText(doc: ProjectDoc, frame: Size): Op[] {
  const size = ({ width, height }: Size) => Math.min(width, height) / height;
  // Halfway between the same width and the same height reads well in both shapes.
  const change = Math.sqrt(size(frame) / size(doc.canvas));
  if (Math.abs(change - 1) < 0.01) return [];
  const fit = (value: number) => round(Math.min(1, Math.max(0.005, value * change)));
  return doc.tracks
    .filter((track) => !track.locked)
    .flatMap((track): Op[] => [
      ...(track.captionStyle
        ? [
            {
              type: "track.update" as const,
              trackId: track.id,
              patch: {
                captionStyle: {
                  ...track.captionStyle,
                  text: { ...track.captionStyle.text, size: fit(track.captionStyle.text.size) },
                },
              },
            },
          ]
        : []),
      ...track.clips
        .filter((clip) => clip.type === "text")
        .map((clip) => ({
          type: "clip.update" as const,
          clipId: clip.id,
          patch: { style: { size: fit(clip.style.size) } },
        })),
    ]);
}
