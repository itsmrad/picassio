import {
  AudioClip,
  applyOps,
  captionCues,
  captionWords,
  clipEnd,
  emptyProject,
  Op,
  type OpInput,
  type ProjectDoc,
  projectDurationMs,
  rangeOfWords,
  shownWords,
  spokenWords,
  VideoClip,
} from "@picassio/core";
import { expect, test } from "vitest";
import { bringBackOps, cutWords, lockedAgainst } from "../src/dock/bring-back.ts";
import { captionTrack, cutOps, search } from "../src/dock/transcript.ts";

const run = (doc: ProjectDoc, ops: OpInput[]) =>
  applyOps(
    doc,
    ops.map((op) => Op.parse(op)),
  );
const TEXT = "Um water goes in slowly. Then we um wait here.";
const said = TEXT.split(" ").map((text, i) => ({
  text,
  startMs: 500 + i * 500,
  endMs: 900 + i * 500,
}));
const transcripts = new Map([["talk", said]]);
const asset = { width: 640, height: 360, durationMs: 6000, hasAudio: true, name: "file" };

/** A talking video with captions, a picture beside it, and music under it. */
function talk() {
  const base = emptyProject();
  base.assets.talk = { ...asset, id: "talk", kind: "video" };
  base.assets.room = { ...asset, id: "room", kind: "video" };
  base.assets.song = { ...asset, id: "song", kind: "audio" };
  const at = { startMs: 0, durationMs: 6000 };
  const doc = run(base, [
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: VideoClip.parse({ type: "video", id: "talk", assetId: "talk", ...at }),
    },
    {
      type: "clip.add",
      trackId: "trk_overlay",
      clip: VideoClip.parse({ type: "video", id: "room", assetId: "room", muted: true, ...at }),
    },
    {
      type: "clip.add",
      trackId: "trk_music",
      clip: AudioClip.parse({ type: "audio", id: "song", assetId: "song", ...at }),
    },
    { type: "markers.set", markers: [{ id: "m", atMs: 4200, name: "here" }] },
  ]);
  const { track, ops } = captionTrack(doc);
  const clips = captionCues(spokenWords(doc, transcripts), 5);
  return run(doc, [...ops, { type: "captions.set", trackId: track.id, clips }]);
}
const captions = (doc: ProjectDoc) => captionWords(doc, captionTrack(doc).track.id);
const textOf = (words: { text: string }[]) => words.map((w) => w.text).join(" ");
const shown = (doc: ProjectDoc) => shownWords(spokenWords(doc, transcripts), captions(doc));
const cut = (doc: ProjectDoc, from: number, count: number) => {
  const words = shown(doc);
  return run(doc, cutOps([rangeOfWords(words, words.slice(from, from + count))]));
};
/** What plays when: file and time in it, at a few moments on a track. */
const plays = (doc: ProjectDoc, trackId: string) =>
  [100, 700, 1900, 2600, 3300, 4200, 4700, 5400, 5900].map((ms) => {
    const { clips } = doc.tracks.find((t) => t.id === trackId)!;
    const clip = clips.find((c) => c.startMs <= ms && clipEnd(c) > ms);
    if (clip?.type !== "video" && clip?.type !== "audio") return null;
    return `${clip.assetId} ${Math.round(clip.inMs + ms - clip.startMs)}`;
  });

test.each([
  ["at the start", 0, 1],
  ["in the middle", 2, 2],
  ["at the end", 8, 2],
])("words cut %s come back with picture, captions, and music", (_, from, count) => {
  const doc = talk();
  const short = cut(doc, from, count);
  expect(projectDurationMs(short)).toBeLessThan(6000);
  const [gone, ...more] = cutWords(short, transcripts);
  expect(more).toEqual([]);
  expect(gone!.text).toBe(textOf(said.slice(from, from + count)));

  const whole = run(short, bringBackOps(short, gone!, transcripts));
  expect(cutWords(whole, transcripts)).toEqual([]);
  expect(textOf(spokenWords(whole, transcripts))).toBe(TEXT);
  expect(textOf(captions(whole))).toBe(TEXT);
  expect(captions(whole).map((w) => w.startMs)).toEqual(captions(doc).map((w) => w.startMs));
  for (const id of ["trk_main", "trk_overlay", "trk_music"])
    expect(plays(whole, id)).toEqual(plays(doc, id));
  expect(whole.markers).toEqual(doc.markers);
});

test("words cut up to the end of the video come back with the music under them", () => {
  const doc = talk();
  const short = run(doc, cutOps([[4450, 6000]]));
  const [gone] = cutWords(short, transcripts);
  const whole = run(short, bringBackOps(short, gone!, transcripts));
  expect(textOf(captions(whole))).toBe(TEXT);
  for (const id of ["trk_main", "trk_music"]) expect(plays(whole, id)).toEqual(plays(doc, id));
});

test("words after the last clip of a locked recording do not come back", () => {
  const doc = run(talk(), cutOps([[4450, 6000]]));
  const [gone] = cutWords(doc, transcripts);
  expect(lockedAgainst(doc, gone!)).toBeUndefined();
  const locked = run(doc, [{ type: "track.update", trackId: "trk_main", patch: { locked: true } }]);
  expect(lockedAgainst(locked, gone!)?.id).toBe("trk_main");
});

test("one of several cuts comes back, and the others stay", () => {
  // "um" and then "goes in", so the later cut is made first.
  const short = cut(cut(talk(), 7, 1), 2, 2);
  const cuts = cutWords(short, transcripts);
  expect(cuts.map((c) => c.text)).toEqual(["goes in", "um"]);
  const again = run(short, bringBackOps(short, cuts[0]!, transcripts));
  expect(cutWords(again, transcripts).map((c) => c.text)).toEqual(["um"]);
  expect(textOf(captions(again))).toBe("Um water goes in slowly. Then we wait here.");
});

test("a long cut comes back sentence by sentence, in any order", () => {
  const short = cut(talk(), 3, 6);
  const [first, second] = cutWords(short, transcripts);
  expect([first!.text, second!.text]).toEqual(["in slowly.", "Then we um wait"]);
  const later = run(short, bringBackOps(short, second!, transcripts));
  expect(textOf(shown(later))).toBe("Um water goes Then we um wait here.");
  expect(plays(later, "trk_overlay")).toEqual(
    plays(later, "trk_main").map((p) => p?.replace("talk", "room") ?? null),
  );
  const [rest] = cutWords(later, transcripts);
  const whole = run(later, bringBackOps(later, rest!, transcripts));
  expect(textOf(shown(whole))).toBe(TEXT);
  expect(plays(whole, "trk_main")).toEqual(plays(talk(), "trk_main"));
});

test("words come back inside a caption that was grouped again after the cut", () => {
  const short = cut(talk(), 2, 1);
  const { track } = captionTrack(short);
  const clips = captionCues(captions(short), 5);
  const grouped = run(short, [{ type: "captions.set", trackId: track.id, clips }]);
  const whole = run(
    grouped,
    bringBackOps(grouped, cutWords(grouped, transcripts)[0]!, transcripts),
  );
  expect(textOf(captions(whole))).toBe(TEXT);
});

test("a picture that was not cut lasts longer, so it never turns black", () => {
  const doc = talk();
  const short = cut(doc, 2, 2);
  const lengthMs = projectDurationMs(short);
  const clip = VideoClip.parse({
    ...{ type: "video", id: "new", assetId: "room", muted: true },
    ...{ startMs: 0, durationMs: lengthMs },
  });
  const overlay = short.tracks.find((t) => t.id === "trk_overlay")!;
  const covered = run(short, [
    { type: "clip.remove", clipIds: overlay.clips.map((c) => c.id) },
    { type: "clip.add", trackId: overlay.id, clip },
  ]);
  const whole = run(
    covered,
    bringBackOps(covered, cutWords(covered, transcripts)[0]!, transcripts),
  );
  const [only] = whole.tracks.find((t) => t.id === "trk_overlay")!.clips;
  expect(clipEnd(only!)).toBe(projectDurationMs(whole));
});

test("two people who talked at once both come back, with captions", () => {
  const people = new Map([
    [
      "ana",
      [
        { text: "Hello", startMs: 200, endMs: 700 },
        { text: "well", startMs: 1000, endMs: 1600 },
      ],
    ],
    [
      "ben",
      [
        { text: "yes", startMs: 1100, endMs: 1400 },
        { text: "Right", startMs: 3000, endMs: 3400 },
      ],
    ],
  ]);
  const base = emptyProject();
  for (const id of ["ana", "ben"]) base.assets[id] = { ...asset, id, kind: "audio" };
  const voice = (id: string) =>
    AudioClip.parse({ type: "audio", id, assetId: id, startMs: 0, durationMs: 6000 });
  const both = run(base, [
    { type: "track.add", track: { id: "trk_ben", kind: "audio", role: "voice", name: "Ben" } },
    { type: "clip.add", trackId: "trk_voice", clip: voice("ana") },
    { type: "clip.add", trackId: "trk_ben", clip: voice("ben") },
  ]);
  const { track, ops } = captionTrack(both);
  const words = spokenWords(both, people);
  const clips = captionCues(words, 5);
  const doc = run(both, [...ops, { type: "captions.set", trackId: track.id, clips }]);
  const short = run(doc, cutOps([rangeOfWords(words, words.slice(1, 3))]));
  expect(textOf(captions(short))).toBe("Hello Right");

  const whole = run(short, bringBackOps(short, cutWords(short, people)[0]!, people));
  expect(cutWords(whole, people)).toEqual([]);
  expect(textOf(captions(whole))).toBe("Hello well yes Right");
});

test("search finds whole words first, then parts of words", () => {
  const words = spokenWords(talk(), transcripts);
  expect(search(words, "um").map(textOf)).toEqual(["Um", "um"]);
  expect(search(words, "we UM").map(textOf)).toEqual(["we um"]);
  expect(search(words, "slow").map(textOf)).toEqual(["slowly."]);
  expect(search(words, " ")).toEqual([]);
});

test("an hour of speech with 300 cuts is read quickly", () => {
  const words = Array.from({ length: 9000 }, (_, i) => ({
    text: i % 30 ? `word${i}` : "um",
    startMs: i * 400,
    endMs: i * 400 + 300,
  }));
  const hour = new Map([["talk", words]]);
  const base = emptyProject();
  base.assets.talk = { ...asset, id: "talk", kind: "video", durationMs: 3_600_000 };
  const clip = VideoClip.parse({
    ...{ type: "video", id: "talk", assetId: "talk", startMs: 0, durationMs: 3_600_000 },
  });
  const doc = run(base, [{ type: "clip.add", trackId: "trk_main", clip }]);
  const spoken = spokenWords(doc, hour);
  const ums = search(spoken, "um");
  expect(ums).toHaveLength(300);
  const short = run(doc, cutOps(ums.map((um) => rangeOfWords(spoken, um))));
  const start = performance.now();
  expect(cutWords(short, hour)).toHaveLength(300);
  expect(spokenWords(short, hour)).toHaveLength(8700);
  expect(performance.now() - start).toBeLessThan(1000);
});
