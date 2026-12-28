import { drawGraphic, type GraphicSpec, imagesIn } from "@picassio/graphics";
import { graphicFonts } from "@picassio/graphics/theme";
import { drawableText, loadFonts } from "@picassio/render";
import { fontNeeds } from "@picassio/render/fonts";
import { useEffect, useRef } from "react";
import { fileUrl } from "./assets.ts";

/** When everything has arrived and nothing has left yet. */
export const settledMs = (durationMs: number) => Math.max(durationMs * 0.6, durationMs - 600);

const pictures = new Map<string, Promise<HTMLImageElement | null>>();

async function loadPicture(assetId: string) {
  // The examples in the gallery name a picture that does not exist.
  if (!assetId.startsWith("ast_")) return null;
  let picture = pictures.get(assetId);
  if (!picture) {
    const image = new Image();
    image.src = fileUrl(assetId, "thumb");
    picture = image.decode().then(
      () => image,
      () => null,
    );
    pictures.set(assetId, picture);
  }
  return picture;
}

let last: Promise<unknown> = Promise.resolve();
/** One drawing at a time, with room for a click or a key in between. A gallery has dozens. */
const myTurn = () => {
  last = last.then(() => new Promise((resolve) => setTimeout(resolve)));
  return last;
};

interface Props {
  spec: GraphicSpec;
  durationMs: number;
  canvas: { width: number; height: number };
  /**
   * Plays from the start, over and over. Otherwise, and for people who asked for less motion, one
   * settled frame is shown.
   */
  playing: boolean;
}

/** A small picture of a graphic, drawn by the code that draws the video. */
export function GraphicPreview({ spec, durationMs, canvas, playing }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { width, height } = canvas;

  useEffect(() => {
    const target = ref.current!;
    let frame = 0;
    let gone = false;
    const start = async () => {
      const text = drawableText(JSON.stringify(spec.content));
      const needs = graphicFonts({ ...spec }).flatMap((name) => fontNeeds(text, name, 400));
      const ids = imagesIn(spec);
      const [images] = await Promise.all([
        Promise.all(ids.map(loadPicture)),
        // A missing font is drawn with another one.
        loadFonts(needs).catch(() => {}),
      ]);
      await myTurn();
      if (gone) return;
      const wide = Math.round(target.clientWidth * devicePixelRatio);
      const scale = wide / width;
      target.width = wide;
      target.height = Math.round(height * scale);
      const ctx = target.getContext("2d")!;
      const draw = (localMs: number) => {
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.clearRect(0, 0, width, height);
        const image = (id: string) => {
          const source = images[ids.indexOf(id)];
          return source
            ? { source, width: source.naturalWidth, height: source.naturalHeight }
            : null;
        };
        drawGraphic(ctx, spec, { localMs, durationMs, width, height, image });
      };
      if (!playing || matchMedia("(prefers-reduced-motion: reduce)").matches)
        return draw(settledMs(durationMs));
      const from = performance.now();
      const tick = (now: number) => {
        draw(Math.max(0, now - from) % durationMs);
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    start();
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
    };
  }, [spec, durationMs, width, height, playing]);

  return (
    <canvas
      ref={ref}
      lang="en"
      aria-hidden
      className="block w-full rounded-clip bg-bg-3"
      style={{ aspectRatio: `${width} / ${height}` }}
    />
  );
}
