import { frameMs, projectDurationMs, snapToFrame } from "@picassio/core";
import { SquareSplitHorizontal, Trash2, Type } from "lucide-react";
import { useMemo } from "react";
import { playback, usePlayback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { timelineActions } from "../timeline/actions.ts";
import { spoken } from "../timeline/view.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { asButton } from "../ui/shortcuts.ts";
import { Slider } from "../ui/slider.tsx";

/** On a phone the timeline is often behind another tab, so what it is needed for most is here. */
export function PhoneBar() {
  const editor = useEditorStore();
  const { split, remove, text } = useMemo(() => timelineActions(editor), [editor]);
  const durationMs = useEditor((s) => projectDurationMs(s.doc));
  const canvas = useEditor((s) => s.doc.canvas);
  const isViewer = useEditor((s) => s.role === "viewer");
  const some = useEditor((s) => s.selection.length > 0);
  const timeMs = usePlayback((s) => s.timeMs);
  const go = (ms: number) => {
    playback.getState().pause();
    playback.getState().seek(snapToFrame(ms, canvas));
  };
  return (
    <div role="toolbar" aria-label="Edit" className="flex h-11 shrink-0 items-center bg-bg-1 pl-4">
      <Slider
        label="Moment"
        className="mr-2 min-w-0 flex-1"
        value={Math.min(timeMs, durationMs)}
        max={Math.max(durationMs, 1)}
        step={frameMs(canvas)}
        valueText={spoken(timeMs, canvas.fps)}
        disabled={!durationMs}
        onDrag={(ms) => ms !== null && go(ms)}
        onChange={go}
      />
      {!isViewer && (
        <>
          {" "}
          <IconButton {...asButton(split)}>
            <SquareSplitHorizontal />
          </IconButton>
          <IconButton
            {...asButton(remove)}
            aria-disabled={!some}
            className="aria-disabled:opacity-45"
          >
            <Trash2 />
          </IconButton>
          <IconButton {...asButton(text)}>
            <Type />
          </IconButton>
        </>
      )}
    </div>
  );
}
