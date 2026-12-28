import {
  applyOps,
  type ClipInput,
  type ClipOf,
  clipEnd,
  emptyProject,
  findSound,
  Op,
  type ProjectDoc,
} from "@picassio/core";
import { expect, test } from "vitest";
import { placeSound } from "../src/dock/place-sound.ts";
import { placeTake } from "../src/dock/place-take.ts";

const music = findSound("easy-stroll")!;
const pop = findSound("pop")!;
const asset = (id: string, durationMs: number) =>
  ({ id, kind: "audio", name: id, durationMs, width: null, height: null, hasAudio: true }) as const;
const file = asset("ast_music", music.durationMs);

/** A project with a title that lasts this long. */
const video = (durationMs: number) => {
  const doc = emptyProject();
  const clip = { type: "text", id: "title", text: "Hello", startMs: 0, durationMs } as ClipInput;
  const add = { type: "clip.add", trackId: doc.tracks.find((t) => t.role === "main")!.id, clip };
  return applyOps(doc, [Op.parse(add)]);
};
const add = (doc: ProjectDoc, sound = music, from = file, atMs = 0) =>
  applyOps(
    doc,
    placeSound(doc, sound, from, atMs).ops.map((op) => Op.parse(op)),
  );
const clipsOf = (doc: ProjectDoc, role: string) =>
  doc.tracks.filter((t) => t.role === role).map((t) => t.clips as ClipOf<"audio">[]);

test("music goes on until the video ends, without a gap, and fades out there", () => {
  const [clips] = clipsOf(add(video(130_000), music, file, 10_000), "music");
  expect(clips!.length).toBeGreaterThan(1);
  expect(clips![0]!.startMs).toBe(10_000);
  for (const [i, clip] of clips!.slice(1).entries()) {
    expect(clip.startMs).toBe(clipEnd(clips![i]!));
    expect(clip.inMs).toBe(music.loop!.startMs);
  }
  expect(clipEnd(clips!.at(-1)!)).toBe(130_000);
  expect(clips!.map((c) => c.fadeOutMs > 0)).toEqual(clips!.map((_, i) => i === clips!.length - 1));
});

test("without a video to follow, music plays once with its own ending", () => {
  for (const [doc, atMs] of [
    [emptyProject(), 0],
    [video(5000), 5000],
  ] as const) {
    const [[clip, ...more]] = clipsOf(add(doc, music, file, atMs), "music") as [ClipOf<"audio">[]];
    expect(more).toEqual([]);
    expect(clip).toMatchObject({ startMs: atMs, durationMs: music.durationMs, fadeOutMs: 0 });
  }
});

test("a sound starts at the playhead, on a new track when the others are taken", () => {
  const twice = add(add(video(20_000)), music, file, 3000);
  expect(clipsOf(twice, "music").map(([clip]) => clip!.startMs)).toEqual([0, 3000]);
  const effect = add(twice, pop, asset("ast_pop", pop.durationMs), 4000);
  const [first] = clipsOf(effect, "sfx").flat();
  expect(first).toMatchObject({ name: "Pop", startMs: 4000, durationMs: pop.durationMs });
});

test("a voice-over starts exactly where it was spoken, beside one that is there", () => {
  const speak = (doc: ProjectDoc, id: string, atMs: number) =>
    applyOps(
      doc,
      placeTake(doc, asset(id, 3000), atMs).ops.map((op) => Op.parse(op)),
    );
  const twice = speak(speak(video(10_000), "one", 1000), "two", 2000);
  const starts = clipsOf(speak(twice, "three", 6000), "voice").map((clips) =>
    clips.map((c) => [c.assetId, c.startMs]),
  );
  expect(starts).toEqual([
    [
      ["one", 1000],
      ["three", 6000],
    ],
    [["two", 2000]],
  ]);
});
