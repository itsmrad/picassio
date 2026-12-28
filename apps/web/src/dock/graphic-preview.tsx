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

const waiting = new Set<() => void>();

function drawSome() {
  const until = performance.now() + 5;
  try {
    for (const draw of waiting) {
      waiting.delete(draw);
      draw();
      if (performance.now() > until) break;
    }
  } finally {
    if (waiting.size) requestAnimationFrame(drawSome);
  }
}

/** Many still pictures can appear at once, on a long timeline. A few in each frame keep it smooth. */
function drawSoon(draw: () => void) {
  if (!waiting.size) requestAnimationFrame(drawSome);
  waiting.add(draw);
}

interface Props {
  spec: GraphicSpec;
  durationMs: number;
  /** The moment to show while it does not play. A settled one, if not given. */
  stillMs?: number;
  canvas: { width: number; height: number };
  /**
   * Plays from the start, over and over. Otherwise, and for people who asked for less motion, one
   * settled frame is shown.
   */
  playing: boolean;
}

/** A small picture of a graphic, drawn by the code that draws the video. */
export function GraphicPreview({
  spec,
  durationMs,
  stillMs = settledMs(durationMs),
  canvas,
  playing,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { width, height } = canvas;

  useEffect(() => {
    const target = ref.current!;
    let frame = 0;
    let gone = false;
    let still = () => {};
    const shown = new ResizeObserver(() => target.clientWidth && drawSoon(still));
    const start = async () => {
      const text = drawableText(JSON.stringify(spec.content));
      const needs = graphicFonts({ ...spec }).flatMap((name) => fontNeeds(text, name, 400));
      const ids = imagesIn(spec);
      const [images] = await Promise.all([
        Promise.all(ids.map(loadPicture)),
        // A missing font is drawn with another one.
        loadFonts(needs).catch(() => {}),
      ]);
      if (gone) return;
      const ctx = target.getContext("2d")!;
      let scale = 1;
      const fit = () => {
        const wide = Math.round(target.clientWidth * devicePixelRatio);
        scale = wide / width;
        target.width = wide;
        target.height = Math.round(height * scale);
      };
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
      if (!playing || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        still = () => {
          // In a tab that is not open it has no size yet.
          if (!target.clientWidth) return shown.observe(target);
          shown.disconnect();
          fit();
          draw(stillMs);
        };
        return drawSoon(still);
      }
      fit();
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
      waiting.delete(still);
      shown.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [spec, durationMs, stillMs, width, height, playing]);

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
