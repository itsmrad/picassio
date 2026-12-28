import { type AssetRef, emptyProject, type ProjectDoc } from "@picassio/core";
import { expect, test } from "vitest";
import { fitIn, musicStart } from "../src/dock/fit.ts";
import { placeAsset, placeOnTop, roleOf } from "../src/dock/place.ts";
import { add, run, spans, talk } from "./placing.ts";

const beep: AssetRef = {
  ...talk,
  id: "ast_beep",
  kind: "audio",
  name: "beep.wav",
  durationMs: 800,
};

test("on top goes over the talk from the playhead, and never plays alone after it", () => {
  const { doc } = add(emptyProject(), talk, 0);
  const still: AssetRef = { ...talk, id: "ast_still", kind: "image", durationMs: null };
  const onTop = (atMs: number, isSticker = false, to = doc) =>
    run(to, placeOnTop(to, still, atMs, isSticker).ops);
  const sticker = onTop(3000, true);
  expect(spans(sticker, "main")).toEqual([[0, 10_000]]);
  expect(spans(sticker, "overlay")).toEqual([[3000, 7000]]);
  const look = (from: ProjectDoc) => from.tracks.find((t) => t.role === "overlay")!.clips[0];
  expect(look(sticker)).toMatchObject({ transform: { scale: 0.35, fit: "contain" } });
  expect(look(onTop(3000))).toMatchObject({ transform: { scale: 1 } });
  expect(spans(onTop(8000), "overlay")).toEqual([[8000, 10_000]]);
  expect(spans(onTop(10_000), "overlay")).toEqual([[9000, 10_000]]);
  expect(spans(onTop(0, false, emptyProject()), "overlay")).toEqual([[0, 4000]]);

  // The lower overlay track is free at 6 s, but a picture on a track above it plays then.
  const lower = onTop(1000);
  const upper = onTop(4000, false, lower);
  const top = onTop(6000, false, upper);
  const pictures = top.tracks.filter((t) => t.role === "overlay").map((t) => t.clips[0]!.startMs);
  expect(pictures).toEqual([1000, 4000, 6000]);
  // Where nothing plays over it, a lower track is used again.
  expect(onTop(8000, false, upper).tracks).toHaveLength(upper.tracks.length);
  // A hidden track would hide the picture too.
  const hidden = {
    ...doc,
    tracks: doc.tracks.map((t) => ({ ...t, hidden: t.role === "overlay" })),
  };
  const seen = onTop(3000, false, hidden).tracks.filter((t) => t.clips.length);
  expect(seen.map((t) => [t.role, t.hidden])).toEqual([
    ["main", false],
    ["overlay", false],
  ]);
});

test("the first file added on top gives a new project its shape", () => {
  const { ops, notice } = placeOnTop(undecided, talk, 0, false);
  expect(size(run(undecided, ops))).toBe("1920x1080");
  expect(notice).toBe("Project set to 16:9 to match your video.");
});

test("video goes into the nearest cut and makes room, sound to a free place at the playhead", () => {
  let { doc } = add(emptyProject(), talk, 0);
  ({ doc } = add(doc, talk, 9000));
  ({ doc } = add(doc, { ...talk, id: "ast_still", kind: "image", durationMs: null }, 11_000));
  expect(spans(doc, "main")).toEqual([
    [0, 10_000],
    [10_000, 14_000],
    [14_000, 24_000],
  ]);
  ({ doc } = add(doc, beep, 3000));
  ({ doc } = add(doc, beep, 3400));
  expect(spans(doc, "sfx")).toEqual([
    [3000, 3800],
    [3800, 4600],
  ]);
});

test("a locked main track is refused, and never gets a second one beside it", () => {
  const { doc } = add(emptyProject(), talk, 0);
  const locked = { ...doc, tracks: doc.tracks.map((t) => ({ ...t, locked: true })) };
  expect(() => add(locked, talk, 0)).toThrow(/"Main" is locked/);
});

/** Adds an asset the way the library does. */
const addFitted = (doc: ProjectDoc, asset: AssetRef, atMs: number, role = roleOf(asset)) => {
  const from = role === "music" ? musicStart(doc, atMs) : atMs;
  const { ops, notice } = fitIn(doc, asset, placeAsset(doc, asset, from, role).ops, atMs);
  return { doc: run(doc, ops), notice };
};
const undecided = emptyProject({ width: 1080, height: 1920, auto: true });
const size = ({ canvas }: ProjectDoc) => `${canvas.width}x${canvas.height}`;

test("the first picture gives a new project the nearest shape, until someone chooses one", () => {
  const { doc, notice } = addFitted(undecided, talk, 0);
  expect(size(doc)).toBe("1920x1080");
  expect(notice).toBe("Project set to 16:9 to match your video.");
  const shapes = [
    [720, 1280, "1080x1920"],
    [1000, 1000, "1080x1080"],
    [1200, 1500, "1080x1350"],
    [4000, 3000, "1920x1080"],
    [2560, 1080, "1920x1080"],
  ] as const;
  for (const [width, height, want] of shapes) {
    const still = { ...talk, kind: "image" as const, durationMs: null, width, height };
    expect(size(addFitted(undecided, still, 0).doc)).toBe(want);
  }
  // Already right, not the first clip, only sound, and chosen by a person.
  expect(addFitted(undecided, { ...talk, width: 720, height: 1280 }, 0).notice).toBeNull();
  const started = addFitted(undecided, beep, 0).doc;
  expect(size(started)).toBe("1080x1920");
  expect(size(addFitted(started, talk, 0).doc)).toBe("1080x1920");
  const chosen = run(undecided, [
    { type: "project.update", canvas: { width: 1080, height: 1080 } },
    { type: "project.update", canvas: { width: 1080, height: 1920 } },
  ]);
  expect(addFitted(chosen, talk, 0)).toMatchObject({ notice: null });
  expect(size(addFitted(chosen, talk, 0).doc)).toBe("1080x1920");
  const other = run(undecided, [{ type: "project.update", canvas: { background: "#ffffff" } }]);
  expect(size(addFitted(other, talk, 0).doc)).toBe("1920x1080");
});

test("sound ends with the picture, and music added at the end starts at the beginning", () => {
  const { doc } = addFitted(emptyProject(), talk, 0);
  const song = { ...beep, id: "ast_song", name: "song.mp3", durationMs: 28_300 };
  const cut = addFitted(doc, song, 4000);
  expect(spans(cut.doc, "music")).toEqual([[4000, 10_000]]);
  expect(cut.notice).toBe("Music was cut to end with your video. Drag its end to make it longer.");
  const whole = addFitted(doc, song, 10_000);
  expect(spans(whole.doc, "music")).toEqual([[0, 10_000]]);
  expect(whole.notice).toMatch(/^Music starts at 0:00 and ends with your video/);
  // Dropped by hand just before the end, where music added with a button would start at 0.
  const placed = placeAsset(doc, song, 9933, "music");
  const least = fitIn(doc, song, placed.ops);
  expect(spans(run(doc, least.ops), "music")).toEqual([[9933, 10_933]]);
  expect(least.notice).toMatch(/^Music was cut to 1 second/);
  const short = addFitted(doc, { ...song, durationMs: 9000 }, 10_000, "music");
  expect(spans(short.doc, "music")).toEqual([[0, 9000]]);
  expect(short.notice).toMatch(/^Music starts at 0:00/);
  // A voice keeps its words, an effect stays where it was put, and without pictures nothing is cut.
  expect(spans(addFitted(doc, song, 4000, "voice").doc, "voice")).toEqual([[4000, 32_300]]);
  expect(spans(addFitted(doc, beep, 10_000).doc, "sfx")).toEqual([[10_000, 10_800]]);
  const alone = addFitted(emptyProject(), song, 0);
  expect(spans(alone.doc, "music")).toEqual([[0, 28_300]]);
  expect(alone.notice).toBeNull();
});
