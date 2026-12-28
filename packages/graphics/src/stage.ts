import type { Region } from "@picassio/render/east";
import { contrast, mix } from "./color.ts";
import { clamp01, EASE, hash, overshoot, random } from "./ease.ts";
import { type Enter, type Ground, type Palette, paletteFor, type Theme } from "./theme.ts";
import type { Role } from "./type.ts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A decoded image or video frame, with its natural size. */
export interface Picture {
  source: CanvasImageSource;
  width: number;
  height: number;
}

/** When someone speaks, for mouths. Times are milliseconds from the start of the clip. */
export interface Speech {
  words?: { startMs: number; endMs: number; text?: string }[];
  /** Loudness from 0 to 1, one value every `stepMs`. */
  loudness?: number[];
  stepMs?: number;
}

/** What lint needs to know about each text drawn. */
export interface TextRecord {
  text: string;
  role: Role;
  size: number;
  minSize: number;
  box: Box;
  ink: Box;
  color: string;
  on: string;
  opacity: number;
  /** A word had to be cut in two to fit. */
  broken: boolean;
  /** Text that belongs to a picture, such as a sign or a chat mock-up. */
  prop: boolean;
}

export interface StageInput {
  ctx: CanvasRenderingContext2D;
  theme: Theme;
  colors: Palette;
  ground: Ground;
  localMs: number;
  durationMs: number;
  leavesAtMs: number;
  width: number;
  height: number;
  seed: number;
  look: number;
  variant: string;
  captions: boolean;
  rtl: boolean;
  /** Soft landings and blur on what moves fast. Graphics from before that keep their movement. */
  soft: boolean;
  region?: Region;
  beats?: number[];
  speech?: Speech;
  image?: (id: string) => Picture | null;
  records?: TextRecord[];
}

/** The first item is on its way by now. */
const OPENING_MS = 500;

/** A soft landing is mostly there after half its length, so it may take longer. */
const SOFT_LENGTH = 1.25;
/** How far lively themes go past the place where something lands. */
const OVERSHOOT: Partial<Record<Theme["motion"]["ease"], number>> = { back: 0.05, spring: 0.08 };

/** The last moments of a clip, when its words and artwork leave. */
export const EXIT_MS = 250;

/** One frame of one graphic: where things may go, what time it is, and the look to draw in. */
export class Stage {
  readonly soft;
  readonly ctx;
  readonly theme;
  readonly colors;
  readonly ground;
  readonly durationMs;
  readonly w;
  readonly h;
  readonly seed;
  readonly look;
  readonly variant;
  readonly speech;
  readonly records;
  /** Milliseconds since the clip started, held between drawings when the theme is stepped. */
  readonly t: number;
  /** Real time, for sliding images and counting. */
  readonly realMs: number;
  /** One pixel on a 1080 px short side. */
  readonly u: number;
  readonly shape: "wide" | "tall" | "square";
  /** Text stays inside this box. */
  safe: Box;
  /** The captions of the video are drawn over this graphic. */
  readonly captions: boolean;
  /** The words are read from right to left, so what runs along with them is mirrored. */
  readonly rtl: boolean;
  readonly region;
  /** 1 until the clip's last moments, then down to 0. */
  readonly staying: number;
  private readonly leavesInMs;
  /** Drawn over other footage. */
  readonly overlay: boolean;
  private readonly beats;
  private readonly findImage;

  constructor(input: StageInput) {
    this.soft = input.soft;
    this.ctx = input.ctx;
    this.theme = input.theme;
    this.colors = input.colors;
    this.ground = input.ground;
    this.durationMs = Math.max(1, input.durationMs);
    this.w = input.width;
    this.h = input.height;
    this.seed = input.seed;
    this.look = input.look;
    this.variant = input.variant;
    this.speech = input.speech;
    this.records = input.records;
    this.beats = input.beats;
    this.findImage = input.image;
    this.overlay = input.ground === "none";
    this.realMs = Math.max(0, Math.min(input.localMs, this.durationMs));
    // Held drawings look like dropped frames when large type moves.
    const step = this.soft ? undefined : this.theme.motion.stepFps;
    this.t = step ? (Math.floor((this.realMs * step) / 1000 + 1e-6) * 1000) / step : this.realMs;
    this.u = Math.min(this.w, this.h) / 1080;
    const ratio = this.w / this.h;
    this.shape = ratio > 1.2 ? "wide" : ratio < 0.85 ? "tall" : "square";
    this.captions = input.captions;
    this.rtl = input.rtl;
    this.region = input.region;
    this.leavesInMs = input.leavesAtMs - input.localMs;
    this.staying = clamp01(this.leavesInMs / Math.min(EXIT_MS, this.durationMs / 6));
    this.safe = this.safeBox(input.captions);
  }

  /** Clear of phone buttons in tall video, and of captions when there are any. */
  private safeBox(captions: boolean): Box {
    const { w, h } = this;
    if (this.shape === "tall")
      return { x: w * 0.085, y: h * 0.125, w: w * 0.81, h: h * (captions ? 0.585 : 0.655) };
    const side = this.shape === "wide" ? 0.055 : 0.07;
    return {
      x: w * side,
      y: h * 0.075,
      w: w * (1 - side * 2),
      h: h * ((captions ? 0.765 : 0.925) - 0.075),
    };
  }

  pick<T>(wide: T, tall: T, square: T = tall): T {
    return this.shape === "wide" ? wide : this.shape === "tall" ? tall : square;
  }

  /** Progress from 0 to 1 of something that starts at `atMs`. Lengths follow the theme's tempo. */
  progress(atMs: number, lengthMs: number): number {
    return clamp01((this.t - atMs) / (lengthMs * this.theme.motion.tempo));
  }

  /** Eased arrival in the theme's own style. May pass 1 before settling: use it for size and place. */
  arrive(atMs: number, lengthMs = 500): number {
    if (this.soft) {
      const past = OVERSHOOT[this.theme.motion.ease];
      const p = this.progress(atMs, lengthMs * SOFT_LENGTH);
      return past ? overshoot(p, past) : EASE.settle(p);
    }
    return EASE[this.theme.motion.ease](this.progress(atMs, lengthMs));
  }

  /** Eased arrival that never overshoots: use it for lengths, wipes, and opacity. */
  grow(atMs: number, lengthMs = 600): number {
    if (this.soft) return EASE.settle(this.progress(atMs, lengthMs * SOFT_LENGTH));
    const { ease } = this.theme.motion;
    return EASE[ease === "inOut" || ease === "soft" ? ease : "out"](this.progress(atMs, lengthMs));
  }

  /** Counting towards a figure, from 0 to 1. It is done well before the clip ends. */
  count(atMs: number, lengthMs = 900): number {
    const length = Math.min(lengthMs, Math.max(1, (this.durationMs - atMs) / 2));
    return EASE.out(clamp01((this.realMs - atMs) / length));
  }

  /** Progress from 0 to 1 of an exit that starts `beforeMs` before the words leave. */
  leaving(beforeMs: number, lengthMs: number): number {
    return clamp01((this.after(beforeMs) - this.leavesInMs) / this.after(lengthMs));
  }

  after(ms: number): number {
    return ms * this.theme.motion.tempo;
  }

  /**
   * When item `index` of `count` arrives: as the narrator says it, else spread over the clip.
   * The first of several never waits for its word, so no clip opens on an empty frame.
   */
  beat(index: number, count: number, firstMs?: number): number {
    const said = this.moment(index, count, firstMs);
    return index === 0 && count > 1 ? Math.min(said, OPENING_MS) : said;
  }

  /** Whether a voice or a person decides when the items come. */
  get timed(): boolean {
    return !!this.beats?.length;
  }

  /** When item `index` of `count` is talked about, however late that is. */
  moment(index: number, count: number, firstMs = 450): number {
    const said = this.beats?.[index];
    if (said !== undefined) return Math.max(0, Math.min(said - 120, this.durationMs - 700));
    const first = Math.min(this.after(firstMs), this.durationMs * 0.2);
    const last = Math.max(first, this.durationMs - Math.max(1300, this.durationMs * 0.28));
    return count < 2 ? first : first + ((last - first) * index) / (count - 1);
  }

  /** When the place of item `index` shows, pale and without its words, however late those come. */
  place(index: number): number {
    return this.after(150 + index * 90);
  }

  /** The colour of a place that still waits for its words. */
  get pale(): string {
    return mix(this.colors.bg, this.colors.muted, 0.25);
  }

  /** The item being talked about now, or -1 before the first. */
  current(count: number, firstMs?: number): number {
    let now = -1;
    for (let i = 0; i < count; i++) if (this.t >= this.beat(i, count, firstMs)) now = i;
    return now;
  }

  /** 1 while item `index` is being talked about, easing to 0 when the next one starts. */
  attention(index: number, count: number, firstMs?: number): number {
    if (index >= count - 1) return 1;
    const next = this.beat(index + 1, count, firstMs);
    // After the last item has been read, everything comes back for a final look.
    const back = this.beat(count - 1, count, firstMs) + 1400;
    return Math.max(1 - this.grow(next, 350), this.grow(back, 500));
  }

  enterStyle(): Enter {
    const { enter } = this.theme.motion;
    return enter[this.seed % enter.length]!;
  }

  /** The palette colour that reads best on a fill. */
  textOn(fill: string): string {
    const { ink, bg, onAccent } = this.colors;
    return [ink, onAccent, bg].reduce((a, b) => (contrast(b, fill) > contrast(a, fill) ? b : a));
  }

  random(salt: string | number = 0): () => number {
    return random(this.seed * 7919 + hash(String(salt)));
  }

  /** The same frame in the colours of another ground, for a part that stands apart. */
  on(ground: Ground): Stage {
    return Object.assign(Object.create(this), { ground, colors: paletteFor(this.theme, ground) });
  }

  /** The same graphic a moment before. */
  earlier(ms: number): Stage {
    return Object.assign(Object.create(this), { t: this.t - ms, realMs: this.realMs - ms });
  }

  /** The same frame, drawn on another canvas. */
  onto(ctx: CanvasRenderingContext2D): Stage {
    return Object.assign(Object.create(this), { ctx });
  }

  /** The mirror image of a box, for words that are read from right to left. In the safe area, or `within` a part. */
  along(box: Box, within: Pick<Box, "x" | "w"> = this.safe): Box {
    return this.rtl ? { ...box, x: within.x * 2 + within.w - box.x - box.w } : box;
  }

  image(id: string | undefined): Picture | null {
    return id && this.findImage ? this.findImage(id) : null;
  }
}

/** Grid-free layout helpers. */
export const inset = (box: Box, x: number, y = x): Box => ({
  x: box.x + x,
  y: box.y + y,
  w: box.w - x * 2,
  h: box.h - y * 2,
});

/** Cuts a box into columns or rows with the given weights. */
export function split(box: Box, way: "columns" | "rows", weights: number[], gap = 0): Box[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  const size = (way === "columns" ? box.w : box.h) - gap * (weights.length - 1);
  let at = way === "columns" ? box.x : box.y;
  return weights.map((weight) => {
    const length = (size * weight) / total;
    const part =
      way === "columns"
        ? { x: at, y: box.y, w: length, h: box.h }
        : { x: box.x, y: at, w: box.w, h: length };
    at += length + gap;
    return part;
  });
}
