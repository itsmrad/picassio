import * as THREE from "three";
import type { Acting } from "../act.ts";
import { canDraw, canvasOf, type Pen } from "../drawn.ts";
import type { Board, Prop } from "../schema.ts";
import { clamp, ease, mix, spring } from "../sums.ts";

/** The picture of the thing between two who talk about it: a number, bars that grow, or a short list. */

/** The id of the prop that carries it, its size in blocks, and where its middle is. */
export const BOARD = "board";
export const SIZE = { wide: 3.5, high: 2.5 };
export const MIDDLE = 4.55;
const Z = -1.5;

const INK = "#20223a";
const TONES = ["#2f9e6e", "#f2a33a", "#ef6b4a", "#d8344f", "#8a2be2"];

export const boardProp: Prop = {
  ...{ prop: "built", id: BOARD, at: [0, 0, Z], turn: 0, size: 1 },
  parts: [
    ...[-1.45, 1.45].map((x) => ({
      ...{ shape: "box" as const, size: [0.18, MIDDLE, 0.18] as [number, number, number] },
      ...{ at: [x, MIDDLE / 2, -0.12] as [number, number, number], colour: "#8a5733" },
      material: "wood" as const,
    })),
    {
      ...{ shape: "box", size: [SIZE.wide + 0.36, SIZE.high + 0.36, 0.2], at: [0, MIDDLE, -0.06] },
      ...{ colour: "#c98a4c", material: "wood" },
    },
    {
      ...{ shape: "box", size: [SIZE.wide, SIZE.high, 0.2], at: [0, MIDDLE, 0], colour: "#fffaf0" },
      material: "plastic",
    },
  ],
};

const [W, H] = [1120, 800];
/** How long it takes until all of it is there, in seconds. */
const DRAWN = 0.75;

export function buildBoard(board: Board, acting: Acting) {
  const root = new THREE.Group();
  if (!canDraw() || !acting.shot.place.props.some(({ id }) => id === BOARD))
    return { root, show: () => {} };
  const { pen, picture } = canvasOf(W, H);
  const sheet = new THREE.Mesh(
    new THREE.PlaneGeometry(SIZE.wide, SIZE.high),
    // Light of its own, so that it can be read in every place.
    new THREE.MeshBasicMaterial({ map: picture, toneMapped: false }),
  );
  sheet.position.set(0, MIDDLE, Z + 0.115);
  root.add(sheet);
  let last = -1;
  return {
    root,
    show(t: number) {
      const k = board.isNew ? clamp(t / DRAWN) : 1;
      if (k === last) return;
      last = k;
      drawBoard(pen, board, k);
      picture.needsUpdate = true;
    },
  };
}

const font = (size: number) => `900 ${size}px "Scene Sans", sans-serif`;
/** One line, as large as there is room for it. */
function line(
  pen: Pen,
  text: string,
  y: number,
  most: number,
  wide: number,
  colour: string,
  k = 1,
) {
  if (k <= 0) return;
  pen.font = font(100);
  const size = Math.min(most, (wide / pen.measureText(text).width) * 100);
  pen.save();
  pen.translate(W / 2, y);
  pen.scale(k, k);
  pen.font = font(size);
  pen.fillStyle = colour;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(text, 0, 0);
  pen.restore();
}

export function drawBoard(
  pen: Pen,
  { title, big, small, bars, unit = "", list }: Board,
  k: number,
) {
  pen.fillStyle = "#fffaf0";
  pen.fillRect(0, 0, W, H);
  const top = title ? 150 : 40;
  if (title) {
    pen.fillStyle = INK;
    pen.fillRect(0, 0, W, 128);
    line(pen, title, 68, 82, W - 90, "#ffffff");
  }
  const foot = small && (bars || list || big) ? H - 130 : H - 30;
  if (bars) drawBars(pen, bars, unit, [top, foot], k);
  else if (list) drawList(pen, list, [top, foot], k);
  else if (big) line(pen, big, (top + foot) / 2, 330, W - 110, "#d8344f", spring(k / 0.45));
  if (small) line(pen, small, H - 74, 104, W - 90, INK, ease((k - 0.3) / 0.4));
}

function drawBars(
  pen: Pen,
  bars: NonNullable<Board["bars"]>,
  unit: string,
  [top, foot]: [number, number],
  k: number,
) {
  const most = Math.max(...bars.map(({ value }) => value), 1e-9);
  const each = (W - 80) / bars.length;
  const floor = foot - 70;
  const room = floor - top - 78;
  for (const [i, { label, value }] of bars.entries()) {
    // One after the other, so that the eye goes along.
    const own = ease((k * (bars.length + 1) - i) / 1.6);
    // It goes on from the bar before it, so that no number is ever shown that is less than that was.
    const now = mix(bars[i - 1]?.value ?? 0, value, own);
    const high = Math.max(6, room * (now / most));
    if (own <= 0) continue;
    const x = 40 + i * each + each * 0.13;
    const wide = each * 0.74;
    pen.fillStyle = TONES[Math.round((i / Math.max(1, bars.length - 1)) * 3)]!;
    pen.beginPath();
    pen.roundRect(x, floor - high, wide, high, [18, 18, 0, 0]);
    pen.fill();
    const put = (text: string, y: number, size: number, colour: string) => {
      pen.font = font(100);
      pen.font = font(Math.min(size, ((each - 14) / pen.measureText(text).width) * 100));
      pen.fillStyle = colour;
      pen.textAlign = "center";
      pen.textBaseline = "middle";
      pen.fillText(text, x + wide / 2, y);
    };
    put(shown(unit, now, value), floor - high - 42, 78, INK);
    put(label, floor + 40, 64, INK);
  }
  pen.fillStyle = INK;
  pen.fillRect(30, floor, W - 60, 8);
}
/** A sign such as ₹ or $ goes before the number, and a word or % after it. */
export function shown(unit: string, now: number, value: number) {
  const places = Number.isInteger(value) ? 0 : 1;
  const number = now.toLocaleString(unit === "₹" ? "en-IN" : "en-US", {
    ...{ minimumFractionDigits: places, maximumFractionDigits: places },
  });
  if (/^\p{Sc}$/u.test(unit)) return `${unit}${number}`;
  return unit === "%" || !unit ? `${number}${unit}` : `${number} ${unit}`;
}

function drawList(pen: Pen, list: string[], [top, foot]: [number, number], k: number) {
  const each = (foot - top) / list.length;
  for (const [i, text] of list.entries()) {
    const own = ease((k * (list.length + 1) - i) / 1.4);
    if (own <= 0) continue;
    const y = top + (i + 0.5) * each;
    pen.globalAlpha = own;
    pen.fillStyle = TONES[i % TONES.length]!;
    pen.beginPath();
    pen.arc(110, y, Math.min(52, each * 0.36), 0, Math.PI * 2);
    pen.fill();
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillStyle = "#ffffff";
    pen.font = font(58);
    pen.fillText(String(i + 1), 110, y + 4);
    pen.fillStyle = INK;
    pen.textAlign = "left";
    pen.font = font(100);
    pen.font = font(Math.min(86, each * 0.6, ((W - 250) / pen.measureText(text).width) * 100));
    pen.fillText(text, 195 + (1 - own) * 60, y + 4);
    pen.globalAlpha = 1;
  }
}
