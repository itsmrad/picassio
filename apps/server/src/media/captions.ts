import type { ProjectDoc } from "@picassio/core";

/** The project's captions as a subtitle file. Times start at `startMs`. */
export function captionFile(
  doc: ProjectDoc,
  format: "srt" | "vtt",
  range: { startMs?: number; endMs?: number } = {},
): string {
  const { startMs = 0, endMs = Number.POSITIVE_INFINITY } = range;
  const cues = doc.tracks
    .filter((track) => !track.hidden)
    .flatMap((track) => track.clips)
    .filter((clip) => clip.type === "caption")
    .map((clip) => ({
      from: Math.max(clip.startMs, startMs),
      to: Math.min(clip.startMs + clip.durationMs, endMs),
      text: clip.words.map((w) => w.text.trim()).join(" "),
    }))
    .filter((cue) => cue.to > cue.from)
    .sort((a, b) => a.from - b.from);
  const mark = format === "srt" ? "," : ".";
  const time = (ms: number) => new Date(ms).toISOString().slice(11, 23).replace(".", mark);
  const blocks = cues.map(({ from, to, text }, i) => {
    const times = `${time(from - startMs)} --> ${time(to - startMs)}`;
    return format === "srt" ? `${i + 1}\n${times}\n${text}\n` : `${times}\n${escapeVtt(text)}\n`;
  });
  return (format === "vtt" ? "WEBVTT\n\n" : "") + blocks.join("\n");
}

const escapeVtt = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
