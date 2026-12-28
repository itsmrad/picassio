import type { OpInput, Track, TrackRole } from "@picassio/core";
import { Eye, EyeOff, Lock, LockOpen, Plus, Volume2, VolumeX } from "lucide-react";
import { memo } from "react";
import { useEditorStore } from "../editor/store.ts";
import { options, useOptions } from "../preview/options.ts";
import { cx } from "../ui/cx.ts";
import { Field } from "../ui/field.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Menu } from "../ui/menu.tsx";
import { Popover } from "../ui/popover.tsx";
import { Slider } from "../ui/slider.tsx";
import { Switch } from "../ui/switch.tsx";
import { newTrack } from "./edit.ts";

type Patch = Extract<OpInput, { type: "track.update" }>["patch"];

const NEW_TRACKS: [label: string, role: TrackRole][] = [
  ["Pictures and text", "overlay"],
  ["Voice", "voice"],
  ["Music", "music"],
  ["Sound effects", "sfx"],
];

export function AddTrack() {
  const editor = useEditorStore();
  const add = (role: TrackRole) => {
    const { doc, commit } = editor.getState();
    const { id, op } = newTrack(doc, role);
    if (!commit("Add track", [op])) return;
    requestAnimationFrame(() =>
      document.querySelector(`[data-track="${id}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  };
  return (
    <Menu items={NEW_TRACKS.map(([label, role]) => ({ label, onSelect: () => add(role) }))}>
      <button
        type="button"
        className="ml-2 flex h-full items-center gap-1 rounded-control px-1 text-sm text-text-2 hover:bg-bg-3 hover:text-text-1"
      >
        <Plus aria-hidden className="size-3.5" /> Add track
      </button>
    </Menu>
  );
}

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
      <IconButton
        size="sm"
        label={label}
        // The row is lower than a fingertip, and the name needs the room.
        className={cx("max-md:size-6!", on ? "text-text-3!" : "text-text-1!")}
        onClick={() => change(on ? turnOff : turnOn, patch)}
      >
        <Icon />
      </IconButton>
    );
  };

  return (
    <div className="flex h-full w-full items-center bg-bg-1 pr-1 pl-2 text-sm">
      <Popover
        label={`${track.name} settings`}
        side="right"
        className="flex w-60 flex-col gap-3 text-sm"
        trigger={
          <button
            type="button"
            className="mr-auto h-6 min-w-0 truncate rounded-control px-1 text-text-2 hover:bg-bg-3 hover:text-text-1"
            title={`${track.name}: name, volume, order`}
          >
            {track.name}
          </button>
        }
      >
        <TrackSettings track={track} change={change} />
      </Popover>
      {sounds &&
        toggle(!track.muted, [Volume2, VolumeX], ["Mute", "Unmute"], { muted: !track.muted })}
      {track.kind === "visual" &&
        toggle(!track.hidden, [Eye, EyeOff], ["Hide", "Show"], { hidden: !track.hidden })}
      {toggle(!track.locked, [LockOpen, Lock], ["Lock", "Unlock"], { locked: !track.locked })}
    </div>
  );
});

function TrackSettings(props: { track: Track; change(label: string, patch: Patch): void }) {
  const { track, change } = props;
  const editor = useEditorStore();
  const { doc, commit, preview } = editor.getState();
  const solo = useOptions((s) => s.solo);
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
      <Field label="Name">
        <Input
          key={track.name}
          defaultValue={track.name}
          maxLength={100}
          className="bg-bg-3!"
          onBlur={(e) => rename(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && rename(e.currentTarget.value)}
        />
      </Field>
      {track.role !== "captions" && (
        <div className="flex flex-col gap-1 text-text-2">
          <span className="flex justify-between">
            Volume <span className="text-text-1">{track.gainDb.toFixed(1)} dB</span>
          </span>
          <Slider
            label={`Volume of ${track.name}`}
            min={-40}
            max={12}
            step={0.5}
            value={Math.max(-40, track.gainDb)}
            onDrag={(db) => preview(db === null ? null : volume(db))}
            onChange={(db) => commit("Change track volume", volume(db))}
          />
          <Switch
            label="Hear only this track"
            className="mt-1 w-full"
            checked={solo === track.id}
            onChange={(on) => options.setState({ solo: on ? track.id : null })}
          />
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
          Delete track{track.clips.length > 0 && " and its clips"}
        </button>
      </div>
    </>
  );
}
