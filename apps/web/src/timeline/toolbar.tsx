import {
  BookmarkPlus,
  Magnet,
  Minus,
  Plus,
  SquareSplitHorizontal,
  Trash2,
  UnfoldHorizontal,
} from "lucide-react";
import { Slider } from "radix-ui";
import type { ReactNode } from "react";
import { playback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import * as act from "./commands.ts";
import { useView, view, zoomRange, zoomTo, zoomToFit } from "./view.ts";

function IconButton(props: {
  label: string;
  onClick(): void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className="grid size-7 place-items-center rounded-control text-text-2 hover:bg-bg-3 hover:text-text-1 disabled:opacity-45 [&_svg]:size-4"
    >
      {props.children}
    </button>
  );
}

function Toggle(props: { on: boolean; title: string; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={props.on}
      title={props.title}
      onClick={props.onClick}
      className="flex h-7 items-center gap-1.5 rounded-control px-2 text-sm text-text-3 hover:text-text-1 aria-pressed:bg-bg-3 aria-pressed:text-text-1 [&_svg]:size-3.5"
    >
      {props.children}
    </button>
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
  const zoom = (to: number) => zoomTo(doc, to, undefined, playback.getState().timeMs);

  return (
    <div
      role="toolbar"
      aria-label="Timeline"
      className="flex h-9 shrink-0 items-center gap-0.5 bg-bg-1 px-2"
    >
      <IconButton label="Split at playhead (S)" onClick={() => act.split(editor)}>
        <SquareSplitHorizontal />
      </IconButton>
      <IconButton label="Delete (Del)" disabled={!some} onClick={() => act.remove(editor)}>
        <Trash2 />
      </IconButton>
      <IconButton label="Add marker (M)" onClick={() => act.addMarker(editor)}>
        <BookmarkPlus />
      </IconButton>
      <span className="mx-1 h-4 w-px bg-line" />
      <Toggle
        on={snapping}
        title="Edges stick to the playhead, clips, and markers (N). Hold Alt to turn off for one drag."
        onClick={() => view.setState({ snapping: !snapping })}
      >
        <Magnet aria-hidden /> Snap
      </Toggle>
      <Toggle
        on={closeGaps}
        title="Main clips stay together: deleting or trimming moves what follows (P)"
        onClick={() => view.setState({ closeGaps: !closeGaps })}
      >
        <UnfoldHorizontal aria-hidden /> Close gaps
      </Toggle>
      <span className="flex-1" />
      <IconButton label="Zoom out (-)" onClick={() => zoom(pxPerMs / 1.4)}>
        <Minus />
      </IconButton>
      <Slider.Root
        className="relative flex h-6 w-28 items-center"
        min={0}
        max={STEPS}
        value={[Math.max(0, Math.min(STEPS, position))]}
        onValueChange={([step]) => zoom(least * (most / least) ** (step! / STEPS))}
      >
        <Slider.Track className="relative h-px grow bg-line-control" />
        <Slider.Thumb aria-label="Zoom" className="block size-3 rounded-full bg-primary" />
      </Slider.Root>
      <IconButton label="Zoom in (=)" onClick={() => zoom(pxPerMs * 1.4)}>
        <Plus />
      </IconButton>
      <button
        type="button"
        title="Show the whole video (Shift+Z)"
        onClick={() => zoomToFit(doc)}
        className="h-7 rounded-control px-2 text-sm text-text-2 hover:bg-bg-3 hover:text-text-1"
      >
        Fit
      </button>
    </div>
  );
}
