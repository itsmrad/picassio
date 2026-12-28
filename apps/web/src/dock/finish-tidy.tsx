import { findClip, type ProjectDoc, type Transcripts } from "@picassio/core";
import { useEffect } from "react";
import { type Editor, useEditor, useEditorStore } from "../editor/store.ts";
import { cutVideo } from "./clean-up.tsx";
import { SMART, useTidy } from "./smart.ts";
import { lastLook, tidyOps } from "./tidy.ts";
import { speaks } from "./transcript.ts";
import { useTranscripts } from "./use-transcripts.ts";

const talking = (doc: ProjectDoc, clipIds: string[]) =>
  clipIds.flatMap((id) => findClip(doc, id) ?? []).filter((found) => speaks(doc, found));

/** Waits until the words of these clips are written down, then cuts and captions them as one edit. */
export function FinishTidy({ clipIds }: { clipIds: string[] }) {
  const editor = useEditorStore();
  const projectId = useEditor((s) => s.projectId);
  const doc = useEditor((s) => s.settled);
  const said = useTranscripts(projectId, doc);
  const found = talking(doc, clipIds);
  const isHere = ({ assetId }: { assetId: string }) =>
    found.some(({ clip }) => "assetId" in clip && clip.assetId === assetId);
  const missing = said.missing.filter(isHere);
  // Also when the clip got another file, which nobody listens to.
  const stopped = missing.find((m) => !m.active && m.job?.status !== "succeeded");
  const problem =
    said.files.find((f) => isHere(f) && f.error)?.error?.message ??
    (stopped && (stopped.job?.error || "The transcript was stopped, so nothing was cut."));
  // Also for the words of the other clips: a cut goes through them too.
  const waiting = !problem && (missing.length > 0 || said.loading);

  useEffect(() => {
    if (waiting || !useTidy.getState().asked) return;
    useTidy.setState({ asked: null });
    if (problem) editor.getState().say(problem, "error");
    else finishTidy(editor, clipIds, said.transcripts);
  });
  return null;
}

export function finishTidy(editor: Editor, clipIds: string[], transcripts: Transcripts) {
  // Not `doc`: that also shows a drag that is still going on, and the edit is made without it.
  const { settled, say } = editor.getState();
  const clips = talking(settled, clipIds).map((found) => found.clip);
  if (!clips.length) return say("The clip is gone, so nothing was cut.");
  if (!clips.some((clip) => "assetId" in clip && transcripts.get(clip.assetId)?.length))
    return say("No words were found in this clip, so there is nothing to cut.");
  const { ops, parts, left, savedMs, captioned } = tidyOps(settled, clips, transcripts, lastLook());
  const under =
    left > 0 && "Another clip may be talking in the rest: select both to cut there too.";
  if (!ops.length)
    return say(under || "There is nothing to cut, and the captions are already there.");
  const cut = parts > 0 && `${parts === 1 ? "1 part" : `${parts} parts`} cut, `;
  if (!cutVideo(editor, SMART.tidy.title, ops)) return;
  say(
    [
      cut && `${cut}${(savedMs / 1000).toFixed(1)} s shorter.`,
      captioned && "Captions added.",
      under,
    ]
      .filter(Boolean)
      .join(" "),
  );
}
