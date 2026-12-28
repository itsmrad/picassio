import type { ClipInput, OpInput, ProjectDoc } from "@picassio/core";
// All of core would come along to the start page.
import { newId } from "@picassio/core/ids";

const LINES: [text: string, seconds: number, animateIn: "pop" | "rise" | "words"][] = [
  ["This is a video.\nPress Space to play it.", 3, "pop"],
  ["Drag an end of this clip\nto make it longer.", 3.5, "rise"],
  ["Click this text\nand change the words.", 3.5, "words"],
  ["Then drop in\nyour own footage.", 3, "pop"],
];
const BACKGROUND = "#24384a";

/** A first project that explains the editor by being one. It needs no media, so it plays at once. */
export function sampleOps(doc: ProjectDoc): OpInput[] {
  const track = doc.tracks.find(({ role }) => role === "main")!;
  const ops: OpInput[] = [{ type: "project.update", canvas: { background: BACKGROUND } }];
  let startMs = 0;
  for (const [text, seconds, animateIn] of LINES) {
    const clip: ClipInput = {
      id: newId("clip"),
      type: "text",
      name: text.split("\n")[0]!,
      startMs,
      durationMs: seconds * 1000,
      text,
      animateIn,
      style: { size: 0.045, lineHeight: 1.25, maxWidth: 0.86 },
    };
    ops.push({ type: "clip.add", trackId: track.id, clip });
    startMs += seconds * 1000;
  }
  return ops;
}
