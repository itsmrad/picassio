import {
  AudioClip,
  applyOps,
  type ClipOf,
  captionCues,
  captionWords,
  emptyProject,
  findCleanUp,
  Op,
  type OpInput,
  type ProjectDoc,
  rangeOfWords,
  spokenWords,
} from "@picassio/core";
import { expect, test } from "vitest";
import { readSubtitles, writeSrt } from "../src/dock/subtitles.ts";
import {
  captionTrack,
  cutOps,
  rewordOps,
  shownWords,
  talkingAssets,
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
  expect(() => readSubtitles("hello")).toThrow("no subtitles");
});
