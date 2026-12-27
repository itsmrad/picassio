import {
  CaptionClip,
  type CaptionLook,
  captionLook,
  CaptionLook as Looks,
  type ProjectDoc,
  type Track,
} from "@picassio/core";
import { captionStyleOf, loadFonts } from "@picassio/render";
import { drawCaption } from "@picassio/render/captions";
import { fontsFor } from "@picassio/render/fonts";
import { useEffect, useRef, useState } from "react";
import { same } from "./fields.tsx";
import { labelOf } from "./graphic-content.ts";

const SAMPLE = CaptionClip.parse({
  type: "caption",
  id: "sample",
  startMs: 0,
  durationMs: 2000,
  words: ["Say", "it", "your", "way"].map((text, i) => ({
    text,
    startMs: i * 450,
    endMs: i * 450 + 420,
  })),
});
/** The frame a sample is drawn in. Letters are larger than in a video, to be read this small. */
const FRAME = { width: 480, height: 200 };
const LARGER = 4.2;
const SETTLED_MS = 1100;

/** Ready-made looks, drawn by the code that draws the video. */
export function CaptionGallery({
  doc,
  track,
  onChoose,
}: {
  doc: ProjectDoc;
  track: Track;
  onChoose(look: CaptionLook): void;
}) {
  const now = captionStyleOf(track);
  return (
    <fieldset className="grid grid-cols-2 gap-2 px-4 pt-1 pb-3">
      <legend className="sr-only">Ready-made looks</legend>
      {Looks.options.map((look) => (
        <Sample
          key={look}
          look={look}
          pressed={same(captionLook(doc, look), now)}
          onChoose={() => onChoose(look)}
        />
      ))}
    </fieldset>
  );
}

function Sample({
  look,
  pressed,
  onChoose,
}: {
  look: CaptionLook;
  pressed: boolean;
  onChoose(): void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    let frame = 0;
    let gone = false;
    const wide = captionLook({ canvas: FRAME } as ProjectDoc, look);
    const style = {
      ...wide,
      y: 0.5,
      text: { ...wide.text, size: wide.text.size * LARGER, maxWidth: 0.96 },
    };
    const text = SAMPLE.words.map((w) => w.text).join(" ");
    loadFonts(fontsFor(text, style.text.font, style.text.weight))
      .catch(() => {})
      .then(() => {
        const target = ref.current;
        if (gone || !target) return;
        const scale = (target.clientWidth * devicePixelRatio) / FRAME.width;
        target.width = Math.round(FRAME.width * scale);
        target.height = Math.round(FRAME.height * scale);
        const ctx = target.getContext("2d")!;
        const draw = (localMs: number) => {
          ctx.setTransform(scale, 0, 0, scale, 0, 0);
          ctx.clearRect(0, 0, FRAME.width, FRAME.height);
          drawCaption(ctx, SAMPLE, style, FRAME, scale, localMs);
        };
        if (!playing) return draw(SETTLED_MS);
        const from = performance.now();
        const tick = (time: number) => {
          draw(Math.max(0, time - from) % SAMPLE.durationMs);
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
    };
  }, [look, playing]);

  return (
    <button
      type="button"
      aria-pressed={pressed}
      className="overflow-hidden rounded-clip bg-bg-2 text-left outline-offset-1 hover:bg-bg-3 aria-pressed:outline-2 aria-pressed:outline-primary"
      onClick={onChoose}
      onPointerEnter={() => setPlaying(true)}
      onPointerLeave={() => setPlaying(false)}
    >
      <canvas
        ref={ref}
        aria-hidden
        // White letters are read on video, so also here, whatever the theme.
        className="block w-full bg-[#2b2b2b]"
        style={{ aspectRatio: `${FRAME.width} / ${FRAME.height}` }}
      />
      <span className="block px-2 pb-1 text-sm text-text-2">{labelOf(look)}</span>
    </button>
  );
}
