import { TextStyle } from "@picassio/core";
import { expect, test } from "vitest";
import { fitted, missedIn, placeWords, withCamera } from "../../src/style/staging.ts";

const canvas = { width: 1080, height: 1920 };
const style = TextStyle.parse({ size: 0.04, maxWidth: 0.72 });
const LOW = 0.6;
const block = (name: string, [x, y, w, h]: number[], more: object = {}) => ({
  ...{ name, pieces: [{ shapes: [{ box: [x, y, w, h], fill: "#112233" }] }], ...more },
});
const wall = block("wall", [0, 0, 1080, 1920]);
const cat = (y: number, more: object = {}) => ({
  ...{ name: "cat", x: 540, y, ...more },
  pieces: [
    { name: "body", shapes: [{ box: [-200, -400, 400, 400], fill: "#aa5500" }] },
    { name: "head", shapes: [{ box: [-200, -800, 400, 400], fill: "#aa5500" }] },
  ],
});
const wordsOver = (things: object[]) =>
  placeWords({ frame: "tall", things }, ["He hates it"], { style, y: LOW, canvas });

test("words stay where the example has them, unless they would cover a figure", () => {
  expect(wordsOver([wall])).toBe(LOW);
  expect(wordsOver([wall, cat(900)])).toBe(LOW);
  // Its head is at 0.52 to 0.73 of the height.
  expect(wordsOver([wall, cat(1800)])).toBeLessThan(0.3);
  // Something to read is up there, and below is only its body.
  const sign = block("sign", [100, 250, 900, 300], {});
  expect(wordsOver([wall, sign, cat(1500)])).toBe(LOW);
});

test("tells when nothing happens, or happens late in the first shot", () => {
  const missed = (more: object, isFirst = false) =>
    missedIn({ things: [wall, cat(1500, more)] }, 3000, isFirst).join();
  expect(missed({})).toMatch(/Nothing happens/);
  expect(missed({ acts: [{ at: 0.6, for: 0.2, y: 1400 }] })).toBe("");
  expect(missed({ acts: [{ at: 0.6, for: 0.2, y: 1400 }] }, true)).toMatch(/first second/);
  expect(missed({ enter: "pop" }, true)).toBe("");
});

test("tells what moves out of sight", () => {
  const missed = (...things: object[]) => missedIn({ things: [wall, ...things] }, 3000, false);
  const page = (more: object) => block("page", [-100, -100, 200, 200], { x: 900, y: 400, ...more });
  const falls = page({ acts: [{ at: 0.3, for: 0.4, x: 540, y: 1200 }] });
  expect(missed(falls, cat(1500))).toEqual([expect.stringMatching(/"page".*ends behind "cat"/)]);
  expect(missed(cat(1500), falls)).toEqual([]);
  const late = block("vacuum", [0, 0, 400, 400], {
    ...{ x: 1300, y: 1300, acts: [{ at: 0.1, for: 0.6, x: 950 }] },
  });
  expect(missed(late)).toEqual([expect.stringMatching(/"vacuum" never comes/)]);
  expect(missed(cat(900, { enter: "pop" }))).toEqual([]);
  expect(missed(cat(300, { enter: "pop" }))).toEqual([expect.stringMatching(/face of "cat"/)]);
});

test("a camera that stands still comes nearer to the face, and one that goes is left alone", () => {
  const view = { x: 540, y: 960, zoom: 1 };
  const things = [wall, cat(1500)];
  const { from, to } = withCamera({ things, from: view, to: view }, 3000) as Record<string, object>;
  expect(from).toEqual(view);
  expect(to).toEqual({ x: 540, y: 930, zoom: 1.07 });
  const going = { things, from: view, to: { ...view, zoom: 2 } };
  expect(withCamera(going, 3000)).toBe(going);
  const short = { things };
  expect(withCamera(short, 400)).toBe(short);
});

test("large words shrink until a long one is whole", () => {
  const large = { ...style, size: 0.1 };
  expect(fitted(["Oh no"], large, canvas).size).toBe(0.1);
  const { size } = fitted(["Incomprehensible"], large, canvas);
  expect(size * canvas.height * 0.66 * 16).toBeLessThanOrEqual(0.72 * canvas.width + 1);
  expect(fitted(["He is not getting out of bed"], large, canvas).size).toBeLessThan(0.07);
});
