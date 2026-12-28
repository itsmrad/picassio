import {
  CaptionClip,
  type Clip,
  diffDocs,
  emptyProject,
  findClip,
  type OpInput,
  type ProjectDoc,
  revertEffects,
  type SourcedClip,
} from "@picassio/core";
import { expect, test } from "vitest";
import {
  type AnimatedClip,
  clearKeyframes,
  cueProblem,
  cuesThatFit,
  lengthOps,
  rewordCue,
  setValues,
  speedOps,
  timingLimits,
  toggleKeyframe,
} from "../src/dock/clip-edits.ts";
import { placeAsset } from "../src/dock/place.ts";
import { add, run, spans, talk } from "./placing.ts";

const patch = (doc: ProjectDoc, clip: Clip, change: Record<string, unknown>) =>
  run(doc, [{ type: "clip.update", clipId: clip.id, patch: change }]);
const clipOf = (doc: ProjectDoc, id: string) => findClip(doc, id)!.clip;

test("a new speed keeps the same part of the source and moves the clips after it", () => {
  const first = add(emptyProject(), talk, 0);
  const { doc } = add(first.doc, talk, 10_000);
  const clip = clipOf(doc, first.clipId) as SourcedClip;
  expect(spans(run(doc, speedOps(doc, [clip.id], 0.5)), "main")).toEqual([
    [0, 20_000],
    [20_000, 30_000],
  ]);
  const all = doc.tracks[0]!.clips.map((c) => c.id);
  expect(spans(run(doc, speedOps(doc, all, 2)), "main")).toEqual([
    [0, 5000],
    [5000, 10_000],
  ]);
});

test("values change at the playhead once they have keyframes", () => {
  let { doc, clipId } = add(emptyProject(), talk, 0);
  const clip = () => clipOf(doc, clipId) as AnimatedClip;
  const keys = () => clip().transform.keyframes.scale?.map((k) => [k.atMs, k.value]);

  doc = patch(doc, clip(), setValues(clip(), { scale: 2 }, 1000));
  expect([clip().transform.scale, keys()]).toEqual([2, undefined]);

  doc = patch(doc, clip(), toggleKeyframe(clip(), ["scale"], 1000));
  doc = patch(doc, clip(), setValues(clip(), { scale: 3 }, 4000));
  doc = patch(doc, clip(), setValues(clip(), { scale: 4 }, 4010));
  expect(keys()).toEqual([
    [1000, 2],
    [4000, 4],
  ]);

  // The right half of a split has already played the first part of its animation.
  doc = run(doc, [{ type: "clip.split", clipId, atMs: 2000, newClipId: "right" }]);
  const right = clipOf(doc, "right") as AnimatedClip;
  doc = patch(doc, right, setValues(right, { scale: 9 }, 4000));
  expect((clipOf(doc, "right") as AnimatedClip).transform.keyframes.scale![1]!.value).toBe(9);

  doc = patch(doc, clip(), toggleKeyframe(clip(), ["scale"], 1000));
  doc = patch(doc, clip(), clearKeyframes(clip(), ["scale"], 1000));
  expect([clip().transform.scale, keys()]).toEqual([4, []]);
});

test("a keyframe added on the way, and removing them all, leave the picture as it is there", () => {
  let { doc, clipId } = add(emptyProject(), talk, 0);
  const clip = () => clipOf(doc, clipId) as AnimatedClip;
  const scale = [
    { atMs: 0, value: 1, ease: "linear" },
    { atMs: 4000, value: 3, ease: "linear" },
  ];
  doc = patch(doc, clip(), { transform: { keyframes: { scale } } });
  const added = patch(doc, clip(), toggleKeyframe(clip(), ["scale"], 2000));
  const { keyframes } = (clipOf(added, clipId) as AnimatedClip).transform;
  expect(keyframes.scale!.map((k) => [k.atMs, k.value])).toEqual([
    [0, 1],
    [2000, 2],
    [4000, 3],
  ]);
  doc = patch(doc, clip(), clearKeyframes(clip(), ["scale"], 3000));
  expect(clip().transform.scale).toBe(2.5);
});

test("a file with a longer name than a clip can have still goes on the timeline", () => {
  const { doc, clipId } = add(emptyProject(), { ...talk, name: `${"a".repeat(250)}.mp4` }, 0);
  expect(clipOf(doc, clipId).name).toBe("a".repeat(200));
});

test("captions of a long video show more words at once when a track cannot hold them", () => {
  const words = Array.from({ length: 12_000 }, (_, i) => ({
    ...{ text: "word", startMs: i * 400, endMs: i * 400 + 300 },
    ...{ clipId: "talk", clipEndMs: 4_800_000 },
  }));
  const cues = cuesThatFit(words, 1)!;
  expect([cues.wordsPerCue, cues.clips.length]).toEqual([3, 4000]);
  expect(cues.notice).toContain("It shows 3.");
  expect(cuesThatFit(words.slice(0, 100), 1)).toMatchObject({ wordsPerCue: 1, notice: false });
  // Each of these ends a sentence, so more words at once do not help.
  expect(
    cuesThatFit(
      words.map((w) => ({ ...w, text: "End." })),
      1,
    ),
  ).toBeNull();
});

test("corrected captions keep the times of words that did not change", () => {
  const words = [
    { text: "Watr", startMs: 0, endMs: 500 },
    { text: "goes", startMs: 500, endMs: 900 },
    { text: "first", startMs: 900, endMs: 1900 },
  ];
  const cue = CaptionClip.parse({ type: "caption", id: "c", startMs: 0, durationMs: 2000, words });
  const times = (text: string) => rewordCue(cue, text).map((w) => [w.text, w.startMs, w.endMs]);
  expect(times("Water goes first")).toEqual([
    ["Water", 0, 500],
    ["goes", 500, 900],
    ["first", 900, 1900],
  ]);
  expect(times("Watr goes in first")).toEqual([
    ["Watr", 0, 500],
    ["goes", 500, 767],
    ["in", 767, 900],
    ["first", 900, 1900],
  ]);
  expect(times("goes first").map(([text]) => text)).toEqual(["goes", "first"]);
  expect(times("so Watr goes first")[0]).toEqual(["so", 0, 167]);
});

const caption = (id: string, startMs: number) =>
  CaptionClip.parse({
    type: "caption",
    id,
    startMs,
    durationMs: 1000,
    words: [{ text: id, startMs: 0, endMs: 1000 }],
  });
/** Two videos of ten seconds with a caption over each. */
function captioned() {
  const first = add(emptyProject(), talk, 0);
  const second = add(first.doc, talk, 10_000);
  const track = second.doc.tracks.find((t) => t.role === "captions")!;
  const clips = [caption("one", 1000), caption("two", 12_000)];
  const doc = run(second.doc, [{ type: "captions.set", trackId: track.id, clips }]);
  return { doc, first: first.clipId };
}

test("captions follow the main track when a clip before them gets longer or shorter", () => {
  const { doc, first } = captioned();
  const clip = clipOf(doc, first) as SourcedClip;
  const slow = run(doc, speedOps(doc, [clip.id], 0.5));
  expect([spans(slow, "main")[1]![0], spans(slow, "captions")[1]![0]]).toEqual([20_000, 22_000]);
  const short = run(doc, lengthOps(doc, first, 4000));
  expect([spans(short, "main")[1]![0], spans(short, "captions")[1]![0]]).toEqual([4000, 6000]);
});

/** What each caption shows and when, with the times of its words on the timeline. */
const cues = (doc: ProjectDoc) =>
  doc.tracks
    .find((t) => t.role === "captions")!
    .clips.flatMap((c) => (c.type === "caption" ? [c] : []))
    .map((c) => [
      c.id,
      c.startMs,
      c.startMs + c.durationMs,
      ...c.words.map((w) => `${w.text} ${c.startMs + w.startMs}-${c.startMs + w.endMs}`),
    ]);

/** As `captioned`, with a second caption over the end of the first video, where a cut would be. */
function captionedToTheEnd() {
  const { doc, first } = captioned();
  const track = doc.tracks.find((t) => t.role === "captions")!;
  const words = [
    { text: "to", startMs: 0, endMs: 1000 },
    { text: "end", startMs: 1000, endMs: 2000 },
  ];
  const last = CaptionClip.parse({
    ...{ type: "caption", id: "last", startMs: 8000, durationMs: 2000, words },
  });
  const clips = [caption("one", 1000), last, caption("two", 12_000)];
  return { doc: run(doc, [{ type: "captions.set", trackId: track.id, clips }]), first };
}

test("a new speed keeps every caption on its words, and undo brings back what was there", () => {
  const { doc, first } = captionedToTheEnd();
  const fast = run(doc, speedOps(doc, [first], 2));
  expect(cues(fast)).toEqual([
    ["one", 500, 1000, "one 500-1000"],
    ["last", 4000, 5000, "to 4000-4500", "end 4500-5000"],
    ["two", 7000, 8000, "two 7000-8000"],
  ]);
  expect(revertEffects(fast, diffDocs(doc, fast)).doc).toEqual(doc);
  const slow = run(doc, speedOps(doc, [first], 0.5));
  expect(cues(slow)).toEqual([
    ["one", 2000, 4000, "one 2000-4000"],
    ["last", 16_000, 20_000, "to 16000-18000", "end 18000-20000"],
    ["two", 22_000, 23_000, "two 22000-23000"],
  ]);
  const all = doc.tracks[0]!.clips.map((c) => c.id);
  expect(cues(run(doc, speedOps(doc, all, 10))).map(([id]) => id)).toEqual(["one", "last", "two"]);
});

/** Two videos of ten seconds with titles over them, each given as its start and end. */
function titled(...times: [number, number][]) {
  const { doc, first } = captioned();
  const trackId = doc.tracks.find((t) => t.role === "overlay")!.id;
  const titles = times.map(([startMs, endMs], i): OpInput => {
    const id = `title${i}`;
    const clip = { type: "text" as const, id, text: id, startMs, durationMs: endMs - startMs };
    return { type: "clip.add", trackId, clip };
  });
  return { doc: run(doc, titles), first };
}
const titlesAt = (doc: ProjectDoc, ids: string[], speed: number) =>
  spans(run(doc, speedOps(doc, ids, speed)), "overlay");

test("a new speed moves titles along, whole when there is room", () => {
  // Over the start, over the end, across the cut, and over the second video.
  const { doc, first } = titled([0, 3000], [6000, 7000], [9000, 12_000], [14_000, 15_000]);
  const fast = run(doc, speedOps(doc, [first], 2));
  expect(spans(fast, "overlay")).toEqual([
    [0, 3000],
    [3000, 4000],
    [4500, 7500],
    [9000, 10_000],
  ]);
  expect(revertEffects(fast, diffDocs(doc, fast)).doc).toEqual(doc);
  expect(titlesAt(doc, [first], 0.5)).toEqual([
    [0, 3000],
    [12_000, 13_000],
    [18_000, 21_000],
    [24_000, 25_000],
  ]);
});

test("a title is shortened only when the video ends or the next title starts", () => {
  const alone = titled([7000, 10_000]);
  const second = alone.doc.tracks[0]!.clips[1]!.id;
  const oneClip = run(alone.doc, [{ type: "clip.remove", clipIds: [second], ripple: "none" }]);
  expect(titlesAt(oneClip, [alone.first], 2)).toEqual([[3500, 5000]]);

  const logo = titled([3000, 20_000]);
  expect(titlesAt(logo.doc, [logo.first], 2)).toEqual([[1500, 15_000]]);
  const pastTheEnd = titled([3000, 22_000]);
  expect(titlesAt(pastTheEnd.doc, [pastTheEnd.first], 2)).toEqual([[1500, 17_000]]);
  // Nothing after it on its track, and still room over the second video.
  const early = titled([0, 7000]);
  expect(titlesAt(early.doc, [early.first], 2)).toEqual([[0, 7000]]);

  const row = titled([0, 2500], [2500, 5000], [5000, 7500], [7500, 10_000], [10_000, 12_500]);
  const { doc, first } = row;
  expect(titlesAt(doc, [first], 2)).toEqual([
    [0, 1250],
    [1250, 2500],
    [2500, 3750],
    [3750, 5000],
    [5000, 7500],
  ]);
  expect(titlesAt(doc, [first], 0.9).slice(0, 4)).toEqual([
    [0, 2500],
    [2500, 5000],
    [5000, 7500],
    [7500, 10_000],
  ]);
});

test("a video over the main track gets its new speed together with the main track", () => {
  const { doc: before, first } = captioned();
  const trackId = before.tracks.find((t) => t.role === "overlay")!.id;
  const { startMs: _, ...video } = clipOf(before, first) as SourcedClip;
  const over = (id: string, startMs: number): OpInput => ({
    type: "clip.add",
    trackId,
    clip: { ...video, id, startMs, durationMs: 5000 },
  });
  const doc = run(before, [over("x", 0), over("y", 5000)]);
  expect(titlesAt(doc, [first, "x", "y"], 2)).toEqual([
    [0, 2500],
    [2500, 5000],
  ]);
  expect(titlesAt(doc, [first, "x", "y"], 0.5)).toEqual([
    [0, 10_000],
    [10_000, 20_000],
  ]);
  // A title that touches the slower video makes room for it, and the next one stays with its clip.
  const title = (id: string, startMs: number, durationMs: number): OpInput => ({
    type: "clip.add",
    trackId,
    clip: { type: "text", id, text: id, startMs, durationMs },
  });
  const mixed = run(before, [over("x", 0), title("a", 5000, 3000), title("b", 14_000, 1000)]);
  expect(titlesAt(mixed, [first, "x"], 0.5)).toEqual([
    [0, 10_000],
    [10_000, 13_000],
    [24_000, 25_000],
  ]);
  // It went past the end of the video before, so it may still.
  const past = run(before, [over("x", 17_000)]);
  const all = past.tracks[0]!.clips.map((c) => c.id);
  expect(titlesAt(past, [...all, "x"], 2)).toEqual([[8500, 11_000]]);
});

test("a new speed for hundreds of clips with captions is small enough to save", () => {
  let doc = captioned().doc;
  const [clip] = doc.tracks[0]!.clips;
  const main = doc.tracks[0]!.id;
  const numbers = Array.from({ length: 300 }, (_, i) => i);
  const text = "five words in each caption".split(" ");
  const words = text.map((word, i) => ({ text: word, startMs: i * 200, endMs: i * 200 + 200 }));
  const cue = (i: number) => ({ ...caption(`cue${i}`, i * 1000), words });
  doc = run(doc, [
    { type: "clip.remove", clipIds: doc.tracks[0]!.clips.map((c) => c.id) },
    ...numbers.map((i): OpInput => {
      const part = { ...clip!, id: `part${i}`, startMs: i * 2000, durationMs: 2000 };
      return { type: "clip.add", trackId: main, clip: part };
    }),
    {
      type: "captions.set",
      trackId: doc.tracks.find((t) => t.role === "captions")!.id,
      clips: Array.from({ length: 600 }, (_, i) => cue(i)),
    },
  ]);
  const ids = numbers.map((i) => `part${i}`);
  const ops = speedOps(doc, ids, 1.25);
  expect(ops.filter((op) => op.type === "captions.set")).toHaveLength(1);
  expect(JSON.stringify(ops).length).toBeLessThan(1_000_000);
  const fast = run(doc, ops);
  expect(spans(fast, "captions").at(-1)).toEqual([479_200, 480_000]);
  expect(spans(fast, "main").at(-1)).toEqual([478_400, 480_000]);
});

test("captions keep to a faster clip when gaps stay open, and the later ones stay", () => {
  const { doc, first } = captionedToTheEnd();
  const fast = run(doc, speedOps(doc, [first], 2, false));
  expect(spans(fast, "captions")).toEqual([
    [500, 1000],
    [4000, 5000],
    [12_000, 13_000],
  ]);
  expect(spans(fast, "main")[1]).toEqual([10_000, 20_000]);
});

test("captions belong to a separate voice, and a locked track stays as it is", () => {
  const { doc: before, first } = captionedToTheEnd();
  const voice = { ...talk, id: "ast_voice", kind: "audio" as const, durationMs: 20_000 };
  const placed = placeAsset(before, voice, 0, "voice");
  const doc = run(before, placed.ops);
  expect(cues(run(doc, speedOps(doc, [first], 2)))).toEqual(cues(doc));
  expect(spans(run(doc, speedOps(doc, [placed.clipId], 2)), "captions")).toEqual([
    [500, 1000],
    [4000, 5000],
    [6000, 6500],
  ]);
  const trackId = before.tracks.find((t) => t.role === "captions")!.id;
  const locked = run(before, [{ type: "track.update", trackId, patch: { locked: true } }]);
  expect(cues(run(locked, speedOps(locked, [first], 2)))).toEqual(cues(before));
});

test("a separate voice is never cut or moved by a new length", () => {
  const { doc: before, first } = captioned();
  const voice = { ...talk, id: "ast_voice", kind: "audio" as const, durationMs: 20_000 };
  const doc = run(before, placeAsset(before, voice, 0, "voice").ops);
  expect(spans(run(doc, lengthOps(doc, first, 4000)), "voice")).toEqual([[0, 20_000]]);
});

test("a new speed keeps keyframes on the same pictures", () => {
  let { doc, clipId } = add(emptyProject(), talk, 0);
  const clip = () => clipOf(doc, clipId) as AnimatedClip & SourcedClip;
  doc = patch(doc, clip(), toggleKeyframe(clip(), ["scale"], 6000));
  doc = run(doc, speedOps(doc, [clipId], 2));
  expect(clip().transform.keyframes.scale!.map((k) => k.atMs)).toEqual([3000]);
});

test("start and length stop at the file and at the neighbours", () => {
  const { doc, first } = captioned();
  expect(timingLimits(doc, first)).toMatchObject({ longestMs: 10_000, lastStartMs: 0 });
  expect(timingLimits(doc, "one")).toEqual({
    firstStartMs: 0,
    lastStartMs: 11_000,
    longestMs: 11_000,
  });
});

test("captions with too many words or letters are refused in plain words", () => {
  expect(cueProblem("just enough")).toBeNull();
  expect(cueProblem("word ".repeat(61))).toContain("60 words");
  expect(cueProblem(`a ${"x".repeat(81)}`)).toContain("too long");
});
