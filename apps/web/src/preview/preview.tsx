import { projectDurationMs } from "@picassio/core";
import {
  Maximize,
  Minimize,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Smartphone,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { playback, usePlayback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { jumpToCut } from "../timeline/commands.ts";
import { timecode } from "../timeline/view.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { useShortcut } from "../ui/shortcuts.ts";
import { Spinner } from "../ui/spinner.tsx";
import { Handles } from "./handles.tsx";
import { shortcuts, toggleFullScreen, toggleLoop } from "./keys.ts";
import { options, useOptions, useStatus } from "./options.ts";
import { frameAt, Player } from "./player.ts";
import { isVertical } from "./stage.ts";

const MARGIN = 16;

export function Preview() {
  const editor = useEditorStore();
  const project = useEditor((s) => s.doc.canvas);
  const empty = useEditor((s) => projectDurationMs(s.doc) === 0);
  const guides = useOptions((s) => s.guides);
  const waiting = useStatus((s) => s.waiting);
  const root = useRef<HTMLDivElement>(null);
  const space = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<Player | null>(null);
  const keys = useMemo(() => shortcuts(editor), [editor]);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [full, setFull] = useState(false);

  useEffect(() => {
    player.current = new Player(editor, canvas.current!);
    return () => player.current!.close();
  }, [editor]);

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
  const scale = Math.max(
    0.01,
    Math.min((room.width - margin) / project.width, (room.height - margin) / project.height),
  );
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
      <div ref={space} className="relative min-h-0 flex-1 overflow-hidden">
        <div
          className="-translate-x-1/2 -translate-y-1/2 absolute top-1/2 left-1/2"
          style={{ width, height }}
        >
          <canvas
            ref={canvas}
            data-testid="picture"
            role="img"
            aria-label="Picture at the playhead"
            className="block size-full"
          />
          {!full && <Handles scale={scale} guides={guides} />}
          {empty && (
            <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-text-3">
              Add media to the timeline to see it here.
            </p>
          )}
          {waiting && (
            <div role="status" aria-label="Loading" className="absolute top-2 right-2">
              <Spinner />
            </div>
          )}
        </div>
      </div>
      <Transport vertical={isVertical(project)} full={full} />
    </div>
  );
}

function Shortcut(props: { combo: string; label: string; run(): void }) {
  useShortcut(props.combo, props.label, props.run, { group: "Preview" });
  return null;
}

function Transport(props: { vertical: boolean; full: boolean }) {
  const editor = useEditorStore();
  const playing = usePlayback((s) => s.playing);
  const { loop, guides } = useOptions((s) => s);
  const { toggle } = playback.getState();
  return (
    <div
      role="toolbar"
      aria-label="Playback"
      className="grid h-10 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 bg-bg-1 px-3"
    >
      <Clock />
      <div className="flex items-center gap-1">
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
      <div className="flex items-center justify-end gap-1">
        <IconButton label="Loop" shortcut="shift+l" pressed={loop} onClick={toggleLoop}>
          <Repeat />
        </IconButton>
        {props.vertical && (
          <IconButton
            label="Show the area that apps leave free"
            pressed={guides}
            onClick={() => options.setState({ guides: !guides })}
          >
            <Smartphone />
          </IconButton>
        )}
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
      <span className="ml-2">{timecode(durationMs, fps)}</span>
    </div>
  );
}
