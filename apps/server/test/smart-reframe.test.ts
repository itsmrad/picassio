import {
  applyOps,
  clipEnd,
  emptyProject,
  type Op,
  Op as OpSchema,
  type ProjectDoc,
} from "@picassio/core";
import { describe, expect, it } from "vitest";
import type { Look, Sight } from "../src/smart/look.ts";
import { reframeOps } from "../src/smart/reframe.ts";

const EVERY = 125;
type Person = { x: number; talk?: number; h?: number };

/** A video in which `people` says who is where at each moment. */
function lookOf(durationMs: number, people: (atMs: number) => Person[], cuts: number[] = []): Look {
  const sights: Sight[] = [];
  for (let atMs = 0; atMs < durationMs; atMs += EVERY) {
    sights.push({
      atMs,
      faces: people(atMs).map(({ x, talk = 0, h = 0.3 }) => ({
        x,
        y: 0.35,
        w: h * 0.45,
        h,
        score: 0.9,
        talk,
        eyes: 0.25,
      })),
      things: [],
    });
  }
  return { sights, cuts };
}

const HD = { width: 1920, height: 1080 };
function project(
  durationMs: number,
  clip: Record<string, unknown> = {},
  size: typeof HD & { durationMs?: number } = HD,
): ProjectDoc {
  const asset = { id: "a", kind: "video", name: "a.mp4", durationMs: 600_000, hasAudio: true };
  return applyOps(emptyProject(), [
    { type: "asset.add", asset: { ...asset, kind: "video", ...size } },
    OpSchema.parse({
      type: "clip.add",
      trackId: "trk_main",
      clip: { type: "video", id: "c", assetId: "a", startMs: 0, durationMs, ...clip },
    }),
  ]);
}

const reframe = (
  doc: ProjectDoc,
  look: Look,
  options: Partial<Parameters<typeof reframeOps>[2]> = {},
) => {
  const { ops } = reframeOps(doc, new Map([["a", look]]), {
    aspect: "9:16",
    people: "speaker",
    ...options,
  });
  return applyOps(
    doc,
    ops.map((op): Op => OpSchema.parse(op)),
  );
};

/** Which part of the source the middle of the frame shows, at a time on the timeline. */
function shownAt(doc: ProjectDoc, timeMs: number): number {
  const clip = doc.tracks[0]!.clips.find((c) => timeMs >= c.startMs && timeMs < clipEnd(c));
  if (clip?.type !== "video") throw new Error("no clip");
  const at = timeMs - clip.startMs + clip.offsetMs;
  const value = (key: "x" | "scale") => {
    const frames = clip.transform.keyframes[key] ?? [];
    if (!frames.length) return clip.transform[key];
    const next = frames.findIndex((k) => k.atMs > at);
    if (next === 0) return frames[0]!.value;
    if (next < 0) return frames.at(-1)!.value;
    const [from, to] = [frames[next - 1]!, frames[next]!];
    if (to.ease === "hold") return from.value;
    return from.value + ((to.value - from.value) * (at - from.atMs)) / (to.atMs - from.atMs);
  };
  const width = (1920 / 1080 / (doc.canvas.width / doc.canvas.height)) * value("scale");
  return 0.5 - (value("x") - 0.5) / width;
}

describe("reframe", () => {
  it("puts someone who stays put in the middle, without any movement", () => {
    const doc = reframe(
      project(10_000),
      lookOf(10_000, (t) => [{ x: 0.7 + Math.sin(t / 300) * 0.01 }]),
    );
    expect(doc.canvas).toMatchObject({ width: 1080, height: 1920 });
    const clip = doc.tracks[0]!.clips[0]!;
    expect(clip.type === "video" && clip.transform.keyframes.x).toEqual([]);
    expect(shownAt(doc, 5000)).toBeCloseTo(0.7, 1);
  });

  it("never shows past the edge of the picture", () => {
    const doc = reframe(
      project(4000),
      lookOf(4000, () => [{ x: 0.98 }]),
    );
    expect(shownAt(doc, 1000)).toBeCloseTo(1 - 0.316 / 2, 2);
  });

  it.each([1920 / 804, 32 / 9, 5])("fits very wide video, %s to 1", (ratio) => {
    const size = { width: 1920, height: Math.round(1920 / ratio) };
    for (const x of [0.02, 0.5, 0.97]) {
      const look = lookOf(3000, () => [{ x, h: 0.05 }]);
      const [clip] = reframe(project(3000, {}, size), look).tracks[0]!.clips;
      if (clip?.type !== "video") throw new Error("no clip");
      // Where the face is in the frame, in widths of the frame from its middle.
      const width = (ratio / (9 / 16)) * clip.transform.scale;
      expect(Math.abs(clip.transform.x - 0.5 + (x - 0.5) * width)).toBeLessThan(0.5);
      expect(Math.abs(clip.transform.y - 0.5)).toBeLessThan(0.3);
    }
  });

  it.each([
    { rotation: 90 },
    { rotation: -90, flipX: true },
    { rotation: 180 },
    { rotation: 270, crop: { left: 0.1, right: 0.2, top: 0, bottom: 0 } },
  ])("keeps the face in view and the frame full in a turned clip: %j", (transform) => {
    const face = { x: 0.7, y: 0.35 };
    const look = lookOf(3000, () => [{ x: face.x }]);
    for (const aspect of ["9:16", "1:1", "16:9"] as const) {
      const { canvas, tracks } = reframe(project(3000, { transform }), look, { aspect });
      const [clip] = tracks[0]!.clips;
      if (clip?.type !== "video") throw new Error("no clip");
      const { crop, scale, flipX, rotation, x, y } = clip.transform;
      const shape = {
        width: 1920 * (1 - crop.left - crop.right),
        height: 1080 * (1 - crop.top - crop.bottom),
      };
      // The same steps as in the renderer: fit, scale, mirror, turn, move.
      const both = [canvas.width / shape.width, canvas.height / shape.height];
      const fit = Math[clip.transform.fit === "cover" ? "max" : "min"](...both) * scale;
      const seen = (face.x - crop.left) / (1 - crop.left - crop.right);
      const across = (seen - 0.5) * shape.width * fit * (flipX ? -1 : 1);
      const down = (face.y - 0.5) * shape.height * fit;
      const turn = (rotation * Math.PI) / 180;
      const at = {
        x: x + (across * Math.cos(turn) - down * Math.sin(turn)) / canvas.width,
        y: y + (across * Math.sin(turn) + down * Math.cos(turn)) / canvas.height,
      };
      expect(at.x).toBeGreaterThan(0.1);
      expect(at.x).toBeLessThan(0.9);
      expect(at.y).toBeGreaterThan(0.1);
      expect(at.y).toBeLessThan(0.9);
      const onSide = rotation % 180 !== 0;
      const width = (onSide ? shape.height : shape.width) * fit;
      const height = (onSide ? shape.width : shape.height) * fit;
      if (clip.transform.backdrop === "blur") continue;
      expect(width / canvas.width / 2 - Math.abs(x - 0.5)).toBeGreaterThan(0.499);
      expect(height / canvas.height / 2 - Math.abs(y - 0.5)).toBeGreaterThan(0.499);
    }
  });

  it("plans an hour without a cut in a moment", () => {
    const hour = 3_600_000;
    const look = lookOf(hour, (t) => [
      { x: 0.2 + Math.sin(t / 9000) * 0.1, talk: t % 20_000 < 10_000 ? 0.5 : 0 },
      { x: 0.8, talk: t % 20_000 < 10_000 ? 0 : 0.5 },
      // People who walk past, a new one every ten seconds.
      { x: (t % 10_000) / 10_000, h: 0.2 },
    ]);
    const started = performance.now();
    reframeOps(project(hour, {}, { ...HD, durationMs: hour }), new Map([["a", look]]), {
      aspect: "9:16",
      people: "speaker",
    });
    expect(performance.now() - started).toBeLessThan(5000);
  }, 60_000);

  it("follows someone who walks, smoothly and with few keyframes", () => {
    const walk = (t: number) => 0.2 + 0.6 * Math.min(1, Math.max(0, (t - 2000) / 6000));
    const doc = reframe(
      project(10_000),
      lookOf(10_000, (t) => [{ x: walk(t) }]),
    );
    let last = shownAt(doc, 0);
    for (let t = 0; t < 10_000; t += 100) {
      const now = shownAt(doc, t);
      expect(Math.abs(now - walk(t))).toBeLessThan(0.08);
      expect(Math.abs(now - last)).toBeLessThan(0.02);
      last = now;
    }
    const clip = doc.tracks[0]!.clips[0]!;
    expect(clip.type === "video" && clip.transform.keyframes.x!.length).toBeLessThan(15);
  });

  it("keeps a dancer in view who shows their face only now and then", () => {
    const dance = (t: number) => 0.5 + 0.3 * Math.sin(t / 2500);
    const look = lookOf(20_000, (t) => (t % 3000 < 500 ? [{ x: dance(t), h: 0.06 }] : []));
    look.sights.forEach((sight, i) => {
      if (sight.faces.length || i % 4) return;
      const size = { y: 0.6, w: 0.15, h: 0.6, score: 0.9 };
      sight.things = [{ ...size, x: dance(sight.atMs), person: true, animal: false }];
    });
    const doc = reframe(project(20_000), look);
    for (let t = 0; t < 19_500; t += 250) {
      expect(Math.abs(shownAt(doc, t) - dance(t)), `at ${t} ms`).toBeLessThan(0.1);
    }
  });

  it("follows a dog past parked cars, once its owner has left", () => {
    const dog = (t: number) => 0.3 + (0.4 * (t - 4000)) / 8000;
    const look = lookOf(12_000, (t) => (t < 4000 ? [{ x: 0.7, h: 0.2 }] : []));
    look.sights.forEach((sight, i) => {
      if (sight.faces.length || i % 4) return;
      const car = { x: 0.2, y: 0.5, w: 0.5, h: 0.6, score: 0.9, person: false, animal: false };
      const size = { y: 0.8, w: 0.2, h: 0.2, score: 0.8, person: false, animal: true };
      sight.things = [car, { ...size, x: dog(sight.atMs) }];
    });
    const doc = reframe(project(12_000), look);
    expect(shownAt(doc, 1000)).toBeCloseTo(0.7, 1);
    for (let t = 5000; t < 11_500; t += 250) {
      expect(Math.abs(shownAt(doc, t) - dog(t)), `at ${t} ms`).toBeLessThan(0.1);
    }
  });

  it("does not take someone for background because a closer person comes later", () => {
    const look = lookOf(8000, (t) => (t < 4000 ? [{ x: 0.3, h: 0.08 }] : [{ x: 0.7, h: 0.4 }]));
    const doc = reframe(project(8000), look);
    expect(shownAt(doc, 2000)).toBeCloseTo(0.3, 1);
    expect(shownAt(doc, 6000)).toBeCloseTo(0.7, 1);
  });

  it("finds the same person in a mirrored clip", () => {
    const look = lookOf(3000, () => [{ x: 0.3 }]);
    const x = (transform: object) => {
      const clip = reframe(project(3000, { transform }), look).tracks[0]!.clips[0]!;
      return clip.type === "video" ? clip.transform.x : Number.NaN;
    };
    expect(x({})).toBeGreaterThan(1);
    expect(x({ flipX: true })).toBeCloseTo(1 - x({}), 3);
  });

  it("jumps on a cut instead of gliding, also in a trimmed clip at double speed", () => {
    const look = lookOf(20_000, (t) => [{ x: t < 10_040 ? 0.25 : 0.75 }], [10_040]);
    const doc = reframe(project(6000, { inMs: 4000, speed: 2 }), look);
    const cut = (10_040 - 4000) / 2;
    expect(shownAt(doc, cut - 5)).toBeCloseTo(0.25, 2);
    expect(shownAt(doc, cut)).toBeCloseTo(0.75, 2);
  });

  it("shows whoever is speaking, and ignores a short laugh", () => {
    const speaker = (t: number) => (t >= 6000 && !(t >= 9000 && t < 9400) ? 1 : 0);
    const look = lookOf(14_000, (t) => [
      { x: 0.2, talk: speaker(t) ? 0.05 : 0.5 },
      { x: 0.8, talk: speaker(t) ? 0.5 : 0.05 },
    ]);
    const doc = reframe(project(14_000), look);
    expect(shownAt(doc, 3000)).toBeCloseTo(0.2, 1);
    for (const t of [8000, 9200, 13_000]) expect(shownAt(doc, t)).toBeCloseTo(0.8, 1);
  });

  it("shows two people who fit in the frame together", () => {
    const look = lookOf(5000, () => [
      { x: 0.45, h: 0.2 },
      { x: 0.58, h: 0.2 },
    ]);
    expect(shownAt(reframe(project(5000), look), 1000)).toBeCloseTo(0.515, 2);
  });

  it("can show two people one above the other, only while both are there", () => {
    const look = lookOf(
      12_000,
      (t) => (t >= 4000 && t < 8000 ? [{ x: 0.2 }, { x: 0.8 }] : [{ x: 0.5 }]),
      [4000, 8000],
    );
    const doc = reframe(project(12_000), look, { people: "split" });
    const added = doc.tracks.find((t) => t.name === "Second person")!.clips;
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ startMs: 4000, durationMs: 4000, inMs: 4000, muted: true });
    expect(doc.tracks[0]!.clips.map((c) => c.startMs)).toEqual([0, 4000, 8000]);
    const crop = (clip: unknown) =>
      (clip as { transform: { crop: { left: number; right: number } } }).transform.crop;
    const middle = (c: { left: number; right: number }) => (c.left + 1 - c.right) / 2;
    expect(middle(crop(doc.tracks[0]!.clips[1]))).toBeLessThan(0.35);
    expect(middle(crop(added[0]))).toBeGreaterThan(0.65);
  });

  it("starts from the whole picture when a split screen is reframed again", () => {
    const look = lookOf(6000, () => [{ x: 0.15, talk: 1 }, { x: 0.85 }]);
    const split = reframe(project(6000), look, { people: "split" });
    expect(split.tracks.some((t) => t.name === "Second person")).toBe(true);
    const square = reframe(split, look, { aspect: "1:1" });
    expect(square.tracks.some((t) => t.name === "Second person")).toBe(false);
    expect(square.tracks[0]!.clips).toEqual(
      reframe(project(6000), look, { aspect: "1:1" }).tracks[0]!.clips,
    );
    const again = reframe(split, look, { people: "split" });
    expect(again.tracks.filter((t) => t.name === "Second person")).toHaveLength(1);
    expect(again.tracks[0]!.clips).toEqual(split.tracks[0]!.clips);
  });

  it("says in how many clips it found nobody to follow", () => {
    const nobody = (look: Look, aspect: "9:16" | "16:9" = "9:16") =>
      reframeOps(project(3000), new Map([["a", look]]), { aspect, people: "speaker" }).nobody;
    const empty = lookOf(3000, () => []);
    expect(nobody(empty)).toBe(1);
    // The whole picture fits, so there was nothing to choose.
    expect(nobody(empty, "16:9")).toBe(0);
    expect(nobody(lookOf(3000, () => [{ x: 0.5 }]))).toBe(0);
    const dog = { x: 0.7, y: 0.5, w: 0.2, h: 0.3, score: 0.9, person: false, animal: true };
    const walk = lookOf(3000, () => []);
    for (const sight of walk.sights) sight.things = [dog];
    expect(nobody(walk)).toBe(0);
    for (const sight of empty.sights) sight.plain = true;
    expect(nobody(empty)).toBe(0);
  });

  it("keeps a title card whole", () => {
    const look = lookOf(3000, () => []);
    for (const sight of look.sights) sight.plain = true;
    const scale = (doc: ProjectDoc) => {
      const clip = reframe(doc, look).tracks[0]!.clips[0]!;
      return clip.type === "video" && clip.transform.scale;
    };
    expect(scale(project(3000))).toBeCloseTo(0.316, 2);
    // Half as wide, so it fits at twice the size.
    const crop = { left: 0.25, right: 0.25, top: 0, bottom: 0 };
    expect(scale(project(3000, { transform: { crop } }))).toBeCloseTo(0.633, 2);
  });

  it("blurs what is behind a picture that does not fill the frame, and only then", () => {
    const look = lookOf(3000, () => [{ x: 0.5 }]);
    const card = lookOf(3000, () => []);
    for (const sight of card.sights) sight.plain = true;
    const backdrop = (doc: ProjectDoc) => {
      const clip = doc.tracks[0]!.clips[0]!;
      return clip.type === "video" && clip.transform.backdrop;
    };
    const whole = reframe(project(3000), card);
    expect(backdrop(whole)).toBe("blur");
    expect(backdrop(reframe(whole, card, { aspect: "16:9" }))).toBe("none");
    expect(backdrop(reframe(project(3000), look))).toBe("none");
    const slice = { transform: { crop: { left: 0.4, right: 0.4, top: 0, bottom: 0 } } };
    expect(backdrop(reframe(project(3000, slice), look, { aspect: "16:9" }))).toBe("blur");
  });

  it("goes back to the whole picture in the original shape", () => {
    const tall = reframe(
      project(5000),
      lookOf(5000, (t) => [{ x: 0.2 + t / 10_000 }]),
    );
    const wide = reframe(
      tall,
      lookOf(5000, () => [{ x: 0.2 }]),
      { aspect: "16:9" },
    );
    expect(wide.canvas).toMatchObject({ width: 1920, height: 1080 });
    const clip = wide.tracks[0]!.clips[0]!;
    expect(clip.type === "video" && clip.transform).toMatchObject({
      x: 0.5,
      y: 0.5,
      scale: 1,
      keyframes: { x: [], y: [], scale: [] },
    });
    expect(wide.tracks[2]!.captionStyle!.text.size).toBeCloseTo(0.045, 3);
  });

  it("splits a clip that would need too many keyframes", () => {
    const cuts = Array.from({ length: 400 }, (_, i) => (i + 1) * 1000);
    const look = lookOf(401_000, (t) => [{ x: Math.floor(t / 1000) % 2 ? 0.7 : 0.3 }], cuts);
    const doc = reframe(project(401_000), look);
    expect(doc.tracks[0]!.clips.length).toBe(3);
    for (const second of [0, 1, 189, 190, 191, 379, 380, 400]) {
      expect(shownAt(doc, second * 1000 + 500)).toBeCloseTo(second % 2 ? 0.7 : 0.3, 2);
    }
  });
});
