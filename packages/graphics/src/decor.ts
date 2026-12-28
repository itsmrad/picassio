import { alpha, isDark, mix } from "./color.ts";
import { clamp01, lerp, noise } from "./ease.ts";
import { cloud, halftone, hill, leaf } from "./motifs.ts";
import { arcPoints, circle, curvePoints, fillBox, line, type Point, trace } from "./shapes.ts";
import type { Box, Stage } from "./stage.ts";
import type { Theme } from "./theme.ts";

/** Fills `area` with artwork. A quiet one stays pale, because words may be near. */
export type Art = (s: Stage, area: Box, quiet: boolean) => void;

const TURN = Math.PI * 2;

const middle = ({ x, y, w, h }: Box) => ({ x: x + w / 2, y: y + h / 2, r: Math.min(w, h) / 2 });

const around = (x: number, y: number, r: number, angle: number): Point => ({
  x: x + Math.cos(angle) * r,
  y: y + Math.sin(angle) * r,
});

function disc(s: Stage, x: number, y: number, r: number, color: string) {
  if (r <= 0) return;
  s.ctx.fillStyle = color;
  circle(s.ctx, x, y, r);
  s.ctx.fill();
}

function ring(s: Stage, x: number, y: number, r: number, width: number, color: string) {
  if (r <= 0) return;
  s.ctx.strokeStyle = color;
  s.ctx.lineWidth = width;
  circle(s.ctx, x, y, r);
  s.ctx.stroke();
}

/** A flat shape, with an outline in the theme's hand when it has a colour. */
function shape(s: Stage, points: Point[], fill: string, outline?: string, width = 8 * s.u) {
  trace(s.ctx, points, true);
  s.ctx.fillStyle = fill;
  s.ctx.fill();
  if (outline) line(s, [...points, points[0]!], { color: outline, width, rough: 0.5 });
}

/** Pale enough for words nearby. */
const hush = (s: Stage, quiet: boolean, by = 0.3) => {
  if (quiet) s.ctx.globalAlpha *= by;
};

// Printed paper.

const sheets: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.4);
  const w = r * 1.45;
  const h = r * 1.85;
  [-0.16, 0.1, -0.03].forEach((tilt, k) => {
    const p = s.arrive(k * 160, 620);
    ctx.save();
    ctx.translate(x + (k - 1) * r * 0.14, y + (1 - p) * r * 1.6);
    ctx.rotate(tilt + noise(s.realMs / 2600, k) * 0.008);
    fillBox(ctx, { x: -w / 2 + 10 * u, y: -h / 2 + 12 * u, w, h }, alpha(colors.ink, 0.16));
    fillBox(ctx, { x: -w / 2, y: -h / 2, w, h }, k === 0 ? colors.accent2 : colors.surface);
    if (k === 2) {
      const left = -w / 2 + w * 0.08;
      const wide = w * 0.84;
      fillBox(ctx, { x: left, y: -h * 0.44, w: wide, h: h * 0.07 }, colors.ink);
      fillBox(ctx, { x: left, y: -h * 0.33, w: wide * 0.58, h: h * 0.3 }, colors.accent);
      // The rest is type too small to read.
      ctx.fillStyle = alpha(colors.ink, 0.5);
      for (let i = 0; i < 22; i++) {
        const beside = i < 7;
        const column = beside ? 0 : (i - 7) % 2;
        const row = beside ? i : Math.floor((i - 7) / 2);
        const part = beside ? wide * 0.36 : wide * 0.47;
        ctx.fillRect(
          left + (beside ? wide * 0.64 : column * wide * 0.53),
          (beside ? -h * 0.33 : h * 0.03) + row * h * 0.046,
          part * (0.8 + 0.2 * noise(i * 2.7, s.seed)),
          h * 0.018,
        );
      }
    }
    ctx.restore();
  });
};

const lens: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.28);
  halftone(s, x, y, r * 1.05 * s.grow(0, 800), colors.muted, 0.5);
  const at = {
    x: x - r * 0.12 + noise(s.realMs / 2400, s.seed) * r * 0.16,
    y: y - r * 0.12 + noise(s.realMs / 2900, s.seed + 4) * r * 0.12,
  };
  const size = r * 0.56 * s.arrive(260, 560);
  if (size <= 0) return;
  const handle = [around(at.x, at.y, size, 0.8), around(at.x, at.y, size * 1.95, 0.8)];
  line(s, handle, { color: colors.ink, width: 46 * u, cap: "butt" });
  disc(s, at.x, at.y, size, colors.accent2);
  // The same dots, seen large.
  ctx.save();
  circle(ctx, at.x, at.y, size);
  ctx.clip();
  ctx.fillStyle = colors.accent;
  const gap = size * 0.44;
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j <= 3; j++) {
      circle(ctx, x + (i + (j % 2) / 2) * gap, y + j * gap * 0.87, gap * (0.36 - j * 0.045));
      ctx.fill();
    }
  ctx.restore();
  ring(s, at.x, at.y, size, 20 * u, colors.ink);
};

const globe: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.25);
  const size = r * 0.86 * s.arrive(0, 640);
  if (size <= 0) return;
  disc(s, x + size * 0.09, y + size * 0.09, size, colors.accent2);
  ring(s, x, y, size, 7 * u, colors.ink);
  ctx.lineWidth = 4 * u;
  const turn = (s.realMs / 9000) % 1;
  for (let i = 0; i < 6; i++) {
    // Meridians widen and narrow as the globe turns.
    const side = Math.cos(((i + turn) / 6) * Math.PI);
    ctx.beginPath();
    ctx.ellipse(x, y, Math.abs(side) * size, size, 0, 0, TURN);
    ctx.stroke();
  }
  for (const k of [-0.6, -0.3, 0, 0.3, 0.6]) {
    const half = Math.sqrt(1 - k * k) * size;
    line(
      s,
      [
        { x: x - half, y: y + k * size },
        { x: x + half, y: y + k * size },
      ],
      { color: colors.ink, width: 4 * u, progress: s.grow(300, 700), rough: 0 },
    );
  }
  halftone(s, x + size * 0.35, y + size * 0.35, size * 0.7, colors.accent, 2.3);
};

const strips: Art = (s, area, quiet) => {
  const { ctx, colors } = s;
  const { x, y } = middle(area);
  const r = Math.max(middle(area).r, Math.max(area.w, area.h) * 0.36);
  hush(s, quiet, 0.22);
  ctx.save();
  if (!quiet) {
    // A panel that runs off the frame on every side but the one with the words.
    const beside = area.x > s.w * 0.3;
    const [left, top] = beside ? [area.x, 0] : [0, area.y];
    ctx.beginPath();
    ctx.rect(left, top, s.w - left, s.h - top);
    ctx.clip();
  }
  ctx.translate(x, y);
  ctx.rotate(-0.5);
  const far = r * 5;
  (
    [
      [-0.78, 0.34, colors.accent2],
      [-0.36, 0.5, colors.ink],
      [0.24, 0.22, colors.accent],
      [0.54, 0.09, colors.ink],
      [0.7, 0.4, colors.accent2],
    ] as const
  ).forEach(([top, height, color], i) => {
    const p = s.grow(i * 90, 760);
    const slide = noise(s.realMs / 3200, i + s.seed) * r * 0.05;
    const from = i % 2 ? far / 2 - far * p : -far / 2;
    fillBox(ctx, { x: from + slide, y: top * r, w: far * p, h: height * r }, color);
  });
  ctx.fillStyle = colors.surface;
  for (let i = -9; i <= 9; i++)
    for (let j = 0; j < 4; j++) {
      circle(ctx, i * r * 0.13, r * (-0.28 + j * 0.115), r * 0.04 * s.grow(500, 700) * (1 - j / 5));
      ctx.fill();
    }
  ctx.restore();
};

// Lines and signs.

const loop: Art = (s, area, quiet) => {
  const { colors, u } = s;
  const { x, y, r } = middle(area);
  const width = (quiet ? 14 : 30) * u;
  hush(s, quiet, 0.4);
  const size = r * 0.72;
  const cross = [
    { x: x - r * 1.3, y: y + r * 0.5 },
    { x: x - r * 0.45, y: y + r * 0.5 },
    { x: x + r * 0.55, y: y - r * 0.5 },
    { x: x + r * 1.3, y: y - r * 0.5 },
  ];
  line(s, cross, { color: colors.accent2, width, progress: s.grow(0, 1000), cap: "butt" });
  const from = -Math.PI / 2;
  line(s, arcPoints(x, y, size, from, from + TURN), {
    color: colors.accent,
    width,
    progress: s.grow(160, 1300),
    cap: "butt",
  });
  for (let i = 0; i < 5; i++) {
    const at = around(x, y, size, from + (i / 5) * TURN);
    const pop = s.arrive(500 + i * 130, 380);
    disc(s, at.x, at.y, width * 1.1 * pop, colors.ink);
    disc(s, at.x, at.y, width * 0.68 * pop, colors.bg);
  }
  if (s.t < 1300) return;
  const train = around(x, y, size, from + (s.realMs / 9000) * TURN);
  disc(s, train.x, train.y, width * 0.32, colors.bg);
};

const chevrons: Art = (s, area, quiet) => {
  const { ctx, colors } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.2);
  const tall = r * 0.8;
  const thick = r * 0.36;
  const way = s.rtl ? -1 : 1;
  [colors.accent2, colors.accent, colors.ink].forEach((color, i) => {
    const p = s.arrive(i * 140, 520);
    if (p <= 0) return;
    // They nudge onward one after another.
    const nudge = Math.max(0, Math.sin((s.realMs / 1500 - i * 0.16) * TURN)) * r * 0.04;
    const left = -r * 0.92 + i * r * 0.56 - (1 - p) * r * 0.5 + nudge;
    ctx.save();
    ctx.globalAlpha *= clamp01(p * 2);
    shape(
      s,
      [
        [0, -1],
        [1, -1],
        [2, 0],
        [1, 1],
        [0, 1],
        [1, 0],
      ].map(([a, b]) => ({ x: x + way * (left + a! * thick * 1.02), y: y + b! * tall })),
      color,
    );
    ctx.restore();
  });
};

const blocks: Art = (s, area, quiet) => {
  const { colors, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.45);
  const cell = r * 0.46;
  const gap = cell * 0.2;
  const next = s.random("blocks");
  const left = x - cell * 2;
  const top = y - cell * 2;
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      const pick = next();
      const p = s.arrive((i + j) * 70, 420);
      const size = (cell - gap) * Math.max(0, p);
      const at = { x: left + (i + 0.5) * cell, y: top + (j + 0.5) * cell };
      const fill = pick < 0.16 ? colors.accent2 : colors.surface;
      fillBox(
        s.ctx,
        { x: at.x - size / 2, y: at.y - size / 2, w: size, h: size },
        fill === colors.surface ? mix(colors.surface, colors.ink, 0.12) : fill,
        12 * u,
      );
    }
  const road = (i: number, j: number) => ({ x: left + i * cell, y: top + j * cell });
  const path = [road(0, 4), road(0, 3), road(1, 3), road(1, 1), road(3, 1), road(3, 0)];
  line(s, path, { color: colors.accent, width: 20 * u, progress: s.grow(420, 1700) });
  disc(s, path[0]!.x, path[0]!.y, 24 * u * s.arrive(400, 360), colors.ink);
  disc(s, path[5]!.x, path[5]!.y, 34 * u * s.arrive(1800, 420), colors.accent);
  disc(s, path[5]!.x, path[5]!.y, 14 * u * s.arrive(1900, 420), colors.bg);
};

const bends: Art = (s, area, quiet) => {
  const { colors } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.3);
  const width = r * 0.17;
  // Beside the words, lines come from the top and leave to the right. Below them, they come from
  // the left and leave through the bottom.
  const beside = area.x > s.w * 0.3;
  [colors.ink, colors.accent, colors.accent2, colors.accent].forEach((color, i) => {
    const size = r * (0.36 + i * 0.27);
    if (quiet) {
      // Around the corner of the frame only, far from any words.
      const arc = arcPoints(s.w, s.h, size, Math.PI, Math.PI * 1.5);
      line(s, arc, { color, width, progress: s.grow(i * 130, 900), cap: "butt", rough: 0 });
      return;
    }
    const corner = beside
      ? { x: x + r * 0.35, y: y - r * 0.3 }
      : { x: x - r * 0.5, y: y + r * 0.35 };
    const turn = beside ? [Math.PI, Math.PI / 2] : [-Math.PI / 2, 0];
    const path = [
      beside
        ? { x: corner.x - size, y: -width }
        : { x: Math.min(-width, corner.x - r * 1.5), y: corner.y - size },
      ...arcPoints(corner.x, corner.y, size, turn[0]!, turn[1]!),
      beside
        ? { x: s.w + width, y: corner.y + size }
        : { x: corner.x + size, y: corner.y + r * 2.4 },
    ];
    line(s, path, { color, width, progress: s.grow(i * 130, 1200), cap: "butt", rough: 0 });
    if (i !== 2 || s.t < 1200) return;
    const train = around(corner.x, corner.y, size, lerp(turn[0]!, turn[1]!, (s.realMs / 4200) % 1));
    disc(s, train.x, train.y, width * 0.26, colors.bg);
  });
};

// Plants.

const fern: Art = (s, area, quiet) => {
  const { colors, u } = s;
  hush(s, quiet, 0.4);
  const sway = noise(s.realMs / 1900, s.seed) * area.w * 0.02;
  const root = { x: area.x + area.w * 0.24, y: area.y + area.h + 20 * u };
  const tip = { x: area.x + area.w * 0.84 + sway, y: area.y + area.h * 0.2 };
  const stem = curvePoints(
    root,
    { x: root.x - area.w * 0.06, y: area.y + area.h * 0.55 },
    { x: area.x + area.w * 0.3, y: area.y + area.h * 0.06 },
    tip,
    40,
  );
  const grown = s.grow(0, 1900);
  line(s, stem, { color: colors.ink, width: 5 * u, progress: grown, rough: 0.3 });
  for (let i = 5; i < 40; i += 3) {
    const open = clamp01((grown - i / 42) * 7);
    if (open <= 0) continue;
    const at = stem[i]!;
    const before = stem[i - 1]!;
    const up = Math.atan2(at.y - before.y, at.x - before.x);
    const size =
      Math.min(area.w * 0.27, area.h * 0.24) * Math.sin((1 - i / 44) * 2.6) ** 0.9 * open;
    for (const side of [1, -1])
      leaf(s, at, up + side * (1.15 - i * 0.008), size, {
        fill: i % 12 === 8 ? colors.accent2 : mix(colors.bg, colors.ink, side > 0 ? 0.62 : 0.8),
        stroke: colors.ink,
      });
  }
};

const mushrooms: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  hush(s, quiet, 0.35);
  const floor = area.y + area.h * 1.01;
  (
    [
      [0.72, 0.5, 0.42, colors.accent2],
      [0.34, 0.74, 0.62, colors.accent],
      [0.14, 0.3, 0.26, colors.accent2],
      [0.56, 0.24, 0.24, colors.accent],
    ] as const
  ).forEach(([at, tall, wide, color], i) => {
    const p = s.arrive(i * 170, 900);
    if (p <= 0) return;
    const height = area.h * tall * 0.95 * p;
    const w = area.w * wide * p;
    const x = area.x + area.w * at;
    const lean = noise(s.realMs / 2100, i + s.seed) * 8 * u;
    const top = floor - height;
    ctx.beginPath();
    ctx.moveTo(x - w * 0.13, floor);
    ctx.quadraticCurveTo(x - w * 0.04, top + height * 0.5, x - w * 0.09 + lean, top);
    ctx.lineTo(x + w * 0.09 + lean, top);
    ctx.quadraticCurveTo(x + w * 0.06, top + height * 0.5, x + w * 0.15, floor);
    ctx.fillStyle = colors.surface;
    ctx.fill();
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 4 * u;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - w / 2 + lean, top + w * 0.04);
    ctx.bezierCurveTo(
      x - w * 0.46 + lean,
      top - w * 0.52,
      x + w * 0.46 + lean,
      top - w * 0.52,
      x + w / 2 + lean,
      top + w * 0.04,
    );
    ctx.quadraticCurveTo(x + lean, top + w * 0.16, x - w / 2 + lean, top + w * 0.04);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.stroke();
    for (const [dx, dy, size] of [
      [-0.2, -0.13, 0.045],
      [0.04, -0.24, 0.06],
      [0.23, -0.09, 0.04],
    ] as const)
      disc(s, x + dx * w + lean, top + dy * w, size * w, colors.bg);
  });
};

const bough: Art = (s, area, quiet) => {
  const { colors, u } = s;
  hush(s, quiet, 0.4);
  // Hangs in from the side of the frame.
  const from = { x: area.x + area.w * 1.15, y: area.y + area.h * (quiet ? 0.9 : 0.12) };
  const sway = noise(s.realMs / 1800, s.seed) * area.h * 0.012;
  const branch = curvePoints(
    from,
    { x: area.x + area.w * 0.8, y: from.y - area.h * 0.06 },
    { x: area.x + area.w * 0.4, y: from.y + area.h * 0.12 },
    { x: area.x + area.w * 0.08, y: from.y + area.h * (quiet ? -0.5 : 0.52) + sway },
    30,
  );
  const grown = s.grow(0, 1600);
  line(s, branch, { color: colors.ink, width: 9 * u, progress: grown, rough: 0.5 });
  for (let i = 3; i < 30; i += 2) {
    const open = clamp01((grown - i / 32) * 6);
    if (open <= 0) continue;
    const at = branch[i]!;
    const before = branch[i - 1]!;
    const along = Math.atan2(at.y - before.y, at.x - before.x);
    const side = i % 4 === 1 ? 1 : -1;
    const turn = noise(s.realMs / 1500, i) * 0.06;
    // Smaller toward the tip, and alternately above and below the branch.
    leaf(
      s,
      at,
      along + side * 0.95 + turn,
      Math.min(area.w * 0.26, area.h * 0.3) * (1 - i * 0.014) * open,
      {
        fill: mix(colors.bg, colors.ink, side > 0 ? 0.55 : 0.78),
        stroke: colors.ink,
      },
    );
    if (i % 8 !== 7) continue;
    const drop = { x: at.x, y: at.y + area.h * 0.2 * open };
    line(s, [at, drop], { color: colors.ink, width: 3 * u, rough: 0.2 });
    disc(s, drop.x - 15 * u, drop.y, 26 * u * open, colors.accent);
    disc(s, drop.x + 17 * u, drop.y + 14 * u, 21 * u * open, colors.accent2);
  }
};

const seeds: Art = (s, area, quiet) => {
  const { colors, u } = s;
  hush(s, quiet, 0.45);
  const { x, y, r } = middle(area);
  const at = { x: x + noise(s.realMs / 2000, s.seed) * 10 * u, y: y - r * 0.25 };
  const foot = { x: x - r * 0.3, y: area.y + area.h + 20 * u };
  const grown = s.grow(0, 1100);
  const stem = curvePoints(
    foot,
    { x: foot.x + r * 0.1, y: y + r },
    { x: at.x - r * 0.1, y: y + r * 0.5 },
    at,
  );
  line(s, stem, { color: colors.ink, width: 6 * u, progress: grown, rough: 0.3 });
  const tuft = (from: Point, angle: number, size: number, color: string) => {
    const end = around(from.x, from.y, size, angle);
    line(s, [from, end], { color, width: 2.6 * u, rough: 0 });
    for (const spread of [-0.7, -0.35, 0, 0.35, 0.7])
      line(s, [end, around(end.x, end.y, size * 0.24, angle + spread)], {
        color,
        width: 2.2 * u,
        rough: 0,
      });
  };
  const open = s.arrive(700, 900);
  if (open <= 0) return;
  for (let i = 0; i < 30; i++)
    tuft(at, (i / 30) * TURN, r * (i % 2 ? 0.62 : 0.46) * open, i % 2 ? colors.ink : colors.muted);
  disc(s, at.x, at.y, r * 0.09 * open, colors.accent2);
  // A few have let go.
  for (let i = 0; i < 6; i++) {
    const way = (s.realMs / 14_000 + i / 6) % 1;
    const place = {
      x: at.x - r * (0.3 + way * 1.1) + noise(s.realMs / 1300, i) * 14 * u,
      y: at.y - r * (0.35 + way * 0.5) + i * r * 0.16,
    };
    const shown = Math.min(1, way * 5, (1 - way) * 5);
    tuft(place, -1.9 + noise(s.realMs / 1700, i) * 0.3, r * 0.2, alpha(colors.accent, shown));
    disc(s, place.x, place.y, 6 * u, alpha(colors.accent, shown));
  }
};

// Two inks.

/** Inks darken each other on light paper. */
const inks = (s: Stage) => {
  s.ctx.globalCompositeOperation = isDark(s.colors.bg) ? "source-over" : "multiply";
  return [s.colors.accent2, s.colors.accent, s.colors.ink] as const;
};

const arches: Art = (s, area, quiet) => {
  const { ctx } = s;
  const { x, r } = middle(area);
  hush(s, quiet, 0.35);
  const [pale, loud, dark] = inks(s);
  const foot = area.y + area.h * 1.04;
  ctx.lineCap = "butt";
  [1, 0.78, 0.56, 0.34].forEach((part, i) => {
    const p = s.arrive(i * 110, 640);
    if (p <= 0) return;
    const size = r * 0.92 * part;
    ctx.strokeStyle = [pale, loud, pale, dark][i]!;
    ctx.lineWidth = r * 0.15;
    // Printed a little off, so the inks overlap.
    const off = i % 2 ? r * 0.03 : 0;
    const top = foot - area.h * 0.5 * p;
    ctx.beginPath();
    ctx.moveTo(x - size + off, foot);
    ctx.lineTo(x - size + off, top);
    ctx.arc(x + off, top, size, Math.PI, 0);
    ctx.lineTo(x + size + off, foot);
    ctx.stroke();
  });
  if (!quiet)
    halftone(s, x + r * 0.62, area.y + area.h * 0.22, r * 0.36 * s.arrive(400, 560), loud, 0.7);
};

const waves: Art = (s, area, quiet) => {
  const { ctx } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.35);
  const colors = inks(s);
  ctx.lineCap = "round";
  for (let i = 0; i < 6; i++) {
    const p = s.grow(i * 90, 760);
    if (p <= 0) continue;
    const top = y + (i - 2.5) * r * 0.31;
    ctx.strokeStyle = colors[i % 2]!;
    ctx.lineWidth = r * 0.17;
    ctx.beginPath();
    for (let k = 0; k <= 40 * p; k++) {
      const along = k / 40;
      const bend = Math.sin(along * 9 + s.realMs / 1400 + (i % 2) * 0.7) * r * 0.13;
      ctx.lineTo(x - r + along * r * 2, top + bend);
    }
    ctx.stroke();
  }
};

const tiles: Art = (s, area, quiet) => {
  const { ctx, colors } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.35);
  const rows = area.h > area.w * 1.2 ? 4 : 3;
  const size = Math.min((r * 2) / 3, area.h / rows) * 0.94;
  const next = s.random("tiles");
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < rows; j++) {
      const kind = Math.floor(next() * 4);
      const color = [colors.accent, colors.accent2, colors.ink][(i + j * 2 + s.seed) % 3]!;
      const p = s.arrive((i + j) * 90, 460);
      if (p <= 0) continue;
      ctx.save();
      ctx.translate(x + (i - 1) * size, y + (j - (rows - 1) / 2) * size);
      // Now and then a tile turns a quarter.
      const turns = s.realMs / 2600 + i * 0.37 + j * 0.61;
      const quarter = Math.floor(turns) + clamp01(((turns % 1) - 0.8) * 5);
      ctx.rotate((quarter * Math.PI) / 2);
      ctx.scale(p, p);
      const h = size / 2;
      ctx.fillStyle = color;
      ctx.beginPath();
      if (kind === 0) {
        ctx.moveTo(-h, -h);
        ctx.arc(-h, -h, size, 0, Math.PI / 2);
      } else if (kind === 1) ctx.arc(0, -h, h, 0, Math.PI);
      else if (kind === 2) ctx.arc(0, 0, h * 0.82, 0, TURN);
      else {
        ctx.moveTo(-h, h);
        ctx.lineTo(h, h);
        ctx.lineTo(-h, -h);
      }
      ctx.fill();
      ctx.restore();
    }
};

const bloom: Art = (s, area, quiet) => {
  const { ctx } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.35);
  const [pale, loud, dark] = inks(s);
  const flower = (
    cx: number,
    cy: number,
    size: number,
    count: number,
    color: string,
    k: number,
  ) => {
    const p = s.arrive(k * 170, 700);
    if (p <= 0) return;
    ctx.fillStyle = color;
    const turn = ((k % 2 ? -1 : 1) * s.realMs) / 14_000 + k;
    for (let i = 0; i < count; i++) {
      const angle = turn + (i / count) * TURN;
      const at = around(cx, cy, size * 0.56 * p, angle);
      ctx.beginPath();
      ctx.ellipse(at.x, at.y, size * 0.46 * p, size * 0.2, angle, 0, TURN);
      ctx.fill();
    }
  };
  flower(x, y - r * 0.08, r * 0.9, 9, pale, 0);
  flower(x + r * 0.05, y - r * 0.04, r * 0.62, 9, loud, 1);
  disc(s, x + r * 0.03, y - r * 0.05, r * 0.15 * s.arrive(420, 480), dark);
};

// Instruments.

const scope: Art = (s, area, quiet) => {
  const { ctx, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.4);
  const w = r * 1.86;
  const h = r * 1.36;
  const box = { x: x - w / 2, y: y - h / 2, w, h };
  const dark = s.on("alt").colors;
  fillBox(ctx, { ...box, h: h * s.grow(0, 500) }, dark.bg, 26 * u);
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, w, h * s.grow(0, 500));
  ctx.clip();
  ctx.fillStyle = alpha(dark.ink, 0.16);
  for (let i = 1; i < 8; i++) ctx.fillRect(box.x + (w * i) / 8, box.y, 2 * u, h);
  for (let i = 1; i < 6; i++) ctx.fillRect(box.x, box.y + (h * i) / 6, w, 2 * u);
  const wave = (k: number, tall: number) =>
    Array.from({ length: 81 }, (_, i) => {
      const along = i / 80;
      const swell = 0.55 + 0.45 * Math.sin(along * 5 + s.realMs / 1700 + k);
      return {
        x: box.x + w * along,
        y: y + Math.sin(along * (17 + k * 6) - s.realMs / 330) * h * tall * swell,
      };
    });
  const shown = s.grow(300, 1100);
  line(s, wave(1, 0.2), { color: dark.accent2, width: 4 * u, progress: shown, rough: 0 });
  line(s, wave(0, 0.36), { color: dark.accent, width: 9 * u, progress: shown, rough: 0 });
  ctx.restore();
};

/** The outline of a gear with square teeth. */
const gear = (x: number, y: number, r: number, teeth: number, turn: number): Point[] =>
  Array.from({ length: teeth }, (_, i) =>
    [-0.25, -0.16, 0.16, 0.25].map((part, k) =>
      around(x, y, k === 1 || k === 2 ? r : r * 0.84, turn + ((i + part) / teeth) * TURN),
    ),
  ).flat();

const gears: Art = (s, area, quiet) => {
  const { colors, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.35);
  const turn = s.realMs / 5200;
  const big = r * 0.68 * s.arrive(0, 560);
  const small = r * 0.42 * s.arrive(180, 560);
  if (big <= 0) return;
  const one = { x: x - r * 0.26, y: y + r * 0.24 };
  const reach = r * (0.68 + 0.42) * 0.93;
  const two = around(one.x, one.y, reach, -0.85);
  // The small one turns the other way, and its teeth fall in the gaps.
  const back = -0.85 + Math.PI + Math.PI / 10 - ((turn + 0.85) * 16) / 10;
  if (small > 0) shape(s, gear(two.x, two.y, small, 10, back), colors.accent);
  shape(s, gear(one.x, one.y, big, 16, turn), mix(colors.ink, colors.bg, 0.12));
  disc(s, one.x, one.y, big * 0.52, colors.surface);
  for (let i = 0; i < 5; i++) {
    const hole = around(one.x, one.y, big * 0.34, turn + (i / 5) * TURN);
    disc(s, hole.x, hole.y, big * 0.1, colors.bg);
  }
  ring(s, one.x, one.y, big * 0.52, 5 * u, colors.accent2);
  disc(s, one.x, one.y, big * 0.13, colors.accent2);
  disc(s, two.x, two.y, small * 0.28, colors.bg);
};

const meters: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.35);
  const columns = 7;
  const cells = 11;
  const w = (r * 1.8) / columns;
  const h = (r * 1.8) / cells;
  for (let i = 0; i < columns; i++) {
    const level = 0.5 + 0.28 * noise(i * 1.3, s.seed) + 0.2 * noise(s.realMs / 520 + i * 4, i);
    const lit = Math.round(clamp01(level) * cells * s.grow(200 + i * 60, 900));
    for (let j = 0; j < cells; j++) {
      const on = j < lit;
      const hot = j >= cells - 3;
      ctx.fillStyle = on
        ? hot
          ? colors.accent
          : colors.accent2
        : alpha(colors.ink, 0.12 * s.grow(i * 40, 400));
      ctx.fillRect(x - r * 0.9 + i * w, y + r * 0.9 - (j + 1) * h, w - 12 * u, h - 9 * u);
    }
  }
};

const draft: Art = (s, area, quiet) => {
  const { colors, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.45);
  const size = r * 0.62;
  const p = s.grow(0, 1200);
  const thin = { color: colors.accent2, width: 3 * u, rough: 0 };
  const dash = [26 * u, 10 * u, 6 * u, 10 * u];
  for (const [a, b] of [
    [
      { x: x - r, y },
      { x: x + r, y },
    ],
    [
      { x, y: y - r },
      { x, y: y + r },
    ],
  ] as const)
    line(s, [a, b], { ...thin, progress: p, dash });
  const turn = s.realMs / 16_000;
  const hexagon = Array.from({ length: 7 }, (_, i) => around(x, y, size, turn + (i / 6) * TURN));
  shape(s, hexagon, colors.surface);
  line(s, hexagon, { color: colors.ink, width: 9 * u, progress: p, rough: 0 });
  const arc = (part: number, width: number, color: string, at: number) =>
    line(s, arcPoints(x, y, size * part, turn, turn + TURN), {
      color,
      width: width * u,
      progress: s.grow(at, 1100),
      rough: 0,
    });
  arc(0.84, 4, colors.ink, 250);
  arc(0.44, 9, colors.accent, 450);
  arc(0.35, 4, colors.accent, 600);
  // What it measures across.
  const under = y + r * 0.84;
  line(
    s,
    [
      { x, y: under },
      { x: x + size, y: under },
    ],
    { ...thin, progress: s.grow(700, 600), arrow: true },
  );
  line(
    s,
    [
      { x, y: under },
      { x: x - size, y: under },
    ],
    { ...thin, progress: s.grow(700, 600), arrow: true },
  );
};

// Night.

/** Points of light that come and go. */
function stars(s: Stage, area: Box, count: number, color = s.colors.ink) {
  const next = s.random("stars");
  for (let i = 0; i < count; i++) {
    const at = { x: area.x + next() * area.w, y: area.y + next() * area.h };
    const glow = 0.45 + 0.4 * noise(s.realMs / 1100, i * 3.1);
    disc(s, at.x, at.y, (1 + next() * 2.4) * s.u, alpha(color, glow * s.grow(i * 14, 900)));
  }
}

const moon: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const { x, y, r } = middle(area);
  if (!quiet) stars(s, { x: 0, y: 0, w: s.w, h: s.h * 0.8 }, 40);
  hush(s, quiet, 0.35);
  const p = s.grow(0, 1900);
  const size = r * 0.56;
  const at = { x, y: y - r * 0.12 + (1 - p) * r * 0.4 };
  for (const [part, light] of [
    [1.75, 0.05],
    [1.4, 0.08],
    [1.14, 0.13],
  ] as const)
    disc(s, at.x, at.y, size * part * p, alpha(colors.accent, light));
  disc(s, at.x, at.y, size, alpha(colors.accent, p));
  for (const [dx, dy, part] of [
    [-0.35, -0.3, 0.2],
    [0.3, 0.05, 0.27],
    [-0.12, 0.45, 0.14],
    [0.18, -0.52, 0.1],
  ] as const)
    disc(s, at.x + dx * size, at.y + dy * size, part * size, alpha(colors.bg, 0.13 * p));
  // Thin clouds pass in front.
  for (let i = 0; i < 4; i++) {
    const w = r * (1.5 - i * 0.22);
    const slide = (i % 2 ? -1 : 1) * (s.realMs / 1000) * 7 * u;
    const h = r * 0.05;
    fillBox(
      ctx,
      { x: at.x - w * (0.35 + 0.12 * i) + slide, y: at.y + size * (0.2 + i * 0.27), w, h },
      alpha(mix(colors.bg, colors.surface, 0.6), 0.92 * p),
      h / 2,
    );
  }
};

const ridges: Art = (s, area, quiet) => {
  const { ctx, colors, h, u } = s;
  const { x } = middle(area);
  if (!quiet) {
    stars(s, { x: 0, y: 0, w: s.w, h: h * 0.6 }, 46);
    disc(s, x, h * s.pick(0.66, 0.62, 0.7), h * 0.1 * s.grow(200, 1700), colors.accent);
  }
  const rows = quiet ? 2 : 4;
  for (let row = 0; row < rows; row++) {
    const near = (row + 1) / rows;
    const base = quiet ? h * (0.965 + row * 0.02) : h * (0.8 + row * 0.06);
    const tall = quiet ? h * 0.05 : h * (0.15 - row * 0.02);
    const rise = (1 - s.grow(row * 160, 1500)) * h * 0.1;
    const slide = (s.realMs / 1000) * near * 5 * u;
    ctx.beginPath();
    ctx.moveTo(-10, h + 10);
    for (let i = 0; i <= 48; i++) {
      const px = (s.w * i) / 48;
      const at = (px + slide) / (s.h * 0.24);
      const peak = noise(at * 1.1, s.seed + row * 7) * 0.7 + noise(at * 3.3, s.seed + row) * 0.3;
      ctx.lineTo(px, base + rise - tall * (0.5 + 0.5 * peak));
    }
    ctx.lineTo(s.w + 10, h + 10);
    ctx.closePath();
    // Far ridges stand in the light, near ones are nearly black.
    ctx.fillStyle = mix(
      mix(colors.bg, colors.accent2, quiet ? 0.18 : 0.42),
      mix(colors.bg, "#000000", 0.35),
      near,
    );
    ctx.fill();
  }
};

const beam: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  hush(s, quiet, 0.4);
  const from = { x: area.x + area.w * 1.02, y: quiet ? area.y + area.h * 0.2 : -20 * u };
  const p = s.grow(100, 1500);
  const shine = isDark(colors.bg) ? colors.accent : mix(colors.bg, "#ffffff", 0.75);
  const wide = area.w * 1.1 * (0.6 + 0.4 * p);
  const foot = area.y + area.h * 1.02;
  const centre = area.x + area.w * 0.44 + noise(s.realMs / 3000, s.seed) * 14 * u;
  const light = ctx.createLinearGradient(from.x, from.y, centre, foot);
  // Above the art stand the words, so there the light is not to be seen yet.
  const words = Math.max(0, (area.y - from.y) / (foot - from.y));
  if (area.x > s.w * 0.3) light.addColorStop(0, alpha(shine, 0.62 * p));
  else {
    light.addColorStop(words * 0.9, alpha(shine, 0));
    light.addColorStop(Math.min(0.9, words + 0.2), alpha(shine, 0.4 * p));
  }
  light.addColorStop(1, alpha(shine, 0.1 * p));
  ctx.fillStyle = light;
  trace(
    ctx,
    [
      { x: from.x - 26 * u, y: from.y },
      { x: from.x + 26 * u, y: from.y },
      { x: centre + wide / 2, y: foot },
      { x: centre - wide / 2, y: foot },
    ],
    true,
  );
  ctx.fill();
  ctx.fillStyle = alpha(shine, 0.32 * p);
  ctx.beginPath();
  ctx.ellipse(centre, foot - area.h * 0.03, wide / 2, area.h * 0.055, 0, 0, TURN);
  ctx.fill();
  if (quiet) return;
  // An empty chair waits in the light.
  const size = area.h * 0.22;
  const seat = foot - size * 0.62;
  const chair = { color: mix(colors.bg, "#000000", 0.4), width: 13 * u, rough: 0, progress: p };
  for (const path of [
    [
      [-0.3, -0.95],
      [-0.26, 0],
      [-0.32, 0.55],
    ],
    [
      [-0.26, 0],
      [0.3, 0],
      [0.36, 0.55],
    ],
    [
      [-0.3, -0.92],
      [-0.12, -0.92],
      [-0.08, 0],
    ],
  ])
    line(
      s,
      path.map(([a, b]) => ({ x: centre + a! * size, y: seat + b! * size })),
      chair,
    );
  const next = s.random("motes");
  for (let i = 0; i < 34; i++) {
    const down = (next() + s.realMs / 26_000) % 1;
    const side = next() - 0.5;
    disc(
      s,
      from.x + (centre - from.x) * down + side * wide * down * 0.9,
      from.y + (foot - from.y) * down,
      (1 + next() * 2.2) * u,
      alpha(colors.ink, 0.55 * p),
    );
  }
};

/** Star signs that nobody named yet, each drawn in one line. */
const FIGURES = [
  [
    [0.05, 0.2],
    [0.24, 0.14],
    [0.4, 0.27],
    [0.52, 0.45],
    [0.5, 0.76],
    [0.84, 0.86],
    [0.93, 0.52],
    [0.52, 0.45],
  ],
  [
    [0.12, 0.9],
    [0.3, 0.62],
    [0.2, 0.36],
    [0.5, 0.1],
    [0.74, 0.32],
    [0.62, 0.58],
    [0.3, 0.62],
    [0.62, 0.58],
    [0.92, 0.8],
  ],
  [
    [0.08, 0.5],
    [0.32, 0.4],
    [0.55, 0.5],
    [0.72, 0.24],
    [0.94, 0.12],
    [0.72, 0.24],
    [0.55, 0.5],
    [0.66, 0.78],
    [0.45, 0.94],
  ],
] as const;

const constellation: Art = (s, area, quiet) => {
  const { colors, u } = s;
  if (!quiet) stars(s, { x: 0, y: 0, w: s.w, h: s.h }, 44);
  hush(s, quiet, 0.5);
  const drift = noise(s.realMs / 4200, s.seed) * 10 * u;
  const figure = FIGURES[Math.floor(s.random("figure")() * FIGURES.length)]!;
  const points = figure.map(([px, py]) => ({
    x: area.x + area.w * px + drift,
    y: area.y + area.h * py,
  }));
  points.slice(1).forEach((to, i) => {
    line(s, [points[i]!, to], {
      color: alpha(colors.accent, 0.75),
      width: 2.6 * u,
      progress: s.grow(200 + i * 210, 500),
      rough: 0,
    });
  });
  points.forEach((at, i) => {
    const size = (i % 3 === 0 ? 13 : 8) * u * s.grow(120 + i * 210, 500);
    disc(s, at.x, at.y, size * 2.6, alpha(colors.accent, 0.16 + 0.08 * noise(s.realMs / 700, i)));
    disc(s, at.x, at.y, size, colors.ink);
  });
};

// Cut paper.

const paperSea: Art = (s, area, quiet) => {
  const { ctx, colors, h, u } = s;
  const { x, r } = middle(area);
  const night = isDark(colors.bg);
  const water = (part: number) => mix(colors.bg, night ? colors.accent2 : colors.accent2, part);
  const wave = (base: number, tall: number, color: string, k: number) => {
    const rise = (1 - s.arrive(k * 90, 700)) * 0.12 * h;
    const long = 250 * u;
    const slide = ((s.realMs / 1000) * (10 + k * 9) * u * (k % 2 ? -1 : 1)) % long;
    const path = (lift: number) => {
      ctx.beginPath();
      ctx.moveTo(-long * 2, h + 20);
      for (let px = -long * 2; px < s.w + long; px += long) {
        ctx.lineTo(px + slide, h * base + rise - lift);
        ctx.quadraticCurveTo(
          px + slide + long / 2,
          h * base + rise + tall * h - lift,
          px + slide + long,
          h * base + rise - lift,
        );
      }
      ctx.lineTo(s.w + long * 2, h + 20);
      ctx.closePath();
      ctx.fill();
    };
    ctx.fillStyle = "rgba(40,20,50,0.13)";
    path(5 * u);
    ctx.fillStyle = color;
    path(0);
  };
  if (quiet) {
    // Tall frames have a lot of room under their words.
    const up = s.pick(0, 0.08, 0);
    wave(0.965 - up, 0.02, water(0.4), 0);
    wave(0.98 - up / 2, 0.018, water(0.8), 1);
    return;
  }
  const low = s.shape === "tall" ? 0.84 : 0.8;
  wave(low - 0.07, 0.03, water(0.35), 0);
  // The boat rocks behind the nearest waves.
  const p = s.arrive(260, 900);
  const size = r * 0.62;
  ctx.save();
  ctx.translate(x, h * (low + 0.01) + Math.sin(s.realMs / 700) * 9 * u + (1 - p) * r);
  ctx.rotate(Math.sin(s.realMs / 900) * 0.045);
  const sail = (points: [number, number][], color: string) =>
    shape(
      s,
      points.map(([a, b]) => ({ x: a * size, y: b * size })),
      color,
    );
  fillBox(ctx, { x: -7 * u, y: -size * 1.35, w: 14 * u, h: size * 1.35 }, colors.ink);
  sail(
    [
      [0.05, -1.32],
      [0.78, -0.3],
      [0.05, -0.3],
    ],
    colors.accent,
  );
  sail(
    [
      [-0.06, -1.08],
      [-0.06, -0.3],
      [-0.56, -0.3],
    ],
    colors.surface,
  );
  sail(
    [
      [-0.78, -0.2],
      [0.92, -0.2],
      [0.62, 0.24],
      [-0.52, 0.24],
    ],
    colors.ink,
  );
  ctx.restore();
  wave(low, 0.035, water(0.65), 1);
  wave(low + 0.08, 0.04, water(1), 2);
};

const balloon: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const { x, y, r } = middle(area);
  const seconds = s.realMs / 1000;
  if (quiet) {
    cloud(s, x - seconds * 3 * u, y + r * 0.2, r * 0.8, alpha(colors.surface, 0.8));
    return;
  }
  cloud(s, x + r * 0.75 - seconds * 6 * u, y - r * 0.55, r * 0.42, colors.surface);
  const p = s.arrive(0, 1100);
  const size = r * 0.56;
  const at = {
    x: x - r * 0.1 + noise(s.realMs / 2600, s.seed) * r * 0.05,
    y: y - r * 0.2 + (1 - p) * r * 1.6 - seconds * 4 * u,
  };
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(noise(s.realMs / 2300, s.seed + 2) * 0.04);
  const skin = () => {
    ctx.beginPath();
    ctx.arc(0, 0, size, Math.PI * 0.86, Math.PI * 0.14);
    ctx.quadraticCurveTo(size * 0.62, size * 0.86, size * 0.2, size * 1.24);
    ctx.lineTo(-size * 0.2, size * 1.24);
    ctx.quadraticCurveTo(-size * 0.62, size * 0.86, Math.cos(Math.PI * 0.86) * size, size * 0.43);
    ctx.closePath();
  };
  skin();
  ctx.fillStyle = colors.accent;
  ctx.fill();
  ctx.save();
  ctx.clip();
  [0.62, 0.22].forEach((part, i) => {
    ctx.beginPath();
    ctx.ellipse(0, size * 0.12, size * part, size * 1.25, 0, 0, TURN);
    ctx.fillStyle = i ? colors.accent2 : colors.surface;
    ctx.fill();
  });
  ctx.restore();
  for (const side of [-1, 1])
    line(
      s,
      [
        { x: side * size * 0.17, y: size * 1.22 },
        { x: side * size * 0.13, y: size * 1.56 },
      ],
      { color: colors.ink, width: 5 * u, rough: 0 },
    );
  const basket = { x: -size * 0.17, y: size * 1.54, w: size * 0.34, h: size * 0.25 };
  fillBox(ctx, basket, colors.ink, 10 * u);
  ctx.restore();
  cloud(s, x - r * 0.62 + seconds * 9 * u, y + r * 0.62, r * 0.62, colors.surface);
  cloud(
    s,
    x + r * 0.6 - seconds * 5 * u,
    y + r * 0.98,
    r * 0.52,
    mix(colors.surface, colors.bg, 0.4),
  );
};

const woods: Art = (s, area, quiet) => {
  const { ctx, colors, h, u } = s;
  const { x, y, r } = middle(area);
  if (!quiet) disc(s, x - r * 0.1, y - r * 0.25, r * 0.62 * s.arrive(0, 800), colors.surface);
  const next = s.random("woods");
  const rows = quiet ? 1 : 3;
  for (let row = 0; row < rows; row++) {
    const color = mix(colors.bg, colors.accent2, quiet ? 0.45 : [0.4, 0.7, 1][row]!);
    const base = h * (quiet ? s.pick(1.01, 0.94, 1.01) : 0.88 + row * 0.055);
    const gap = (quiet ? 90 : 150 + row * 40) * u;
    for (let px = gap * -0.5; px < s.w + gap; px += gap) {
      const tall = (quiet ? s.pick(62, 130, 62) : 190 + row * 24) * u * (0.72 + next() * 0.5);
      const centre = px + (next() - 0.5) * gap * 0.5;
      // The wood opens towards the words and closes around the artwork.
      const near = quiet ? 1 : clamp01(1.25 - Math.abs(centre - x) / (s.w * 0.62));
      const height = tall * (0.45 + 0.75 * near) * s.arrive(row * 120 + next() * 260, 620);
      if (height <= 0) continue;
      const lean = noise(s.realMs / 1900 + px, row) * 4 * u;
      fillBox(ctx, { x: centre - 5 * u, y: base - 8 * u, w: 10 * u, h: 40 * u }, colors.ink);
      for (const [from, to, wide] of [
        [0, 0.55, 0.3],
        [0.28, 0.8, 0.23],
        [0.56, 1, 0.16],
      ] as const)
        shape(
          s,
          [
            { x: centre - height * wide, y: base - height * from },
            { x: centre + lean * to, y: base - height * to },
            { x: centre + height * wide, y: base - height * from },
          ],
          mix(color, colors.bg, (1 - to) * 0.25),
        );
    }
    hill(s, base + 14 * u, 20 * u, color, s.seed + row);
  }
};

const village: Art = (s, area, quiet) => {
  const { ctx, colors, h, u } = s;
  const { x, r } = middle(area);
  if (quiet) {
    const base = s.pick(0.975, 0.92, 0.975);
    hill(s, h * base, h * (1.005 - base), mix(colors.bg, colors.accent2, 0.5), s.seed + 5);
    return;
  }
  const seconds = s.realMs / 1000;
  cloud(s, x + r * 0.5 - seconds * 6 * u, area.y + area.h * 0.18, r * 0.4, colors.surface);
  hill(s, h * 0.84, h * 0.12, mix(colors.bg, colors.accent2, 0.4), s.seed + 1, seconds * 4 * u);
  const ground = h * 0.86;
  (
    [
      [-0.72, 0.42, 0.44, colors.surface, colors.accent],
      [-0.2, 0.4, 0.72, colors.accent2, colors.ink],
      [0.26, 0.5, 0.5, colors.surface, colors.accent],
      [0.78, 0.34, 0.6, colors.accent, colors.ink],
    ] as const
  ).forEach(([at, wide, tall, wall, roof], i) => {
    const p = s.arrive(140 + i * 130, 620);
    if (p <= 0) return;
    const w = r * wide;
    const height = r * tall * p;
    const left = x + at * r - w / 2;
    const top = ground - height;
    if (i === 1)
      for (let k = 0; k < 4; k++) {
        const up = (seconds / 4 + k / 4) % 1;
        const puff = { x: left + w * 0.76 + up * 40 * u, y: top - r * (0.3 + up * 0.5) };
        disc(s, puff.x, puff.y, (10 + up * 24) * u, alpha(colors.surface, (1 - up) * p));
      }
    if (i === 1)
      fillBox(ctx, { x: left + w * 0.68, y: top - r * 0.27, w: w * 0.14, h: r * 0.3 }, colors.ink);
    fillBox(ctx, { x: left, y: top, w, h: height + 60 * u }, wall);
    shape(
      s,
      [
        { x: left - w * 0.13, y: top },
        { x: left + w / 2, y: top - r * 0.27 * p },
        { x: left + w * 1.13, y: top },
      ],
      roof,
    );
    const light = mix(colors.bg, "#ffd36b", 0.75);
    for (const side of [0.2, 0.58])
      fillBox(
        ctx,
        { x: left + w * side, y: top + height * 0.2, w: w * 0.22, h: w * 0.26 * p },
        i % 2 ? light : colors.ink,
        6 * u,
      );
  });
  hill(s, h * 0.92, h * 0.09, mix(colors.bg, colors.accent2, 0.75), s.seed + 2, seconds * 8 * u);
  hill(s, h * 0.98, h * 0.06, colors.accent2, s.seed + 4, seconds * 14 * u);
};

// Ink.

const star = (x: number, y: number, r: number, points: number, inner: number, turn: number) =>
  Array.from({ length: points * 2 }, (_, i) =>
    around(x, y, i % 2 ? r * inner : r, turn + (i / (points * 2)) * TURN),
  );

const splat: Art = (s, area, quiet) => {
  const { colors } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.16);
  const p = s.arrive(0, 420);
  if (p <= 0) return;
  const next = s.random("splat");
  const lobes = 13;
  const outline: Point[] = [];
  for (let i = 0; i < lobes; i++) {
    const angle = (i / lobes) * TURN;
    const far = r * (0.62 + next() * 0.32) * p;
    const thin = 0.09 + next() * 0.05;
    // A narrow neck and a round end, then back to the middle.
    outline.push(around(x, y, r * 0.42 * p, angle - TURN / lobes / 2));
    for (const [part, side] of [
      [0.72, -thin],
      [0.95, -thin * 1.15],
      [1, 0],
      [0.95, thin * 1.15],
      [0.72, thin],
    ] as const)
      outline.push(around(x, y, far * part, angle + side));
    const drop = r * (0.03 + next() * 0.05);
    const place = around(x, y, far + r * (0.1 + next() * 0.12), angle);
    disc(s, place.x, place.y, drop * p, i % 3 ? colors.accent2 : colors.accent);
  }
  shape(s, outline, colors.accent2, colors.ink, 9 * s.u);
  halftone(s, x, y, r * 0.44 * p, colors.ink, 0.6);
};

const bolts: Art = (s, area, quiet) => {
  const { ctx, colors, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.2);
  const bolt = (cx: number, cy: number, size: number, fill: string, at: number, tilt: number) => {
    const p = s.arrive(at, 420);
    if (p <= 0) return;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt + noise(Math.floor(s.realMs / 260), at) * 0.03);
    ctx.scale(p, p);
    shape(
      s,
      [
        [0.12, -1],
        [-0.46, 0.12],
        [-0.06, 0.12],
        [-0.26, 1],
        [0.5, -0.24],
        [0.08, -0.24],
        [0.44, -1],
      ].map(([a, b]) => ({ x: a! * size, y: b! * size })),
      fill,
      colors.ink,
      11 * u,
    );
    ctx.restore();
  };
  bolt(x + r * 0.45, y + r * 0.3, r * 0.56, colors.accent2, 220, 0.3);
  bolt(x - r * 0.22, y - r * 0.1, r * 0.86, colors.accent, 0, -0.12);
  for (const [dx, dy, size, k] of [
    [0.55, -0.68, 0.17, 1],
    [-0.78, 0.62, 0.13, 2],
    [0.05, 0.86, 0.1, 3],
  ] as const) {
    const p = s.arrive(320 + k * 90, 380);
    if (p > 0)
      shape(
        s,
        star(x + dx * r, y + dy * r, size * r * p, 5, 0.46, s.realMs / 5000 + k),
        colors.surface,
        colors.ink,
        7 * u,
      );
  }
};

const spiral: Art = (s, area, quiet) => {
  const { colors, u } = s;
  const { x, y, r } = middle(area);
  hush(s, quiet, 0.2);
  const turn = s.realMs / 7000;
  const path = (off: number) =>
    Array.from({ length: 110 }, (_, i) =>
      around(x, y, (r * 0.92 * i) / 109, i * 0.21 + turn + off),
    );
  const p = s.grow(0, 1500);
  line(s, path(0), { color: colors.accent2, width: 62 * u, progress: p, rough: 0.6 });
  line(s, path(Math.PI), { color: colors.accent, width: 30 * u, progress: p, rough: 0.6 });
  line(s, path(0.55), { color: colors.ink, width: 8 * u, progress: p, rough: 1.4 });
};

const doodles: Art = (s, area, quiet) => {
  const { colors, u } = s;
  const { r } = middle(area);
  hush(s, quiet, 0.22);
  const ink = { color: colors.ink, width: 9 * u };
  const next = s.random("doodles");
  const rows = Math.max(2, Math.round(area.h / (r * 0.72)));
  const columns = Math.max(2, Math.round(area.w / (r * 0.72)));
  for (let i = 0; i < rows * columns; i++) {
    const x = area.x + (((i % columns) + 0.5 + (next() - 0.5) * 0.3) / columns) * area.w;
    const y = area.y + ((Math.floor(i / columns) + 0.5 + (next() - 0.5) * 0.3) / rows) * area.h;
    const p = s.arrive(i * 70, 380);
    const size = r * 0.23 * p;
    const turn = noise(Math.floor(s.realMs / 300) * 0.7, i) * 0.12 + next() * 0.6;
    if (p <= 0) continue;
    const kind = (i * 2 + s.seed + Math.floor(i / columns)) % 5;
    const color = i % 2 ? colors.accent : colors.accent2;
    if (kind === 0) shape(s, star(x, y, size * 1.15, 5, 0.46, turn), color, colors.ink);
    else if (kind === 1)
      line(
        s,
        Array.from({ length: 26 }, (_, k) => around(x, y, (size * k) / 25, k * 0.5 + turn)),
        ink,
      );
    else if (kind === 2)
      for (const way of [0.8, 2.37])
        line(s, [around(x, y, size, way + turn), around(x, y, -size, way + turn)], {
          color,
          width: 22 * u,
        });
    else if (kind === 3)
      line(
        s,
        [-1, -0.5, 0, 0.5, 1].map((k, n) => ({
          x: x + k * size * 1.2,
          y: y + (n % 2 ? -size : size) * 0.5,
        })),
        ink,
      );
    else {
      disc(s, x + 6 * u, y + 7 * u, size * 0.8, color);
      line(s, arcPoints(x, y, size * 0.8, turn, turn + TURN), ink);
    }
  }
};

/** More artwork for each look, next to its first one in art.ts. */
export const MORE: Record<Theme["art"], Art[]> = {
  none: [],
  press: [sheets, lens, globe, strips],
  route: [loop, chevrons, blocks, bends],
  botanic: [fern, mushrooms, bough, seeds],
  discs: [arches, waves, tiles, bloom],
  ticks: [scope, gears, meters, draft],
  orbit: [moon, ridges, beam, constellation],
  hills: [paperSea, balloon, woods, village],
  burst: [splat, bolts, spiral, doodles],
};
