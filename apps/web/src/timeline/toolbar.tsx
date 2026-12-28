import {
  BookmarkPlus,
  Magnet,
  MessageCirclePlus,
  Minus,
  Plus,
  SquareSplitHorizontal,
  Trash2,
  Type,
  UnfoldHorizontal,
} from "lucide-react";
import { type ReactNode, useMemo, useRef } from "react";
import { playback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { Button } from "../ui/button.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { type Action, asButton, perform } from "../ui/shortcuts.ts";
import { Slider } from "../ui/slider.tsx";
import { Tooltip } from "../ui/tooltip.tsx";
import { timelineActions } from "./actions.ts";
import { useView, zoomRange, zoomTo } from "./view.ts";

function Toggle(props: {
  on: boolean;
  hint: string;
  action: Action;
  icon: ReactNode;
  name: string;
}) {
  const { shortcut, onClick } = asButton(props.action);
  return (
    <Tooltip label={props.hint} shortcut={shortcut}>
      <Button
        look="quiet"
        size="md"
        aria-pressed={props.on}
        onClick={onClick}
        className="px-2! text-sm! max-sm:min-w-11 aria-pressed:bg-bg-3 aria-pressed:text-text-1 [&_svg]:size-3.5!"
      >
        {props.icon} <span className="max-sm:sr-only">{props.name}</span>
      </Button>
    </Tooltip>
  );
}

const STEPS = 100;

export function Toolbar() {
  const editor = useEditorStore();
  const actions = useMemo(() => timelineActions(editor), [editor]);
  const text = asButton(actions.text);
  const doc = useEditor((s) => s.doc);
  const some = useEditor((s) => s.selection.length > 0);
  const isViewer = useEditor((s) => s.role === "viewer");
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
      {!isViewer && (
        <>
          {/* On a phone these are under the picture, for every tab. */}
          <div className="flex items-center gap-0.5 max-sm:hidden">
            <Tooltip label={text.label} shortcut={text.shortcut}>
              <Button
                look="quiet"
                onClick={text.onClick}
                className="px-2! text-sm! [&_svg]:size-3.5!"
              >
                <Type aria-hidden /> Text
              </Button>
            </Tooltip>
            <span className="mx-1 h-4 w-px bg-line" />
            <IconButton {...asButton(actions.split)}>
              <SquareSplitHorizontal />
            </IconButton>
            <IconButton
              {...asButton(actions.remove)}
              aria-disabled={!some}
              className="aria-disabled:opacity-45"
            >
              <Trash2 />
            </IconButton>
          </div>
          <IconButton {...asButton(actions.marker)}>
            <BookmarkPlus />
          </IconButton>
          <IconButton {...asButton(actions.comment)}>
            <MessageCirclePlus />
          </IconButton>
          <span className="mx-1 h-4 w-px bg-line" />
          <Toggle
            on={snapping}
            hint="Edges stick to the playhead, clips, and markers. Hold Alt while dragging to turn off."
            action={actions.snapping}
            icon={<Magnet aria-hidden />}
            name="Snap"
          />
          <Toggle
            on={closeGaps}
            hint="Main clips stay together: deleting or trimming moves what follows."
            action={actions.closeGaps}
            icon={<UnfoldHorizontal aria-hidden />}
            name="Close gaps"
          />
        </>
      )}
      <span className="flex-1" />
      {/* On a phone two fingers do this. */}
      <IconButton {...asButton(actions.zoomOut)} className="max-sm:hidden">
        <Minus />
      </IconButton>
      <Slider
        label="Zoom"
        className="w-28! max-sm:hidden"
        value={Math.max(0, Math.min(STEPS, position))}
        onDrag={(step) => {
          before.current ??= pxPerMs;
          zoom(step === null ? before.current : least * (most / least) ** (step / STEPS));
          if (step === null) before.current = null;
        }}
        onChange={(step) => zoom(least * (most / least) ** (step / STEPS))}
      />
      <IconButton {...asButton(actions.zoomIn)} className="max-sm:hidden">
        <Plus />
      </IconButton>
      <Tooltip label={actions.fit.label} shortcut={actions.fit.keys?.[0]}>
        <Button look="quiet" className="touch:min-w-11" onClick={() => perform(actions.fit)}>
          Fit
        </Button>
      </Tooltip>
    </div>
  );
}
