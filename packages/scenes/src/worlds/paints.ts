import * as THREE from "three";
import { canDraw, canvasOf, type Pen } from "../drawn.ts";
import { paint } from "../parts.ts";
import { seeded } from "../sums.ts";
import { toy } from "../toy.ts";
import { SURFACES, type Surface } from "./blocks.ts";

/** Surfaces of the ready places, drawn in greys. The colour of the piece is laid over them. */

const SIDE = 1024;
type Own = (typeof SURFACES)[number];
const grey = (n: number, a = 1) => `rgba(${n},${n},${n},${a})`;

/** Stones in rows, each with a light upper edge and a dark lower one. */
function stones(
  pen: Pen,
  random: () => number,
  down: number,
  across: number,
  { gap = 8, from = 188, to = 250, round = 10, joint = 92 },
) {
  pen.fillStyle = grey(joint);
  pen.fillRect(0, 0, SIDE, SIDE);
  const high = SIDE / down;
  for (let y = 0; y < down; y++) {
    // Widths differ from stone to stone, and the row still ends where it began.
    const parts = Array.from({ length: across }, () => 0.7 + random() * 0.6);
    const all = parts.reduce((a, b) => a + b, 0);
    let x = (random() * SIDE) / across;
    for (const part of parts) {
      const wide = (part / all) * SIDE;
      const light = Math.round(from + random() * (to - from));
      const [w, h] = [wide - gap, high - gap];
      for (const left of [x, x - SIDE]) {
        pen.save();
        pen.beginPath();
        pen.roundRect(left + gap / 2, y * high + gap / 2, w, h, round);
        pen.fillStyle = grey(light);
        pen.fill();
        pen.clip();
        pen.lineWidth = 7;
        pen.strokeStyle = "rgba(255,255,255,.35)";
        pen.beginPath();
        pen.moveTo(left, y * high + gap / 2 + 3);
        pen.lineTo(left + wide, y * high + gap / 2 + 3);
        pen.stroke();
        pen.strokeStyle = "rgba(0,0,0,.2)";
        pen.beginPath();
        pen.moveTo(left, (y + 1) * high - gap / 2 - 3);
        pen.lineTo(left + wide, (y + 1) * high - gap / 2 - 3);
        pen.stroke();
        pen.restore();
      }
      x += wide;
    }
  }
}
function dots(pen: Pen, random: () => number, count: number, large: number, strength: number) {
  for (let i = 0; i < count; i++) {
    const dark = random() > 0.4;
    pen.fillStyle = dark
      ? `rgba(0,0,0,${random() * strength})`
      : `rgba(255,255,255,${random() * strength})`;
    pen.beginPath();
    pen.ellipse(
      ...([random() * SIDE, random() * SIDE, random() * large, random() * large] as const),
      ...([random() * 3, 0, Math.PI * 2] as const),
    );
    pen.fill();
  }
}

const DRAW: Record<Own, (pen: Pen, random: () => number) => void> = {
  paving(pen, random) {
    stones(pen, random, 6, 5, { gap: 9, from: 206, to: 252, round: 9, joint: 118 });
    dots(pen, random, 700, 9, 0.07);
    // A few cracks, as old stones have.
    pen.strokeStyle = "rgba(0,0,0,.22)";
    pen.lineWidth = 3;
    for (let i = 0; i < 9; i++) {
      let [x, y] = [random() * SIDE, random() * SIDE];
      pen.beginPath();
      pen.moveTo(x, y);
      for (let k = 0; k < 4; k++) {
        x += random() * 60 - 20;
        y += random() * 60 - 20;
        pen.lineTo(x, y);
      }
      pen.stroke();
    }
  },
  cobbles(pen, random) {
    stones(pen, random, 16, 13, { gap: 9, from: 176, to: 250, round: 22, joint: 96 });
  },
  blocks(pen, random) {
    stones(pen, random, 7, 4, { gap: 6, from: 226, to: 252, round: 5, joint: 176 });
    dots(pen, random, 500, 8, 0.05);
  },
  shingles(pen, random) {
    pen.fillStyle = grey(120);
    pen.fillRect(0, 0, SIDE, SIDE);
    const [down, across] = [10, 10];
    const [w, h] = [SIDE / across, SIDE / down];
    for (let y = -1; y < down + 1; y++)
      for (let x = -1; x <= across; x++) {
        const left = x * w + (y % 2 ? w / 2 : 0);
        const light = Math.round(190 + ((x * 7 + y * 13 + 40) % 5) * 12 + random() * 6);
        pen.beginPath();
        pen.moveTo(left + 3, y * h);
        pen.lineTo(left + w - 3, y * h);
        pen.lineTo(left + w - 3, y * h + h * 0.75);
        pen.quadraticCurveTo(left + w / 2, y * h + h * 1.25, left + 3, y * h + h * 0.75);
        pen.closePath();
        const down = pen.createLinearGradient(0, y * h, 0, y * h + h);
        down.addColorStop(0, grey(Math.round(light * 0.66)));
        down.addColorStop(0.45, grey(light));
        down.addColorStop(1, grey(Math.min(255, light + 14)));
        pen.fillStyle = down;
        pen.fill();
      }
  },
  pane(pen) {
    // The sky in a window: light at the top, with two stripes across.
    const down = pen.createLinearGradient(0, 0, 0, SIDE);
    down.addColorStop(0, grey(255));
    down.addColorStop(1, grey(120));
    pen.fillStyle = down;
    pen.fillRect(0, 0, SIDE, SIDE);
    pen.fillStyle = "rgba(255,255,255,.55)";
    for (const [x, wide] of [
      [260, 150],
      [500, 60],
    ] as const) {
      pen.beginPath();
      pen.moveTo(x, 0);
      pen.lineTo(x + wide, 0);
      pen.lineTo(x + wide - 380, SIDE);
      pen.lineTo(x - 380, SIDE);
      pen.fill();
    }
  },
  leaves(pen, random) {
    // Each leaf takes its tone from one spot of this.
    const one = SIDE / 16;
    for (let x = 0; x < 16; x++)
      for (let y = 0; y < 16; y++) {
        const light = Math.round(150 + random() * 105);
        pen.fillStyle = `rgb(${light},${light},${Math.round(light * (0.72 + random() * 0.2))})`;
        pen.fillRect(x * one, y * one, one, one);
      }
  },
};

/** How large one picture lies on a thing, in blocks. */
export const COVERS: Record<Own, number> = {
  ...{ paving: 11, cobbles: 8, shingles: 4.5, blocks: 5, pane: 1, leaves: 1 },
};
const FEEL: Record<Own, { gloss: number; shine: number }> = {
  paving: { gloss: 16, shine: 0.16 },
  cobbles: { gloss: 18, shine: 0.22 },
  shingles: { gloss: 24, shine: 0.3 },
  blocks: { gloss: 9, shine: 0.08 },
  pane: { gloss: 160, shine: 1.2 },
  leaves: { gloss: 8, shine: 0.06 },
};

const drawn = new Map<Own, THREE.Texture | null>();
function picture(own: Own) {
  if (!canDraw()) return null;
  if (!drawn.has(own)) {
    const { pen, picture: made } = canvasOf(SIDE, SIDE);
    DRAW[own](pen, seeded(own));
    // The server draws without a graphics card, and finer ways cost a third more time.
    made.minFilter = THREE.LinearMipmapNearestFilter;
    made.anisotropy = own === "paving" || own === "cobbles" ? 2 : 1;
    made.wrapS = made.wrapT = THREE.RepeatWrapping;
    drawn.set(own, made);
  }
  return drawn.get(own)!;
}

export const isOwn = (surface: string): surface is Own =>
  (SURFACES as readonly string[]).includes(surface);

const paints = new Map<string, THREE.Material>();
/** One for each colour and surface, shared by all pieces. */
export function paintOf(colour: string, surface: Surface | "skin"): THREE.Material {
  if (!isOwn(surface)) return paint(colour, surface);
  const key = `${colour}/${surface}`;
  let made = paints.get(key);
  if (!made) {
    made = toy({ colour, ...FEEL[surface], edge: 0.12, picture: picture(surface) });
    paints.set(key, made);
  }
  return made;
}
