import {
  type AssetRef,
  type Canvas,
  type Clip,
  findClip,
  type ProjectDoc,
  type TextStyle,
  type Transform,
} from "@picassio/core";
import { animated } from "./animate.ts";
import { captionLayout, captionStyleOf } from "./captions.ts";
import { regionIn } from "./fonts.ts";
import type { Ctx } from "./layers.ts";
import { type Layout, layoutText } from "./layout.ts";

/** Where a clip is drawn, in project pixels. It turns around its middle. */
export interface ClipBox {
  /** The middle. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees clockwise. */
  rotation: number;
}

/** The same place that `drawFrame` uses, for handles and clicks. `ctx` only measures text. */
export function clipBox(ctx: Ctx, doc: ProjectDoc, clip: Clip, timeMs: number): ClipBox | null {
  const { canvas } = doc;
  if (clip.type === "audio") return null;
  const localMs = Math.max(0, timeMs - clip.startMs);
  if (clip.type === "caption") {
    const style = captionStyleOf(findClip(doc, clip.id)!.track);
    const { layout, y } = captionLayout(ctx, clip, style, canvas, localMs, regionIn(doc, clip));
    return { x: canvas.width / 2, y, ...withPadding(layout, style.text), rotation: 0 };
  }
  const value = (prop: "x" | "y" | "scale" | "rotation") =>
    animated(clip.transform, prop, localMs + clip.offsetMs);
  const size =
    clip.type === "text"
      ? withPadding(layoutText(ctx, clip.text, clip.style, canvas, regionIn(doc, clip)), clip.style)
      : clip.type === "graphic"
        ? canvas
        : pictureSize(clip.transform, doc.assets[clip.assetId], canvas);
  const scale = Math.max(0, value("scale"));
  return {
    x: value("x") * canvas.width,
    y: value("y") * canvas.height,
    width: size.width * scale,
    height: size.height * scale,
    rotation: value("rotation"),
  };
}

function withPadding(layout: Layout, { background }: TextStyle) {
  const padding = (background?.padding ?? 0) * layout.size;
  return { width: layout.width + 2 * padding, height: layout.height + 1.2 * padding };
}

function pictureSize(transform: Transform, asset: AssetRef | undefined, canvas: Canvas) {
  const { crop } = transform;
  const size = {
    width: Math.max(1, (asset?.width || canvas.width) * (1 - crop.left - crop.right)),
    height: Math.max(1, (asset?.height || canvas.height) * (1 - crop.top - crop.bottom)),
  };
  return fitted(size, transform.fit, canvas);
}

type Size = Pick<ClipBox, "width" | "height">;

/** A size made as large as the canvas allows, or large enough to cover it. */
export function fitted(size: Size, fit: Transform["fit"], canvas: Size): Size {
  const ratios = [canvas.width / size.width, canvas.height / size.height];
  const ratio = fit === "cover" ? Math.max(...ratios) : Math.min(...ratios);
  return { width: size.width * ratio, height: size.height * ratio };
}
