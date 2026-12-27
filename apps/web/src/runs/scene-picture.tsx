import type { ProjectDoc } from "@picassio/core";
import { drawFrame, fontsUsed, loadFonts } from "@picassio/render";
import { useEffect, useRef } from "react";

const WIDTH = 160;

/** The project at one moment, small. Drawn again when the project changes. */
export function ScenePicture({ doc, timeMs }: { doc: ProjectDoc; timeMs: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height } = doc.canvas;
  useEffect(() => {
    let stale = false;
    const pictures = new Map<string, HTMLImageElement>();
    const draw = () => {
      const ctx = canvas.current?.getContext("2d");
      if (stale || !ctx) return;
      drawFrame(ctx, doc, timeMs, {
        picture({ assetId }) {
          const known = pictures.get(assetId);
          if (!known) {
            const image = new Image();
            image.onload = draw;
            image.src = `/api/assets/${assetId}/files/thumb`;
            pictures.set(assetId, image);
          }
          if (!known?.naturalWidth) return null;
          return { image: known, width: known.naturalWidth, height: known.naturalHeight };
        },
      });
    };
    draw();
    loadFonts(fontsUsed(doc)).then(draw, () => {});
    return () => {
      stale = true;
    };
  }, [doc, timeMs]);
  return (
    <canvas
      ref={canvas}
      aria-hidden
      width={WIDTH}
      height={Math.round((WIDTH * height) / width)}
      className="max-h-full max-w-full"
    />
  );
}
