import type { OpInput, Track } from "@picassio/core";
import { useEditorStore } from "../editor/store.ts";
import { options, useOptions } from "../preview/options.ts";
import { Field } from "../ui/field.tsx";
import { Input } from "../ui/input.tsx";
import { type Action, perform } from "../ui/shortcuts.ts";
import { Slider } from "../ui/slider.tsx";
import { Switch } from "../ui/switch.tsx";
import { trackActions } from "./actions.ts";

export type Patch = Extract<OpInput, { type: "track.update" }>["patch"];

/** Changes nothing in the project, so a viewer has it too. */
export function Solo({ track }: { track: Track }) {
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

export function TrackSettings(props: { track: Track; change(label: string, patch: Patch): void }) {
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
