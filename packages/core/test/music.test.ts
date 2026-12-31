import { expect, test } from "vitest";
import {
  beatsIn,
  chooseMusic,
  FILMS,
  hasBeat,
  isCutToMusic,
  musicClips,
  musicStart,
  SOUNDS,
  type Sound,
} from "../src/index.ts";

/** A beat every 500 ms from 200 ms on, and two rises. */
const piece: Sound = {
  ...{ id: "piece", kind: "music", name: "Piece", group: "happy", tempo: 120 },
  ...{ durationMs: 34_000, loop: { startMs: 500, endMs: 32_500 } },
  ...{ firstBeatMs: 200, risesMs: [16_200, 8_200] },
};
const from = (inMs: number, lengthMs: number) => musicClips(piece, lengthMs, inMs);

test("every kind of film gets music that is there, and films cut to music get a beat", () => {
  for (const film of FILMS) {
    for (const seed of ["prj_a", "prj_b", "prj_c", "prj_d"]) {
      const sound = chooseMusic(SOUNDS, { film, seed });
      expect(sound.kind).toBe("music");
      if (isCutToMusic(film)) expect(hasBeat(sound), sound.id).toBe(true);
      expect(chooseMusic(SOUNDS, { film, seed })).toBe(sound);
    }
  }
});

test("a mood that is named is kept, and a piece that was tried is not chosen again", () => {
  const first = chooseMusic(SOUNDS, { film: "toys", mood: "playful", seed: "prj_a" });
  expect(first.group).toBe("playful");
  const next = chooseMusic(SOUNDS, { mood: "playful", seed: "prj_a", not: [first.id] });
  expect(next.group).toBe("playful");
  expect(next.id).not.toBe(first.id);
  const all = SOUNDS.filter((s) => s.group === "playful").map((s) => s.id);
  expect(chooseMusic(SOUNDS, { mood: "playful", seed: "prj_a", not: all }).group).toBe("playful");
});

test("music starts where the cuts of the film meet its beats", () => {
  const cutsMs = [1300, 3300, 5800];
  const inMs = musicStart(piece, { cutsMs });
  const beats = from(inMs, 10_000).flatMap((clip) => beatsIn(piece, clip));
  for (const cut of cutsMs)
    expect(Math.min(...beats.map((b) => Math.abs(b - cut)))).toBeLessThan(5);
  expect(musicStart({ ...piece, tempo: null, firstBeatMs: undefined }, { cutsMs })).toBe(0);
});

test.each([3000, 12_000, 20_000, 50_000])("the rise comes at %i ms", (riseMs) => {
  const inMs = musicStart(piece, { cutsMs: [], riseMs });
  const clips = from(inMs, 60_000);
  const heard = clips.find((c) => c.startMs <= riseMs && c.startMs + c.durationMs > riseMs)!;
  expect(piece.risesMs).toContain(heard.inMs + riseMs - heard.startMs);
});

test("music from the middle of a piece has no gap, fills the time, and keeps its beat when it repeats", () => {
  for (const inMs of [0, 200, 9000, 31_000]) {
    const clips = from(inMs, 80_000);
    let at = 0;
    for (const clip of clips) {
      expect(clip.startMs).toBe(at);
      expect(clip.inMs + clip.durationMs).toBeLessThanOrEqual(piece.durationMs);
      at += clip.durationMs;
    }
    expect(at).toBe(80_000);
    expect(clips[0]!.inMs).toBe(inMs);
    const beats = clips.flatMap((clip) => beatsIn(piece, clip));
    for (const [i, beat] of beats.slice(1).entries()) expect(beat - beats[i]!).toBeCloseTo(500);
  }
});
