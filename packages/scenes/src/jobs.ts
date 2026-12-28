import {
  belt,
  button,
  cloth,
  type Draw,
  dark,
  GOLD,
  LEATHER,
  letter,
  light,
  path,
  piece,
  ribs,
  seam,
} from "./clothes.ts";
import type { Pen } from "./drawn.ts";
import { type Dressed, write } from "./dress.ts";
import { BEASTS, fur } from "./heads.ts";
import { seeded } from "./sums.ts";

/** Outfits that tell a job, or who somebody is, from across the street. */

const SKIN_LEG = 0.34;

function disc(pen: Pen, x: number, y: number, r: number, colour: string) {
  pen.fillStyle = colour;
  pen.beginPath();
  pen.arc(x, y, r, 0, Math.PI * 2);
  pen.fill();
}
function star(pen: Pen, x: number, y: number, r: number, colour: string) {
  const points = Array.from({ length: 10 }, (_, i) => {
    const far = i % 2 ? r * 0.45 : r;
    const a = (i / 10) * Math.PI * 2;
    return [x + Math.sin(a) * far, y - Math.cos(a) * far];
  }).flat();
  piece(pen, points, colour);
}
const collar = (pen: Pen, mid: number, colour: string, wide = 0.3, deep = 0.18) => {
  for (const s of [-1, 1])
    piece(pen, [mid + s * 0.02, 0, mid + s * wide, 0, mid + s * wide * 0.6, deep], colour);
};
const tie = (pen: Pen, mid: number, colour: string, long: number) => {
  piece(
    pen,
    [
      mid - 0.045,
      0.06,
      mid + 0.045,
      0.06,
      mid + 0.07,
      long - 0.1,
      mid,
      long,
      mid - 0.07,
      long - 0.1,
    ],
    colour,
  );
  piece(
    pen,
    [mid - 0.06, 0.01, mid + 0.06, 0.01, mid + 0.04, 0.1, mid - 0.04, 0.1],
    light(colour, 0.12),
  );
};
/** Small flowers all over. */
export function flowers(pen: Pen, w: number, h: number, colour: string, seed: string) {
  const random = seeded(seed);
  for (let y = 0.07; y < h; y += 0.15)
    for (let x = 0.07; x < w; x += 0.15) {
      const [cx, cy] = [x + (random() - 0.5) * 0.06, y + (random() - 0.5) * 0.06];
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        disc(pen, cx + Math.cos(a) * 0.02, cy + Math.sin(a) * 0.02, 0.016, colour);
      }
      disc(pen, cx, cy, 0.013, GOLD);
    }
}
/** White fur with black tails, as kings wear. */
export function ermine(pen: Pen, x: number, y: number, w: number, h: number) {
  pen.fillStyle = "#f6f2ea";
  pen.fillRect(x, y, w, h);
  let row = 0;
  for (let py = y + 0.05; py < y + h - 0.02; py += 0.09, row++)
    for (let px = x + (row % 2 ? 0.09 : 0.03); px < x + w - 0.01; px += 0.12)
      path(pen, [px, py, px, py + 0.035], "#1a1518", 0.018);
}
const glow = (pen: Pen, w: number, y: number) => {
  pen.fillStyle = "#d9dde2";
  pen.fillRect(0, y, w, 0.08);
  path(pen, [0, y, w, y], "rgba(0,0,0,.3)", 0.008);
  path(pen, [0, y + 0.08, w, y + 0.08], "rgba(0,0,0,.3)", 0.008);
};

export function jobChest(p: Dressed): Draw | undefined {
  const { top, trim, outfit, hatColour } = p;
  if (outfit === "fur") return ownChest(p);
  const draw = CHEST[outfit as keyof typeof CHEST];
  if (!draw) return;
  return (pen, side, w, h) => {
    cloth(pen, w, h, top, `${outfit}${side}`, side === "side" ? 3 : 5);
    draw({ ...p, top, trim, hatColour }, pen, side === "front", w, h, side === "back");
    if (p.sign && side === "front" && outfit === "hoodie") letter(pen, p, w / 2, 0.44, 0.54);
  };
}
type Chest = (
  p: Dressed,
  pen: Pen,
  isFront: boolean,
  w: number,
  h: number,
  isBack: boolean,
) => void;
const CHEST = {
  hoodie({ top, trim }, pen, isFront, w, h) {
    const mid = w / 2;
    if (isFront) {
      piece(
        pen,
        [mid - 0.24, 0.68, mid + 0.24, 0.68, mid + 0.38, h - 0.12, mid - 0.38, h - 0.12],
        light(top, 0.07),
      );
      for (const s of [-1, 1])
        path(
          pen,
          [mid + s * 0.25, 0.71, mid + s * 0.37, 0.92],
          light(top, 0.5),
          0.008,
          [0.03, 0.02],
        );
      piece(pen, [mid - 0.2, 0, mid + 0.2, 0, mid, 0.13], dark(top, 0.5));
      for (const s of [-1, 1]) {
        path(pen, [mid + s * 0.1, 0.06, mid + s * 0.12, 0.3], trim, 0.022);
        path(pen, [mid + s * 0.12, 0.28, mid + s * 0.12, 0.33], dark(trim, 0.4), 0.026);
      }
    }
    ribs(pen, w, h - 0.12, 0.12, dark(top, 0.18));
  },
  baker({ top, trim }, pen, isFront, w, h, isBack) {
    const mid = w / 2;
    if (isFront) {
      // Two rows of buttons above, an apron below.
      piece(pen, [mid - 0.3, 0, mid + 0.3, 0, mid + 0.24, 0.5, mid - 0.24, 0.5], light(top, 0.3));
      for (const s of [-1, 1])
        for (const y of [0.16, 0.29, 0.42]) button(pen, mid + s * 0.17, y, dark(trim, 0.1), 0.026);
    }
    pen.fillStyle = trim;
    pen.fillRect(0, 0, w, 0.07);
    piece(pen, [mid - 0.1, 0.05, mid + 0.1, 0.05, mid, 0.2], isFront ? trim : top);
    const [x, wide] = isFront ? [0.1, w - 0.2] : isBack ? [0, 0] : [0, w];
    pen.fillStyle = trim;
    pen.fillRect(0, 0.54, w, 0.07);
    if (wide) {
      cloth4(pen, x, 0.6, wide, h - 0.6, trim);
      for (let px = x + 0.05; px < x + wide; px += 0.12) {
        pen.fillStyle = "rgba(255,255,255,.8)";
        pen.fillRect(px, 0.62, 0.035, h - 0.62);
      }
    }
    if (isFront) {
      piece(
        pen,
        [mid - 0.03, 0.52, mid + 0.03, 0.52, mid + 0.03, 0.63, mid - 0.03, 0.63],
        dark(trim, 0.1),
      );
      for (const s of [-1, 1])
        piece(pen, [mid, 0.575, mid + s * 0.15, 0.5, mid + s * 0.15, 0.65], trim);
    }
  },
  police({ top, trim, legs }, pen, isFront, w, h) {
    const mid = w / 2;
    if (isFront) {
      path(pen, [mid - 0.05, 0.1, mid - 0.05, h], dark(top, 0.5), 0.01);
      for (const s of [-1, 1]) {
        piece(
          pen,
          [
            mid + s * 0.18,
            0.38,
            mid + s * 0.42,
            0.38,
            mid + s * 0.42,
            0.62,
            mid + s * 0.3,
            0.67,
            mid + s * 0.18,
            0.62,
          ],
          light(top, 0.08),
        );
        piece(
          pen,
          [mid + s * 0.17, 0.38, mid + s * 0.43, 0.38, mid + s * 0.3, 0.48],
          light(top, 0.16),
        );
      }
      collar(pen, mid, light(top, 0.16));
      tie(pen, mid, dark(legs, 0.35), 0.66);
      star(pen, mid + 0.3, 0.25, 0.115, trim);
      disc(pen, mid + 0.3, 0.25, 0.034, dark(trim, 0.35));
      // A radio at the shoulder.
      piece(pen, [mid - 0.38, 0.1, mid - 0.25, 0.1, mid - 0.25, 0.3, mid - 0.38, 0.3], "#17181d");
      path(pen, [mid - 0.35, 0.1, mid - 0.35, 0.0], "#17181d", 0.022);
      for (const y of [0.15, 0.18, 0.21])
        path(pen, [mid - 0.36, y, mid - 0.27, y], "#4a4d57", 0.008);
    }
    belt(pen, isFront ? "front" : "side", w, h - 0.16, "#17181d");
    for (const x of isFront ? [0.12, w - 0.3] : [0.18])
      piece(pen, [x, h - 0.18, x + 0.17, h - 0.18, x + 0.17, h, x, h], "#24262d");
  },
  doctor({ top, trim }, pen, isFront, w, h) {
    const mid = w / 2;
    if (!isFront) return seam(pen, [0, h - 0.06, w, h - 0.06], top);
    piece(
      pen,
      [
        mid - 0.22,
        0,
        mid + 0.22,
        0,
        mid + 0.1,
        0.56,
        mid + 0.13,
        h,
        mid - 0.13,
        h,
        mid - 0.1,
        0.56,
      ],
      trim,
    );
    piece(pen, [mid - 0.12, 0, mid + 0.12, 0, mid, 0.2], p2(trim));
    for (const s of [-1, 1]) {
      piece(
        pen,
        [
          mid + s * 0.22,
          0,
          mid + s * 0.4,
          0.12,
          mid + s * 0.29,
          0.22,
          mid + s * 0.33,
          0.3,
          mid + s * 0.1,
          0.58,
        ],
        light(top, 0.4),
        dark(top, 0.3),
      );
      piece(
        pen,
        [mid + s * 0.22, 0.72, mid + s * 0.46, 0.72, mid + s * 0.46, 0.98, mid + s * 0.22, 0.98],
        light(top, 0.3),
        dark(top, 0.3),
      );
    }
    // The red cross is on the pocket, and what listens to hearts hangs round the neck.
    piece(
      pen,
      [mid + 0.27, 0.36, mid + 0.47, 0.36, mid + 0.47, 0.56, mid + 0.27, 0.56],
      light(top, 0.3),
      dark(top, 0.3),
    );
    pen.fillStyle = "#d8242e";
    pen.fillRect(mid + 0.35, 0.395, 0.04, 0.13);
    pen.fillRect(mid + 0.305, 0.44, 0.13, 0.04);
    pen.lineCap = "round";
    pen.strokeStyle = "#2a2c33";
    pen.lineWidth = 0.032;
    pen.beginPath();
    pen.moveTo(mid - 0.24, 0);
    pen.bezierCurveTo(mid - 0.24, 0.42, mid + 0.18, 0.42, mid + 0.2, 0);
    pen.stroke();
    pen.beginPath();
    pen.moveTo(mid - 0.04, 0.31);
    pen.quadraticCurveTo(mid - 0.06, 0.5, mid - 0.16, 0.6);
    pen.stroke();
    disc(pen, mid - 0.17, 0.63, 0.062, "#8f959e");
    disc(pen, mid - 0.17, 0.625, 0.042, "#e4e8ec");
  },
  teacher({ top, trim }, pen, isFront, w, h) {
    const mid = w / 2;
    pen.globalAlpha = 0.2;
    for (let x = 0; x < w; x += 0.05) path(pen, [x, 0, x, h], dark(top, 0.7), 0.012);
    pen.globalAlpha = 1;
    if (isFront) {
      piece(pen, [mid - 0.24, 0, mid + 0.24, 0, mid, 0.62], trim);
      tie(pen, mid, "#2f6b52", 0.52);
      collar(pen, mid, light(trim, 0.4), 0.26, 0.16);
      for (const s of [-1, 1]) path(pen, [mid + s * 0.25, 0, mid, 0.63], dark(top, 0.4), 0.05);
      path(pen, [mid, 0.62, mid, h], dark(top, 0.4), 0.05);
      for (const y of [0.7, 0.84, 0.98]) button(pen, mid, y, "#e8d6b0", 0.028);
      // Chalk and a red pen.
      piece(
        pen,
        [mid + 0.2, 0.42, mid + 0.42, 0.42, mid + 0.42, 0.62, mid + 0.2, 0.62],
        light(top, 0.1),
      );
      path(pen, [mid + 0.27, 0.32, mid + 0.27, 0.42], "#d23a34", 0.03);
      path(pen, [mid + 0.34, 0.34, mid + 0.34, 0.42], "#ffffff", 0.034);
    }
    ribs(pen, w, h - 0.09, 0.09, dark(top, 0.2));
  },
  king({ top, trim }, pen, isFront, w, h) {
    const mid = w / 2;
    if (isFront) {
      piece(pen, [mid - 0.24, 0, mid + 0.24, 0, mid + 0.24, h, mid - 0.24, h], light(top, 0.06));
      for (let y = 0.4; y < h - 0.15; y += 0.17)
        for (const s of [-1, 1]) {
          path(pen, [mid, y, mid + s * 0.2, y - 0.05], trim, 0.018);
          button(pen, mid, y, trim, 0.03);
        }
      for (const s of [-1, 1]) ermine(pen, mid + (s > 0 ? 0.24 : -0.36), 0.2, 0.12, h);
    }
    ermine(pen, 0, 0, w, 0.26);
    if (isFront) {
      // A chain of office.
      for (let i = 0; i <= 14; i++) {
        const k = i / 7 - 1;
        disc(
          pen,
          mid + k * 0.34,
          0.14 + 0.26 * (1 - k * k),
          0.03,
          i % 2 ? light(trim, 0.3) : dark(trim, 0.15),
        );
      }
      disc(pen, mid, 0.47, 0.085, dark(trim, 0.3));
      disc(pen, mid, 0.465, 0.07, trim);
      disc(pen, mid, 0.465, 0.038, "#2a6fd8");
      disc(pen, mid - 0.012, 0.452, 0.012, "#ffffff");
    }
    belt(pen, isFront ? "front" : "side", w, h - 0.17, dark(top, 0.5));
  },
  builder({ trim }, pen, isFront, w, h, isBack) {
    const mid = w / 2;
    if (isFront) {
      piece(pen, [mid - 0.17, 0, mid + 0.17, 0, mid, 0.26], "#d9d4c8");
      path(pen, [mid, 0.26, mid, h], "#2a2a30", 0.03);
      path(pen, [mid, 0.26, mid, h], "#d8dade", 0.016, [0.012, 0.012]);
    }
    for (const [tone, more] of [
      [trim, 0.035],
      ["", 0],
    ] as const) {
      if (tone) {
        pen.fillStyle = tone;
        pen.fillRect(0, 0.5 - more, w, 0.08 + more * 2);
        if (isFront || isBack)
          for (const s of [-1, 1]) pen.fillRect(mid + s * 0.36 - 0.075, 0, 0.15, 0.5);
      } else {
        glow(pen, w, 0.5);
        pen.fillStyle = "#d9dde2";
        if (isFront || isBack)
          for (const s of [-1, 1]) pen.fillRect(mid + s * 0.36 - 0.04, 0, 0.08, 0.5);
      }
    }
    belt(pen, isFront ? "front" : "side", w, h - 0.22);
    // Tools on the belt.
    if (isFront) {
      piece(pen, [0.08, h - 0.2, 0.34, h - 0.2, 0.32, h, 0.1, h], dark(LEATHER, 0.1));
      path(pen, [0.15, h - 0.32, 0.15, h - 0.18], "#c33a2c", 0.045);
      path(pen, [0.25, h - 0.29, 0.25, h - 0.18], "#c9ced6", 0.03);
      piece(
        pen,
        [w - 0.32, h - 0.17, w - 0.12, h - 0.17, w - 0.12, h - 0.02, w - 0.32, h - 0.02],
        "#e8b81e",
      );
    }
  },
  postman({ top, trim }, pen, isFront, w, h, isBack) {
    const mid = w / 2;
    if (isFront) {
      path(pen, [mid, 0.1, mid, h], trim, 0.022);
      for (const y of [0.3, 0.5, 0.7]) button(pen, mid - 0.06, y, GOLD, 0.028);
      collar(pen, mid, light(top, 0.14));
      for (const s of [-1, 1]) path(pen, [mid + s * 0.02, 0.01, mid + s * 0.18, 0.18], trim, 0.014);
      // A letter with its red and blue edge.
      piece(
        pen,
        [mid + 0.18, 0.28, mid + 0.44, 0.28, mid + 0.44, 0.45, mid + 0.18, 0.45],
        "#fbf8f0",
        "#c8c0b0",
      );
      path(pen, [mid + 0.18, 0.28, mid + 0.31, 0.38, mid + 0.44, 0.28], "#a59c8a", 0.012);
      path(pen, [mid + 0.18, 0.46, mid + 0.44, 0.46], trim, 0.02, [0.035, 0.035]);
    }
    path(pen, [0, h - 0.05, w, h - 0.05], trim, 0.024);
    // The strap of the bag goes across.
    if (isFront || isBack) {
      const s = isFront ? 1 : -1;
      const strap = [mid - s * 0.42, 0, mid + s * 0.5, h];
      path(pen, strap, dark(LEATHER, 0.4), 0.13);
      path(pen, strap, LEATHER, 0.105);
      path(
        pen,
        strap.map((n, i) => (i % 2 ? n : n + 0.035)),
        light(LEATHER, 0.45),
        0.008,
        [0.03, 0.02],
      );
    }
  },
  footballer({ top, trim, sign }, pen, isFront, w, h, isBack) {
    const mid = w / 2;
    pen.globalAlpha = 0.95;
    pen.fillStyle = trim;
    if (isFront || isBack) for (const x of [0.1, w - 0.16]) pen.fillRect(x, 0, 0.06, h);
    else pen.fillRect(mid - 0.04, 0, 0.08, h);
    pen.globalAlpha = 1;
    if (isFront) {
      piece(pen, [mid - 0.2, 0, mid + 0.2, 0, mid, 0.17], trim);
      piece(pen, [mid - 0.13, 0, mid + 0.13, 0, mid, 0.11], dark(top, 0.4));
      star(pen, mid + 0.27, 0.24, 0.06, GOLD);
    }
    if (isFront || isBack) {
      pen.fillStyle = dark(top, 0.5);
      write(pen, sign ?? "10", mid + 0.015, 0.62, isBack ? 0.62 : 0.5);
      pen.fillStyle = trim;
      write(pen, sign ?? "10", mid, 0.6, isBack ? 0.62 : 0.5);
    }
    seam(pen, [0, h - 0.05, w, h - 0.05], top);
  },
  grandma({ top, trim }, pen, isFront, w, h) {
    const mid = w / 2;
    flowers(pen, w, h, trim, "blouse");
    // An open cardigan over the flowers.
    const knit = "#8a93a8";
    if (isFront) {
      for (const s of [-1, 1]) {
        const x = s > 0 ? mid + 0.24 : 0;
        cloth4(pen, x, 0, mid - 0.24, h, knit);
        path(pen, [mid + s * 0.25, 0, mid + s * 0.25, h], light(knit, 0.25), 0.05);
        for (const y of [0.34, 0.56, 0.78]) button(pen, mid + s * 0.25, y, trim, 0.024);
      }
      // Pearls.
      for (let i = 0; i <= 12; i++) {
        const k = i / 6 - 1;
        disc(pen, mid + k * 0.21, 0.04 + 0.2 * (1 - k * k), 0.026, "#cfc6bb");
        disc(pen, mid + k * 0.21 - 0.004, 0.034 + 0.2 * (1 - k * k), 0.02, "#fffaf0");
      }
    } else cloth4(pen, 0, 0, w, h, knit);
    void top;
  },
  ninja({ top, trim }, pen, isFront, w, h) {
    const mid = w / 2;
    if (isFront) {
      piece(pen, [mid - 0.3, 0, mid + 0.3, 0, mid + 0.02, 0.5], dark(top, 0.5));
      path(pen, [mid + 0.36, 0, mid - 0.2, h - 0.2], light(top, 0.22), 0.09);
      path(pen, [mid - 0.36, 0, mid + 0.02, 0.5], light(top, 0.22), 0.09);
    }
    pen.fillStyle = trim;
    pen.fillRect(0, h - 0.26, w, 0.17);
    for (const y of [0.22, 0.16]) path(pen, [0, h - y, w, h - y + 0.02], dark(trim, 0.4), 0.01);
    if (isFront) {
      piece(
        pen,
        [mid - 0.3, h - 0.27, mid - 0.17, h - 0.27, mid - 0.15, h - 0.08, mid - 0.32, h - 0.08],
        light(trim, 0.08),
      );
      piece(pen, [mid - 0.27, h - 0.1, mid - 0.17, h - 0.1, mid - 0.12, h, mid - 0.26, h], trim);
    }
  },
} satisfies Partial<Record<Dressed["outfit"], Chest>>;
const p2 = (c: string) => dark(c, 0.3);

function cloth4(pen: Pen, x: number, y: number, w: number, h: number, colour: string) {
  pen.save();
  pen.translate(x, y);
  pen.beginPath();
  pen.rect(0, 0, w, h);
  pen.clip();
  cloth(pen, w, h, colour, `${x}${colour}`, 3);
  pen.restore();
}

/** Metal with its rivets. */
function metal(pen: Pen, w: number, h: number, colour: string) {
  pen.fillStyle = colour;
  pen.fillRect(0, 0, w, h);
  const shade = pen.createLinearGradient(0, 0, w, h);
  shade.addColorStop(0, "rgba(255,255,255,.28)");
  shade.addColorStop(0.5, "rgba(255,255,255,0)");
  shade.addColorStop(1, "rgba(10,10,30,.25)");
  pen.fillStyle = shade;
  pen.fillRect(0, 0, w, h);
  for (const x of [0.07, w - 0.07])
    for (const y of [0.08, h - 0.08]) disc(pen, x, y, 0.022, dark(colour, 0.45));
}
/** Without clothes: a light belly on fur, or the front of a machine. */
function ownChest(p: Dressed): Draw {
  const { skin, hairColour, head } = p;
  return (pen, side, w, h) => {
    const mid = w / 2;
    if (head === "robot") {
      metal(pen, w, h, skin);
      if (side !== "front") return;
      piece(
        pen,
        [mid - 0.36, 0.2, mid + 0.36, 0.2, mid + 0.36, 0.82, mid - 0.36, 0.82],
        dark(skin, 0.55),
      );
      for (const [i, colour] of ["#ff5a4a", "#ffc83a", "#5ce08a"].entries()) {
        disc(pen, mid - 0.2 + i * 0.2, 0.36, 0.055, dark(colour, 0.35));
        disc(pen, mid - 0.2 + i * 0.2, 0.35, 0.045, colour);
      }
      // What its heart does, as a line of light.
      path(
        pen,
        [
          mid - 0.28,
          0.62,
          mid - 0.12,
          0.62,
          mid - 0.05,
          0.52,
          mid + 0.04,
          0.73,
          mid + 0.1,
          0.62,
          mid + 0.28,
          0.62,
        ],
        hairColour,
        0.026,
      );
      if (p.sign) letter(pen, { ...p, top: skin, trim: hairColour }, mid, 0.93, 0.2);
      return;
    }
    fur(pen, w, h, skin, `chest${side}`);
    if (head === "dinosaur" && side !== "front")
      for (const [x, y] of [
        [0.2, 0.2],
        [0.55, 0.4],
        [0.85, 0.2],
        [0.3, 0.7],
        [0.75, 0.75],
      ])
        disc(pen, x! * w, y! * h, 0.06, dark(skin, 0.4));
    if (side !== "front") return;
    pen.fillStyle = hairColour;
    pen.beginPath();
    pen.ellipse(mid, h * 0.6, w * 0.34, h * 0.5, 0, 0, Math.PI * 2);
    pen.fill();
    if (head === "dinosaur")
      for (let y = 0.24; y < h; y += 0.15)
        path(pen, [mid - 0.3, y, mid + 0.3, y], dark(hairColour, 0.2), 0.012);
    // A tuft at the throat.
    else if (head === "fox" || head === "wolf" || head === "cat")
      piece(
        pen,
        [
          mid - 0.3,
          0,
          mid + 0.3,
          0,
          mid + 0.22,
          0.26,
          mid + 0.13,
          0.18,
          mid,
          0.36,
          mid - 0.13,
          0.18,
          mid - 0.22,
          0.26,
        ],
        light(hairColour, 0.4),
        "rgba(60,40,30,.25)",
      );
    if (p.sign) letter(pen, { ...p, top: hairColour, trim: dark(skin, 0.2) }, mid, 0.55, 0.42);
  };
}
function ownLimb({ skin, head }: Dressed, isLeg: boolean): Draw {
  return (pen, side, w, h) => {
    if (head === "robot") {
      metal(pen, w, h, skin);
      for (let y = h * 0.36; y < h * 0.7; y += 0.07)
        path(pen, [0, y, w, y], dark(skin, 0.6), 0.035);
      return;
    }
    const isBirdLeg = head === "bird" && isLeg;
    fur(pen, w, h, isBirdLeg ? BEASTS.bird.nose : skin, `limb${side}`);
    if (head === "bird" && !isLeg)
      // Feathers in rows.
      for (let y = 0.24; y < h; y += 0.15)
        for (let x = 0; x < w + 0.05; x += 0.13) {
          pen.strokeStyle = dark(skin, 0.4);
          pen.lineWidth = 0.014;
          pen.beginPath();
          pen.arc(x, y, 0.066, 0, Math.PI);
          pen.stroke();
        }
    if (head === "cat")
      for (const y of [0.2, 0.36]) path(pen, [0, y, w, y + 0.02], dark(skin, 0.4), 0.05);
  };
}

export function jobSleeve(p: Dressed): Draw | undefined {
  const { outfit, top, trim, skin } = p;
  if (outfit === "fur") return ownLimb(p, false);
  if (!(outfit in CHEST)) return;
  return (pen, side, w, h) => {
    const isShort = outfit === "footballer" || outfit === "police" || outfit === "builder";
    if (isShort) {
      pen.fillStyle = skin;
      pen.fillRect(0, 0, w, h);
      cloth4(pen, 0, 0, w, 0.42, outfit === "builder" ? "#d9d4c8" : top);
      pen.fillStyle = outfit === "builder" ? "#bdb7a8" : trim;
      if (outfit !== "police") pen.fillRect(0, 0.36, w, 0.06);
      else if (side === "side") star(pen, w / 2, 0.2, 0.08, trim);
      pen.fillStyle = "rgba(0,0,0,.22)";
      pen.fillRect(0, 0.42, w, 0.02);
      // Gloves for work.
      if (outfit === "builder") {
        pen.fillStyle = "#e0b050";
        pen.fillRect(0, h - 0.12, w, 0.12);
      }
      return;
    }
    const base = outfit === "grandma" ? "#8a93a8" : top;
    cloth(pen, w, h, base, `arm${side}`, 4);
    seam(pen, [0, 0.12, w, 0.12], base);
    switch (outfit) {
      case "hoodie":
      case "teacher":
      case "grandma":
        ribs(pen, w, h - 0.13, 0.13, dark(base, 0.18));
        // Patches where elbows lean on desks.
        if (outfit === "teacher" && side !== "front") {
          pen.fillStyle = dark(top, 0.35);
          pen.beginPath();
          pen.ellipse(w / 2, 0.44, 0.11, 0.15, 0, 0, Math.PI * 2);
          pen.fill();
        }
        break;
      case "ninja":
        for (let y = 0.4; y < h; y += 0.075) {
          pen.fillStyle = light(top, 0.2);
          pen.fillRect(0, y, w, 0.06);
          path(pen, [0, y + 0.06, w, y + 0.075], dark(top, 0.6), 0.014);
        }
        break;
      case "king":
        ermine(pen, 0, h - 0.2, w, 0.2);
        path(pen, [0, h - 0.21, w, h - 0.21], trim, 0.024);
        break;
      case "postman":
        for (const y of [0.13, 0.19]) path(pen, [0, h - y, w, h - y], trim, 0.022);
        break;
      default:
        pen.fillStyle = outfit === "baker" ? trim : light(base, 0.3);
        pen.fillRect(0, h - 0.12, w, 0.12);
        path(pen, [0, h - 0.12, w, h - 0.12], "rgba(0,0,0,.25)", 0.012);
    }
  };
}

export function jobTrousers(p: Dressed): Draw | undefined {
  const { outfit, legs, trim, skin, top } = p;
  switch (outfit) {
    case "fur":
      return ownLimb(p, true);
    case "footballer":
      return (pen, side, w, h) => {
        pen.fillStyle = skin;
        pen.fillRect(0, 0, w, h);
        cloth4(pen, 0, 0, w, SKIN_LEG, legs);
        if (side === "side") {
          pen.fillStyle = top;
          pen.fillRect(w / 2 - 0.035, 0, 0.07, SKIN_LEG);
        }
        pen.fillStyle = "rgba(0,0,0,.25)";
        pen.fillRect(0, SKIN_LEG, w, 0.02);
        cloth4(pen, 0, h - 0.27, w, 0.27, top);
        for (const y of [0.27, 0.2]) {
          pen.fillStyle = trim;
          pen.fillRect(0, h - y, w, 0.035);
        }
      };
    case "police":
      return (pen, side, w, h) => {
        cloth(pen, w, h, legs, `leg${side}`, 2);
        if (side === "side") path(pen, [w / 2, 0, w / 2, h], trim, 0.05);
        else path(pen, [w / 2, 0.06, w / 2, h], dark(legs, 0.4), 0.012);
      };
    case "postman":
      return (pen, side, w, h) => {
        cloth(pen, w, h, legs, `leg${side}`, 2);
        if (side === "side") path(pen, [w / 2, 0, w / 2, h], trim, 0.035);
      };
    case "builder":
      return (pen, side, w, h) => {
        cloth(pen, w, h, legs, `leg${side}`, 6);
        if (side === "front") {
          piece(pen, [w * 0.18, 0.38, w * 0.82, 0.38, w * 0.78, 0.62, w * 0.22, 0.62], "#33363e");
          path(pen, [w * 0.26, 0.5, w * 0.74, 0.5], "#6a6f7a", 0.02);
        }
        if (side === "side") seam(pen, [w / 2, 0, w / 2, h], legs);
        glow(pen, w, h - 0.16);
      };
    case "ninja":
      return (pen, side, w, h) => {
        cloth(pen, w, h, legs, `leg${side}`, 4);
        for (let y = 0.42; y < h; y += 0.075) {
          pen.fillStyle = light(legs, 0.2);
          pen.fillRect(0, y, w, 0.06);
          path(pen, [0, y + 0.06, w, y + 0.075], dark(legs, 0.6), 0.014);
        }
      };
    case "grandma":
      return (pen, side, w, h) => cloth(pen, w, h, legs, `leg${side}`, 0);
    default:
      return;
  }
}
