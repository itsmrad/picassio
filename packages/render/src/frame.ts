import {
  type Clip,
  type ClipOf,
  clipEnd,
  frameMs,
  isActiveAt,
  type ProjectDoc,
  sourceTimeMs,
  type Track,
  type Transform,
} from "@picassio/core";
import { animated } from "./animate.ts";
import { captionStyleOf, drawCaption } from "./captions.ts";
import { type Ctx, drawBlurred, onLayer, type Source, stamp } from "./layers.ts";
import { drawPicture } from "./picture.ts";
import { drawTextClip } from "./text.ts";
import { drawTransition } from "./transitions.ts";

type PictureClip = ClipOf<"video"> | ClipOf<"image">;
type SeenClip = Exclude<Clip, { type: "audio" }>;

export interface FrameMedia {
  /** Decoded picture for a clip at this moment, or null while it is not loaded. */
  picture(clip: PictureClip, sourceMs: number): Picture | null;
}

export interface Picture {
  image: CanvasImageSource;
  width: number;
  height: number;
  /** True when no part is see-through. Drawing is much faster then. Leave it out when unsure. */
  opaque?: boolean;
}

/** What one track shows at a moment. During a transition there are two clips, or a gap and a clip. */
interface Showing {
  track: Track;
  clip: SeenClip;
  transition: { from: SeenClip | null; progress: number } | null;
}

function showingAt(doc: ProjectDoc, timeMs: number): Showing[] {
  const showing: Showing[] = [];
  for (const track of doc.tracks) {
    if (track.hidden || track.kind === "audio") continue;
    const index = track.clips.findIndex((c) => isActiveAt(c, timeMs));
    const clip = track.clips[index];
    if (!clip || clip.type === "audio") continue;
    let transition: Showing["transition"] = null;
    if (clip.type !== "caption" && clip.transitionIn) {
      const lengthMs = Math.min(clip.transitionIn.durationMs, clip.durationMs);
      const progress = Math.max(0, timeMs - clip.startMs) / lengthMs;
      if (progress < 1) {
        const before = track.clips[index - 1];
        const touches = before && clip.startMs - clipEnd(before) <= frameMs(doc.canvas);
        transition = { from: touches && before.type !== "audio" ? before : null, progress };
      }
    }
    showing.push({ track, clip, transition });
  }
  return showing;
}

/**
 * Every picture `drawFrame` will ask for at a moment, so a player or an export can decode them
 * first. During a transition the clip before is asked for past its end, up to the end of its file.
 */
export function picturesAt(
  doc: ProjectDoc,
  timeMs: number,
): Array<{ clip: PictureClip; sourceMs: number }> {
  return showingAt(doc, timeMs)
    .flatMap(({ clip, transition }) => (transition?.from ? [transition.from, clip] : [clip]))
    .filter((clip): clip is PictureClip => clip.type === "video" || clip.type === "image")
    .map((clip) => ({ clip, sourceMs: pictureTimeMs(doc, clip, timeMs) }));
}

function pictureTimeMs(doc: ProjectDoc, clip: PictureClip, timeMs: number): number {
  if (clip.type === "image") return 0;
  const wanted = Math.max(0, sourceTimeMs(clip, timeMs));
  const length = doc.assets[clip.assetId]?.durationMs;
  return length == null ? wanted : Math.min(wanted, Math.max(0, length - frameMs(doc.canvas)));
}

/**
 * Draws one frame of a project, filling `ctx.canvas`, which may have any size with the project's
 * aspect ratio. The same arguments always give the same picture.
 */
export function drawFrame(ctx: Ctx, doc: ProjectDoc, timeMs: number, media: FrameMedia): void {
  const { width, height } = doc.canvas;
  const scale = ctx.canvas.width / width;
  const frame: Frame = { doc, timeMs, media, scale };
  ctx.save();
  ctx.resetTransform();
  ctx.scale(scale, ctx.canvas.height / height);
  ctx.fillStyle = doc.canvas.background;
  ctx.fillRect(0, 0, width, height);
  for (const { track, clip, transition } of showingAt(doc, timeMs)) {
    if (transition && clip.type !== "caption" && clip.transitionIn) {
      const { from, progress } = transition;
      drawTransition(ctx, doc.canvas, clip.transitionIn.type, progress, {
        from: from && ((layer) => drawClip(layer, from, track, frame)),
        to: (layer) => drawClip(layer, clip, track, frame),
        toIsSolid: isSolid(ctx, clip, frame),
      });
    } else {
      drawClip(ctx, clip, track, frame);
    }
  }
  ctx.restore();
}

interface Frame {
  doc: ProjectDoc;
  timeMs: number;
  media: FrameMedia;
  scale: number;
}

function drawClip(ctx: Ctx, clip: SeenClip, track: Track, frame: Frame) {
  const { doc, scale } = frame;
  const { canvas } = doc;
  if (clip.type === "caption") {
    drawCaption(ctx, clip, captionStyleOf(track), canvas, scale, frame.timeMs - clip.startMs);
    return;
  }
  const localMs = Math.max(0, frame.timeMs - clip.startMs) + clip.offsetMs;
  const { transform } = clip;
  const alpha = Math.min(1, Math.max(0, animated(transform, "opacity", localMs)));
  if (alpha === 0) return;

  const look = {
    alpha,
    canvasHeight: canvas.height,
    frame: Math.round(frame.timeMs / frameMs(canvas)),
  };
  if (clip.type === "video" || clip.type === "image") {
    const picture = frame.media.picture(clip, pictureTimeMs(doc, clip, frame.timeMs));
    if (!picture) return;
    const box = boxOf(picture, transform, canvas);
    if (transform.backdrop === "blur") drawBackdrop(ctx, box.source, canvas, alpha);
    ctx.save();
    moveTo(ctx, transform, localMs, canvas);
    const fillsCanvas = picture.opaque === true && covers(ctx, box);
    drawPicture(ctx, { ...box, fillsCanvas }, clip.color, look);
    ctx.restore();
    return;
  }

  const paint = (target: Ctx) => {
    target.save();
    moveTo(target, transform, localMs, canvas);
    if (clip.type === "text") drawTextClip(target, clip, canvas, scale, localMs);
    else drawGraphicClip(target, clip, canvas);
    target.restore();
  };
  const recoloured = Object.values(clip.color).some((v) => v !== 0);
  if (!recoloured && alpha === 1) {
    paint(ctx);
    return;
  }
  // Flatten first, or the outline would show through half-visible letters.
  onLayer(ctx, paint, (layer) => {
    if (!recoloured) {
      stamp(ctx, layer, alpha);
      return;
    }
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    const source = { image: layer, x: 0, y: 0, width: layer.width, height: layer.height };
    drawPicture(ctx, { ...canvas, source, radius: 0, fillsCanvas: false }, clip.color, look);
    ctx.restore();
  });
}

/** The picture as it lies on the canvas, before it is moved. */
function boxOf(picture: Picture, transform: Transform, canvas: { width: number; height: number }) {
  const source = cropped(picture, transform);
  const ratio = [canvas.width / source.width, canvas.height / source.height] as const;
  const size = transform.fit === "cover" ? Math.max(...ratio) : Math.min(...ratio);
  return {
    source,
    width: source.width * size,
    height: source.height * size,
    radius: transform.radius,
  };
}

/** True when the clip hides everything under it. */
function isSolid(ctx: Ctx, clip: SeenClip, { doc, media, timeMs }: Frame): boolean {
  if (clip.type !== "video" && clip.type !== "image") return false;
  if (clip.transform.backdrop !== "none") return false;
  const localMs = Math.max(0, timeMs - clip.startMs) + clip.offsetMs;
  if (animated(clip.transform, "opacity", localMs) < 1) return false;
  const picture = media.picture(clip, pictureTimeMs(doc, clip, timeMs));
  if (!picture?.opaque) return false;
  ctx.save();
  moveTo(ctx, clip.transform, localMs, doc.canvas);
  const solid = covers(ctx, boxOf(picture, clip.transform, doc.canvas));
  ctx.restore();
  return solid;
}

/** True when an upright box, centred on the origin, reaches past every edge of the canvas. */
function covers(ctx: Ctx, box: { width: number; height: number; radius: number }): boolean {
  const { a, b, c, d, e, f } = ctx.getTransform();
  // A sum that lands a hair short of the edge still covers it.
  const hair = 0.01;
  const across = (Math.abs(a) * box.width) / 2 + hair;
  const down = (Math.abs(d) * box.height) / 2 + hair;
  const { width, height } = ctx.canvas;
  return (
    box.radius === 0 &&
    b === 0 &&
    c === 0 &&
    e <= across &&
    f <= down &&
    e + across >= width &&
    f + down >= height
  );
}

/** Puts the origin at the clip's centre, with its rotation, size, and flip. */
function moveTo(
  ctx: Ctx,
  transform: Transform,
  localMs: number,
  canvas: { width: number; height: number },
) {
  const value = (prop: "x" | "y" | "scale" | "rotation") => animated(transform, prop, localMs);
  const size = Math.max(0, value("scale"));
  ctx.translate(value("x") * canvas.width, value("y") * canvas.height);
  ctx.rotate((value("rotation") * Math.PI) / 180);
  ctx.scale(transform.flipX ? -size : size, transform.flipY ? -size : size);
}

function cropped(picture: Picture, { crop }: Transform): Source {
  return {
    image: picture.image,
    x: picture.width * crop.left,
    y: picture.height * crop.top,
    // Opposite crops can add up to more than the whole picture; always keep a pixel.
    width: Math.max(1, picture.width * (1 - crop.left - crop.right)),
    height: Math.max(1, picture.height * (1 - crop.top - crop.bottom)),
  };
}

/** The clip itself, enlarged to fill the canvas, blurred, and a little darker. */
function drawBackdrop(
  ctx: Ctx,
  source: Source,
  canvas: { width: number; height: number },
  alpha: number,
) {
  const size = Math.max(canvas.width / source.width, canvas.height / source.height);
  const width = canvas.width / size;
  const height = canvas.height / size;
  const middle = {
    ...source,
    x: source.x + (source.width - width) / 2,
    y: source.y + (source.height - height) / 2,
    width,
    height,
  };
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  drawBlurred(ctx, middle, canvas.width, canvas.height, Math.min(canvas.width, canvas.height) / 27);
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.fillRect(-canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);
  ctx.restore();
}

/** shortcut: a labelled box, call the graphics module once it is on main. */
function drawGraphicClip(
  ctx: Ctx,
  clip: ClipOf<"graphic">,
  canvas: { width: number; height: number },
) {
  const height = canvas.height * 0.2;
  ctx.fillStyle = "#2b2b33";
  ctx.fillRect(-canvas.width / 4, -height / 2, canvas.width / 2, height);
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 ${height * 0.25}px "Inter"`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(clip.name || "Graphic", 0, 0, canvas.width / 2);
}
