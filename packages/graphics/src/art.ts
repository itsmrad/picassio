import { onLayer, stamp } from "@picassio/render/layers";
import { alpha, isDark, mix } from "./color.ts";
import { clamp01, EASE, lerp, noise } from "./ease.ts";
import {
  arcPoints,
  circle,
  coverImage,
  curvePoints,
  fillBox,
  line,
  type Point,
  trace,
} from "./shapes.ts";
import type { Box, Picture, Stage } from "./stage.ts";
import { guessesWidths } from "./text.ts";

/**
 * The ground of a clip. Give `free`, the part of the frame without text, and the theme fills it with
 * its own large artwork. Without it the art stays quiet at the edges. `plain` is for clips that fill the
 * frame themselves. A `photo` replaces the ground and the art.
 */
export function backdrop(s: Stage, art?: Box | "plain", photo?: Picture | null) {
  const { ctx } = s;
  const free = art === "plain" ? undefined : art;
  if (!s.overlay) {
    // Under a photo too, which may have see-through parts.
    ctx.fillStyle = s.colors.bg;
    ctx.fillRect(0, 0, s.w, s.h);
  }
  if (photo) {
    const zoom = 1.02 + (0.07 * s.realMs) / s.durationMs;
    coverImage(ctx, photo, { x: 0, y: 0, w: s.w, h: s.h }, { zoom });
  } else if (!s.overlay) {
    if (s.theme.texture === "grid") grid(s);
    if (s.theme.texture === "vignette") glow(s, free);
  }
  leave(s);
  if (photo || s.overlay || art === "plain") return;
  ctx.save();
  ART[s.theme.art](s, free ?? edge(s), !free);
  ctx.restore();
}

/** Everything drawn after this fades and lifts away in the last moments of the clip. */
export function leave(s: Stage) {
  if (s.staying === 1) return;
  s.ctx.globalAlpha *= EASE.soft(s.staying);
  s.ctx.translate(0, -26 * s.u * (1 - s.staying) ** 2);
}

/**
 * Draws a scene of things that overlap, after `backdrop`. While the clip leaves, the scene fades as one
 * picture, so that nobody is seen through somebody else.
 */
export function asOne(s: Stage, draw: (s: Stage) => void) {
  // Lint draws on a canvas without pixels.
  if (s.staying === 1 || guessesWidths(s.ctx)) return draw(s);
  onLayer(
    s.ctx,
    (layer) => draw(s.onto(layer as CanvasRenderingContext2D)),
    (picture) => stamp(s.ctx, picture, s.ctx.globalAlpha),
  );
}

/** Covers footage with nearly solid ground. Words stay readable on pure black and pure white. */
export function veil(s: Stage) {
  const shown = 0.88 * s.grow(0, 350) * EASE.soft(s.staying);
  fillBox(s.ctx, { x: 0, y: 0, w: s.w, h: s.h }, alpha(s.colors.bg, shown));
}

/**
 * A solid block from the left edge of the frame to `right`, so words read over any picture.
 * It runs off the bottom, except where captions or the buttons of a phone app are.
 */
export function plate(s: Stage, right: number, top: number, bottom: number) {
  const reach = right * s.grow(0, 520);
  const floor = s.shape === "tall" || s.captions ? bottom : s.h * 1.05;
  fillBox(s.ctx, { x: 0, y: top, w: reach, h: floor - top }, s.colors.bg);
  fillBox(s.ctx, { x: 0, y: top - 12 * s.u, w: reach, h: 12 * s.u }, s.colors.accent);
}

/** Where art goes when the clip has no free space: a corner, half outside the frame. */
function edge(s: Stage): Box {
  const size = Math.min(s.w, s.h) * 0.5;
  const area =
    s.shape === "tall"
      ? { x: s.w * 0.45, y: s.h * 0.82, w: s.w * 0.65, h: s.h * 0.24 }
      : { x: s.w - size * 0.45, y: s.h - size * 0.5, w: size, h: size };
  return s.along(area, { x: 0, w: s.w });
}

/** Goes over everything, so ink and paper feel like one thing. */
export function texture(s: Stage) {
  if (s.overlay) return;
  const kind = s.theme.texture;
  if (kind !== "grain" && kind !== "fibre") return;
  const { ctx, w, h, u } = s;
  const drawing = kind === "grain" ? Math.floor(s.t / 125) % 4 : 0;
  const next = s.random(`grain${drawing}`);
  ctx.save();
  if (kind === "grain") {
    for (const color of [s.colors.ink, s.colors.bg]) {
      ctx.fillStyle = alpha(color, 0.2);
      for (let i = 0; i < 200; i++) {
        const size = (1 + next() * 2.4) * u;
        ctx.fillRect(next() * w, next() * h, size, size);
      }
    }
  } else {
    ctx.strokeStyle = alpha(s.colors.ink, 0.07);
    ctx.lineWidth = 1.4 * u;
    ctx.beginPath();
    for (let i = 0; i < 150; i++) {
      const x = next() * w;
      const y = next() * h;
      const angle = next() * Math.PI;
      const length = (10 + next() * 26) * u;
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
    }
    ctx.stroke();
  }
  ctx.restore();
}

const centre = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Printed dots that shrink from one side to the other. */
export function halftone(s: Stage, x: number, y: number, r: number, color: string, angle = 0.4) {
  const { ctx } = s;
  const gap = Math.max(24 * s.u, r / 10);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = -r; i <= r; i += gap)
    for (let j = -r; j <= r; j += gap) {
      if (i * i + j * j > r * r) continue;
      const px = x + i * cos - j * sin;
      const py = y + i * sin + j * cos;
      const size = gap * 0.62 * clamp01(1 - (j + r) / (r * 2.05));
      if (size < 0.8 || px < -size || py < -size || px > s.w + size || py > s.h + size) continue;
      ctx.moveTo(px + size, py);
      ctx.arc(px, py, size, 0, Math.PI * 2);
    }
  ctx.fill();
}

function grid(s: Stage) {
  const { ctx, w, h, u } = s;
  const gap = 54 * u;
  ctx.fillStyle = alpha(s.colors.ink, 0.07);
  for (let x = gap / 2; x < w; x += gap) ctx.fillRect(x, 0, Math.max(1, u), h);
  for (let y = gap / 2; y < h; y += gap) ctx.fillRect(0, y, w, Math.max(1, u));
}

function glow(s: Stage, free?: Box) {
  const { ctx, w, h } = s;
  const at = free ? centre(free) : { x: w * 0.5, y: h * 0.42 };
  const r = Math.max(w, h) * 0.28 * (1 + 0.05 * noise(s.realMs / 2600, s.seed));
  const light = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, r);
  light.addColorStop(0, mix(s.colors.bg, s.colors.accent, isDark(s.colors.bg) ? 0.2 : 0.1));
  light.addColorStop(0.5, mix(s.colors.bg, s.colors.accent, isDark(s.colors.bg) ? 0.07 : 0.035));
  light.addColorStop(1, s.colors.bg);
  ctx.fillStyle = light;
  ctx.fillRect(at.x - r, at.y - r, r * 2, r * 2);
}

type Art = (s: Stage, area: Box, quiet: boolean) => void;

const press: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const c = centre(area);
  const r = Math.min(area.w, area.h) * (quiet ? 0.5 : 0.56);
  const push = s.realMs / 1000;
  if (!quiet) {
    const p = s.grow(0, 700);
    const block = { x: c.x - r * 0.45, y: s.shape === "wide" ? 0 : area.y, w: r * 1.05, h: s.h };
    fillBox(ctx, { ...block, h: block.h * p }, colors.accent);
    const shown = s.arrive(140, 700);
    halftone(
      s,
      c.x - r * 0.12 + push * 3 * u,
      c.y + r * 0.1,
      r * (0.75 + 0.25 * shown),
      colors.ink,
      0.45,
    );
    ctx.fillStyle = colors.accent2;
    circle(ctx, c.x + r * 0.62, c.y - r * 0.62 + push * 2 * u, r * 0.3 * s.arrive(320, 500));
    ctx.fill();
  } else halftone(s, c.x, c.y, r, alpha(colors.ink, 0.13), 0.45);
  // Thick and thin rules, as at the top of a printed page.
  const inset = s.w * 0.03;
  const wide = (s.w - inset * 2) * s.grow(0, 800);
  ctx.fillStyle = colors.ink;
  ctx.fillRect(inset, s.h * 0.03, wide, 7 * u);
  ctx.fillRect(inset, s.h * 0.03 + 13 * u, wide, 2 * u);
};

const route: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const width = (quiet ? 16 : 30) * u;
  const across = s.shape !== "wide";
  const c = centre(area);
  const lines = quiet ? [colors.accent] : [colors.accent2, colors.accent, colors.ink];
  lines.forEach((color, i) => {
    const gap = (i - (lines.length - 1) / 2) * width * 2.5;
    const bend = Math.min(area.w, area.h) * 0.34;
    if (quiet) {
      // One line hugs the edge of the frame and turns the corner.
      const edge = 30 * u;
      const x = (v: number) => s.w - v;
      const path = [
        { x: x(edge), y: -width },
        { x: x(edge), y: s.h - edge * 3 },
        { x: x(edge * 3), y: s.h - edge },
        { x: x(s.w * 0.34), y: s.h - edge },
      ];
      line(s, path, { color, width, progress: s.grow(0, 1300), cap: "butt" });
      circle(ctx, path[3]!.x, path[3]!.y, width * 0.95 * s.arrive(900, 380));
      ctx.fillStyle = colors.ink;
      ctx.fill();
      return;
    }
    // Each line runs along the frame, turns 45 degrees, and leaves.
    const points = across
      ? [
          { x: -width, y: c.y + bend + gap },
          { x: c.x - bend + gap * 0.41, y: c.y + bend + gap },
          { x: c.x + bend + gap * 0.41, y: c.y - bend + gap },
          { x: s.w + width, y: c.y - bend + gap },
        ]
      : [
          { x: c.x - bend + gap, y: s.h + width },
          { x: c.x - bend + gap, y: c.y + bend - gap * 0.41 },
          { x: c.x + bend + gap, y: c.y - bend - gap * 0.41 },
          { x: c.x + bend + gap, y: -width },
        ];
    line(s, points, { color, width, progress: s.grow(i * 130, 1100), cap: "butt" });
    const stop = points[i === 1 ? 2 : 1]!;
    const pop = s.arrive(620 + i * 160, 380);
    ctx.fillStyle = colors.bg;
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 11 * u;
    circle(ctx, stop.x, stop.y, width * 1.02 * pop);
    if (pop > 0) {
      ctx.fill();
      ctx.stroke();
    }
    if (i === 1) {
      // A train keeps moving along the middle line for as long as the clip lasts.
      const along = (s.realMs / 5200) % 1;
      const from = points[1]!;
      const to = points[2]!;
      circle(ctx, lerp(from.x, to.x, along), lerp(from.y, to.y, along), width * 0.32);
      ctx.fillStyle = colors.bg;
      if (s.t > 1100) ctx.fill();
    }
  });
};

const botanic: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const next = s.random("plant");
  const stems = quiet ? 2 : 4;
  for (let k = 0; k < stems; k++) {
    const rootX = area.x + area.w * (0.2 + (0.6 * k) / Math.max(1, stems - 1) + next() * 0.08);
    const root = { x: rootX, y: area.y + area.h + 20 * u };
    const lean = (next() - 0.5) * area.w * 0.5;
    const tall = (root.y - area.y) * (quiet ? 0.75 : 0.72 + next() * 0.28);
    const sway = noise(s.realMs / 1700, k + s.seed) * 9 * u;
    const top = { x: rootX + lean + sway, y: root.y - tall };
    const stem = curvePoints(
      root,
      { x: rootX - lean * 0.4, y: root.y - tall * 0.4 },
      { x: rootX + lean * 0.7, y: root.y - tall * 0.7 },
      top,
      22,
    );
    const grown = s.grow(k * 140, 1700);
    const color = k % 2 ? colors.muted : colors.ink;
    line(s, stem, {
      color: alpha(color, quiet ? 0.35 : 0.9),
      width: 3.4 * u,
      progress: grown,
      rough: 0.4,
    });
    const leaves = 9;
    for (let i = 1; i <= leaves; i++) {
      const along = 0.16 + (i / leaves) * 0.8;
      const open = clamp01((grown - along) * 5);
      const spin = next();
      if (open <= 0) continue;
      const at = stem[Math.round(along * 22)]!;
      const before = stem[Math.max(0, Math.round(along * 22) - 2)]!;
      const up = Math.atan2(at.y - before.y, at.x - before.x);
      const side = i % 2 ? 1 : -1;
      const size = (area.h / 7.5) * (1.15 - along * 0.6) * EASE.back(open) * (quiet ? 0.7 : 1);
      leaf(s, at, up + side * (0.75 + spin * 0.35), size, {
        fill:
          i % 4 === k % 4 ? alpha(k % 2 ? colors.accent2 : colors.accent, quiet ? 0.3 : 1) : null,
        stroke: alpha(color, quiet ? 0.35 : 0.9),
      });
    }
    if (!quiet && k % 2 === 0) {
      ctx.fillStyle = colors.accent2;
      circle(ctx, top.x, top.y, 13 * u * s.arrive(1500 + k * 90, 500));
      ctx.fill();
    }
  }
};

function leaf(
  s: Stage,
  at: Point,
  angle: number,
  size: number,
  look: { fill: string | null; stroke: string },
) {
  const { ctx } = s;
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(size * 0.3, -size * 0.36, size * 0.75, -size * 0.28, size, 0);
  ctx.bezierCurveTo(size * 0.75, size * 0.28, size * 0.3, size * 0.36, 0, 0);
  if (look.fill) {
    ctx.fillStyle = look.fill;
    ctx.fill();
  } else {
    ctx.strokeStyle = look.stroke;
    ctx.lineWidth = 2.6 * s.u;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(size * 0.82, 0);
    ctx.stroke();
  }
  ctx.restore();
}

const discs: Art = (s, area, quiet) => {
  const { ctx, colors } = s;
  const c = centre(area);
  const r = Math.min(area.w, area.h) * (quiet ? 0.42 : 0.44);
  const drift = (seed: number) => noise(s.realMs / 2300, seed + s.seed) * r * 0.05;
  const dark = isDark(colors.bg);
  ctx.globalCompositeOperation = dark ? "source-over" : "multiply";
  ctx.fillStyle = colors.accent2;
  circle(ctx, c.x - r * 0.22 + drift(1), c.y - r * 0.2 + drift(2), r * s.arrive(0, 620));
  ctx.fill();
  if (quiet) return;
  ctx.fillStyle = dark ? alpha(colors.accent, 0.9) : colors.accent;
  const second = s.arrive(110, 620);
  circle(ctx, c.x + r * 0.62 + drift(3), c.y + r * 0.52 + drift(4), r * 0.62 * second);
  ctx.fill();
  const third = s.arrive(220, 620);
  halftone(s, c.x + r * 0.05 + drift(5), c.y + r * 0.78, r * 0.6 * third, colors.ink, -0.6);
};

const ticks: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  // A ruler along two edges of the frame.
  ctx.fillStyle = alpha(colors.ink, 0.65);
  const gap = 27 * u;
  const shown = s.grow(0, 700);
  for (let i = 0; i * gap < s.w * shown; i++)
    ctx.fillRect(i * gap, 0, 2 * u, (i % 10 === 0 ? 34 : i % 5 === 0 ? 22 : 12) * u);
  for (let i = 0; i * gap < s.h * shown; i++)
    ctx.fillRect(0, i * gap, (i % 10 === 0 ? 34 : i % 5 === 0 ? 22 : 12) * u, 2 * u);
  if (quiet) return;
  const c = centre(area);
  const r = Math.min(area.w, area.h) * 0.42;
  const from = Math.PI * 0.75;
  const sweep = Math.PI * 1.5;
  ctx.fillStyle = colors.surface;
  circle(ctx, c.x, c.y, r * 1.12 * s.arrive(0, 500));
  ctx.fill();
  const reach = s.grow(260, 1300);
  const level = clamp01(0.7 * reach + 0.03 * noise(s.realMs / 420, s.seed) * reach);
  ctx.lineCap = "butt";
  for (let i = 0; i <= 60; i++) {
    const angle = from + (sweep * i) / 60;
    const on = i / 60 <= level;
    const long = i % 10 === 0;
    ctx.strokeStyle = on ? colors.accent : alpha(colors.ink, 0.35);
    ctx.lineWidth = (long ? 7 : 4) * u;
    ctx.beginPath();
    ctx.moveTo(c.x + Math.cos(angle) * r * 0.98, c.y + Math.sin(angle) * r * 0.98);
    const inner = r * (long ? 0.78 : 0.87);
    ctx.lineTo(c.x + Math.cos(angle) * inner, c.y + Math.sin(angle) * inner);
    ctx.stroke();
  }
  const needle = from + sweep * level;
  ctx.strokeStyle = colors.ink;
  ctx.lineWidth = 9 * u;
  ctx.beginPath();
  ctx.moveTo(c.x - Math.cos(needle) * r * 0.14, c.y - Math.sin(needle) * r * 0.14);
  ctx.lineTo(c.x + Math.cos(needle) * r * 0.7, c.y + Math.sin(needle) * r * 0.7);
  ctx.stroke();
  ctx.fillStyle = colors.accent2;
  circle(ctx, c.x, c.y, r * 0.12);
  ctx.fill();
};

const orbit: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const c = centre(area);
  const r = Math.min(area.w, area.h) * (quiet ? 0.6 : 0.5);
  const count = quiet ? 2 : 5;
  for (let i = 0; i < count; i++) {
    const radius = r * (0.34 + i * 0.2);
    const start = s.seed + i * 1.7 + (s.realMs / 1000) * (0.05 + 0.016 * (count - i));
    const reach = s.grow(i * 170, 2200);
    ctx.strokeStyle = alpha(i % 2 ? colors.muted : colors.accent, quiet ? 0.3 : 0.75);
    ctx.lineWidth = Math.max(1, 2 * u);
    trace(ctx, arcPoints(c.x, c.y, radius, start, start + Math.PI * 2 * (0.62 + 0.07 * i) * reach));
    ctx.stroke();
    ctx.fillStyle = i % 2 ? colors.accent : colors.ink;
    circle(
      ctx,
      c.x + Math.cos(start) * radius,
      c.y + Math.sin(start) * radius,
      (4 + i * 1.4) * u * reach,
    );
    ctx.fill();
  }
  if (!quiet) {
    ctx.fillStyle = colors.accent;
    circle(ctx, c.x, c.y, r * 0.17 * s.grow(100, 1600));
    ctx.fill();
  }
  const next = s.random("dust");
  ctx.fillStyle = alpha(colors.ink, 0.35);
  for (let i = 0; i < 26; i++) {
    const x = (next() * s.w + s.realMs * 0.004 * (0.5 + next())) % s.w;
    const y = next() * s.h - s.realMs * 0.002;
    circle(ctx, x, y, (0.8 + next() * 1.8) * u);
    ctx.fill();
  }
};

/** One layer of paper hills across the frame. */
export function hill(s: Stage, y: number, height: number, color: string, seed: number, shift = 0) {
  const { ctx, w, h } = s;
  const crest = (x: number) =>
    y -
    height * (0.5 + 0.5 * Math.sin((x / w) * 4.2 + seed * 2.1) * Math.cos((x / w) * 2.3 + seed));
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i <= 32; i++) ctx.lineTo((w * i) / 32, crest((w * i) / 32 + shift));
    ctx.lineTo(w, h);
    ctx.closePath();
  };
  ctx.save();
  // The paper edge: a darker copy just above.
  ctx.translate(0, -5 * s.u);
  path();
  ctx.fillStyle = "rgba(40,20,50,0.13)";
  ctx.fill();
  ctx.translate(0, 5 * s.u);
  path();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

export function cloud(s: Stage, x: number, y: number, size: number, color: string) {
  const { ctx } = s;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [dx, dy, r] of [
    [-0.55, 0.05, 0.28],
    [-0.15, -0.14, 0.4],
    [0.32, -0.02, 0.32],
    [0.66, 0.1, 0.2],
  ] as const) {
    ctx.moveTo(x + dx * size + r * size, y + dy * size);
    ctx.arc(x + dx * size, y + dy * size, r * size, 0, Math.PI * 2);
  }
  ctx.rect(x - size * 0.7, y + size * 0.02, size * 1.45, size * 0.28);
  ctx.fill();
}

const hills: Art = (s, area, quiet) => {
  const { ctx, colors, h, u } = s;
  const drift = s.realMs / 1000;
  const c = centre(area);
  if (!quiet) {
    const r = Math.min(area.w, area.h) * 0.3;
    const rise = 1 - s.arrive(0, 900);
    ctx.fillStyle = colors.accent;
    circle(ctx, c.x, c.y - r * 0.2 + rise * r * 2, r);
    ctx.fill();
    cloud(s, c.x + r * 1.1 - drift * 5 * u, c.y - r * 0.8, r * 0.7, colors.surface);
    cloud(s, c.x - r * 1.3 + drift * 7 * u, c.y + r * 0.35, r * 0.5, colors.surface);
  }
  const lift = (i: number) => (1 - s.arrive(i * 90, 700)) * 0.12 * h;
  // Tall frames have a lot of room under their words.
  const base = quiet ? s.pick(0.985, 0.92, 0.985) : s.pick(0.9, 0.86, 0.9);
  const size = quiet ? s.pick(0.045, 0.085, 0.045) : 0.13;
  hill(
    s,
    h * (base - (quiet ? 0.03 : 0.09)) + lift(0),
    h * size,
    mix(colors.bg, colors.accent2, 0.35),
    s.seed + 1,
    drift * 4 * u,
  );
  hill(
    s,
    h * base + lift(1),
    h * size * 0.8,
    mix(colors.bg, colors.accent2, 0.7),
    s.seed + 2,
    drift * 9 * u,
  );
  hill(
    s,
    h * (base + (quiet ? 0.02 : 0.08)) + lift(2),
    h * size * 0.55,
    colors.accent2,
    s.seed + 3.4,
    drift * 16 * u,
  );
};

const burst: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const c = centre(area);
  const reach = Math.hypot(s.w, s.h);
  const turn = s.realMs / 26000;
  ctx.fillStyle = mix(colors.bg, colors.accent2, quiet ? 0.1 : 0.22);
  const rays = 14;
  ctx.beginPath();
  for (let i = 0; i < rays; i++) {
    const a = turn + (i / rays) * Math.PI * 2;
    ctx.moveTo(c.x, c.y);
    ctx.lineTo(c.x + Math.cos(a) * reach, c.y + Math.sin(a) * reach);
    ctx.lineTo(c.x + Math.cos(a + 0.2) * reach, c.y + Math.sin(a + 0.2) * reach);
  }
  ctx.fill();
  if (quiet) return;
  const r = Math.min(area.w, area.h) * 0.36 * s.arrive(60, 600);
  // A starburst with a thick outline.
  const spikes: Point[] = [];
  for (let i = 0; i <= 28; i++) {
    const a = (i / 28) * Math.PI * 2 - turn * 3;
    const far = i % 2 ? 1 : 0.76 + 0.05 * noise(i, s.seed);
    spikes.push({ x: c.x + Math.cos(a) * r * far, y: c.y + Math.sin(a) * r * far });
  }
  trace(ctx, spikes, true);
  ctx.fillStyle = colors.accent;
  ctx.fill();
  if (r > 1) line(s, spikes, { color: colors.ink, width: 9 * u, rough: 0.6 });
  halftone(s, c.x, c.y, r * 0.6, colors.accent2, 0.5);
};

const ART: Record<Stage["theme"]["art"], Art> = {
  none: () => {},
  press,
  route,
  botanic,
  discs,
  ticks,
  orbit,
  hills,
  burst,
};
