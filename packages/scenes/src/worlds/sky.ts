import * as THREE from "three";
import { canDraw, canvasOf, type Pen } from "../drawn.ts";
import { MOOD } from "../moods.ts";
import { seeded } from "../sums.ts";

/** The sky as one picture that lies around everything: a slope of colour with clouds on it. */

const [WIDE, HIGH] = [2048, 1024];
/** Clouds: how many, their light side, and their shaded side. */
const CLOUDS: Partial<Record<keyof typeof MOOD, [number, string, string]>> = {
  day: [13, "255,255,255", "158,192,232"],
  golden: [13, "255,226,190", "214,128,120"],
  grey: [26, "206,212,220", "150,160,172"],
  moonlight: [9, "92,124,186", "40,62,118"],
  neon: [7, "120,70,150", "56,34,96"],
  cosy: [6, "58,78,128", "26,38,78"],
};

function cloud(
  pen: Pen,
  random: () => number,
  x: number,
  y: number,
  size: number,
  light: string,
  shade: string,
) {
  const puffs = Array.from({ length: 26 }, () => {
    const across = random() * 2 - 1;
    const r = size * (0.1 + random() * 0.17) * (1.15 - Math.abs(across) * 0.6);
    // Flat below and heaped above.
    return { r, x: x + across * size, y: y - r - (1 - across * across) * size * random() * 0.36 };
  });
  const puff = (px: number, py: number, r: number, tone: string, strong: number) => {
    // The picture goes round, so what leaves on one side comes back on the other.
    for (const left of [px, px - WIDE, px + WIDE]) {
      if (left < -r || left > WIDE + r) continue;
      const soft = pen.createRadialGradient(left, py, r * 0.25, left, py, r);
      soft.addColorStop(0, `rgba(${tone},${strong})`);
      soft.addColorStop(0.74, `rgba(${tone},${strong * 0.86})`);
      soft.addColorStop(1, `rgba(${tone},0)`);
      pen.fillStyle = soft;
      pen.fillRect(left - r, py - r, r * 2, r * 2);
    }
  };
  for (const p of puffs) puff(p.x, p.y + p.r * 0.2, p.r, shade, 0.75);
  for (const p of puffs) puff(p.x - p.r * 0.12, p.y - p.r * 0.12, p.r * 0.92, light, 0.9);
}

const skies = new Map<string, THREE.Texture | null>();
export function paintedSky(mood: keyof typeof MOOD) {
  if (!canDraw()) return null;
  if (!skies.has(mood)) {
    const { pen, picture } = canvasOf(WIDE, HIGH);
    const [top, foot] = MOOD[mood].sky;
    const down = pen.createLinearGradient(0, 0, 0, HIGH * 0.52);
    down.addColorStop(0, top);
    down.addColorStop(0.5, top);
    down.addColorStop(1, foot);
    pen.fillStyle = down;
    pen.fillRect(0, 0, WIDE, HIGH);
    const random = seeded(`${mood}sky`);
    const [count, light, shade] = CLOUDS[mood] ?? [0, "", ""];
    for (let i = 0; i < count; i++) {
      const up = random();
      const x = ((i + random() * 0.8) / count) * WIDE;
      cloud(pen, random, x, HIGH * (0.44 - up * 0.3), 70 + up * 60 + random() * 50, light, shade);
    }
    picture.minFilter = THREE.LinearFilter;
    picture.generateMipmaps = false;
    skies.set(mood, picture);
  }
  return skies.get(mood)!;
}
