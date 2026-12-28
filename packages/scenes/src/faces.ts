import * as THREE from "three";
import { canDraw, canvasOf, mixed, type Pen } from "./drawn.ts";
import type { Dressed } from "./dress.ts";
import { drawPainted } from "./painted.ts";
import type { Pose } from "./pose.ts";
import { toy } from "./toy.ts";

/** Half the width of the head, and how high it is. */
export const HEAD = { r: 0.43, high: 0.86 };
const WIDE = 2.4; // radians of the head that the drawing goes round
const FINE = 600;
const INK = "#1c1214";

/** Where eyes are, from the top of the drawing, and how large. */
export interface EyePlan {
  y: number;
  apart: number;
  rx: number;
  ry: number;
}
const EYE: EyePlan = { y: 0.46, apart: 0.118, rx: 0.037, ry: 0.066 };
/** What a face is drawn from. */
export interface Looks {
  skin: string;
  eyes: string;
  /** Of the brows. */
  hairColour: string;
  extras?: readonly string[];
  /** What the lines are drawn with: light on the screen of a robot. */
  ink?: string;
}

/** A drawing that is made again only when the face changes. Its middle at the top is 0, 0, and y goes down. */
export function living(
  shape: THREE.BufferGeometry,
  [w, h]: readonly [number, number],
  draw: (pen: Pen, pose: Pose) => void,
) {
  const drawing = canDraw() ? canvasOf(w * FINE, h * FINE) : null;
  const material = toy({
    ...{ colour: "#ffffff", gloss: 20, shine: 0.12, edge: 0 },
    picture: drawing?.picture ?? null,
  });
  material.transparent = true;
  material.depthWrite = false;
  const plate = new THREE.Mesh(shape, material);
  plate.receiveShadow = true;
  let last = "";
  return {
    plate,
    show(pose: Pose) {
      if (!drawing) return;
      const seen = String(
        [...Object.values(pose.face), ...pose.eyes, pose.face.spin ? pose.t * 0.7 : 0].map(
          (n) => Math.round(n * 16) / 16,
        ),
      );
      if (seen === last) return;
      last = seen;
      const { pen, picture } = drawing;
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, pen.canvas.width, pen.canvas.height);
      pen.setTransform(FINE, 0, 0, FINE, (w / 2) * FINE, 0);
      pen.lineCap = pen.lineJoin = "round";
      draw(pen, pose);
      picture.needsUpdate = true;
    },
  };
}

/** Two lights for eyes that shine. `at` is where each one is on the head. */
export function shiningEyes(at: (side: number) => THREE.Vector3, size = 0.05) {
  const both = [-1, 1].map((side) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(size, 16, 10), new THREE.MeshBasicMaterial());
    m.position.copy(at(side));
    m.scale.z = 0.35;
    m.visible = false;
    return m;
  });
  return {
    both,
    show(pose: Pose) {
      for (const m of both) {
        m.visible = pose.glow > 0.05;
        m.scale.y = 0.3 + 0.7 * pose.face.open;
        m.material.color.set(pose.glowColour).multiplyScalar(0.4 + 2 * pose.glow);
      }
    },
  };
}

/** A face drawn flat on the head: two dark eyes and a line. What somebody feels is another drawing. */
export function drawnFace(p: Dressed) {
  const shape = new THREE.CylinderGeometry(
    ...([HEAD.r + 0.004, HEAD.r + 0.004, HEAD.high, 32, 1, true, -WIDE / 2, WIDE] as const),
  );
  const drawing = living(shape, [WIDE * HEAD.r, HEAD.high], (pen, pose) => {
    if (p.look === "painted" && p.outfit !== "ninja" && !p.extras.includes("glasses")) {
      drawPainted(pen, p, pose);
      if (p.extras.includes("fangs")) drawFangs(pen, EYE.y + 0.255);
      if (p.beard !== "none") drawMoustache(pen, p, EYE.y + 0.255);
      return;
    }
    drawEyes(pen, p, pose, EYE);
    const y = EYE.y + 0.185;
    if (p.outfit === "ninja") drawMask(pen, p);
    if (p.extras.includes("fangs")) drawFangs(pen, y);
    drawMouth(pen, pose.face, y);
    if (p.beard !== "none") drawMoustache(pen, p, y);
  });
  drawing.plate.position.y = HEAD.high / 2;
  const lights = shiningEyes((side) => {
    const a = (side * EYE.apart) / HEAD.r;
    return new THREE.Vector3(Math.sin(a) * HEAD.r, HEAD.high - EYE.y, Math.cos(a) * HEAD.r);
  });
  return {
    parts: [drawing.plate, ...lights.both],
    show(pose: Pose) {
      lights.show(pose);
      drawing.show(pose);
    },
  };
}

/** How light a colour is, from 0 to 1. */
const shineOf = (colour: string) => {
  const { r, g, b } = new THREE.Color(colour);
  return 0.21 * r + 0.72 * g + 0.07 * b;
};

const oval = (pen: Pen, x: number, y: number, rx: number, ry: number, colour: string) => {
  pen.fillStyle = colour;
  pen.beginPath();
  pen.ellipse(x, y, Math.max(0.001, rx), Math.max(0.001, ry), 0, 0, Math.PI * 2);
  pen.fill();
};
export const line = (pen: Pen, wide: number, colour: string, points: number[]) => {
  pen.strokeStyle = colour;
  pen.lineWidth = wide;
  pen.beginPath();
  pen.moveTo(points[0]!, points[1]!);
  if (points.length === 6)
    pen.quadraticCurveTo(...(points.slice(2) as [number, number, number, number]));
  else for (let i = 2; i < points.length; i += 2) pen.lineTo(points[i]!, points[i + 1]!);
  pen.stroke();
};

/** Eyes with their lids and brows, and all that lies on the cheeks. */
export function drawEyes(pen: Pen, p: Looks, { face, eyes: [ex, ey], t }: Pose, plan: EyePlan) {
  const { open, worry, lift, pupil, smile, doubt, tears = 0, spin = 0, teeth = 0 } = face;
  const has = (extra: string) => p.extras?.includes(extra) ?? false;
  const { y: eyeY, apart } = plan;
  // Everything keeps its size beside the eyes, on a large head as on a small one.
  const s = plan.ry / EYE.ry;
  const isGlad = smile > 0.7 && worry > -0.4;
  const isAfraid = open > 0.95 && pupil < 0.8;
  const { ink = INK } = p;
  // Dark eyes on dark fur or skin need something light behind them.
  const isDark = !p.ink && shineOf(p.skin) < 0.045;
  const red = mixed(p.skin, "#e0302a", 0.55);
  if (has("blush") || isGlad || tears > 0.5)
    for (const side of [-1, 1]) {
      pen.globalAlpha = has("blush") ? 0.75 : 0.45;
      oval(pen, side * (apart + 0.082 * s), eyeY + 0.1 * s, 0.045 * s, 0.024 * s, red);
      pen.globalAlpha = 1;
    }
  if (has("freckles"))
    for (const side of [-1, 1])
      for (const [x, y] of [
        [0.042, 0.088],
        [0.082, 0.103],
        [0.117, 0.083],
      ])
        oval(
          pen,
          ...([side * (apart + x! * s), eyeY + y! * s, 0.008 * s, 0.008 * s] as const),
          mixed(p.skin, "#5a2a10", 0.55),
        );
  if (has("scar")) {
    const mark = mixed(p.skin, "#5a1a14", 0.6);
    const x = apart + 0.03 * s;
    line(pen, 0.014 * s, mark, [x - 0.02 * s, eyeY - 0.12 * s, x + 0.02 * s, eyeY + 0.14 * s]);
    for (const k of [0.2, 0.75]) {
      const [cx, cy] = [x + (k - 0.5) * 0.04 * s, eyeY + (k * 0.26 - 0.12) * s];
      line(pen, 0.01 * s, mark, [cx - 0.025 * s, cy + 0.007 * s, cx + 0.025 * s, cy - 0.007 * s]);
    }
  }
  const glasses = has("glasses");
  if (glasses) drawLenses(pen, plan, s);
  for (const side of [-1, 1]) {
    const x = side * apart + ex * 0.022 * s;
    const y = eyeY - ey * 0.02 * s;
    if (isDark && (spin > 0.5 || (open >= 0.24 && !isAfraid)))
      oval(pen, x, y, plan.rx * 1.42, plan.ry * (open < 0.6 ? 0.9 : 1.28), "#f3eee6");
    if (spin > 0.5) {
      // Round and round.
      pen.strokeStyle = ink;
      pen.lineWidth = 0.012 * s;
      pen.beginPath();
      for (let i = 0; i <= 60; i++) {
        const a = (i / 60) * Math.PI * 5.2 + t * 5 * side;
        const r = (0.006 + (i / 60) * 0.056) * s;
        pen.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r * 1.1);
      }
      pen.stroke();
    } else if (open < 0.24) {
      // Shut: a bow up when glad, and down when tired.
      const bend = isGlad ? -0.05 : 0.034;
      line(pen, 0.018 * s, ink, [x - 0.046 * s, y, x, y + bend * s, x + 0.046 * s, y]);
      if (tears > 0.5)
        line(pen, 0.018 * s, ink, [x - 0.05 * s, y - 0.012 * s, x - 0.03 * s, y + 0.012 * s]);
    } else if (isAfraid) {
      const wide = pupil < 0.5 ? 1.22 : 1;
      if (!glasses) oval(pen, x, y, 0.058 * s * wide, 0.071 * s * wide, ink);
      oval(pen, x, y, 0.046 * s * wide, 0.059 * s * wide, "#ffffff");
      const small = glasses ? 1.75 : 1;
      const [px, py] = [x + ex * 0.014 * s, y - ey * 0.016 * s];
      oval(pen, px, py, 0.016 * s * small, 0.02 * s * small, ink);
      if (glasses) oval(pen, px + 0.008 * s, py - 0.012 * s, 0.009 * s, 0.011 * s, "#ffffff");
    } else {
      const large = worry > 0.6 ? 1.2 : isGlad ? 1.08 : 1;
      const rx = plan.rx * large * Math.min(1.1, pupil ** 0.5);
      const ry = plan.ry * large * Math.min(1.1, 0.45 + open * 0.66);
      const isAngry = worry < -0.4;
      const isTired = open < 0.5 && !isAngry && Math.abs(doubt) < 0.35;
      const isNarrow = isAngry || Math.abs(doubt) > 0.35 || isTired;
      const cut = isNarrow ? y - ry * (isAngry ? 0.3 : isTired ? 0 : 0.12) : y - ry * 2;
      const tilt = isAngry ? 0.024 * side * s : isTired ? -0.008 * side * s : 0;
      const [left, right] = [x - rx * 1.6, x + rx * 1.6];
      // The lid takes the top of the eye away, and leaves a line.
      pen.save();
      pen.beginPath();
      pen.moveTo(left, cut + tilt);
      pen.lineTo(right, cut - tilt);
      pen.lineTo(right, y + ry * 2);
      pen.lineTo(left, y + ry * 2);
      pen.clip();
      oval(pen, x, y, rx, ry, ink);
      oval(pen, x, y + ry * 0.45, rx * 0.62, ry * 0.36, mixed(p.eyes, ink, 0.3));
      oval(pen, x + rx * 0.25, y - ry * (isNarrow ? 0 : 0.42), rx * 0.42, ry * 0.27, "#ffffff");
      if (worry > 0.6 || tears > 0.3)
        oval(pen, x - rx * 0.35, y + ry * 0.4, rx * 0.22, ry * 0.15, "#ffffff");
      pen.restore();
      if (isNarrow) line(pen, 0.016 * s, ink, [left, cut + tilt, right, cut - tilt]);
      if (isTired)
        line(pen, 0.009 * s, mixed(p.skin, ink, 0.35), [
          ...[x - rx, y + ry * 1.25, x, y + ry * 1.5, x + rx, y + ry * 1.25],
        ]);
    }
    // Brows only when they say something.
    const up = lift + (side > 0 ? doubt : -doubt * 0.4);
    if (Math.abs(worry) > 0.3 || Math.abs(up) > 0.25 || teeth > 0.5) {
      const by = eyeY - (glasses || isAfraid ? 0.122 : 0.102) * s - up * 0.02 * s;
      const slope = worry * 0.032 * s;
      line(
        pen,
        0.021 * s,
        isDark ? mixed(p.skin, "#ffffff", 0.5) : mixed(p.hairColour, ink, 0.45),
        [side * (apart - 0.05 * s), by - slope, side * (apart + 0.054 * s), by + slope],
      );
    }
    if (tears > 0.5) {
      // Two streams that run, and a drop that falls from each.
      const run = (t * 0.9 + (side > 0 ? 0.4 : 0)) % 1;
      const from = y + 0.04 * s;
      pen.globalAlpha = 0.85;
      line(pen, 0.026 * s, "#9fd8ff", [
        x + side * 0.018 * s,
        from,
        x + side * 0.03 * s,
        from + 0.17 * s,
      ]);
      line(pen, 0.009 * s, "#ffffff", [
        x + side * 0.013 * s,
        from,
        x + side * 0.024 * s,
        from + 0.15 * s,
      ]);
      pen.globalAlpha = 1;
      oval(
        pen,
        x + side * 0.032 * s,
        from + (0.12 + run * 0.12) * s,
        0.018 * s,
        0.024 * s,
        "#bfe6ff",
      );
    }
  }
  if (smile < -0.8 && worry > 0.8 && tears < 0.5 && !isAfraid) {
    oval(pen, apart + 0.045 * s, eyeY + 0.085 * s, 0.014 * s, 0.022 * s, "#a9dcff");
    oval(pen, apart + 0.041 * s, eyeY + 0.078 * s, 0.005 * s, 0.008 * s, "#ffffff");
  }
  if (glasses) drawFrames(pen, plan, s);
}

const lens = (pen: Pen, x: number, y: number, s: number) => {
  pen.beginPath();
  pen.roundRect(x - 0.088 * s, y - 0.088 * s, 0.176 * s, 0.176 * s, 0.062 * s);
};
function drawLenses(pen: Pen, { y, apart }: EyePlan, s: number) {
  for (const side of [-1, 1]) {
    pen.fillStyle = "rgba(255,255,255,.1)";
    lens(pen, side * apart, y, s);
    pen.fill();
  }
}
function drawFrames(pen: Pen, { y, apart }: EyePlan, s: number) {
  const ink = "#1d1a1c";
  for (const side of [-1, 1]) {
    pen.save();
    lens(pen, side * apart, y, s);
    pen.clip();
    // Light on the glass, beside the eye.
    line(pen, 0.018 * s, "rgba(255,255,255,.5)", [
      ...[side * apart - 0.085 * s, y - 0.03 * s, side * apart - 0.035 * s, y - 0.09 * s],
    ]);
    pen.restore();
    pen.strokeStyle = ink;
    pen.lineWidth = 0.017 * s;
    lens(pen, side * apart, y, s);
    pen.stroke();
    line(pen, 0.017 * s, ink, [
      ...[side * (apart + 0.088 * s), y - 0.02 * s, side * (apart + 0.4 * s), y - 0.035 * s],
    ]);
  }
  line(pen, 0.017 * s, ink, [
    ...[-(apart - 0.088 * s), y - 0.02 * s, 0, y - 0.04 * s, apart - 0.088 * s, y - 0.02 * s],
  ]);
}

function drawMask(pen: Pen, p: Dressed) {
  const half = (WIDE * HEAD.r) / 2;
  pen.fillStyle = mixed(p.top, "#ffffff", 0.06);
  pen.beginPath();
  pen.moveTo(-half, EYE.y + 0.04);
  pen.quadraticCurveTo(-0.2, EYE.y + 0.1, 0, EYE.y + 0.075);
  pen.quadraticCurveTo(0.2, EYE.y + 0.1, half, EYE.y + 0.04);
  pen.lineTo(half, HEAD.high);
  pen.lineTo(-half, HEAD.high);
  pen.fill();
  for (const y of [0.2, 0.29])
    line(pen, 0.01, mixed(p.top, "#000000", 0.5), [
      ...[-half, EYE.y + y - 0.05, 0, EYE.y + y + 0.04, half, EYE.y + y - 0.05],
    ]);
}

/** A mouth around the point 0, y. `s` is its size. */
export function drawMouth(
  pen: Pen,
  {
    smile,
    talk,
    open,
    pupil,
    worry,
    doubt,
    round = 0,
    teeth = 0,
    tears = 0,
    spin = 0,
  }: Pose["face"],
  y: number,
  s = 1,
  ink = INK,
) {
  const isAfraid = open > 0.95 && pupil < 0.8;
  const wide = (0.06 + 0.028 * Math.max(0, smile)) * s * (1 - 0.32 * round);
  const dark = "#4a1016";
  if (teeth > 0.5) {
    // A grin from ear to ear, with all its teeth.
    const [w, high] = [0.125 * s, (0.05 + 0.05 * talk) * s];
    const lips = new Path2D();
    lips.moveTo(-w, y - 0.045 * s);
    lips.quadraticCurveTo(0, y + 0.018 * s, w, y - 0.045 * s);
    lips.quadraticCurveTo(w * 0.7, y + high, 0, y + high);
    lips.quadraticCurveTo(-w * 0.7, y + high, -w, y - 0.045 * s);
    pen.fillStyle = "#ffffff";
    pen.fill(lips);
    pen.save();
    pen.clip(lips);
    if (talk > 0.25) oval(pen, 0, y + high * 0.5, w * 0.7, high * 0.32 * talk, dark);
    for (let i = -4; i <= 4; i++)
      line(pen, 0.007 * s, "#5c4a4e", [i * 0.026 * s, y - 0.06 * s, i * 0.024 * s, y + high]);
    line(pen, 0.007 * s, "#5c4a4e", [-w, y - 0.02 * s, 0, y + high * 0.55, w, y - 0.02 * s]);
    pen.restore();
    pen.strokeStyle = ink;
    pen.lineWidth = 0.014 * s;
    pen.stroke(lips);
  } else if (talk > 0.12) {
    const high = (0.02 + 0.09 * talk) * (1 + 0.25 * Math.max(0, round)) * s;
    const bow = smile * 0.03 * s;
    const lips = new Path2D();
    lips.moveTo(-wide, y - bow);
    lips.quadraticCurveTo(0, y - high * (smile > 0.2 ? 0.05 : 0.7), wide, y - bow);
    lips.quadraticCurveTo(wide * 0.95, y + high, 0, y + high * 1.05);
    lips.quadraticCurveTo(-wide * 0.95, y + high, -wide, y - bow);
    pen.fillStyle = dark;
    pen.fill(lips);
    pen.save();
    pen.clip(lips);
    oval(pen, 0, y + high * 1.05, wide * 0.6, high * 0.5, "#d9525a");
    pen.fillStyle = "#ffffff";
    // Teeth are seen in a wide mouth, and not in a round one.
    if (talk > 0.3 && round < 0.4)
      pen.fillRect(-wide, y - high * 0.55, wide * 2, high * (smile > 0.2 ? 0.75 : 0.42));
    pen.restore();
    pen.strokeStyle = ink;
    pen.lineWidth = 0.013 * s;
    pen.stroke(lips);
  } else if (
    isAfraid ||
    spin > 0.5 ||
    tears > 0.5 ||
    (smile < -0.75 && smile > -0.95 && worry > 0)
  ) {
    pen.strokeStyle = ink;
    pen.lineWidth = 0.016 * s;
    pen.beginPath();
    for (let i = 0; i <= 24; i++)
      pen.lineTo((-0.07 + (i / 24) * 0.14) * s, y + Math.sin((i / 24) * Math.PI * 5) * 0.014 * s);
    pen.stroke();
  } else if (doubt > 0.45 && smile > 0.2)
    // One corner up: somebody who knows better.
    line(pen, 0.017 * s, ink, [
      ...[-0.05 * s, y + 0.008 * s, 0.03 * s, y + 0.03 * s, 0.085 * s, y - 0.036 * s],
    ]);
  else
    line(pen, 0.017 * s, ink, [
      ...[-wide, y - smile * 0.018 * s, 0, y + smile * 0.045 * s, wide, y - smile * 0.018 * s],
    ]);
}

export function drawFangs(pen: Pen, y: number, s = 1) {
  for (const side of [-1, 1]) {
    pen.fillStyle = "#ffffff";
    pen.strokeStyle = "rgba(28,18,20,.5)";
    pen.lineWidth = 0.005 * s;
    pen.beginPath();
    pen.moveTo(side * 0.046 * s, y);
    pen.lineTo(side * 0.018 * s, y);
    pen.lineTo(side * 0.032 * s, y + 0.045 * s);
    pen.closePath();
    pen.fill();
    pen.stroke();
  }
}

function drawMoustache(pen: Pen, { hairColour }: Dressed, y: number) {
  pen.fillStyle = mixed(hairColour, INK, 0.15);
  for (const side of [-1, 1]) {
    pen.beginPath();
    pen.moveTo(0, y - 0.085);
    pen.quadraticCurveTo(side * 0.07, y - 0.1, side * 0.15, y - 0.02);
    pen.quadraticCurveTo(side * 0.06, y - 0.02, 0, y - 0.05);
    pen.fill();
  }
}
