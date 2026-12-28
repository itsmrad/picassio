import { cssFont, drawableText } from "@picassio/render/fonts";
import { spaceBetween, visualOrder } from "@picassio/render/layout";
import {
  characters,
  isUnspaced,
  lineWidth,
  splitWords,
  type Word,
  wrapWords,
} from "@picassio/render/lines";
import { textCache } from "@picassio/render/text-cache";
import { alpha, mix, textOn } from "./color.ts";
import { clamp01, EASE } from "./ease.ts";
import { exposed } from "./exposure.ts";
import { line, roundRect } from "./shapes.ts";
import type { Box, Stage } from "./stage.ts";
import type { Enter } from "./theme.ts";
import { type FontStyle, fontFor, isJoinedScript, ROLES, type Role } from "./type.ts";

export interface PlacedWord {
  text: string;
  width: number;
  /** One of the `*starred*` words. */
  strong: boolean;
  x: number;
  line: number;
  index: number;
}

export interface TextOptions {
  role: Role;
  color?: string;
  /** The colour behind the text, when it is not the ground. */
  on?: string;
  align?: "left" | "center" | "right";
  /** Arabic and Hebrew start at the right of their box, unless they must line up with other texts. */
  keepAlign?: boolean;
  valign?: "top" | "middle" | "bottom";
  maxLines?: number;
  /** Overrides the role's largest size, in pixels on a 1080 px short side. */
  max?: number;
  min?: number;
  weight?: number;
  uppercase?: boolean;
  tracking?: number;
  font?: "display" | "text" | "mono";
}

export interface Motion {
  /** Milliseconds. Leave out for text that is there from the start. */
  at?: number;
  enter?: Enter | "none";
  /** What arrives together. */
  by?: "line" | "word" | "block";
  stagger?: number;
  length?: number;
  opacity?: number;
  /** When each word is spoken. Unspoken words wait in the muted colour. */
  wordTimes?: number[];
  prop?: boolean;
}

export interface TextLayout {
  words: PlacedWord[];
  lines: { x: number; width: number }[];
  size: number;
  lineHeight: number;
  /** A word had to be cut in two. */
  broken: boolean;
  /** Exactly around the text. */
  box: Box;
  /** The space it was given. */
  room: Box;
  font: FontStyle;
  options: TextOptions;
  source: string;
}

const MEASURE = 100;

function fontWith(s: Stage, options: TextOptions): FontStyle {
  const byFont = { display: "title", text: "body", mono: "code" } as const;
  const base = fontFor(s.theme, options.font ? byFont[options.font] : options.role);
  return {
    family: base.family,
    weight: options.weight ?? base.weight,
    uppercase: options.uppercase ?? base.uppercase,
    tracking: options.tracking ?? base.tracking,
  };
}

/** `*Starred*` words are the ones to stress. */
function readWords(text: string): (Word & { strong?: boolean })[] {
  let strong = false;
  return [...text.matchAll(/\S+/g)].flatMap(({ 0: word, index: at }, index) => {
    if (!isUnspaced(word)) {
      if (word.startsWith("*")) strong = true;
      const read = { text: word.replaceAll("*", ""), spaceBefore: index > 0, index, strong };
      if (/[^*]\*|\*[^\p{L}\p{N}]*$/u.test(word)) strong = false;
      return read.text ? [read] : [];
    }
    // Without spaces, a star can stand anywhere. One that is never closed stresses nothing.
    return [...word.matchAll(/\*|[^*]+/g)]
      .flatMap(({ 0: part, index: from }) => {
        if (part !== "*") return splitWords(part).map((w) => ({ ...w, index, strong }));
        strong = !strong && text.includes("*", at + from + 1);
        return [];
      })
      .map((w, i) => ({ ...w, spaceBefore: i === 0 && index > 0 }));
  });
}

/** Whether a text starts at the right. */
export const RTL = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u;
const layouts = textCache<TextLayout>(800);

/** Whether this is the canvas of lint, which draws nothing. */
export const guessesWidths = (ctx: CanvasRenderingContext2D) => "guessesWidths" in ctx;

/** Finds the largest size that fits the box, and places every word. */
export function layout(s: Stage, value: string, room: Box, options: TextOptions): TextLayout {
  const text = drawableText(value);
  const font = fontWith(s, options);
  // Lint guesses widths, and its guesses must not reach a real canvas.
  const guessed = guessesWidths(s.ctx);
  const key = JSON.stringify([text, room, options, font, s.u, s.region, guessed]);
  return layouts(key, () => fit(s, text, room, options, font));
}

function fit(s: Stage, text: string, room: Box, options: TextOptions, font: FontStyle): TextLayout {
  const { ctx } = s;
  const role = ROLES[options.role];
  if (isJoinedScript(text)) Object.assign(font, { tracking: 0, uppercase: false });
  const words = readWords(font.uppercase ? text.toUpperCase() : text);
  ctx.save();
  ctx.font = cssFont(text, font.family, font.weight, MEASURE, s.region);
  ctx.letterSpacing = `${font.tracking * MEASURE}px`;
  ctx.textRendering = "geometricPrecision";
  const widths = new Map<string, number>();
  const measure = (value: string) => {
    let width = widths.get(value);
    if (width === undefined) {
      width = ctx.measureText(value).width;
      widths.set(value, width);
    }
    return width;
  };
  const space = measure("a b") - measure("ab");
  const lineScale = isJoinedScript(text) ? Math.max(1.3, role.line) : role.line;
  const maxLines = options.maxLines ?? 99;
  const width = room.w * 0.985;
  const widest = Math.max(1, ...words.map((word) => measure(word.text))) / MEASURE;
  const smallest = 22 * s.u;
  const wrapAt = (size: number) => wrapWords(words, (width / size) * MEASURE, measure, space);

  const largest = Math.min((options.max ?? role.max) * s.u, room.h / lineScale);
  // The longest word sets the size. Only one that would be too small to see is broken.
  let size = Math.min(largest, Math.max((width / widest) * 0.999, Math.min(largest, smallest)));
  let rows = wrapAt(size);
  while (size > 1 && (rows.length > maxLines || rows.length * lineScale * size > room.h * 1.01)) {
    size *= 0.965;
    rows = wrapAt(size);
  }
  ctx.restore();

  const lineHeight = size * lineScale;
  const rtl = RTL.test(text);
  const turned = rtl && options.align !== "center" && !options.keepAlign;
  const align = turned ? "right" : (options.align ?? "left");
  const placed: PlacedWord[] = [];
  const lines = rows.map((row, line) => {
    const total = (lineWidth(row, space) * size) / MEASURE;
    const free = room.w - total;
    const left = room.x + (align === "left" ? 0 : align === "right" ? free : free / 2);
    let x = left;
    const visual = visualOrder(row, rtl);
    const starts = new Map<Word, number>();
    visual.forEach((word, i) => {
      if (i > 0 && spaceBetween(visual[i - 1]!, word, row)) x += (space * size) / MEASURE;
      starts.set(word, x);
      x += (word.width * size) / MEASURE;
    });
    // Reading order, which is what entrances and spoken words follow.
    for (const word of row)
      placed.push({
        text: word.text,
        width: (word.width * size) / MEASURE,
        strong: (word as { strong?: boolean }).strong ?? false,
        x: starts.get(word)!,
        line,
        index: placed.length,
      });
    return { x: left, width: total };
  });
  const height = lines.length * lineHeight;
  const valign = options.valign ?? "top";
  const y =
    valign === "top"
      ? room.y
      : valign === "bottom"
        ? room.y + room.h - height
        : room.y + (room.h - height) / 2;
  const left = Math.min(room.x + room.w, ...lines.map((l) => l.x));
  const right = Math.max(left, ...lines.map((l) => l.x + l.width));
  return {
    words: placed,
    lines,
    size,
    lineHeight,
    broken: placed.length > words.length,
    box: { x: left, y, w: right - left, h: height },
    room,
    font,
    options,
    source: text,
  };
}

/** Where line `index` sits. Capitals are centred in the line box. */
export const baseline = (l: TextLayout, index: number) =>
  l.box.y + l.lineHeight * index + l.lineHeight / 2 + l.size * 0.35;

/** Where the line under a figure may start. In some typefaces 3, 4, 5, 7, and 9 hang below their line. */
export function under(s: Stage, l: TextLayout): number {
  const { ctx } = s;
  ctx.save();
  ctx.font = cssFont(l.source, l.font.family, l.font.weight, l.size);
  // Lint's canvas knows widths only.
  const tail = ctx.measureText("34579").actualBoundingBoxDescent ?? 0;
  ctx.restore();
  return baseline(l, l.lines.length - 1) + tail;
}

const STAGGER = { line: 110, word: 60, block: 0 };
const LENGTH: Record<Enter, number> = {
  mask: 620,
  wipe: 480,
  slide: 520,
  stamp: 170,
  type: 0,
  fade: 520,
  pop: 460,
};

/** Milliseconds from `at` until the whole text has landed. */
export function landing(s: Stage, l: TextLayout, motion: Motion): number {
  const enter = motion.enter ?? s.enterStyle();
  if (enter === "none") return 0;
  if (enter === "type") return typingMs(l);
  const by = motion.by ?? "line";
  const units = by === "line" ? l.lines.length : by === "word" ? l.words.length : 1;
  const stagger = motion.stagger ?? STAGGER[by];
  return s.after((units - 1) * stagger + (motion.length ?? LENGTH[enter]) * 0.7);
}

const typingMs = (l: TextLayout) =>
  Math.min(1500, l.words.reduce((sum, w) => sum + characters(w.text).length + 1, 0) * 34);

export function drawLayout(s: Stage, l: TextLayout, motion: Motion = {}): TextLayout {
  const { ctx } = s;
  const at = motion.at ?? -Infinity;
  if (s.t < at || !l.words.length) return l;
  const color = l.options.color ?? s.colors.ink;
  const opacity = motion.opacity ?? 1;
  record(s, l, color, motion, opacity);
  if (opacity <= 0.01) return l;

  ctx.save();
  ctx.font = cssFont(l.source, l.font.family, l.font.weight, l.size, s.region);
  ctx.letterSpacing = `${l.font.tracking * l.size}px`;
  ctx.textRendering = "geometricPrecision";
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  // Without it a full stop lands on the wrong side of an Arabic word.
  ctx.direction = RTL.test(l.source) ? "rtl" : "ltr";
  const enter = at === -Infinity ? "none" : (motion.enter ?? s.enterStyle());
  const emphasisAt = at === -Infinity ? -Infinity : at + landing(s, l, motion) + s.after(120);
  const stressed = l.words.some((w) => w.strong);
  const marked = s.grow(emphasisAt, 420);
  if (stressed) drawEmphasis(s, l, marked, opacity, "under");
  if (enter === "type") typeWords(s, l, at, color, opacity, emphasisAt);
  else
    for (const word of l.words) drawWord(s, l, word, enter, at, motion, color, opacity, emphasisAt);
  if (stressed) drawEmphasis(s, l, marked, opacity, "over");
  ctx.restore();
  return l;
}

/** Lays out and draws in one go. */
export function text(
  s: Stage,
  value: string | undefined,
  room: Box,
  options: TextOptions,
  motion?: Motion,
): TextLayout {
  return drawLayout(s, layout(s, value ?? "", room, options), motion);
}

/** The colour of a word whose stress has come in as far as `p`. */
export function wordColor(s: Stage, word: PlacedWord, base: string, p: number): string {
  if (!word.strong) return base;
  const { colors } = s;
  switch (s.theme.emphasis) {
    case "plate":
      return p > 0.45 ? colors.onAccent : base;
    case "marker":
      return p > 0.45 ? markerInk(s) : base;
    case "color":
    case "bracket":
    case "underline":
      return p <= 0 ? base : mix(base, colors.accentText, p);
    default:
      return base;
  }
}

/** The marker is the brighter of the two accents, with dark text on it. */
const markerColor = (s: Stage) => (s.ground === "accent" ? s.colors.surface : MARKER(s));
const MARKER = (s: Stage) => {
  const { accent, accent2 } = s.colors;
  const sum = (hex: string) =>
    Number.parseInt(hex.slice(1, 3), 16) + Number.parseInt(hex.slice(3, 5), 16);
  return sum(accent) > sum(accent2) ? accent : accent2;
};
const markerInk = (s: Stage) => textOn(markerColor(s));

function drawWord(
  s: Stage,
  l: TextLayout,
  word: PlacedWord,
  enter: Enter | "none",
  at: number,
  motion: Motion,
  base: string,
  opacity: number,
  emphasisAt: number,
) {
  const { ctx } = s;
  const y = baseline(l, word.line);
  const by = motion.by ?? "line";
  const unit = by === "line" ? word.line : by === "word" ? word.index : 0;
  const start = at + s.after(unit * (motion.stagger ?? STAGGER[by]));
  let color = wordColor(s, word, base, s.grow(emphasisAt, 300));
  const shown = opacity;
  if (motion.wordTimes) {
    const spoken = s.progress((motion.wordTimes[word.index] ?? 0) - 60, 160);
    color = mix(mix(s.colors.bg, s.colors.muted, 0.55), color, spoken);
  }
  const paint = ({ x, dy, scale, shown: visible, clipTo }: Pose, share: number) => {
    const seen = visible * shown * share;
    ctx.save();
    if (clipTo) {
      ctx.beginPath();
      ctx.rect(clipTo.x, clipTo.y, clipTo.w, clipTo.h);
      ctx.clip();
    }
    if (scale !== 1) {
      // The whole line grows from its own middle, so words keep their spacing.
      const line = l.lines[word.line]!;
      const cx = by === "word" ? word.x + word.width / 2 : line.x + line.width / 2;
      const cy = y - l.size * 0.35;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
    }
    if (word.strong && s.theme.emphasis === "offset") {
      const p = s.grow(emphasisAt, 260);
      if (p > 0) {
        ctx.fillStyle = alpha(s.ground === "accent" ? s.colors.surface : s.colors.accent2, seen);
        const shift = l.size * 0.055 * p;
        ctx.fillText(word.text, x + shift, y + dy + shift);
        color = mix(base, s.colors.accentText, p);
      }
    }
    ctx.fillStyle = seen >= 1 ? color : alpha(color, seen);
    ctx.fillText(word.text, x, y + dy);
    ctx.restore();
  };
  exposed(
    s,
    (stage) => poseOf(stage, l, word, enter, start, motion.length),
    (a, b) => Math.hypot(b.x - a.x, b.dy - a.dy) + Math.abs(b.scale - a.scale) * word.width,
    paint,
  );
}

interface Pose {
  x: number;
  dy: number;
  scale: number;
  shown: number;
  clipTo: Box | null;
}

/** Where a word is on its way in. null before it starts. */
function poseOf(
  s: Stage,
  l: TextLayout,
  word: PlacedWord,
  enter: Enter | "none",
  start: number,
  given?: number,
): Pose | null {
  const pose: Pose = { x: word.x, dy: 0, scale: 1, shown: 1, clipTo: null };
  if (enter === "none") return pose;
  const y = baseline(l, word.line);
  const length = given ?? LENGTH[enter];
  const p = s.progress(start, length);
  if (p <= 0) return null;
  if (s.arrive(start, length) === 1) return pose;
  const settle = 1 - s.arrive(start, length);
  const out = s.soft ? s.grow(start, length) : EASE.out(p);
  const quick = clamp01(p * 2.5);
  if (enter === "mask") {
    pose.dy = l.lineHeight * 1.05 * (1 - out);
    pose.clipTo = {
      x: word.x - l.size,
      y: y - l.size,
      w: word.width + l.size * 2,
      h: l.size * 1.34,
    };
  } else if (enter === "slide") {
    pose.x -= 90 * s.u * settle;
    pose.shown = quick;
  } else if (enter === "pop") {
    pose.scale = 1 - 0.35 * settle;
    pose.dy = l.size * 0.22 * settle;
    pose.shown = quick;
  } else if (enter === "stamp") pose.scale = 1 + 0.22 * (1 - out);
  else if (enter === "fade") {
    pose.shown = EASE.soft(p);
    pose.dy = 10 * s.u * (1 - EASE.soft(p));
  } else if (enter === "wipe") {
    const line = l.lines[word.line]!;
    const edge = line.width * 1.04 * (s.soft ? out : EASE.inOut(p));
    pose.clipTo = {
      x: line.x - l.size * 0.1,
      y: y - l.size * 1.1,
      w: edge + l.size * 0.1,
      h: l.size * 1.6,
    };
  }
  return pose;
}

/** Letters appear one by one behind a block cursor. */
function typeWords(
  s: Stage,
  l: TextLayout,
  at: number,
  base: string,
  opacity: number,
  emphasisAt: number,
) {
  const { ctx } = s;
  const total = l.words.reduce((sum, w) => sum + characters(w.text).length + 1, 0);
  let left = Math.floor((total * (s.t - at)) / Math.max(1, typingMs(l)));
  let cursor: { x: number; line: number } | null = null;
  for (const word of l.words) {
    if (left <= 0) break;
    const letters = characters(word.text);
    const part = left >= letters.length ? word.text : letters.slice(0, left).join("");
    const color = wordColor(s, word, base, s.grow(emphasisAt, 300));
    ctx.fillStyle = opacity >= 1 ? color : alpha(color, opacity);
    ctx.fillText(part, word.x, baseline(l, word.line));
    const width = part === word.text ? word.width : ctx.measureText(part).width;
    cursor = { x: word.x + width, line: word.line };
    left -= letters.length + 1;
  }
  const done = s.t - at - typingMs(l);
  if (cursor && done < 900 && (done < 0 || Math.floor(done / 300) % 2 === 1)) {
    ctx.fillStyle = alpha(s.colors.accent, opacity);
    ctx.fillRect(
      cursor.x + l.size * 0.12,
      baseline(l, cursor.line) - l.size * 0.78,
      l.size * 0.5,
      l.size * 0.9,
    );
  }
}

/** Marks behind or around stressed words, one per run of words on a line. */
export function drawEmphasis(
  s: Stage,
  l: TextLayout,
  p: number,
  opacity: number,
  layer: "under" | "over",
) {
  const style = s.theme.emphasis;
  const isUnder = style === "marker" || style === "plate";
  if ((layer === "under") !== isUnder) return;
  if (p <= 0 || style === "color" || style === "offset") return;
  const { ctx, colors } = s;
  const runs: { x: number; right: number; line: number }[] = [];
  let previous = -2;
  for (const word of l.words) {
    if (!word.strong) continue;
    const run = runs.at(-1);
    if (run && run.line === word.line && previous === word.index - 1) {
      // Arabic words follow each other to the left.
      run.x = Math.min(run.x, word.x);
      run.right = Math.max(run.right, word.x + word.width);
    } else runs.push({ x: word.x, right: word.x + word.width, line: word.line });
    previous = word.index;
  }
  for (const run of runs) {
    const y = baseline(l, run.line);
    const width = run.right - run.x;
    if (style === "underline") {
      line(
        s,
        [
          { x: run.x, y: y + l.size * 0.17 },
          { x: run.x + width * 0.5, y: y + l.size * 0.13 },
          { x: run.right, y: y + l.size * 0.16 },
        ],
        {
          color: alpha(colors.accent, opacity),
          width: Math.max(3 * s.u, l.size * 0.06),
          progress: p,
        },
      );
    } else if (style === "bracket") {
      ctx.fillStyle = alpha(colors.accent, opacity * p);
      const gap = l.size * (0.1 + 0.2 * (1 - p));
      const thick = Math.max(2 * s.u, l.size * 0.055);
      const top = y - l.size * 0.84;
      const tall = l.size * 1.06;
      for (const [x, way] of [
        [run.x - gap, 1],
        [run.right + gap, -1],
      ] as const) {
        ctx.fillRect(x - thick / 2, top, thick, tall);
        ctx.fillRect(way > 0 ? x : x - l.size * 0.14, top, l.size * 0.14, thick);
        ctx.fillRect(way > 0 ? x : x - l.size * 0.14, top + tall - thick, l.size * 0.14, thick);
      }
    } else {
      const pad = l.size * (style === "plate" ? 0.13 : 0.08);
      const box = {
        x: run.x - pad,
        y: y - l.size * (style === "plate" ? 0.84 : 0.7),
        w: (width + pad * 2) * p,
        h: l.size * (style === "plate" ? 1.1 : 0.84),
      };
      ctx.fillStyle = alpha(style === "plate" ? colors.accent : markerColor(s), opacity);
      if (style === "plate")
        roundRect(ctx, box, Math.min(s.theme.shape.radius * s.u, l.size * 0.16));
      else {
        // A marker stroke is never quite level.
        ctx.beginPath();
        ctx.moveTo(box.x, box.y + l.size * 0.05);
        ctx.lineTo(box.x + box.w, box.y);
        ctx.lineTo(box.x + box.w + l.size * 0.05, box.y + box.h - l.size * 0.04);
        ctx.lineTo(box.x - l.size * 0.03, box.y + box.h);
        ctx.closePath();
      }
      ctx.fill();
    }
  }
}

/** Tells lint about a text, whether or not it is drawn by `drawLayout`. */
export function record(s: Stage, l: TextLayout, color: string, motion: Motion, opacity: number) {
  s.records?.push({
    text: l.source.replaceAll("*", ""),
    role: l.options.role,
    size: l.size / s.u,
    minSize: l.options.min ?? ROLES[l.options.role].min,
    box: l.room,
    ink: l.box,
    color,
    on: l.options.on ?? s.colors.bg,
    opacity: opacity * s.staying,
    broken: l.broken,
    prop: motion.prop ?? false,
  });
}
