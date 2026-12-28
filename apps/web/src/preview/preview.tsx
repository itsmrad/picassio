import { isTall, projectDurationMs } from "@picassio/core";
import { Maximize, Minimize, Pause, Play, Repeat, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAssets } from "../dock/assets.ts";
import { playback, usePlayback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { inkOn } from "../lib/ink.ts";
import { jumpToCut } from "../timeline/commands.ts";
import { timecode } from "../timeline/view.ts";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Menu } from "../ui/menu.tsx";
import { useShortcut } from "../ui/shortcuts.ts";
import { Spinner } from "../ui/spinner.tsx";
import { Handles } from "./handles.tsx";
import { shortcuts, toggleFullScreen, toggleLoop } from "./keys.ts";
import { options, startAfresh, useOptions, useStatus } from "./options.ts";
import { frameAt, Player } from "./player.ts";
import { useStopped } from "./stopped.ts";

const MARGIN = 16;
const SPEEDS = [0.5, 1, 1.5, 2];
const ZOOMS = [0.5, 1, 2];
const LEAST_ZOOM = 0.1;
const MOST_ZOOM = 8;

export function Preview() {
  const editor = useEditorStore();
  const project = useEditor((s) => s.doc.canvas);
  const empty = useEditor((s) => projectDurationMs(s.doc) === 0);
  const guides = useOptions((s) => s.guides);
  const zoom = useOptions((s) => s.zoom);
  const root = useRef<HTMLDivElement>(null);
  const space = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<Player | null>(null);
  const keys = useMemo(() => shortcuts(editor), [editor]);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [full, setFull] = useState(false);

  useEffect(() => {
    startAfresh();
    player.current = new Player(editor, canvas.current!);
    return () => player.current!.close();
  }, [editor]);

  const projectId = useEditor((s) => s.projectId);
  const { data, isPending } = useAssets(projectId);
  const stopped = useStopped(projectId, data);
  useEffect(
    () => player.current!.know({ data, isPending, stopped }),
    [editor, data, isPending, stopped],
  );

  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      setRoom({ width, height });
    });
    watch.observe(space.current!);
    const onFull = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", onFull);
    return () => {
      watch.disconnect();
      document.removeEventListener("fullscreenchange", onFull);
    };
  }, []);

  const margin = full ? 0 : MARGIN * 2;
  const fit = Math.max(
    0.01,
    Math.min((room.width - margin) / project.width, (room.height - margin) / project.height),
  );
  const scale = full ? fit : (zoom ?? fit);
  useWheelZoom(space, canvas, scale);
  const width = Math.round(project.width * scale);
  const height = Math.round(project.height * scale);
  useEffect(() => {
    if (!room.width) return;
    // Sharp on dense screens, but never more pixels than the project has.
    const dense = Math.min(window.devicePixelRatio, project.width / width);
    player.current!.resize(Math.round(width * dense), Math.round(height * dense));
  }, [width, height, project.width, room.width]);

  return (
    <div ref={root} data-preview className="flex h-full flex-col bg-bg-0">
      {keys.map(([combo, label, run]) => (
        <Shortcut key={combo} combo={combo} label={label} run={run} />
      ))}
      <div className="relative min-h-0 flex-1">
        <div
          ref={space}
          className={`size-full ${zoom && !full ? "overflow-auto" : "overflow-hidden"}`}
        >
          <div className="grid min-h-full w-max min-w-full place-items-center">
            <div className="relative" style={{ width, height }}>
              <canvas
                ref={canvas}
                // Letters take their shape from the page's language, which a browser that translates changes.
                lang="en"
                data-testid="picture"
                role="img"
                aria-label="Picture at the playhead"
                className="block size-full"
              />
              {!full && <Handles scale={scale} guides={guides} />}
              {empty && (
                <p
                  style={{ color: inkOn(project.background) }}
                  className="pointer-events-none absolute inset-0 grid place-items-center p-4 text-center text-sm"
                >
                  Add media to the timeline to see it here.
                </p>
              )}
            </div>
          </div>
        </div>
        <Notes />
      </div>
      <Transport vertical={isTall(project)} full={full} />
    </div>
  );
}

/** Ctrl or Command with the wheel, or a pinch, zooms towards the pointer. */
function useWheelZoom(
  space: React.RefObject<HTMLDivElement | null>,
  canvas: React.RefObject<HTMLCanvasElement | null>,
  scale: number,
) {
  const latest = useRef(scale);
  latest.current = scale;
  /** The part of the picture under the pointer, as fractions, and where the pointer is. */
  const held = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  useEffect(() => {
    const element = space.current!;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (document.fullscreenElement) return;
      const box = canvas.current!.getBoundingClientRect();
      const [left, top] = [e.clientX, e.clientY];
      held.current = {
        x: (left - box.left) / box.width,
        y: (top - box.top) / box.height,
        left,
        top,
      };
      const next = latest.current * Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 200);
      options.setState({ zoom: Math.min(MOST_ZOOM, Math.max(LEAST_ZOOM, next)) });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [space, canvas]);
  useLayoutEffect(() => {
    const point = held.current;
    if (!point) return;
    held.current = null;
    const box = canvas.current!.getBoundingClientRect();
    space.current!.scrollBy(
      box.left + point.x * box.width - point.left,
      box.top + point.y * box.height - point.top,
    );
  }, [space, canvas, scale]);
}

/** What the player has to say, over the picture. */
function Notes() {
  const { waiting, problem } = useStatus((s) => s);
  const solo = useOptions((s) => s.solo);
  const track = useEditor((s) => s.doc.tracks.find((t) => t.id === solo)?.name);
  return (
    <>
      {waiting && !problem && (
        <div role="status" aria-label="Loading" className="absolute top-2 right-2">
          <Spinner />
        </div>
      )}
      {track && (
        <div className="absolute top-2 left-2 flex max-w-[90%] items-center gap-2 rounded-control bg-bg-2 py-1 pr-1 pl-2 text-sm text-text-1">
          <span className="truncate">Only {track} is heard</span>
          <Button size="sm" onClick={() => options.setState({ solo: null })}>
            Hear all
          </Button>
        </div>
      )}
      <div role="status" className="pointer-events-none absolute inset-x-2 bottom-2 grid">
        {problem && (
          <p className="max-w-96 justify-self-center rounded-control bg-bg-2 text-balance px-3 py-2 text-center text-sm text-text-1">
            {problem}
          </p>
        )}
      </div>
    </>
  );
}

function Shortcut(props: { combo: string; label: string; run(): void }) {
  useShortcut(props.combo, props.label, props.run, { group: "Preview" });
  return null;
}

function Transport(props: { vertical: boolean; full: boolean }) {
  const editor = useEditorStore();
  const playing = usePlayback((s) => s.playing);
  const speed = usePlayback((s) => s.speed);
  const { loop, guides, zoom } = useOptions((s) => s);
  const { toggle, setSpeed } = playback.getState();
  const zoomTo = (to: number | null) => options.setState({ zoom: to });
  const size = zoom === null ? "Fit" : `${Math.round(zoom * 100)}%`;
  return (
    <div
      role="toolbar"
      aria-label="Playback"
      className={cx(
        "@container grid h-10 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 bg-bg-1 px-3 touch:h-11 touch:gap-0 touch:pr-0",
        // On the smallest phones the seven buttons share what the time leaves.
        "touch:@max-[23.5rem]:[&_button]:w-[calc((100cqw-5rem)/7)] touch:@max-[23.5rem]:[&_button]:min-w-0 touch:@max-[23.5rem]:[&_button]:px-0!",
      )}
    >
      <Clock />
      <div className="flex items-center gap-1 touch:gap-0">
        <IconButton label="Previous cut" shortcut="up" onClick={() => jumpToCut(editor, -1)}>
          <SkipBack />
        </IconButton>
        <IconButton label={playing ? "Pause" : "Play"} shortcut="space" onClick={toggle}>
          {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </IconButton>
        <IconButton label="Next cut" shortcut="down" onClick={() => jumpToCut(editor, 1)}>
          <SkipForward />
        </IconButton>
      </div>
      <div className="flex items-center justify-end gap-1 touch:gap-0">
        <Menu
          side="top"
          align="end"
          items={SPEEDS.map((s) => ({
            label: `${s}×`,
            checked: s === speed,
            onSelect: () => setSpeed(s),
          }))}
        >
          <Button
            look="quiet"
            size="sm"
            className="px-1.5! touch:min-w-11"
            aria-label={`Speed: ${speed}×`}
          >
            {speed}×
          </Button>
        </Menu>
        {!props.full && (
          <Menu
            side="top"
            align="end"
            items={[
              { label: "Fit", shortcut: "z", checked: zoom === null, onSelect: () => zoomTo(null) },
              ...ZOOMS.map((z) => ({
                label: `${z * 100}%`,
                checked: z === zoom,
                onSelect: () => zoomTo(z),
              })),
              props.vertical && "separator",
              props.vertical && {
                label: "Show the area that apps leave free",
                checked: guides,
                onSelect: () => options.setState({ guides: !guides }),
              },
            ]}
          >
            <Button
              look="quiet"
              size="sm"
              className="px-1.5! touch:min-w-11"
              aria-label={`Size of the picture: ${size}`}
            >
              {size}
            </Button>
          </Menu>
        )}
        <IconButton label="Loop" shortcut="shift+l" pressed={loop} onClick={toggleLoop}>
          <Repeat />
        </IconButton>
        <IconButton
          label={props.full ? "Leave full screen" : "Full screen"}
          shortcut="f"
          onClick={toggleFullScreen}
        >
          {props.full ? <Minimize /> : <Maximize />}
        </IconButton>
      </div>
    </div>
  );
}

/** Written straight to the page, because it changes on every frame. */
function Clock() {
  const fps = useEditor((s) => s.doc.canvas.fps);
  const durationMs = useEditor((s) => projectDurationMs(s.doc));
  const now = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const write = (ms: number) => {
      now.current!.textContent = timecode((frameAt(ms, fps) * 1000) / fps, fps);
    };
    write(playback.getState().timeMs);
    return playback.subscribe((s) => s.timeMs, write);
  }, [fps]);
  return (
    <div className="truncate text-sm text-text-3 tabular-nums">
      <span ref={now} data-testid="time" className="text-text-1" />
      <span className="ml-2 @max-md:hidden">{timecode(durationMs, fps)}</span>
    </div>
  );
}
