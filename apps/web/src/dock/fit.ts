import { type AssetRef, clipEnd, type OpInput, type ProjectDoc } from "@picassio/core";

/** Shapes a project can take from its first picture. */
const SHAPES = [
  ["9:16", 1080, 1920],
  ["16:9", 1920, 1080],
  ["1:1", 1080, 1080],
  ["4:5", 1080, 1350],
] as const;

/** Music added this close to the end starts at the beginning instead. */
const NEAR_END_MS = 1000;

/** Sound is never cut shorter than this. A sliver could not be heard, seen, or grabbed. */
const LEAST_SOUND_MS = 1000;

export const picturesEnd = (doc: ProjectDoc) =>
  Math.max(
    0,
    ...doc.tracks
      .filter((t) => t.kind === "visual" && t.role !== "captions" && t.clips.length)
      .map((t) => clipEnd(t.clips.at(-1)!)),
  );

/** Where music goes when it is added at `atMs`: at the end of the video nobody would hear it. */
export function musicStart(doc: ProjectDoc, atMs: number): number {
  const end = picturesEnd(doc);
  return end > 0 && atMs > end - NEAR_END_MS ? 0 : atMs;
}

/**
 * Finishes the edits that add an asset: the first picture gives a new project its shape, and sound
 * ends with the picture. `notice` tells the person what they did not ask for. `askedMs` is where they
 * wanted it.
 */
export function fitIn(
  doc: ProjectDoc,
  asset: AssetRef,
  ops: OpInput[],
  askedMs = 0,
): { ops: OpInput[]; notice: string | null } {
  const added = ops.find((op) => op.type === "clip.add");
  if (!added) return { ops, notice: null };
  return added.clip.type === "audio"
    ? endWithPicture(doc, ops, added, askedMs)
    : takeShape(doc, asset, ops);
}

/** The shape a project without clips takes from a picture, for as long as nobody has chosen one. */
export function takeShape(
  doc: ProjectDoc,
  { kind, width, height }: Pick<AssetRef, "kind" | "width" | "height">,
  ops: OpInput[] = [],
) {
  const { canvas, tracks } = doc;
  if (!canvas.auto || !width || !height || tracks.some((t) => t.clips.length))
    return { ops, notice: null };
  const distance = ([, w, h]: (typeof SHAPES)[number]) =>
    Math.abs(Math.log(w / h / (width / height)));
  const [name, w, h] = SHAPES.reduce((a, b) => (distance(b) < distance(a) ? b : a));
  if (w * canvas.height === h * canvas.width) return { ops, notice: null };
  // Still nobody's choice, so another first clip may change it again.
  const shape: OpInput = { type: "project.update", canvas: { width: w, height: h, auto: true } };
  const what = kind === "image" ? "picture" : "video";
  return { ops: [shape, ...ops], notice: `Project set to ${name} to match your ${what}.` };
}

type AddClip = Extract<OpInput, { type: "clip.add" }>;

function endWithPicture(doc: ProjectDoc, ops: OpInput[], added: AddClip, askedMs: number) {
  const { clip, trackId } = added;
  const role = [
    ...doc.tracks,
    ...ops.flatMap((op) => (op.type === "track.add" ? [op.track] : [])),
  ].find((t) => t.id === trackId)?.role;
  const roomMs = picturesEnd(doc) - clip.startMs;
  const moved = role === "music" && clip.startMs === 0 && askedMs > 0;
  // Cutting a voice would lose words.
  const durationMs = Math.max(roomMs, LEAST_SOUND_MS);
  if (role === "voice" || roomMs <= 0 || clip.durationMs <= durationMs) {
    const notice = moved ? "Music starts at 0:00, because the playhead was at the end." : null;
    return { ops, notice };
  }
  const shorter = { ...added, clip: { ...clip, durationMs } };
  const what = role === "music" ? "Music" : "Sound";
  const how =
    durationMs > roomMs
      ? "was cut to 1 second, because your video ends here"
      : `${moved ? "starts at 0:00 and ends" : "was cut to end"} with your video`;
  return {
    ops: ops.map((op) => (op === added ? shorter : op)),
    notice: `${what} ${how}. Drag its end to make it longer.`,
  };
}
