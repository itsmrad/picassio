import type { OpInput, Track } from "@picassio/core";
import { Eye, EyeOff, Lock, LockOpen, Plus, Volume2, VolumeX } from "lucide-react";
import { memo } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { options, useOptions } from "../preview/options.ts";
import { cx } from "../ui/cx.ts";
import { Field } from "../ui/field.tsx";
import { IconButton } from "../ui/icon-button.tsx";
import { Input } from "../ui/input.tsx";
import { Menu, menuItem } from "../ui/menu.tsx";
import { Popover } from "../ui/popover.tsx";
import { type Action, asButton, perform } from "../ui/shortcuts.ts";
import { Slider } from "../ui/slider.tsx";
import { Switch } from "../ui/switch.tsx";
import { addTrackActions, trackActions } from "./actions.ts";

type Patch = Extract<OpInput, { type: "track.update" }>["patch"];

export function AddTrack() {
  const editor = useEditorStore();
  if (useEditor((s) => s.role === "viewer")) return null;
  return (
    <Menu items={addTrackActions(editor).map(menuItem)}>
      <button
        type="button"
        className="ml-2 flex h-full items-center gap-1 rounded-control px-1 text-sm text-text-2 hover:bg-bg-3 hover:text-text-1 max-sm:ml-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:bg-bg-1"
      >
        <Plus aria-hidden className="size-3.5" /> <span className="max-sm:sr-only">Add track</span>
      </button>
    </Menu>
  );
}

export const TrackHeader = memo(function TrackHeader({ track }: { track: Track }) {
  const editor = useEditorStore();
  const isViewer = useEditor((s) => s.role === "viewer");
  const change = (label: string, patch: Patch) =>
    editor.getState().commit(label, [{ type: "track.update", trackId: track.id, patch }]);
  const { mute, hide, lock } = trackActions(editor, track);
  const toggle = (
    action: Action | undefined,
    on: boolean,
    [OnIcon, OffIcon]: [typeof Eye, typeof Eye],
  ) => {
    if (!action) return null;
    const Icon = on ? OnIcon : OffIcon;
    return (
      <IconButton
        size="sm"
        {...asButton(action)}
        // As tall as the row, which is lower than a fingertip. Full size is in the track's settings.
        className={cx("touch:h-full! touch:w-6!", on ? "text-text-3!" : "text-text-1!")}
      >
        <Icon />
      </IconButton>
    );
  };

  if (isViewer && track.role === "captions") {
    return (
      <div className="flex h-full w-full items-center bg-bg-1 px-3 text-sm text-text-2">
        <span className="truncate">{track.name}</span>
      </div>
    );
  }
  return (
    <div className="flex h-full w-full items-center bg-bg-1 pr-1 pl-2 text-sm">
      <Popover
        label={`${track.name} settings`}
        side="right"
        className="flex w-60 flex-col gap-3 text-sm"
        trigger={
          <button
            type="button"
            className="mr-auto h-6 max-sm:w-full max-sm:text-left touch:h-full min-w-0 touch:min-w-11 truncate rounded-control px-1 text-text-2 hover:bg-bg-3 hover:text-text-1"
            title={isViewer ? track.name : `${track.name}: name, volume, order`}
          >
            {track.name}
          </button>
        }
      >
        {isViewer ? <Solo track={track} /> : <TrackSettings track={track} change={change} />}
      </Popover>
      {!isViewer && (
        // On a phone they are in the track's settings only.
        <span className="flex h-full items-center max-sm:hidden">
          {toggle(mute, !track.muted, [Volume2, VolumeX])}
          {toggle(hide, !track.hidden, [Eye, EyeOff])}
          {toggle(lock, !track.locked, [LockOpen, Lock])}
        </span>
      )}
    </div>
  );
});

/** Changes nothing in the project, so a viewer has it too. */
function Solo({ track }: { track: Track }) {
  const solo = useOptions((s) => s.solo);
  return (
    <Switch
      label="Hear only this track"
      className="mt-1 w-full"
      checked={solo === track.id}
      onChange={(on) => options.setState({ solo: on ? track.id : null })}
    />
  );
}

function TrackSettings(props: { track: Track; change(label: string, patch: Patch): void }) {
  const { track, change } = props;
  const editor = useEditorStore();
  const { commit, preview } = editor.getState();
  const volume = (gainDb: number): OpInput[] => [
    { type: "track.update", trackId: track.id, patch: { gainDb } },
  ];
  const rename = (name: string) => {
    if (name.trim() && name !== track.name) change("Rename track", { name: name.trim() });
  };
  const { mute, hide, lock, up, down, remove } = trackActions(editor, track);
  const row =
    "h-7 touch:h-11 shrink-0 truncate rounded-control px-2 text-left hover:bg-bg-3 disabled:text-text-3";
  const does = (action: Action) => ({
    disabled: !!action.blocked?.(),
    onClick: () => perform(action),
    children: action.short ?? action.label,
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
          <Solo track={track} />
        </div>
      )}
      <div className="hidden touch:flex flex-col border-line border-t pt-2">
        {mute && <button type="button" className={row} {...does(mute)} />}
        {hide && <button type="button" className={row} {...does(hide)} />}
        <button type="button" className={row} {...does(lock)} />
      </div>
      <div className="flex flex-col border-line border-t pt-2">
        <button type="button" className={row} {...does(up)} />
        <button type="button" className={row} {...does(down)} />
        <button type="button" className={row} {...does(remove)} />
      </div>
    </>
  );
}
