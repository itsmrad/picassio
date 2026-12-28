import type { Track } from "@picassio/core";
import { Eye, EyeOff, Lock, LockOpen, Plus, Volume2, VolumeX } from "lucide-react";
import { memo } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { cx } from "../ui/cx.ts";
import { IconButton } from "../ui/icon-button.tsx";
import { Menu, menuItem } from "../ui/menu.tsx";
import { part } from "../ui/part.tsx";
import { Popover } from "../ui/popover.tsx";
import { type Action, asButton } from "../ui/shortcuts.ts";
import { addTrackActions, trackActions } from "./actions.ts";
import type { Patch } from "./track-settings.tsx";

const settings = () => import("./track-settings.tsx");
export const TrackSettings = part(async () => (await settings()).TrackSettings);
const Solo = part(async () => (await settings()).Solo);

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
