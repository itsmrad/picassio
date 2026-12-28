import { type ClipOf, graphicLengthMs } from "@picassio/core";
import { readGraphic } from "@picassio/graphics";
import { useRef } from "react";
import { GraphicPreview, settledMs } from "../dock/graphic-preview.tsx";
import { useEditor } from "../editor/store.ts";
import { useView } from "./view.ts";

/** Loaded when a project has graphics, because it brings the code that draws them. */
export default function ClipGraphic({ clip, height }: { clip: ClipOf<"graphic">; height: number }) {
  const canvas = useEditor((s) => s.doc.canvas);
  const zooming = useView((s) => s.zooming);
  // What only just came into view during a zoom stays empty until it ends.
  const shown = useRef(false);
  shown.current ||= !zooming;
  const spec = readGraphic(clip.graphic);
  if (!spec) return null;
  const lengthMs = graphicLengthMs(clip);
  // A piece shows a moment of its own.
  const lastMs = clip.offsetMs + clip.durationMs - 1;
  const stillMs = Math.min(lastMs, Math.max(clip.offsetMs, settledMs(lengthMs)));
  return (
    <div className="shrink-0" style={{ width: (height * canvas.width) / canvas.height }}>
      {shown.current && (
        <GraphicPreview
          spec={spec}
          durationMs={lengthMs}
          stillMs={stillMs}
          canvas={canvas}
          playing={false}
        />
      )}
    </div>
  );
}
