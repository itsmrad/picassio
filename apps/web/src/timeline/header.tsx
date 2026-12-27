import type { OpInput, Track } from "@picassio/core";
import { Eye, EyeOff, Lock, LockOpen, Volume2, VolumeX } from "lucide-react";
import { Popover, Slider } from "radix-ui";
import { memo } from "react";
import { useEditorStore } from "../editor/store.ts";

const iconButton =
  "grid size-6 shrink-0 place-items-center rounded-control text-text-3 hover:bg-bg-3 hover:text-text-1";

type Patch = Extract<OpInput, { type: "track.update" }>["patch"];

export const TrackHeader = memo(function TrackHeader({ track }: { track: Track }) {
  const editor = useEditorStore();
  const change = (label: string, patch: Patch) =>
    editor.getState().commit(label, [{ type: "track.update", trackId: track.id, patch }]);
  const sounds = track.role !== "captions";
  const toggle = (
    on: boolean,
    [OnIcon, OffIcon]: [typeof Eye, typeof Eye],
    [turnOff, turnOn]: [string, string],
    patch: Patch,
  ) => {
    const Icon = on ? OnIcon : OffIcon;
    const label = `${on ? turnOff : turnOn} ${track.name}`;
    return (
      <button
        type="button"
        className={`${iconButton} ${on ? "" : "text-text-1"}`}
        aria-label={label}
        title={label}
        onClick={() => change(on ? turnOff : turnOn, patch)}
      >
        <Icon className="size-3.5" />
      </button>
    );
  };

  return (
    <Popover.Root>
      <div className="flex h-full w-full items-center bg-bg-1 pr-1 pl-2 text-sm">
        <Popover.Trigger asChild>
          <button
            type="button"
            className="mr-auto h-6 min-w-0 truncate rounded-control px-1 text-text-2 hover:bg-bg-3 hover:text-text-1"
            title={`${track.name}: name, volume, order`}
          >
            {track.name}
          </button>
        </Popover.Trigger>
        {sounds &&
          toggle(!track.muted, [Volume2, VolumeX], ["Mute", "Unmute"], { muted: !track.muted })}
        {track.kind === "visual" &&
          toggle(!track.hidden, [Eye, EyeOff], ["Hide", "Show"], { hidden: !track.hidden })}
        {toggle(!track.locked, [LockOpen, Lock], ["Lock", "Unlock"], { locked: !track.locked })}
      </div>
      <Popover.Portal>
        <Popover.Content
          side="right"
          align="start"
          collisionPadding={8}
          className="z-50 flex w-60 flex-col gap-3 rounded-control border border-line bg-bg-2 p-3 text-sm shadow-black/40 shadow-lg"
        >
          <TrackSettings track={track} change={change} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
});

function TrackSettings(props: { track: Track; change(label: string, patch: Patch): void }) {
  const { track, change } = props;
  const editor = useEditorStore();
  const { doc, commit, preview } = editor.getState();
  const volume = (gainDb: number): OpInput[] => [
    { type: "track.update", trackId: track.id, patch: { gainDb } },
  ];
  const rename = (name: string) => {
    if (name.trim() && name !== track.name) change("Rename track", { name: name.trim() });
  };
  const at = doc.tracks.indexOf(track);
  const up = track.kind === "visual" ? at + 1 : at - 1;
  const down = track.kind === "visual" ? at - 1 : at + 1;
  const row = "h-7 rounded-control px-2 text-left hover:bg-bg-3 disabled:text-text-3";
  const moveTo = (index: number) => ({
    disabled: doc.tracks[index]?.kind !== track.kind,
    onClick: () => commit("Move track", [{ type: "track.move", trackId: track.id, index }]),
  });

  return (
    <>
      <label className="flex flex-col gap-1 text-text-2">
        Name
        <input
          key={track.name}
          defaultValue={track.name}
          maxLength={100}
          className="h-7 rounded-control bg-bg-3 px-2 text-text-1"
          onBlur={(e) => rename(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && rename(e.currentTarget.value)}
        />
      </label>
      {track.role !== "captions" && (
        <div className="flex flex-col gap-1 text-text-2">
          <span className="flex justify-between">
            Volume <span className="text-text-1">{track.gainDb.toFixed(1)} dB</span>
          </span>
          <Slider.Root
            className="relative flex h-6 items-center"
            min={-40}
            max={12}
            step={0.5}
            value={[Math.max(-40, track.gainDb)]}
            onValueChange={([db]) => preview(volume(db!))}
            onValueCommit={([db]) => {
              preview(null);
              commit("Change track volume", volume(db!));
            }}
          >
            <Slider.Track className="relative h-px grow bg-line-control">
              <Slider.Range className="absolute h-full bg-primary" />
            </Slider.Track>
            <Slider.Thumb
              aria-label={`Volume of ${track.name}`}
              className="block size-3 rounded-full bg-primary"
            />
          </Slider.Root>
        </div>
      )}
      <div className="flex flex-col border-line border-t pt-2">
        <button type="button" className={row} {...moveTo(up)}>
          Move up
        </button>
        <button type="button" className={row} {...moveTo(down)}>
          Move down
        </button>
        <button
          type="button"
          className={row}
          disabled={track.role === "main" || track.locked}
          onClick={() => commit("Delete track", [{ type: "track.remove", trackId: track.id }])}
        >
          Delete track{track.clips.length > 0 && ` and ${track.clips.length} clips`}
        </button>
      </div>
    </>
  );
}
