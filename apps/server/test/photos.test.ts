import { expect, test } from "vitest";
import {
  cameraFor,
  headOf,
  inFront,
  isCut,
  leaves,
  moving,
  type Photo,
  parting,
  shown,
  subjectOf,
  textHeight,
  timing,
} from "../src/photos/plan.ts";

const TALL = { width: 1080, height: 1920 };
const wide = (more: Partial<Photo> = {}): Photo => ({
  ...{ width: 6000, height: 4000, heads: [], things: [] },
  ...more,
});
const upright = (more: Partial<Photo> = {}) => wide({ width: 3000, height: 4000, ...more });
const head = (x: number, y = 0.4, h = 0.12) => ({ x, y, w: (h * 2) / 3, h });

/** What is seen at some moments, read back from the keyframes. */
function seenDuring(photo: Photo, turn: number) {
  const views = cameraFor(photo, TALL, { turn });
  return Array.from({ length: 11 }, (_, i) => {
    const mix = (key: "x" | "y" | "zoom") =>
      views[0][key] + ((views[1][key] - views[0][key]) * i) / 10;
    return shown({ x: mix("x"), y: mix("y"), zoom: mix("zoom") }, photo, TALL);
  });
}

test("a head that fits is whole from the first moment to the last, wherever it is", () => {
  for (const make of [wide, upright]) {
    for (const turn of [0, 1]) {
      for (let x = 0.05; x < 1; x += 0.05) {
        for (const y of [0.12, 0.4, 0.8]) {
          const photo = make({ heads: [head(x, y)] });
          for (const now of seenDuring(photo, turn)) {
            expect(isCut(photo.heads[0]!, now), `${photo.width} ${x} ${y}`).toBe(false);
            expect(Math.abs(now.x - x), "it is in the picture").toBeLessThan(now.w / 2);
          }
        }
      }
    }
  }
});

test("the camera never shows what is beside the photo", () => {
  for (const x of [0, 0.02, 0.5, 0.98, 1]) {
    for (const now of seenDuring(wide({ focus: { x, y: x } }), 1)) {
      expect(now.x - now.w / 2).toBeGreaterThanOrEqual(-1e-6);
      expect(now.x + now.w / 2).toBeLessThanOrEqual(1 + 1e-6);
      expect(now.y - now.h / 2).toBeGreaterThanOrEqual(-1e-6);
      expect(now.y + now.h / 2).toBeLessThanOrEqual(1 + 1e-6);
    }
  }
});

test("it comes from the side with more to see, and ends on what matters", () => {
  const [from, to] = cameraFor(wide({ focus: { x: 0.75, y: 0.5 } }), TALL);
  expect(from.x).toBeLessThan(to.x);
  expect(to.x).toBeCloseTo(0.75, 1);
  const [other] = cameraFor(wide({ focus: { x: 0.25, y: 0.5 } }), TALL);
  expect(other.x).toBeGreaterThan(0.25);
});

test("people who do not fit together are passed from one end to the other", () => {
  const photo = wide({ heads: [head(0.1), head(0.5), head(0.9)] });
  const [first, ...rest] = seenDuring(photo, 0);
  expect(isCut(photo.heads[0]!, first!)).toBe(false);
  expect(isCut(photo.heads[2]!, rest.at(-1)!)).toBe(false);
});

test("the picture changes on beats, and nothing is left out or left empty", () => {
  for (const count of [2, 3, 5, 12, 25, 40]) {
    const photos = Array.from({ length: count }, (_, i) => (i % 4 ? wide() : upright()));
    const shots = timing(photos, 500);
    expect(shots.map((s) => s.photo).sort((a, b) => a - b)).toEqual(photos.map((_, i) => i));
    let end = 0;
    for (const shot of shots) {
      expect(shot.from).toBe(end);
      end = shot.to;
    }
    expect(end % 2, "it ends with half a bar").toBe(0);
    for (const s of shots) expect((s.to - s.from) * 500).toBeGreaterThanOrEqual(500);
  }
});

test("twelve photos take 15 to 25 seconds at any speed of the music, or the length that was asked for", () => {
  const photos = Array.from({ length: 12 }, () => wide());
  for (const bpm of [70, 90, 120, 140]) {
    const ms = (wanted?: number) =>
      (timing(photos, 60_000 / bpm, wanted).at(-1)!.to * 60_000) / bpm;
    expect(ms(), `${bpm}`).toBeGreaterThan(15_000);
    expect(ms(), `${bpm}`).toBeLessThan(25_000);
    expect(ms(40_000)).toBeGreaterThan(ms(10_000));
  }
});

test("views pass more quickly than people and texts, at any usual speed of the music", () => {
  // As the chat chose them for a real trip: views between a few people and texts.
  const near = wide({ things: [person(0.5)] });
  const words = wide({ readingMs: 1800 });
  const photos = [near, wide(), words, wide(), words, wide(), words, wide(), near, near, near];
  for (const bpm of [82.5, 95, 105, 120]) {
    const long = timing(photos, 60_000 / bpm).map((s) => ((s.to - s.from) * 60_000) / bpm);
    expect(long[1], `${bpm}`).toBeLessThan(long[8]! * 0.6);
    expect(long.reduce((sum, ms) => sum + ms)).toBeLessThan(27_000);
  }
});

test("a photo with words stays long enough to read them", () => {
  const photos = Array.from({ length: 8 }, (_, i) => wide(i === 3 ? { readingMs: 3000 } : {}));
  const shot = timing(photos, 430).find((s) => s.photo === 3)!;
  expect((shot.to - shot.from) * 430).toBeGreaterThanOrEqual(3000);
});

const person = (x: number, w = 0.15, h = 0.6) => ({ x, y: 0.6, w, h, person: true });

test("people are held longer than views", () => {
  const photos = Array.from({ length: 10 }, (_, i) =>
    wide(i === 4 || i === 7 ? { things: [person(0.5)] } : {}),
  );
  const long = timing(photos, 600).map((s) => s.to - s.from);
  expect(long[4]).toBe(4);
  expect(long[7]).toBe(4);
  expect(Math.min(...long)).toBeLessThan(3);
  const near = Array.from({ length: 12 }, () => wide({ things: [person(0.5)] }));
  expect(Math.min(...timing(near, 600).map((s) => s.to - s.from))).toBe(4);
});

test("close shows one person of a group, larger than the whole photo does", () => {
  const heads = [head(0.2, 0.4, 0.08), head(0.8, 0.4, 0.08)];
  const photo = wide({ heads, close: true, focus: { x: 0.8, y: 0.4 } });
  for (const now of seenDuring(photo, 0)) {
    expect(now.w).toBeLessThan(0.25);
    expect(isCut(heads[1]!, now)).toBe(false);
  }
});

test("a match begins where the photo before ended, as large as there", () => {
  const boat = (x: number, h: number) => wide({ things: [{ x, y: 0.6, w: h, h }] });
  const [one, two] = [boat(0.3, 0.3), { ...boat(0.6, 0.24), match: true }];
  const before = leaves(one, cameraFor(one, TALL), TALL)!;
  const [start] = cameraFor(two, TALL, { before });
  const now = leaves(two, [start, start], TALL)!;
  expect(now.x).toBeCloseTo(before.x, 1);
  expect(now.y).toBeCloseTo(before.y, 1);
  expect(now.h).toBeCloseTo(before.h, 1);
});

test("someone in front lies on themselves at first, and comes closer than the photo", () => {
  const photo = wide({ things: [person(0.5), person(0.62, 0.1, 0.4)] });
  const views = cameraFor(photo, TALL);
  const area = inFront(photo, views, TALL)!;
  expect(subjectOf(photo)).toBe(photo.things[0]);
  expect(area.x + area.w / 2, "without the person beside them").toBeLessThanOrEqual(0.571);
  const back = moving(views, photo, TALL, 2000);
  const front = parting(area, views, photo, TALL, 2000);
  // Pixels of the photo for each pixel of the screen.
  const cover = 1920 / 4000;
  const contain = Math.min(1080 / (area.w * 6000), 1920 / (area.h * 4000));
  expect(front.scale! * contain).toBeCloseTo(back.scale! * cover, 2);
  const end = (t: typeof back) => t.keyframes!.scale!.at(-1)!.value;
  expect((end(front) * contain) / (end(back) * cover)).toBeCloseTo(1.07, 2);
});

test("somebody small far behind does not keep a person in the photo", () => {
  const photo = wide({ things: [person(0.5), person(0.43, 0.04, 0.12)] });
  expect(inFront(photo, cameraFor(photo, TALL), TALL)).toBeDefined();
});

test("no arm of somebody else reaches into a close shot", () => {
  // A child who runs, and somebody behind them to the right.
  const child = { x: 0.48, y: 0.65, w: 0.19, h: 0.54, person: true };
  const other = { x: 0.62, y: 0.43, w: 0.12, h: 0.4, person: true };
  const photo = wide({
    ...{ heads: [head(0.44, 0.45, 0.14), head(0.63, 0.25, 0.1)], things: [child, other] },
    ...{ close: true, focus: { x: 0.45, y: 0.47 } },
  });
  for (const now of seenDuring(photo, 0)) {
    expect(now.x + now.w / 2).toBeLessThan(0.565);
    expect(isCut(photo.heads[0]!, now)).toBe(false);
  }
});

test("nobody comes out of a photo in which people are small", () => {
  const photo = wide({ things: [person(0.5, 0.03, 0.1)] });
  expect(inFront(photo, cameraFor(photo, TALL), TALL)).toBeUndefined();
});

test("words stay off the heads", () => {
  for (const y of [0.2, 0.3, 0.4, 0.5, 0.6]) {
    const photo = upright({ heads: [head(0.5, y, 0.15)] });
    const views = cameraFor(photo, TALL);
    const at = textHeight(photo, views, TALL, 0.1);
    for (const view of views) {
      const now = shown(view, photo, TALL);
      const middle = (y - now.y) / now.h + 0.5;
      expect(Math.abs(middle - at)).toBeGreaterThan(0.05 + 0.15 / now.h / 2 - 0.01);
    }
  }
});

test("a photo moves by keyframes that begin and end with its shot", () => {
  const photo = wide({ focus: { x: 0.8, y: 0.5 } });
  const { keyframes } = moving(cameraFor(photo, TALL), photo, TALL, 1000);
  expect(keyframes!.x!.map((k) => k.atMs)).toEqual([0, 250, 1000]);
});

test("a head is larger than the face, and above it", () => {
  const box = headOf({ x: 0.5, y: 0.5, w: 0.1, h: 0.1 });
  expect(box.y).toBeLessThan(0.5);
  expect(box.h).toBeGreaterThan(0.1);
});
