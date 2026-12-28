import * as THREE from "three";
import { canDraw, canvasOf, mixed, type Pen } from "./drawn.ts";
import type { Pose } from "./pose.ts";
import type { Person } from "./schema.ts";
import { toy } from "./toy.ts";

/** Half the width of the head, and how high it is. */
export const HEAD = { r: 0.43, high: 0.86 };
const WIDE = 2.4; // radians of the head that the drawing goes round
const FINE = 600;
const [W, H] = [WIDE * HEAD.r, HEAD.high];
const INK = "#1c1214";
const EYE = { y: 0.46, apart: 0.115, rx: 0.033, ry: 0.06 };

/** A face drawn flat on the head: two dark eyes and a line. What somebody feels is another drawing. */
export function drawnFace(p: Person) {
  const shape = new THREE.CylinderGeometry(
    ...([HEAD.r + 0.004, HEAD.r + 0.004, H, 32, 1, true, -WIDE / 2, WIDE] as const),
  );
  const drawing = canDraw() ? canvasOf(W * FINE, H * FINE) : null;
  const material = toy({
    ...{ colour: "#ffffff", gloss: 20, shine: 0.12, edge: 0 },
    picture: drawing?.picture ?? null,
  });
  material.transparent = true;
  material.depthWrite = false;
  const plate = new THREE.Mesh(shape, material);
  plate.position.y = H / 2;
  plate.receiveShadow = true;
  const shining = [-1, 1].map((side) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 10), new THREE.MeshBasicMaterial());
    const a = (side * EYE.apart) / HEAD.r;
    m.position.set(Math.sin(a) * HEAD.r, H - EYE.y, Math.cos(a) * HEAD.r);
    m.scale.set(1, 1, 0.35);
    m.visible = false;
    return m;
  });
  let last = "";
  return {
    parts: [plate, ...shining],
    show(pose: Pose) {
      for (const m of shining) {
        m.visible = pose.glow > 0.05;
        m.scale.y = 0.3 + 0.7 * pose.face.open;
        (m.material as THREE.MeshBasicMaterial).color
          .set(pose.glowColour)
          .multiplyScalar(0.4 + 2 * pose.glow);
      }
      if (!drawing) return;
      const { open, worry, lift, pupil, smile, talk, doubt } = pose.face;
      const seen = [open, worry, lift, pupil, smile, talk, doubt, ...pose.eyes].map(
        (n) => Math.round(n * 16) / 16,
      );
      // Drawn again only when it changes.
      if (String(seen) === last) return;
      last = String(seen);
      const { pen, picture } = drawing;
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, pen.canvas.width, pen.canvas.height);
      pen.setTransform(FINE, 0, 0, FINE, (W / 2) * FINE, 0);
      pen.lineCap = pen.lineJoin = "round";
      drawFace(pen, p, pose);
      picture.needsUpdate = true;
    },
  };
}

const oval = (pen: Pen, x: number, y: number, rx: number, ry: number, colour: string) => {
  pen.fillStyle = colour;
  pen.beginPath();
  pen.ellipse(x, y, rx, Math.max(0.001, ry), 0, 0, Math.PI * 2);
  pen.fill();
};
const line = (pen: Pen, wide: number, colour: string, points: number[]) => {
  pen.strokeStyle = colour;
  pen.lineWidth = wide;
  pen.beginPath();
  pen.moveTo(points[0]!, points[1]!);
  if (points.length === 6)
    pen.quadraticCurveTo(...(points.slice(2) as [number, number, number, number]));
  else for (let i = 2; i < points.length; i += 2) pen.lineTo(points[i]!, points[i + 1]!);
  pen.stroke();
};

function drawFace(pen: Pen, p: Person, { face, eyes: [ex, ey] }: Pose) {
  const { open, worry, lift, pupil, smile, doubt } = face;
  const has = (extra: Person["extras"][number]) => p.extras.includes(extra);
  const isGlad = smile > 0.7;
  const isAfraid = open > 0.95 && pupil < 0.8;
  const red = mixed(p.skin, "#e0302a", 0.55);
  if (has("blush") || isGlad || (smile < -0.6 && worry > 0.5))
    for (const s of [-1, 1]) {
      pen.globalAlpha = has("blush") ? 0.75 : 0.45;
      oval(pen, s * 0.2, EYE.y + 0.095, 0.045, 0.024, red);
      pen.globalAlpha = 1;
    }
  if (has("freckles"))
    for (const s of [-1, 1])
      for (const [x, y] of [
        [0.16, 0.08],
        [0.2, 0.095],
        [0.235, 0.075],
      ])
        oval(pen, s * x!, EYE.y + y!, 0.008, 0.008, mixed(p.skin, "#5a2a10", 0.55));
  if (has("scar")) {
    const ink = mixed(p.skin, "#5a1a14", 0.6);
    line(pen, 0.014, ink, [0.13, EYE.y - 0.12, 0.17, EYE.y + 0.14]);
    for (const k of [0.2, 0.75])
      line(pen, 0.01, ink, [
        0.115 + k * 0.04,
        EYE.y - 0.11 + k * 0.24,
        0.165 + k * 0.04,
        EYE.y - 0.125 + k * 0.24,
      ]);
  }
  for (const s of [-1, 1]) {
    const [x, y] = [s * EYE.apart + ex * 0.022, EYE.y - ey * 0.02];
    if (open < 0.24) {
      // Shut: a bow up when glad, and down when tired.
      const bend = isGlad ? -0.045 : 0.03;
      line(pen, 0.017, INK, [x - 0.042, y, x, y + bend, x + 0.042, y]);
    } else if (isAfraid) {
      oval(pen, x, y, 0.052, 0.064, INK);
      oval(pen, x, y, 0.038, 0.05, "#ffffff");
      oval(pen, x + ex * 0.012, y - ey * 0.014, 0.014, 0.018, INK);
    } else {
      const large = worry > 0.6 ? 1.3 : isGlad ? 1.1 : 1;
      const rx = EYE.rx * large * pupil ** 0.5;
      const ry = EYE.ry * large * Math.min(1.1, 0.45 + open * 0.66);
      const isAngry = worry < -0.4;
      const isNarrow = isAngry || Math.abs(doubt) > 0.35 || open < 0.5;
      const cut = isNarrow ? y - ry * (isAngry ? 0.25 : 0.1) : y - ry * 2;
      const tilt = isAngry ? 0.022 * s : 0;
      const [left, right] = [x - rx * 1.6, x + rx * 1.6];
      // The lid takes the top of the eye away, and leaves a line.
      pen.save();
      pen.beginPath();
      pen.moveTo(left, cut + tilt);
      pen.lineTo(right, cut - tilt);
      pen.lineTo(right, y + ry * 2);
      pen.lineTo(left, y + ry * 2);
      pen.clip();
      oval(pen, x, y, rx, ry, INK);
      oval(pen, x, y + ry * 0.45, rx * 0.62, ry * 0.36, mixed(p.eyes, INK, 0.35));
      oval(pen, x + rx * 0.25, y - ry * (isNarrow ? 0 : 0.42), rx * 0.4, ry * 0.26, "#ffffff");
      pen.restore();
      if (isNarrow) line(pen, 0.014, INK, [left, cut + tilt, right, cut - tilt]);
    }
    // Brows only when they say something.
    const up = lift + (s > 0 ? doubt : -doubt * 0.4);
    if (Math.abs(worry) > 0.3 || Math.abs(up) > 0.25) {
      const by = EYE.y - 0.105 - up * 0.03;
      const slope = worry * 0.032;
      line(pen, 0.02, mixed(p.hairColour, INK, 0.45), [
        s * (EYE.apart - 0.05),
        by - slope,
        s * (EYE.apart + 0.05),
        by + slope,
      ]);
    }
  }
  if (smile < -0.8 && worry > 0.8 && !isAfraid) {
    oval(pen, EYE.apart + 0.045, EYE.y + 0.085, 0.014, 0.022, "#a9dcff");
    oval(pen, EYE.apart + 0.041, EYE.y + 0.078, 0.005, 0.008, "#ffffff");
  }
  if (has("glasses")) {
    pen.strokeStyle = "#1d1a1c";
    pen.lineWidth = 0.014;
    for (const s of [-1, 1]) {
      pen.beginPath();
      pen.ellipse(s * EYE.apart, EYE.y, 0.083, 0.083, 0, 0, Math.PI * 2);
      pen.fillStyle = "rgba(255,255,255,.14)";
      pen.fill();
      pen.stroke();
      line(pen, 0.014, "#1d1a1c", [s * 0.188, EYE.y - 0.01, s * 0.5, EYE.y - 0.03]);
    }
    line(pen, 0.014, "#1d1a1c", [-0.022, EYE.y - 0.01, 0, EYE.y - 0.025, 0.022, EYE.y - 0.01]);
  }
  drawMouth(pen, face, isAfraid, has("fangs"));
  if (p.beard !== "none") {
    const tone = mixed(p.hairColour, INK, 0.15);
    for (const s of [-1, 1]) {
      pen.fillStyle = tone;
      pen.beginPath();
      pen.moveTo(0, EYE.y + 0.1);
      pen.quadraticCurveTo(s * 0.07, EYE.y + 0.085, s * 0.15, EYE.y + 0.165);
      pen.quadraticCurveTo(s * 0.06, EYE.y + 0.165, 0, EYE.y + 0.135);
      pen.fill();
    }
  }
}

function drawMouth(pen: Pen, { smile, talk }: Pose["face"], isAfraid: boolean, fangs: boolean) {
  const y = EYE.y + 0.18;
  const wide = 0.058 + 0.028 * Math.max(0, smile);
  if (talk > 0.12) {
    const open = 0.02 + 0.085 * talk;
    const bow = smile * 0.03;
    const lips = new Path2D();
    lips.moveTo(-wide, y - bow);
    lips.quadraticCurveTo(0, y - open * (smile > 0.2 ? 0.05 : 0.7), wide, y - bow);
    lips.quadraticCurveTo(wide * 0.95, y + open, 0, y + open * 1.05);
    lips.quadraticCurveTo(-wide * 0.95, y + open, -wide, y - bow);
    pen.fillStyle = "#4a1016";
    pen.fill(lips);
    pen.save();
    pen.clip(lips);
    oval(pen, 0, y + open * 1.05, wide * 0.6, open * 0.5, "#d9525a");
    pen.fillStyle = "#ffffff";
    if (talk > 0.3) pen.fillRect(-wide, y - open * 0.55, wide * 2, open * 0.42);
    pen.restore();
    pen.strokeStyle = INK;
    pen.lineWidth = 0.013;
    pen.stroke(lips);
  } else if (isAfraid || (smile < -0.75 && smile > -0.95)) {
    pen.strokeStyle = INK;
    pen.lineWidth = 0.016;
    pen.beginPath();
    for (let i = 0; i <= 24; i++)
      pen.lineTo(-0.07 + (i / 24) * 0.14, y + Math.sin((i / 24) * Math.PI * 5) * 0.014);
    pen.stroke();
  } else
    line(pen, 0.016, INK, [
      -wide,
      y - smile * 0.018,
      0,
      y + smile * 0.045,
      wide,
      y - smile * 0.018,
    ]);
  if (fangs)
    for (const s of [-1, 1]) {
      pen.fillStyle = "#ffffff";
      pen.beginPath();
      pen.moveTo(s * wide * 0.7, y);
      pen.lineTo(s * wide * 0.3, y);
      pen.lineTo(s * wide * 0.5, y + 0.045);
      pen.fill();
    }
}
