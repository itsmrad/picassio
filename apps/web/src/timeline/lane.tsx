import { type AssetRef, type Clip, clipEnd, type Track } from "@picassio/core";
import { memo } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { Menu } from "../ui/menu.tsx";
import { ClipView, clipName } from "./clip.tsx";
import { transitionMenu } from "./clip-menu.ts";
import { useView } from "./view.ts";

const TINY_PX = 3;
const RUN_PX = 6;
const CUT_MIN_PX = 40;

/** First clip that ends after `ms`. Clips are sorted and never overlap. */
export function firstAfter(clips: Clip[], ms: number): number {
  let low = 0;
  let high = clips.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (clipEnd(clips[middle]!) <= ms) low = middle + 1;
    else high = middle;
  }
  return low;
}

interface Run {
  id: string;
  startMs: number;
  endMs: number;
  selected: boolean;
}

/**
 * Clips too narrow to see one by one become a few blocks, so a long project stays light. The
 * focused clip is always among those shown, in its place, wherever it is.
 */
function sortOut(
  clips: Clip[],
  focused: string | null,
  fromMs: number,
  toMs: number,
  pxPerMs: number,
  selected: Set<string>,
) {
  const shown: Clip[] = [];
  const runs: Run[] = [];
  const kept = focused ? clips.find((c) => c.id === focused) : undefined;
  if (kept && clipEnd(kept) <= fromMs) shown.push(kept);
  for (let i = firstAfter(clips, fromMs); i < clips.length && clips[i]!.startMs < toMs; i++) {
    const clip = clips[i]!;
    if (clip === kept || clip.durationMs * pxPerMs >= TINY_PX) {
      shown.push(clip);
      continue;
    }
    const run = runs.at(-1);
    const chosen = selected.has(clip.id);
    const joins =
      run &&
      (run.endMs - run.startMs) * pxPerMs < RUN_PX &&
      (clip.startMs - run.endMs) * pxPerMs < TINY_PX &&
      run.selected === chosen;
    if (joins) run.endMs = clipEnd(clip);
    else runs.push({ id: clip.id, startMs: clip.startMs, endMs: clipEnd(clip), selected: chosen });
  }
  if (kept && kept.startMs >= toMs) shown.push(kept);
  return { shown, runs };
}

export const Lane = memo(function Lane(props: {
  track: Track;
  assets: Record<string, AssetRef>;
  height: number;
  fps: number;
  pxPerMs: number;
  fromMs: number;
  toMs: number;
  selected: Set<string>;
}) {
  const { track, assets, height, fps, pxPerMs, fromMs, toMs, selected } = props;
  const zooming = useView((s) => s.zooming);
  const focused = useView((s) => s.focused);
  const phone = useView((s) => s.phone);
  const isViewer = useEditor((s) => s.role === "viewer");
  const { shown, runs } = sortOut(track.clips, focused, fromMs, toMs, pxPerMs, selected);
  return (
    <>
      {runs.map((run) => (
        <i
          key={run.id}
          className="absolute top-px bottom-px left-0"
          style={{
            width: Math.max(1, (run.endMs - run.startMs) * pxPerMs),
            transform: `translateX(${run.startMs * pxPerMs}px)`,
            background: run.selected
              ? "var(--mark-fill)"
              : `var(--clip-${track.kind === "audio" ? track.role : track.role === "main" ? "video" : "text"}-edge)`,
          }}
        />
      ))}
      {shown.map((clip) => (
        <ClipView
          key={clip.id}
          clip={clip}
          track={track}
          asset={"assetId" in clip ? assets[clip.assetId] : undefined}
          name={clipName(clip, assets)}
          fps={fps}
          pxPerMs={pxPerMs}
          height={height}
          selected={selected.has(clip.id)}
          from={fromMs * pxPerMs}
          to={toMs * pxPerMs}
        />
      ))}
      {track.kind === "visual" &&
        track.role !== "captions" &&
        !track.locked &&
        !isViewer &&
        !zooming &&
        // Nothing would show it to a finger, which would only meet it by accident.
        !phone &&
        shown.map((clip, i) => {
          const before = shown[i - 1];
          const cut = before && clipEnd(before) === clip.startMs;
          const wide = Math.min(before?.durationMs ?? 0, clip.durationMs) * pxPerMs >= CUT_MIN_PX;
          return cut && wide ? (
            <Cut key={clip.id} clip={clip} left={clip.startMs * pxPerMs} />
          ) : null;
        })}
    </>
  );
});

/** The button on an edge between two clips that chooses how one becomes the other. */
function Cut({ clip, left }: { clip: Clip; left: number }) {
  const editor = useEditorStore();
  const active = "transitionIn" in clip && clip.transitionIn !== null;
  return (
    <Menu items={() => transitionMenu(editor, clip.id)}>
      <button
        type="button"
        data-cut
        tabIndex={-1}
        // For a pointer. A row may only hold clips, and the menu of the clip has the same choices.
        aria-hidden
        title={active ? "Change transition" : "Add transition"}
        className={`-ml-2.5 absolute top-1/2 left-0 z-[5] grid size-5 place-items-center rounded-control border border-bg-1 text-on-mark data-[state=open]:opacity-100 ${active ? "bg-mark-fill" : "bg-primary opacity-0 hover:opacity-100 focus-visible:opacity-100"}`}
        style={{ transform: `translate(${left}px, -50%)` }}
      >
        <svg viewBox="0 0 16 16" className="size-3.5 fill-current" aria-hidden>
          <path d="M2 3v10l6-5zM14 3v10L8 8z" />
        </svg>
      </button>
    </Menu>
  );
}
