import {
  BookmarkPlus,
  Magnet,
  Minus,
  Plus,
  SquareSplitHorizontal,
  Trash2,
  Type,
  UnfoldHorizontal,
} from "lucide-react";
import { type ReactNode, useRef } from "react";
import { playback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Slider } from "../ui/slider.tsx";
import { Tooltip } from "../ui/tooltip.tsx";
import * as act from "./commands.ts";
import { useView, view, zoomRange, zoomTo, zoomToFit } from "./view.ts";

function Toggle(props: {
  on: boolean;
  hint: string;
  shortcut: string;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <Tooltip label={props.hint} shortcut={props.shortcut}>
      <Button
        look="quiet"
        size="md"
        aria-pressed={props.on}
        onClick={props.onClick}
        className="px-2! text-sm! aria-pressed:bg-bg-3 aria-pressed:text-text-1 [&_svg]:size-3.5!"
      >
        {props.children}
      </Button>
    </Tooltip>
  );
}

const STEPS = 100;

export function Toolbar() {
  const editor = useEditorStore();
  const doc = useEditor((s) => s.doc);
  const some = useEditor((s) => s.selection.length > 0);
  const snapping = useView((s) => s.snapping);
  const closeGaps = useView((s) => s.closeGaps);
  const pxPerMs = useView((s) => s.pxPerMs);
  const width = useView((s) => s.width);
  const { least, most } = zoomRange(doc, width);
  const position = (STEPS * Math.log(pxPerMs / least)) / Math.log(most / least);
  /** What to go back to when a drag is interrupted. */
  const before = useRef<number | null>(null);
  const zoom = (to: number) => zoomTo(doc, to, undefined, playback.getState().timeMs);

  return (
    <div
      role="toolbar"
      aria-label="Timeline"
      className="flex h-9 touch:h-11 shrink-0 items-center gap-0.5 bg-bg-1 px-2"
    >
      <Tooltip label="Add text at the playhead" shortcut="t">
        <Button
          look="quiet"
          onClick={() => act.addText(editor)}
          className="px-2! text-sm! [&_svg]:size-3.5!"
        >
          <Type aria-hidden /> Text
        </Button>
      </Tooltip>
      <span className="mx-1 h-4 w-px bg-line" />
      <IconButton label="Split at playhead" shortcut="s" onClick={() => act.split(editor)}>
        <SquareSplitHorizontal />
      </IconButton>
      <IconButton
        label="Delete"
        shortcut="delete"
        aria-disabled={!some}
        className="aria-disabled:opacity-45"
        onClick={() => act.remove(editor)}
      >
        <Trash2 />
      </IconButton>
      <IconButton label="Add marker" shortcut="m" onClick={() => act.addMarker(editor)}>
        <BookmarkPlus />
      </IconButton>
      <span className="mx-1 h-4 w-px bg-line" />
      <Toggle
        on={snapping}
        hint="Edges stick to the playhead, clips, and markers. Hold Alt while dragging to turn off."
        shortcut="n"
        onClick={() => view.setState({ snapping: !snapping })}
      >
        <Magnet aria-hidden /> Snap
      </Toggle>
      <Toggle
        on={closeGaps}
        hint="Main clips stay together: deleting or trimming moves what follows."
        shortcut="p"
        onClick={() => view.setState({ closeGaps: !closeGaps })}
      >
        <UnfoldHorizontal aria-hidden /> Close gaps
      </Toggle>
      <span className="flex-1" />
      <IconButton label="Zoom out" shortcut="-" onClick={() => zoom(pxPerMs / 1.4)}>
        <Minus />
      </IconButton>
      <Slider
        label="Zoom"
        className="w-28!"
        value={Math.max(0, Math.min(STEPS, position))}
        onDrag={(step) => {
          before.current ??= pxPerMs;
          zoom(step === null ? before.current : least * (most / least) ** (step / STEPS));
          if (step === null) before.current = null;
        }}
        onChange={(step) => zoom(least * (most / least) ** (step / STEPS))}
      />
      <IconButton label="Zoom in" shortcut="=" onClick={() => zoom(pxPerMs * 1.4)}>
        <Plus />
      </IconButton>
      <Tooltip label="Show the whole video" shortcut="shift+z">
        <Button look="quiet" className="touch:min-w-11" onClick={() => zoomToFit(doc)}>
          Fit
        </Button>
      </Tooltip>
    </div>
  );
}
