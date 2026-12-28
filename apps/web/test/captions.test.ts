import {
  AudioClip,
  applyOps,
  CaptionClip,
  type ClipOf,
  captionCues,
  captionWords,
  emptyProject,
  findCleanUp,
  Op,
  type OpInput,
  type ProjectDoc,
  rangeOfWords,
  shownWords,
  spokenWords,
} from "@picassio/core";
import { expect, test } from "vitest";
import { readSubtitles, srtToVtt, subtitleText, writeSrt } from "../src/dock/subtitles.ts";
import { tidyOps } from "../src/dock/tidy.ts";
import {
  captionTrack,
  cutName,
  cutOps,
  cutsIn,
  follow,
  joinOps,
  rewordOps,
  splitOps,
  staysBehind,
  talkingAssets,
  wordNames,
} from "../src/dock/transcript.ts";

const run = (doc: ProjectDoc, ops: OpInput[]) =>
  applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );
const said = "Water um goes in slowly. Then we wait.".split(" ").map((text, i) => ({
  text,
  startMs: 500 + i * 500,
  endMs: 900 + i * 500,
  language: "en",
}));
const transcripts = new Map([["ast_talk", said]]);

/** A project with one recording and captions for it. */
function talk() {
  const base = emptyProject();
  base.assets.ast_talk = {
    id: "ast_talk",
    kind: "audio",
    name: "talk.wav",
    durationMs: 6000,
    width: null,
    height: null,
    hasAudio: true,
  };
  const clip = {
    type: "audio",
    id: "clip_talk",
    assetId: "ast_talk",
    startMs: 0,
    durationMs: 6000,
  };
  const doc = run(base, [
    { type: "clip.add", trackId: "trk_voice", clip: AudioClip.parse(clip) } as OpInput,
  ]);
  const { track, ops } = captionTrack(doc);
  const clips = captionCues(spokenWords(doc, transcripts), 5);
  return {
    trackId: track.id,
    doc: run(doc, [...ops, { type: "captions.set", trackId: track.id, clips }]),
  };
}
const shown = (doc: ProjectDoc, trackId: string) =>
  shownWords(spokenWords(doc, transcripts), captionWords(doc, trackId));
const textOf = (words: { text: string }[]) => words.map((w) => w.text).join(" ");

test("cutting words removes them from the sound and from the captions", () => {
  const { doc, trackId } = talk();
  expect(talkingAssets(doc)).toEqual(["ast_talk"]);
  const words = shown(doc, trackId);
  expect(textOf(words)).toBe("Water um goes in slowly. Then we wait.");
  const after = run(doc, cutOps([rangeOfWords(words, [words[1]!])]));
  expect(textOf(shown(after, trackId))).toBe("Water goes in slowly. Then we wait.");
  expect(textOf(spokenWords(after, transcripts))).toBe("Water goes in slowly. Then we wait.");
});

test("cleaning up leaves nothing of a filler word, also right before the next word", () => {
  const { doc } = talk();
  const words = spokenWords(doc, transcripts);
  const cuts = findCleanUp(doc, words, { fillers: true, pausesOverMs: 600, leaveMs: 300 });
  const um = words[1]!;
  const cut = cuts.find((c) => c.reason === "filler")!;
  expect(cut.startMs).toBeLessThanOrEqual(um.startMs);
  expect(cut.endMs).toBeGreaterThanOrEqual(um.endMs);
  expect(cut.endMs).toBeLessThanOrEqual(words[2]!.startMs);
});

test("only what lies in the chosen clips is cut", () => {
  const [clip] = talk().doc.tracks.flatMap((track) => track.clips);
  const chosen = { ...clip!, startMs: 1000, durationMs: 2000 };
  const cut = (startMs: number, endMs: number) => ({
    reason: "pause" as const,
    text: "",
    clipId: clip!.id,
    startMs,
    endMs,
  });
  const found = [cut(0, 900), cut(800, 1500), cut(2000, 2400), cut(2980, 3500)];
  const parts = cutsIn([chosen], found).map((part) => [part.startMs, part.endMs]);
  expect(parts).toEqual([
    [1000, 1500],
    [2000, 2400],
  ]);
  // Two chosen clips that play at the same time have each part once.
  const both = [chosen, { ...chosen, startMs: 1200 }];
  expect(cutsIn(both, [cut(1300, 1500), cut(2900, 3100)])).toHaveLength(2);
});

test("a part keeps its name when its clip moves, and a locked clip stops the cut", () => {
  const { doc } = talk();
  const parts = (now: ProjectDoc) =>
    findCleanUp(now, spokenWords(now, transcripts), { fillers: true, pausesOverMs: 600 });
  const names = (now: ProjectDoc) => parts(now).map((cut) => cutName(now, cut));
  const found = doc.tracks.flatMap((track) => track.clips.map((clip) => ({ track, clip })));
  const { track, clip } = found.find((f) => f.clip.type !== "caption")!;
  const moves = [{ clipId: clip.id, trackId: track.id, startMs: clip.startMs + 1000 }];
  const moved = run(doc, [{ type: "clip.move", moves }]);
  expect(parts(moved)[0]!.startMs).not.toBe(parts(doc)[0]!.startMs);
  expect(names(moved)).toEqual(names(doc));

  expect(staysBehind(doc, 0)).toBeUndefined();
  const lock = (trackId: string) =>
    run(doc, [{ type: "track.update", trackId, patch: { locked: true } }]);
  expect(staysBehind(lock(track.id), 0)?.id).toBe(track.id);
  // What ends before the cut stays where it belongs.
  expect(staysBehind(lock(track.id), clip.startMs + clip.durationMs)).toBeUndefined();
});

test("cleaning up and captioning cuts, then captions what is left, in the look used last", () => {
  const { doc: captioned, trackId } = talk();
  const [clip] = captioned.tracks.find((t) => t.id === "trk_voice")!.clips;
  const bare = run(captioned, [{ type: "captions.set", trackId, clips: [] }]);

  const { ops, parts, savedMs, captioned: added } = tidyOps(bare, [clip!], transcripts, "karaoke");
  const after = run(bare, ops);
  const track = after.tracks.find((t) => t.id === trackId)!;
  expect(textOf(captionWords(after, trackId))).toBe("Water goes in slowly. Then we wait.");
  expect(track.captionStyle!.highlight).toBe("karaoke");
  expect([added, parts]).toEqual([true, 2]);
  const length = (doc: ProjectDoc) =>
    doc.tracks.find((t) => t.id === "trk_voice")!.clips.reduce((sum, c) => sum + c.durationMs, 0);
  expect(length(bare) - length(after)).toBe(savedMs);
  // Every caption is where its words are said.
  const said = spokenWords(after, transcripts).map((w) => w.startMs);
  expect(captionWords(after, trackId).map((w) => w.startMs)).toEqual(said);
  // Once more changes nothing.
  const pieces = after.tracks.find((t) => t.id === "trk_voice")!.clips;
  expect(tidyOps(after, pieces, transcripts, "bold").ops).toEqual([]);
});

test("captions that are there keep their corrections and their look", () => {
  const { doc, trackId } = talk();
  const [clip] = doc.tracks.find((t) => t.id === "trk_voice")!.clips;
  const corrected = run(doc, rewordOps(doc, shown(doc, trackId)[0]!, "Coffee"));
  const { ops, captioned } = tidyOps(corrected, [clip!], transcripts, "bold");
  const after = run(corrected, ops);
  expect(captioned).toBe(false);
  expect(textOf(captionWords(after, trackId))).toBe("Coffee goes in slowly. Then we wait.");
  const look = (now: ProjectDoc) => now.tracks.find((t) => t.id === trackId)!.captionStyle;
  expect(look(after)).toEqual(look(corrected));
});

test("a part is named after the clip its words are in, also with other sound above it", () => {
  const { doc } = talk();
  const above = AudioClip.parse({
    ...{ type: "audio", id: "clip_street", assetId: "ast_street" },
    ...{ startMs: 0, durationMs: 6000 },
  });
  const track = { id: "trk_above", kind: "audio", role: "voice", name: "Street" } as const;
  const both = run(
    {
      ...doc,
      assets: { ...doc.assets, ast_street: { ...doc.assets.ast_talk!, id: "ast_street" } },
    },
    [
      { type: "track.add", track, index: 0 },
      { type: "clip.add", trackId: track.id, clip: above },
    ],
  );
  const names = (now: ProjectDoc) =>
    findCleanUp(now, spokenWords(now, transcripts), { fillers: true }).map((c) => cutName(now, c));
  const moves = [{ clipId: above.id, trackId: track.id, startMs: 300 }];
  expect(names(both)).toEqual(names(doc));
  expect(names(run(both, [{ type: "clip.move", moves }]))).toEqual(names(doc));

  // It has nothing to say, but locked it would no longer fit the picture below it.
  const locked = run(both, [
    { type: "track.update", trackId: track.id, patch: { locked: true, muted: true } },
  ]);
  expect(staysBehind(locked, 1000)?.id).toBe(track.id);
});

test("a shortened pause knows how long it was", () => {
  const { doc } = talk();
  const words = spokenWords(doc, transcripts);
  const cuts = findCleanUp(doc, words, { pausesOverMs: 600, leaveMs: 300 });
  const pauses = cuts.filter((c) => c.reason === "pause");
  expect(pauses.length).toBeGreaterThan(0);
  for (const { startMs, endMs, pauseMs } of pauses) expect(pauseMs).toBe(endMs - startMs + 300);
});

test("a corrected word keeps its time, and an emptied one leaves only the caption", () => {
  const { doc, trackId } = talk();
  const [, um] = shown(doc, trackId);
  const fixed = run(doc, rewordOps(doc, um!, "always"));
  const [, always] = shown(fixed, trackId);
  expect(always).toMatchObject({ text: "always", startMs: um!.startMs, endMs: um!.endMs });

  const emptied = run(doc, rewordOps(doc, um!, " "));
  expect(textOf(captionWords(emptied, trackId))).toBe("Water goes in slowly. Then we wait.");
  expect(spokenWords(emptied, transcripts)).toHaveLength(said.length);
});

test("subtitle files are read and written with the same times", () => {
  const srt =
    "1\n00:00:01,000 --> 00:00:02,500\nWater goes in\n\n2\n01:00:03,020 --> 01:00:04,000\nslowly\n";
  expect(writeSrt(readSubtitles(srt))).toBe(srt);
  const vtt =
    "\uFEFFWEBVTT\r\n\r\nNOTE hi\r\n\r\n00:01.000 --> 00:03.000 align:start\r\n<v Ana>Two\r\nlines</v>\r\n\r\n00:02.500 --> 00:04.000\r\nlate\r\n";
  const cues = readSubtitles(vtt) as ClipOf<"caption">[];
  expect(cues.map((c) => [c.startMs, c.durationMs, textOf(c.words)])).toEqual([
    [1000, 2000, "Two lines"],
    [3000, 1000, "late"],
  ]);
  const signs = "WEBVTT\n\n00:01.000 --> 00:03.000\nR&amp;B &lt;3&nbsp;you &amp;lt;\n";
  expect(textOf((readSubtitles(signs)[0] as ClipOf<"caption">).words)).toBe("R&B <3 you &lt;");
  expect(() => readSubtitles("hello")).toThrow("no subtitles");
  expect(srtToVtt("1\n00:00:01,000 --> 00:00:02,500\nR&D, <now>\n")).toBe(
    "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nR&amp;D, &lt;now&gt;\n",
  );
  const [cue] = cues;
  const words = ["今天", "我们", "学", "，", "iPhone"].map((text) => ({ ...cue!.words[0]!, text }));
  expect(writeSrt([{ ...cue!, words }])).toContain("\n今天我们学，iPhone\n");
});

test("subtitles of two people at once are shown together", () => {
  const at = (from: number, to: number, text: string) =>
    `00:00:0${from},000 --> 00:00:0${to},000\n${text}\n\n`;
  const file =
    at(1, 3, "- Where are you?") + at(1, 3, "- At home.") + at(4, 9, "Long") + at(5, 6, "Inside");
  const cues = readSubtitles(file) as ClipOf<"caption">[];
  expect(cues.map((c) => [c.startMs, c.durationMs, textOf(c.words)])).toEqual([
    [1000, 2000, "- Where are you? - At home."],
    [4000, 5000, "Long Inside"],
  ]);
  const late = "1\n25:00:00,000 --> 25:00:01,000\nlate\n";
  expect(() => readSubtitles(late)).toThrow("times after 24 hours");
});

test("subtitle files are read in the letters they were saved in, or refused", () => {
  const text = "Über die Straße";
  const bytes = (data: number[] | Uint8Array) => new Uint8Array(data).buffer;
  const utf16 = Array.from(`\uFEFF${text}`, (c) => c.charCodeAt(0));
  expect(subtitleText(bytes(new TextEncoder().encode(`\uFEFF${text}`)))).toBe(text);
  expect(subtitleText(bytes(utf16.flatMap((c) => [c & 255, c >> 8])))).toBe(text);
  expect(subtitleText(bytes(utf16.flatMap((c) => [c >> 8, c & 255])))).toBe(text);
  // As older programs save it, with one byte for each letter.
  expect(() => subtitleText(bytes(utf16.slice(1)))).toThrow("Save it as UTF-8");
});

test("words keep their names when the video is cut before them or a word is corrected", () => {
  const { doc, trackId } = talk();
  const names = (doc: ProjectDoc) => wordNames(doc, shown(doc, trackId));
  const words = shown(doc, trackId);
  const wait = names(doc).at(-1)!;
  // The caption with "wait." moves, and the words before it are gone.
  const cut = run(doc, cutOps([rangeOfWords(words, words.slice(0, 2))]));
  expect(names(cut).indexOf(wait)).toBe(words.length - 3);
  expect(new Set(names(doc)).size).toBe(words.length);
  const gone = run(doc, cutOps([rangeOfWords(words, words.slice(-1))]));
  expect(names(gone)).not.toContain(wait);
});

test("a caption is split at a word and joined again, with its key words", () => {
  const { doc, trackId } = talk();
  const clips = (doc: ProjectDoc) =>
    doc.tracks.find((t) => t.id === trackId)!.clips as ClipOf<"caption">[];
  const marked = run(doc, [
    {
      type: "clip.update",
      clipId: clips(doc)[0]!.id,
      patch: { words: clips(doc)[0]!.words.map((w, i) => ({ ...w, emphasis: i === 3 })) },
    },
  ]);
  const goes = shown(marked, trackId)[2]!;
  expect(joinOps(marked, shown(marked, trackId)[0]!)).toBeNull();
  const split = run(marked, splitOps(marked, goes)!);
  expect(clips(split).map((c) => textOf(c.words))).toEqual([
    "Water um",
    "goes in slowly.",
    "Then we wait.",
  ]);
  const first = shown(split, trackId)[2]!;
  expect(splitOps(split, first)).toBeNull();
  expect(clips(run(split, joinOps(split, first)!))).toEqual(clips(marked));
});

test("emptying one of several equal words takes that one, not the last", () => {
  const { doc, trackId } = talk();
  const cue = CaptionClip.parse({
    type: "caption",
    id: "no",
    startMs: 0,
    durationMs: 900,
    words: [0, 300, 600].map((startMs) => ({ text: "no", startMs, endMs: startMs + 300 })),
  });
  const said = run(doc, [{ type: "captions.set", trackId, clips: [cue] }]);
  const after = run(said, rewordOps(said, captionWords(said, trackId)[0]!, ""));
  expect(captionWords(after, trackId).map((w) => w.startMs)).toEqual([300, 600]);
});

test("locked captions are never made a second time", () => {
  const { doc, trackId } = talk();
  const locked = run(doc, [{ type: "track.update", trackId, patch: { locked: true } }]);
  const { track, ops } = captionTrack(locked);
  expect([track.id, ops]).toEqual([trackId, []]);
  expect(() => run(locked, [{ type: "captions.set", trackId, clips: [] }])).toThrow("locked");
});

test("a chosen word is found again after its caption is split, joined, cut, or corrected", () => {
  const { doc, trackId } = talk();
  const read = (doc: ProjectDoc) => {
    const words = shown(doc, trackId);
    return { words, names: wordNames(doc, words) };
  };
  const before = read(doc);
  const goes = before.words[2]!;
  const split = run(doc, splitOps(doc, goes)!);
  expect(follow(before, read(split), 2)).toBe(2);
  const joined = run(split, joinOps(split, read(split).words[2]!)!);
  expect(follow(read(split), read(joined), 2)).toBe(2);
  const cut = run(doc, cutOps([rangeOfWords(before.words, [before.words[1]!])]));
  expect(follow(before, read(cut), 2)).toBe(1);
  expect(follow(before, read(cut), 1)).toBeNull();
  const respelled = run(doc, rewordOps(doc, goes, "runs"));
  expect(follow(before, read(respelled), 2)).toBe(2);
});

test("captions are not joined when one could not hold all the words", () => {
  const { doc, trackId } = talk();
  const cue = (id: string, startMs: number, count: number) =>
    CaptionClip.parse({
      type: "caption",
      id,
      startMs,
      durationMs: 1000,
      words: Array.from({ length: count }, (_, i) => ({ text: "so", startMs: i, endMs: i + 1 })),
    });
  const joins = (count: number) => {
    const clips = [cue("one", 0, 40), cue("two", 1000, count)];
    const full = run(doc, [{ type: "captions.set", trackId, clips }]);
    const ops = joinOps(full, captionWords(full, trackId)[40]!);
    return ops && run(full, ops).tracks.find((t) => t.id === trackId)!.clips.length;
  };
  expect(joins(20)).toBe(1);
  expect(joins(21)).toBeNull();
});

test("key words stay key words when captions are grouped again", () => {
  const { doc, trackId } = talk();
  const words = captionWords(doc, trackId).map((w, i) => ({ ...w, emphasis: i === 3 }));
  const clips = captionCues(words, 2);
  const again = run(doc, [{ type: "captions.set", trackId, clips }]);
  const key = captionWords(again, trackId).filter((w) => w.emphasis);
  expect(textOf(key)).toBe("in");
});
