import { mixed, type Pen, type Side } from "./drawn.ts";
import type { Person } from "./schema.ts";
import { seeded } from "./sums.ts";

/** Clothes as drawings on a block. All lengths are in blocks, from the top left of one side of it. */
type Draw = (pen: Pen, side: Side, w: number, h: number) => void;

const LEATHER = "#6b3f22";
const GOLD = "#e0b04a";
const dark = (c: string, k = 0.35) => mixed(c, "#0a0810", k);
const light = (c: string, k = 0.3) => mixed(c, "#ffffff", k);

/** The cloth itself: its colour, fine threads, a few folds, and less light at the edges. */
function cloth(pen: Pen, w: number, h: number, colour: string, seed: string, folds = 5) {
  const random = seeded(seed);
  pen.fillStyle = colour;
  pen.fillRect(0, 0, w, h);
  for (let i = 0; i < 900 * w * h; i++) {
    pen.fillStyle = random() > 0.5 ? "rgba(255,255,255,.07)" : "rgba(0,0,0,.08)";
    const long = 0.01 + random() * 0.03;
    if (i % 2) pen.fillRect(random() * w, random() * h, 0.004, long);
    else pen.fillRect(random() * w, random() * h, long, 0.004);
  }
  for (let i = 0; i < folds; i++) {
    const [x, y, long] = [random() * w, random() * h, 0.15 + random() * 0.3];
    const bend = (random() - 0.5) * 0.2;
    for (const [tone, off] of [
      ["rgba(0,0,0,.13)", 0],
      ["rgba(255,255,255,.1)", 0.018],
    ] as const) {
      pen.strokeStyle = tone;
      pen.lineWidth = 0.02;
      pen.lineCap = "round";
      pen.beginPath();
      pen.moveTo(x + off, y);
      pen.quadraticCurveTo(x + bend + off, y + long / 2, x + bend * 0.4 + off, y + long);
      pen.stroke();
    }
  }
  const across = pen.createLinearGradient(0, 0, w, 0);
  for (const [k, a] of [
    [0, 0.26],
    [0.14, 0],
    [0.86, 0],
    [1, 0.26],
  ] as const)
    across.addColorStop(k, `rgba(8,4,16,${a})`);
  pen.fillStyle = across;
  pen.fillRect(0, 0, w, h);
  const down = pen.createLinearGradient(0, 0, 0, h);
  down.addColorStop(0, "rgba(255,255,255,.08)");
  down.addColorStop(0.5, "rgba(0,0,0,0)");
  down.addColorStop(1, "rgba(8,4,16,.24)");
  pen.fillStyle = down;
  pen.fillRect(0, 0, w, h);
}

function path(pen: Pen, points: number[], colour: string, wide: number, dash: number[] = []) {
  pen.strokeStyle = colour;
  pen.lineWidth = wide;
  pen.lineCap = "butt";
  pen.setLineDash(dash);
  pen.beginPath();
  pen.moveTo(points[0]!, points[1]!);
  for (let i = 2; i < points.length; i += 2) pen.lineTo(points[i]!, points[i + 1]!);
  pen.stroke();
  pen.setLineDash([]);
}
/** Where two pieces of cloth meet: a dark line, and thread beside it. */
function seam(pen: Pen, points: number[], colour: string, thread = light(colour, 0.45)) {
  path(pen, points, dark(colour, 0.55), 0.012);
  path(
    pen,
    points.map((n, i) => n + (i % 2 ? 0.022 : 0.022)),
    thread,
    0.008,
    [0.03, 0.02],
  );
}
function piece(pen: Pen, points: number[], colour: string, edge = dark(colour, 0.45)) {
  pen.beginPath();
  pen.moveTo(points[0]!, points[1]!);
  for (let i = 2; i < points.length; i += 2) pen.lineTo(points[i]!, points[i + 1]!);
  pen.closePath();
  pen.fillStyle = colour;
  pen.fill();
  pen.strokeStyle = edge;
  pen.lineWidth = 0.012;
  pen.stroke();
}
function button(pen: Pen, x: number, y: number, colour: string, r = 0.034) {
  for (const [dy, s, tone] of [
    [0.01, 1.1, "rgba(0,0,0,.45)"],
    [0, 1, dark(colour, 0.25)],
    [-0.004, 0.76, colour],
    [-0.012, 0.3, light(colour, 0.65)],
  ] as const) {
    pen.fillStyle = tone;
    pen.beginPath();
    pen.arc(x, y + dy, r * s, 0, Math.PI * 2);
    pen.fill();
  }
}
function belt(pen: Pen, side: Side, w: number, y: number, colour = LEATHER) {
  const high = 0.12;
  pen.fillStyle = "rgba(0,0,0,.3)";
  pen.fillRect(0, y + high, w, 0.025);
  pen.fillStyle = colour;
  pen.fillRect(0, y, w, high);
  pen.fillStyle = "rgba(255,255,255,.12)";
  pen.fillRect(0, y + 0.006, w, 0.02);
  for (const at of [0.018, high - 0.018])
    path(pen, [0, y + at, w, y + at], light(colour, 0.4), 0.008, [0.03, 0.02]);
  if (side !== "front") return;
  const x = w / 2;
  pen.lineWidth = 0.028;
  pen.strokeStyle = dark(GOLD, 0.45);
  pen.strokeRect(x - 0.085, y - 0.008, 0.17, high + 0.024);
  pen.strokeStyle = GOLD;
  pen.strokeRect(x - 0.085, y - 0.016, 0.17, high + 0.024);
  path(pen, [x - 0.08, y + high / 2, x + 0.03, y + high / 2], light(GOLD, 0.4), 0.02);
}
function pocket(pen: Pen, x: number, y: number, w: number, h: number, colour: string) {
  piece(pen, [x, y, x + w, y, x + w, y + h * 0.8, x + w / 2, y + h, x, y + h * 0.8], colour);
  piece(pen, [x - 0.01, y, x + w + 0.01, y, x + w / 2, y + h * 0.42], light(colour, 0.08));
  button(pen, x + w / 2, y + h * 0.26, GOLD, 0.018);
}
function patch(pen: Pen, x: number, y: number, s: number, colour: string) {
  piece(pen, [x, y + 0.01, x + s, y, x + s - 0.01, y + s, x + 0.01, y + s - 0.015], colour);
  for (let i = 0; i < 5; i++) {
    const k = (i + 0.5) * (s / 5);
    for (const [px, py, dx, dy] of [
      [x + k, y, 0, 0.022],
      [x + k, y + s, 0, 0.022],
      [x, y + k, 0.022, 0],
      [x + s, y + k, 0.022, 0],
    ] as const)
      path(pen, [px - dx, py - dy, px + dx, py + dy], light(colour, 0.6), 0.009);
  }
}

export function chest(p: Person): Draw {
  const { top, trim, outfit, hatColour } = p;
  return (pen, side, w, h) => {
    const mid = w / 2;
    const isFront = side === "front";
    const base = outfit === "apron" ? trim : top;
    cloth(pen, w, h, base, `${outfit}${side}`, side === "side" ? 3 : 6);
    if (side === "side") seam(pen, [mid, 0.1, mid, h], base);
    if (side === "back" && outfit !== "shirt") {
      seam(pen, [0, 0.2, mid, 0.26, w, 0.2], base);
      seam(pen, [mid, 0.26, mid, h], base);
    }
    if (outfit === "shirt") {
      for (const y of [0.34, 0.6, 0.86]) {
        pen.fillStyle = trim;
        pen.globalAlpha = 0.92;
        pen.fillRect(0, y, w, 0.12);
        pen.globalAlpha = 1;
        path(pen, [0, y, w, y], "rgba(0,0,0,.2)", 0.006);
        path(pen, [0, y + 0.12, w, y + 0.12], "rgba(0,0,0,.2)", 0.006);
      }
      seam(pen, [0, h - 0.06, w, h - 0.06], base);
    } else if (outfit === "suit") {
      if (isFront) {
        piece(pen, [mid - 0.2, 0, mid + 0.2, 0, mid, 0.74], trim);
        piece(
          pen,
          [mid - 0.045, 0.05, mid + 0.045, 0.05, mid + 0.065, 0.5, mid, 0.6, mid - 0.065, 0.5],
          hatColour,
        );
        piece(
          pen,
          [mid - 0.06, 0, mid + 0.06, 0, mid + 0.04, 0.09, mid - 0.04, 0.09],
          light(hatColour, 0.1),
        );
        for (const s of [-1, 1])
          piece(
            pen,
            [
              mid + s * 0.2,
              0,
              mid + s * 0.36,
              0.16,
              mid + s * 0.27,
              0.23,
              mid + s * 0.33,
              0.3,
              mid,
              0.78,
            ],
            light(top, 0.09),
          );
        seam(pen, [mid, 0.78, mid, h], base);
        for (const y of [0.82, 0.96]) button(pen, mid + 0.05, y, dark(top, 0.5), 0.026);
        for (const s of [-1, 1])
          piece(
            pen,
            [mid + s * 0.2, 0.84, mid + s * 0.44, 0.82, mid + s * 0.44, 0.88, mid + s * 0.2, 0.9],
            light(top, 0.05),
          );
        piece(
          pen,
          [mid + 0.27, 0.4, mid + 0.42, 0.38, mid + 0.42, 0.33, mid + 0.36, 0.36, mid + 0.31, 0.31],
          trim,
        );
      }
    } else if (outfit === "apron") {
      if (isFront) {
        for (const s of [-1, 1]) {
          pen.fillStyle = top;
          pen.fillRect(mid + s * 0.3 - 0.05, 0, 0.1, 0.3);
        }
        pen.save();
        pen.translate(mid - 0.42, 0.24);
        pen.beginPath();
        pen.rect(0, 0, 0.84, h);
        pen.clip();
        cloth(pen, 0.84, h - 0.24, top, "bib", 5);
        pen.restore();
        path(
          pen,
          [mid - 0.42, h, mid - 0.42, 0.24, mid + 0.42, 0.24, mid + 0.42, h],
          dark(top, 0.5),
          0.014,
        );
        path(
          pen,
          [mid - 0.39, h, mid - 0.39, 0.27, mid + 0.39, 0.27, mid + 0.39, h],
          light(top, 0.5),
          0.008,
          [0.03, 0.02],
        );
        for (const s of [-1, 1]) button(pen, mid + s * 0.3, 0.3, GOLD);
        piece(
          pen,
          [mid - 0.22, 0.66, mid + 0.22, 0.66, mid + 0.19, 0.94, mid - 0.19, 0.94],
          light(top, 0.08),
        );
        path(pen, [mid - 0.2, 0.69, mid + 0.2, 0.69], light(top, 0.5), 0.008, [0.03, 0.02]);
      } else {
        pen.fillStyle = top;
        pen.fillRect(0, 0.62, w, 0.09);
        if (side === "back")
          piece(
            pen,
            [
              mid,
              0.66,
              mid - 0.2,
              0.54,
              mid - 0.2,
              0.78,
              mid,
              0.66,
              mid + 0.2,
              0.54,
              mid + 0.2,
              0.78,
            ],
            light(top, 0.08),
          );
      }
    } else if (outfit === "dress") {
      if (isFront) {
        piece(
          pen,
          [mid - 0.26, 0, mid + 0.26, 0, mid + 0.17, h - 0.14, mid - 0.17, h - 0.14],
          trim,
        );
        for (let y = 0.2; y < h - 0.24; y += 0.13) {
          path(pen, [mid - 0.17, y, mid + 0.15, y + 0.1], dark(top, 0.2), 0.016);
          path(pen, [mid + 0.17, y, mid - 0.15, y + 0.1], dark(top, 0.2), 0.016);
        }
      }
      belt(pen, side, w, h - 0.15, dark(top, 0.3));
    } else if (outfit === "robe" || outfit === "shawl") {
      if (isFront) {
        piece(pen, [mid - 0.17, 0, mid + 0.17, 0, mid + 0.14, h, mid - 0.14, h], trim);
        for (let y = 0.2; y < h - 0.2; y += 0.19) {
          pen.save();
          pen.translate(mid, y);
          pen.rotate(Math.PI / 4);
          pen.fillStyle = dark(hatColour, 0.1);
          pen.fillRect(-0.032, -0.032, 0.064, 0.064);
          pen.restore();
        }
        for (const s of [-1, 1]) path(pen, [mid + s * 0.17, 0, mid + s * 0.14, h], GOLD, 0.016);
      }
      belt(pen, side, w, h - 0.16);
    } else {
      // A coat: a flap with buttons, piping, pockets, and a belt.
      if (isFront) {
        piece(pen, [mid - 0.13, 0, mid + 0.13, 0, mid + 0.13, h, mid - 0.13, h], light(top, 0.07));
        for (const s of [-1, 1]) {
          path(pen, [mid + s * 0.13, 0, mid + s * 0.13, h], trim, 0.013);
          piece(pen, [mid + s * 0.04, 0, mid + s * 0.36, 0, mid + s * 0.2, 0.2], light(top, 0.16));
          pocket(pen, mid + s * 0.32 - 0.1, 0.36, 0.2, 0.2, light(top, 0.07));
        }
        for (const y of [0.28, 0.47, 0.66]) button(pen, mid, y, GOLD);
      }
      path(pen, [0, h - 0.03, w, h - 0.03], trim, 0.02);
      belt(pen, side, w, h - 0.27);
    }
  };
}

/** An arm to the wrist. The shoulder is at the top. */
export function sleeve(p: Person, hasPatch: boolean): Draw {
  const { outfit, trim, top, skin } = p;
  const base = outfit === "apron" ? trim : top;
  return (pen, side, w, h) => {
    if (outfit === "shirt") {
      pen.fillStyle = skin;
      pen.fillRect(0, 0, w, h);
      pen.save();
      pen.beginPath();
      pen.rect(0, 0, w, 0.42);
      pen.clip();
      cloth(pen, w, 0.42, top, `arm${side}`, 2);
      pen.restore();
      pen.fillStyle = trim;
      pen.fillRect(0, 0.34, w, 0.06);
      pen.fillStyle = "rgba(0,0,0,.22)";
      pen.fillRect(0, 0.42, w, 0.02);
      return;
    }
    cloth(pen, w, h, base, `arm${side}`, 4);
    if (side === "side") seam(pen, [w / 2, 0, w / 2, h], base);
    seam(pen, [0, 0.12, w, 0.12], base);
    const cuff = outfit === "suit" || outfit === "apron" ? light(base, 0.12) : trim;
    pen.fillStyle = cuff;
    pen.fillRect(0, h - 0.15, w, 0.15);
    pen.fillStyle = "rgba(0,0,0,.25)";
    pen.fillRect(0, h - 0.165, w, 0.015);
    path(pen, [0, h - 0.12, w, h - 0.12], dark(cuff, 0.35), 0.007, [0.03, 0.02]);
    if (side === "side") button(pen, w * 0.7, h - 0.06, GOLD, 0.022);
    if (hasPatch && side === "front") patch(pen, w * 0.25, 0.32, 0.2, mixed(top, trim, 0.3));
  };
}

export function trousers(p: Person, hasPatch: boolean): Draw {
  const isBare = p.outfit === "dress";
  return (pen, side, w, h) => {
    cloth(pen, w, h, p.legs, `leg${side}`, isBare ? 0 : 6);
    if (isBare) return;
    if (side === "side") seam(pen, [w / 2, 0, w / 2, h], p.legs);
    if (side === "front") {
      seam(pen, [w * 0.12, 0, w * 0.32, 0.17], p.legs);
      path(
        pen,
        [w * 0.2, h * 0.62, w * 0.5, h * 0.56, w * 0.82, h * 0.63],
        "rgba(0,0,0,.18)",
        0.014,
      );
      if (hasPatch) patch(pen, w * 0.3, h * 0.56, 0.17, light(p.legs, 0.16));
    }
    if (side === "back" && p.outfit !== "suit")
      piece(
        pen,
        [w * 0.22, 0.12, w * 0.8, 0.12, w * 0.76, 0.36, w * 0.5, 0.42, w * 0.26, 0.36],
        light(p.legs, 0.07),
      );
  };
}

export function boot({ shoes }: Person): Draw {
  return (pen, side, w, h) => {
    cloth(pen, w, h, shoes, `boot${side}`, 2);
    pen.fillStyle = light(shoes, 0.14);
    pen.fillRect(0, 0, w, 0.07);
    path(pen, [0, 0.075, w, 0.075], dark(shoes, 0.6), 0.01);
    pen.fillStyle = dark(shoes, 0.55);
    pen.fillRect(0, h - 0.065, w, 0.065);
    path(pen, [0, h - 0.078, w, h - 0.078], light(shoes, 0.5), 0.008, [0.03, 0.02]);
    if (side === "front")
      for (const y of [0.11, 0.17]) {
        path(pen, [w * 0.32, y, w * 0.68, y + 0.05], light(shoes, 0.65), 0.016);
        path(pen, [w * 0.68, y, w * 0.32, y + 0.05], light(shoes, 0.65), 0.016);
      }
  };
}

export function skirtCloth({ top, trim }: Person): Draw {
  return (pen, side, w, h) => {
    cloth(pen, w, h, top, `skirt${side}`, 0);
    for (let i = 0; i < 7; i++) {
      const x = ((i + 0.5) / 7) * w;
      path(pen, [x, 0, x, h], "rgba(0,0,0,.2)", 0.022);
      path(pen, [x + 0.022, 0, x + 0.022, h], "rgba(255,255,255,.12)", 0.016);
    }
    pen.fillStyle = trim;
    pen.fillRect(0, h - 0.13, w, 0.09);
    path(pen, [0, h - 0.15, w, h - 0.15], GOLD, 0.014);
  };
}
