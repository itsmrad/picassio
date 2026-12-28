import { mixed, type Pen } from "./drawn.ts";
import type { Dressed } from "./dress.ts";
import { drawMouth, line } from "./faces.ts";
import type { Pose } from "./pose.ts";
import { clamp } from "./sums.ts";

/** A painted face: large eyes with a coloured iris and two lights, a heavy upper lid, and brows that always speak. */

/** The middle of the eyes from the top of the drawing, how far each is from the nose, and how large. */
export const PAINTED = { y: 0.525, apart: 0.158, rx: 0.074, ry: 0.092 };
const INK = "#24141a";
const MOUTH = { y: 0.19, size: 0.62 };

const oval = (pen: Pen, x: number, y: number, rx: number, ry: number) => {
  pen.beginPath();
  pen.ellipse(x, y, Math.max(0.001, rx), Math.max(0.001, ry), 0, 0, Math.PI * 2);
};

export function drawPainted(pen: Pen, p: Dressed, pose: Pose) {
  const { face } = pose;
  const has = (extra: Dressed["extras"][number]) => p.extras.includes(extra);
  const { smile, worry, tears = 0 } = face;
  cheeks(pen, p, has("blush") || tears > 0.5 ? 0.62 : smile > 0.6 ? 0.42 : 0.24);
  if (has("freckles"))
    for (const side of [-1, 1])
      for (const [x, y] of [
        [0.02, 0.118],
        [0.062, 0.132],
        [0.1, 0.116],
      ] as const) {
        pen.fillStyle = mixed(p.skin, "#5a2a10", 0.5);
        oval(pen, side * (PAINTED.apart + x), PAINTED.y + y, 0.007, 0.007);
        pen.fill();
      }
  for (const side of [-1, 1]) {
    eye(pen, p, pose, side);
    brow(pen, p, face, side);
    if (tears > 0.5) stream(pen, pose.t, side);
  }
  drawMouth(pen, face, PAINTED.y + MOUTH.y, MOUTH.size * (worry > 0.7 ? 1.1 : 1), INK);
}

function cheeks(pen: Pen, p: Dressed, strength: number) {
  for (const side of [-1, 1]) {
    const [x, y, r] = [side * (PAINTED.apart + 0.055), PAINTED.y + 0.128, 0.085];
    const soft = pen.createRadialGradient(x, y, 0, x, y, r);
    const red = mixed(p.skin, "#f0403a", 0.6);
    soft.addColorStop(0, red);
    soft.addColorStop(1, `${red}00`);
    pen.globalAlpha = strength;
    pen.fillStyle = soft;
    pen.fillRect(x - r, y - r, 2 * r, 2 * r);
    pen.globalAlpha = 1;
  }
}

/** The white of the eye, between its two lids. `cut` takes the top away towards the nose, as anger does. */
function white(x: number, y: number, side: number, up: number, down: number, cut: number) {
  const [inner, outer] = [x - side * PAINTED.rx, x + side * PAINTED.rx];
  const shape = new Path2D();
  shape.moveTo(inner, y + 0.018);
  shape.bezierCurveTo(
    ...([inner + side * 0.006, y - up * (1.18 - cut), x + side * 0.03, y - up * 1.32] as const),
    ...([outer, y - 0.012] as const),
  );
  shape.bezierCurveTo(
    ...([outer - side * 0.008, y + down * 1.2, inner + side * 0.03, y + down * 1.28] as const),
    ...([inner, y + 0.018] as const),
  );
  return shape;
}
function lid(x: number, y: number, side: number, up: number, cut: number) {
  const [inner, outer] = [x - side * PAINTED.rx, x + side * PAINTED.rx];
  const shape = new Path2D();
  shape.moveTo(inner, y + 0.012);
  shape.bezierCurveTo(
    ...([inner + side * 0.006, y - up * (1.18 - cut), x + side * 0.03, y - up * 1.32] as const),
    ...([outer, y - 0.012] as const),
  );
  // It ends in a point that goes out and up.
  shape.lineTo(outer + side * 0.022, y - 0.032);
  return shape;
}

function eye(pen: Pen, p: Dressed, { face, eyes: [ex, ey], t }: Pose, side: number) {
  const { open, worry, pupil, smile, doubt, spin = 0, tears = 0 } = face;
  const x = side * PAINTED.apart;
  const { y, rx, ry } = PAINTED;
  const isGlad = smile > 0.7 && worry > -0.4;
  pen.lineCap = pen.lineJoin = "round";
  if (open < 0.24) {
    // Shut: a bow up when glad, and down when asleep. Lashes are seen best then.
    const bend = isGlad ? -0.05 : 0.036;
    line(pen, 0.02, INK, [x - rx, y + 0.012, x, y + 0.012 + bend, x + rx, y + 0.012]);
    if (p.extras.includes("lashes"))
      for (const k of [0.35, 0.72, 1])
        line(pen, 0.011, INK, [
          ...[x + side * rx * k, y + 0.012 + bend * 0.5 * (1 - k)],
          ...[x + side * (rx * k + 0.02), y + 0.034 + bend * 0.5 * (1 - k)],
        ]);
    return;
  }
  const isAngry = worry < -0.4;
  const isTired = open < 0.6 && !isAngry;
  const up = ry * clamp(0.28 + open * 0.86, 0.3, 1.2) * (isAngry ? 0.82 : 1);
  const down = ry * (isGlad ? 0.6 : 0.82);
  const cut = isAngry ? 0.62 : Math.abs(doubt) > 0.35 ? 0.3 : 0;
  const shape = white(x, y, side, up, down, cut);
  pen.fillStyle = "#fdfbff";
  pen.fill(shape);
  pen.save();
  pen.clip(shape);
  if (spin > 0.5) {
    pen.strokeStyle = INK;
    pen.lineWidth = 0.011;
    pen.beginPath();
    for (let i = 0; i <= 60; i++) {
      const [a, r] = [(i / 60) * Math.PI * 5.2 + t * 5 * side, (i / 60) * 0.07];
      pen.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    pen.stroke();
  } else {
    // Fear makes the iris small, and it stands free in the white.
    const small = clamp(0.62 + 0.4 * pupil, 0.6, 1.08);
    const [ix, iy] = [x + ex * 0.034 - side * 0.004, y - 0.008 - ey * 0.03];
    const [w, h] = [0.053 * small, 0.066 * small];
    const depth = pen.createLinearGradient(0, iy - h, 0, iy + h);
    depth.addColorStop(0, mixed(p.eyes, "#0a0614", 0.72));
    depth.addColorStop(0.45, p.eyes);
    depth.addColorStop(1, mixed(p.eyes, "#ffffff", 0.45));
    pen.fillStyle = depth;
    oval(pen, ix, iy, w, h);
    pen.fill();
    pen.strokeStyle = mixed(p.eyes, "#0a0614", 0.8);
    pen.lineWidth = 0.009;
    pen.stroke();
    pen.fillStyle = "#120a12";
    oval(pen, ix, iy, w * 0.46, h * 0.5);
    pen.fill();
    pen.fillStyle = "#ffffff";
    oval(pen, ix - w * 0.32, iy - h * 0.38, w * 0.33, h * 0.27);
    pen.fill();
    oval(pen, ix + w * 0.36, iy + h * 0.42, w * 0.16, h * 0.13);
    pen.fill();
    if (tears > 0.3 || worry > 0.7) {
      pen.globalAlpha = 0.75;
      oval(pen, ix, y + down * 0.72, rx * 0.7, 0.012);
      pen.fill();
      pen.globalAlpha = 1;
    }
  }
  // The shade of the lid on the eye.
  const shade = pen.createLinearGradient(0, y - up, 0, y - up * 0.35);
  shade.addColorStop(0, "rgba(40,20,50,.5)");
  shade.addColorStop(1, "rgba(40,20,50,0)");
  pen.fillStyle = shade;
  pen.fillRect(x - rx, y - up * 1.3, 2 * rx, up);
  pen.restore();
  const over = lid(x, y, side, up, cut);
  pen.strokeStyle = INK;
  pen.lineWidth = isTired ? 0.024 : 0.019;
  pen.stroke(over);
  if (p.extras.includes("lashes"))
    for (const [k, high] of [
      [0.52, 0.8],
      [0.86, 0.46],
    ] as const)
      line(pen, 0.011, INK, [
        ...[x + side * rx * k, y - up * high],
        ...[x + side * (rx * k + 0.026), y - up * high - 0.03],
      ]);
  // Below, only a hint towards the outside.
  pen.globalAlpha = 0.5;
  line(pen, 0.007, INK, [
    ...[x + side * rx * 0.9, y + down * 0.3, x + side * rx * 0.6, y + down * 0.92],
    ...[x + side * rx * 0.05, y + down * 0.97],
  ]);
  pen.globalAlpha = 1;
}

function brow(pen: Pen, p: Dressed, { lift, worry, doubt, open }: Pose["face"], side: number) {
  const up = lift + (side > 0 ? doubt : -doubt * 0.4) + (open > 0.95 ? 0.5 : 0);
  const y = PAINTED.y - 0.138 - up * 0.022 + (worry < -0.4 ? 0.03 : 0);
  const slope = worry * 0.034;
  const x = (k: number) => side * (PAINTED.apart + k * 0.07);
  pen.fillStyle = mixed(p.hairColour, INK, 0.42);
  pen.beginPath();
  pen.moveTo(x(-1), y - slope - 0.012);
  pen.quadraticCurveTo(x(0), y - 0.032, x(1.05), y + slope + 0.006);
  pen.quadraticCurveTo(x(0), y - 0.004, x(-1), y - slope + 0.014);
  pen.closePath();
  pen.fill();
}

/** A tear that hangs, runs, and falls. */
function stream(pen: Pen, t: number, side: number) {
  const run = (t * 0.8 + (side > 0 ? 0.4 : 0)) % 1;
  const [x, from] = [side * (PAINTED.apart + 0.03), PAINTED.y + 0.078];
  pen.globalAlpha = 0.8;
  line(pen, 0.024, "#a9dcff", [x, from, x + side * 0.01, from + 0.17]);
  line(pen, 0.008, "#ffffff", [x - 0.005, from + 0.01, x + side * 0.01 - 0.005, from + 0.15]);
  pen.globalAlpha = 1;
  pen.fillStyle = "#cdeaff";
  oval(pen, x + side * 0.01, from + 0.1 + run * 0.13, 0.018, 0.025);
  pen.fill();
}
