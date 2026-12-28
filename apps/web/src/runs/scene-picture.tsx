import type { ProjectDoc } from "@picassio/core";
import { drawFrame, loadFonts, projectFonts } from "@picassio/render";
import { useEffect, useRef, useState } from "react";

const WIDTH = 160;

/** The project at one moment, small. Drawn again when the project changes, but only in view. */
export function ScenePicture({ doc, timeMs }: { doc: ProjectDoc; timeMs: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [inView, setInView] = useState(false);
  const { width, height } = doc.canvas;
  useEffect(() => {
    const watch = new IntersectionObserver((seen) => setInView(seen.at(-1)!.isIntersecting));
    watch.observe(canvas.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!inView) return;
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
    // One by one, so that a font that fails does not hold back the others.
    for (const need of projectFonts(doc)) loadFonts([need]).then(draw, () => {});
    return () => {
      stale = true;
    };
  }, [doc, timeMs, inView]);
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
