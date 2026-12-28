import { CaptionClip, type ClipOf, clipEnd, MAX_MS, newId } from "@picassio/core";
import { joinWords } from "@picassio/render";

type Cue = ClipOf<"caption">;

const LINE =
  /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
/** How WebVTT writes signs that mean something in the file itself. */
const SIGNS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };
/** What one caption can hold. */
const MAX_WORDS = 60;
const MAX_CUES = 5000;

/** The text of a subtitle file. Throws an Error that says what to do when its letters are unknown. */
export function subtitleText(bytes: ArrayBuffer): string {
  const [first, second] = new Uint8Array(bytes);
  const [little, big] = [first === 0xff && second === 0xfe, first === 0xfe && second === 0xff];
  try {
    const decoder = new TextDecoder(little ? "utf-16le" : big ? "utf-16be" : "utf-8", {
      fatal: true,
    });
    return decoder.decode(bytes);
  } catch {
    throw new Error("The letters in this file cannot be read. Save it as UTF-8, then try again.");
  }
}

/** Reads an SRT or WebVTT file. Throws an Error that says what to do when it holds no subtitles. */
export function readSubtitles(file: string): Cue[] {
  const cues: Cue[] = [];
  let free = 0;
  const blocks = file
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/);
  const timed = blocks.flatMap((block) => {
    const lines = block.split("\n");
    const at = lines.findIndex((line) => LINE.test(line));
    if (at < 0) return [];
    const [, ...parts] = LINE.exec(lines[at]!)!;
    const ms = (from: number) => {
      const [h = "0", m, s, fraction] = parts.slice(from, from + 4);
      return (
        ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(fraction!.padEnd(3, "0"))
      );
    };
    const text = lines
      .slice(at + 1)
      .join(" ")
      .replace(/<[^>]*>|\{\\[^}]*\}/g, "")
      .replace(/&(amp|lt|gt|quot|nbsp);/g, (_, name: string) => SIGNS[name]!)
      .trim();
    return text ? [{ startMs: ms(0), endMs: ms(4), words: text.split(/\s+/) }] : [];
  });
  timed.sort((a, b) => a.startMs - b.startMs);

  // Two people at once, or a line inside a longer one: shown together.
  const shown: typeof timed = [];
  for (const cue of timed) {
    if (cue.endMs > MAX_MS)
      throw new Error("This file has times after 24 hours. Correct them, then try again.");
    const last = shown.at(-1);
    if (last && cue.startMs < last.endMs && cue.endMs <= last.endMs) last.words.push(...cue.words);
    else shown.push(cue);
  }

  for (const { words, ...cue } of shown) {
    const startMs = Math.max(free, cue.startMs);
    if (cue.endMs <= startMs) continue;
    const all = spread(words, cue.endMs - startMs);
    for (let i = 0; i < all.length; i += MAX_WORDS) {
      const part = all.slice(i, i + MAX_WORDS);
      const from = part[0]!.startMs;
      cues.push(
        CaptionClip.parse({
          type: "caption",
          id: newId("clip"),
          startMs: startMs + from,
          durationMs: Math.max(1, part.at(-1)!.endMs - from),
          words: part.map((w) => ({ ...w, startMs: w.startMs - from, endMs: w.endMs - from })),
        }),
      );
    }
    free = cue.endMs;
  }
  if (!cues.length) throw new Error("There are no subtitles in this file. Use an SRT or VTT file.");
  if (cues.length > MAX_CUES)
    throw new Error(
      `This file has ${cues.length} subtitles. Up to ${MAX_CUES} fit in one project.`,
    );
  return cues;
}

/** Subtitle files time whole lines, so longer words get more of the line's time. */
function spread(words: string[], durationMs: number) {
  const letters = words.reduce((sum, word) => sum + word.length + 1, 0);
  let passed = 0;
  return words.map((word) => {
    const startMs = Math.round((passed / letters) * durationMs);
    passed += word.length + 1;
    return { text: word.slice(0, 80), startMs, endMs: Math.round((passed / letters) * durationMs) };
  });
}

const stamp = (ms: number) => new Date(ms).toISOString().slice(11, 23).replace(".", ",");

// shortcut: SRT times wrap after 24 hours, which no project reaches.
export const writeSrt = (cues: Cue[]) =>
  cues
    .map((cue, i) => {
      const text = joinWords(cue.words.map((w) => w.text));
      return `${i + 1}\n${stamp(cue.startMs)} --> ${stamp(clipEnd(cue))}\n${text}\n`;
    })
    .join("\n");

/** The same subtitles in the other common format. */
export const srtToVtt = (srt: string) =>
  `WEBVTT\n\n${srt
    .split("\n")
    .map((line) =>
      LINE.test(line)
        ? line.replaceAll(",", ".")
        : line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    )
    .join("\n")}`;
