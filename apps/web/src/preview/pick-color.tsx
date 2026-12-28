import { useEffect, useState } from "react";
import { usePlayback } from "../editor/playback.ts";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { options } from "./options.ts";
import { colorAt } from "./player.ts";

const stop = () => options.setState({ picking: null });

/** Lies over the picture while someone points at the colour to remove from the selected clips. */
export function PickColor({ clipId }: { clipId: string }) {
  const editor = useEditorStore();
  const playing = usePlayback((s) => s.playing);
  const selected = useEditor((s) => s.selection.includes(clipId));
  const [under, setUnder] = useState<{ x: number; y: number; color: string } | null>(null);
  useEffect(() => {
    if (playing || !selected) stop();
  }, [playing, selected]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      stop();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  const look = (e: React.PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    const [x, y] = [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
    const color = x >= 0 && x <= 1 && y >= 0 && y <= 1 ? colorAt(x, y) : null;
    setUnder(color ? { x, y, color } : null);
    return color;
  };
  const take = (color: string) => {
    const { doc, selection, commit } = editor.getState();
    const clips = doc.tracks
      .flatMap((track) => track.clips)
      .filter((c) => selection.includes(c.id) && (c.type === "video" || c.type === "image"));
    commit(
      "Pick the colour to remove",
      clips.map((c) => ({
        type: "clip.update",
        clipId: c.id,
        patch: { removeColor: { color } },
      })),
    );
    stop();
  };

  return (
    <div
      data-testid="pick-color"
      className="absolute inset-0 cursor-crosshair touch-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        look(e);
      }}
      onPointerMove={look}
      onPointerLeave={() => setUnder(null)}
      onPointerUp={(e) => {
        const color = e.button === 0 && look(e);
        if (color) take(color);
      }}
    >
      <p
        role="status"
        className="pointer-events-none absolute inset-x-2 top-2 mx-auto w-fit rounded-control bg-bg-2 px-2 py-1 text-center text-sm text-text-1"
      >
        Choose the colour to remove.<span className="touch:hidden"> Escape stops.</span>
      </p>
      {under && (
        <i
          data-testid="picked-color"
          className="-translate-x-1/2 pointer-events-none absolute size-10 rounded-full border-2 border-[#fff] shadow-[0_0_0_1px_rgb(0_0_0/0.4)]"
          style={{
            left: `${under.x * 100}%`,
            top: `calc(${under.y * 100}% - 56px)`,
            background: under.color,
          }}
        />
      )}
    </div>
  );
}
