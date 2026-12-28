import { findClip } from "@picassio/core";
import { useEffect } from "react";
import { useEditor, useEditorStore } from "../editor/store.ts";
import { cutVideo } from "./clean-up.tsx";
import { SMART, useTidy } from "./smart.ts";
import { lastLook, tidyOps } from "./tidy.ts";
import { speaks } from "./transcript.ts";
import { useTranscripts } from "./use-transcripts.ts";

/** Waits until the words of these clips are written down, then cuts and captions them as one edit. */
export function FinishTidy({ clipIds }: { clipIds: string[] }) {
  const editor = useEditorStore();
  const projectId = useEditor((s) => s.projectId);
  const doc = useEditor((s) => s.doc);
  const said = useTranscripts(projectId, doc);
  const found = clipIds.flatMap((id) => findClip(doc, id) ?? []).filter((f) => speaks(doc, f));
  const isHere = ({ assetId }: { assetId: string }) =>
    found.some(({ clip }) => "assetId" in clip && clip.assetId === assetId);
  const missing = said.missing.filter(isHere);
  const files = said.files.filter(isHere);
  // Also when the clip got another file, which nobody listens to.
  const stopped = missing.find((m) => !m.active && m.job?.status !== "succeeded");
  const problem =
    files.find((f) => f.error)?.error?.message ??
    (stopped && (stopped.job?.error || "The transcript was stopped, so nothing was cut."));
  const waiting = !problem && (missing.length > 0 || files.some((f) => f.loading));

  useEffect(() => {
    if (waiting || !useTidy.getState().asked) return;
    useTidy.setState({ asked: null });
    const { doc, say } = editor.getState();
    if (problem) return say(problem, "error");
    const clips = found.map((f) => f.clip);
    if (!clips.length) return say("The clip is gone, so nothing was cut.");
    if (!files.some((f) => said.transcripts.get(f.assetId)?.length))
      return say("No words were found in this clip, so there is nothing to cut.");
    const { ops, parts, savedMs, captioned } = tidyOps(doc, clips, said.transcripts, lastLook());
    if (!ops.length) return say("There is nothing to cut, and the captions are already there.");
    const cut = parts && `${parts === 1 ? "1 part" : `${parts} parts`} cut, `;
    const shorter = `${(savedMs / 1000).toFixed(1)} s shorter.`;
    if (cutVideo(editor, SMART.tidy.title, ops))
      say([cut && cut + shorter, captioned && "Captions added."].filter(Boolean).join(" "));
  });
  return null;
}
