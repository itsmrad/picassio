import { isTall, projectDurationMs } from "@picassio/core";
import { Maximize, Minimize, Pause, Play, Repeat, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAssets } from "../dock/assets.ts";
import { playback, usePlayback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { inkOn } from "../lib/ink.ts";
import {
  howFar,
  type Making,
  mainOf,
  stepOf,
  stillsOf,
  stillUrl,
  useMakings,
} from "../making/making.ts";
import { jumpToCut } from "../timeline/commands.ts";
import { timecode } from "../timeline/view.ts";
import { Button } from "../ui/button.tsx";
import { cx } from "../ui/cx.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Menu, menuItem } from "../ui/menu.tsx";
import { useActions } from "../ui/shortcuts.ts";
import { Spinner } from "../ui/spinner.tsx";
import { Handles } from "./handles.tsx";
import { previewChoices, shortcuts, toggleFullScreen, toggleLoop } from "./keys.ts";
import { options, startAfresh, useOptions, useStatus } from "./options.ts";
import { PhoneBar } from "./phone-bar.tsx";
import { PickColor } from "./pick-color.tsx";
import { frameAt, Player } from "./player.ts";

const MARGIN = 16;
const LEAST_ZOOM = 0.1;
const MOST_ZOOM = 8;

export function Preview({ phone = false }: { phone?: boolean }) {
  const editor = useEditorStore();
  const project = useEditor((s) => s.doc.canvas);
  const isViewer = useEditor((s) => s.role === "viewer");
  const empty = useEditor((s) => projectDurationMs(s.doc) === 0);
  const guides = useOptions((s) => s.guides);
  const picking = useOptions((s) => s.picking);
  const zoom = useOptions((s) => s.zoom);
  const root = useRef<HTMLDivElement>(null);
  const space = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<Player | null>(null);
  useActions(useMemo(() => shortcuts(editor), [editor]));
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [full, setFull] = useState(false);

  useEffect(() => {
    startAfresh();
    player.current = new Player(editor, canvas.current!);
    return () => player.current!.close();
  }, [editor]);

  const projectId = useEditor((s) => s.projectId);
  const { data, isPending } = useAssets(projectId);
  const makings = useMakings(projectId);
  const making = mainOf(makings);
  useEffect(
    () => player.current!.know({ data, isPending, makings }),
    [editor, data, isPending, makings],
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
              {picking ? (
                <PickColor clipId={picking} />
              ) : (
                !full && <Handles scale={scale} guides={guides} />
              )}
              {empty && making && <FirstPicture one={making} projectId={projectId} />}
              {empty && !making && (
                <p
                  style={{ color: inkOn(project.background) }}
                  className="pointer-events-none absolute inset-0 grid place-items-center p-4 text-center text-sm"
                >
                  {isViewer ? "Nothing is here yet." : "Add media to the timeline to see it here."}
                </p>
              )}
            </div>
          </div>
        </div>
        <Notes />
      </div>
      {phone && !full && <PhoneBar />}
      <Transport vertical={isTall(project)} full={full} />
    </div>
  );
}

/** What there is to see before anything is on the timeline. */
function FirstPicture({ one, projectId }: { one: Making; projectId: string }) {
  const still = stillsOf(one).at(-1);
  const step = [stepOf(one), howFar(one)].filter(Boolean).join(", ");
  return (
    <div
      data-testid="first-picture"
      className="pointer-events-none absolute inset-0 grid place-items-center bg-bg-0"
    >
      {still && (
        <img
          src={stillUrl(projectId, still)}
          alt="The newest shot of your film"
          className="absolute inset-0 size-full object-contain"
        />
      )}
      <p
        className={cx(
          "max-w-[90%] rounded-control bg-bg-2 text-balance px-3 py-2 text-center text-sm text-text-1",
          still && "absolute bottom-2",
        )}
      >
        {step}. {still ? "The film follows." : "What is made shows here."}
      </p>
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
      <div
        role="status"
        // `useMakingNews` says how far the work is, now and then. Here it changes all the time.
        aria-live={problem && /\d%/.test(problem) ? "off" : "polite"}
        className="pointer-events-none absolute inset-x-2 bottom-2 grid"
      >
        {problem && (
          <p className="max-w-96 justify-self-center rounded-control bg-bg-2 text-balance px-3 py-2 text-center text-sm text-text-1">
            {problem}
          </p>
        )}
      </div>
    </>
  );
}

function Transport(props: { vertical: boolean; full: boolean }) {
  const editor = useEditorStore();
  const playing = usePlayback((s) => s.playing);
  const speed = usePlayback((s) => s.speed);
  // All of them, so that the menus show what is on.
  const { loop, zoom } = useOptions((s) => s);
  const { toggle } = playback.getState();
  const { speeds, zooms, guides } = useMemo(() => previewChoices(editor), [editor]);
  useActions([...speeds, ...zooms, guides]);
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
        <Menu side="top" align="end" items={speeds.map(menuItem)}>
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
              { ...menuItem(zooms[0]!), shortcut: "z" },
              ...zooms.slice(1).map(menuItem),
              props.vertical && "separator",
              props.vertical && menuItem(guides),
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
      <span className="ml-2 @max-xs:hidden touch:@max-md:hidden">{timecode(durationMs, fps)}</span>
    </div>
  );
}
