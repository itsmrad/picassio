import { SOUNDS, type Sound } from "@picassio/core";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { playback } from "../editor/playback.ts";
import { type Editor, useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { labelOf } from "../lib/format.ts";
import { Button } from "../ui/button.tsx";
import type { Action } from "../ui/shortcuts.ts";
import { applyAsset, refOf } from "./assets.ts";
import { clock } from "./clock.ts";
import { Listen } from "./listen.tsx";
import { placeSound } from "./place-sound.ts";

/** Music by mood, or effects by sort. They come with the app and are free to use. */
export function Sounds({ kind }: { kind: Sound["kind"] }) {
  const groups = Map.groupBy(
    SOUNDS.filter((sound) => sound.kind === kind),
    (sound) => sound.group,
  );
  return (
    <div className="flex flex-col gap-4 px-4 pb-4">
      <p className="text-sm text-text-2">
        {kind === "music"
          ? "Free to use in any video. Music starts at the playhead and plays until the video ends."
          : "Free to use in any video. Effects start at the playhead."}
      </p>
      {[...groups].map(([group, sounds]) => (
        <section key={group} aria-label={labelOf(group)}>
          <h2 className="mb-1 font-semibold text-sm">{labelOf(group)}</h2>
          <ul>
            {sounds.map((sound) => (
              <Row key={sound.id} sound={sound} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Puts a sound on the timeline at the playhead and selects it. */
async function addSound(queries: QueryClient, editor: Editor, sound: Sound) {
  const { timeMs } = playback.getState();
  const { projectId } = editor.getState();
  try {
    const param = { id: sound.id };
    const asset = await read(api.sounds[":id"].$post({ param, json: { projectId } }));
    applyAsset(queries, asset);
    const { doc, commit, select } = editor.getState();
    const { ops, ids } = placeSound(doc, sound, refOf(asset), timeMs);
    if (commit(`Add ${sound.name}`, ops)) select(ids);
  } catch (error) {
    editor.getState().say((error as Error).message, "error");
  }
}

/** For Ctrl+K. */
export const soundActions = (queries: QueryClient, editor: Editor): Action[] =>
  SOUNDS.map((sound) => ({
    label: `${sound.kind === "music" ? "Music" : "Effect"}: ${sound.name}`,
    group: "Add a sound",
    run: () => void addSound(queries, editor, sound),
  }));

function Row({ sound }: { sound: Sound }) {
  const queries = useQueryClient();
  const editor = useEditorStore();
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    await addSound(queries, editor, sound);
    setBusy(false);
  };
  return (
    <li className="-ml-1 flex min-h-9 items-center gap-2">
      <Listen name={sound.name} src={`/api/sounds/${sound.id}/file`} />
      <p className="min-w-0 flex-1 truncate">
        {sound.name}
        <span className="ml-2 text-sm text-text-3 tabular-nums">
          {sound.durationMs < 10_000
            ? `${(sound.durationMs / 1000).toFixed(1)} s`
            : clock(sound.durationMs)}
          {sound.tempo && ` · ${Math.round(sound.tempo)} BPM`}
        </span>
      </p>
      <Button
        size="sm"
        className="touch:min-w-11"
        busy={busy}
        aria-label={`Add ${sound.name} to the timeline`}
        onClick={add}
      >
        Add
      </Button>
    </li>
  );
}
