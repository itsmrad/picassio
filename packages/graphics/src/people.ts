import { newCanvas } from "@picassio/render/layers";
import { alpha, contrast, isDark, mix } from "./color.ts";
import { clamp01, EASE, lerp, noise } from "./ease.ts";
import data from "./people.json" with { type: "json" };
import type { Land } from "./scenery.ts";
import type { Stage } from "./stage.ts";
import { guessesWidths } from "./text.ts";
import { paletteFor } from "./theme.ts";

export type Pose = keyof typeof data.poses;
export type Hair = keyof typeof data.hair;
export type Mood = keyof typeof data.moods;
export const MOODS = Object.keys(data.moods) as [Mood, ...Mood[]];

interface Drawing {
  /** A role such as `skin` or `top`, and the shape it colours. */
  fills: string[][];
  ink: string;
}

interface Look {
  skin: number;
  hair: Hair;
  /** How this one stands while listening. It also decides what they wear. */
  idle: Pose;
  /** Which colour of the theme they wear, see `topOf`. */
  top: number;
  extra?: keyof typeof data.extras;
}

/** The cast. Each one looks the same in every scene of a video. */
export const CAST = {
  maya: { skin: 2, hair: "bun", idle: "rest", top: 0 },
  sam: { skin: 0, hair: "messy", idle: "rest", top: 1 },
  amara: { skin: 4, hair: "afro", idle: "arms", top: 2 },
  leo: { skin: 1, hair: "quiff", idle: "rest", top: 1, extra: "beard" },
  noor: { skin: 2, hair: "scarf", idle: "arms", top: 3 },
  kenji: { skin: 1, hair: "short", idle: "jacket", top: 0, extra: "glasses" },
  tessa: { skin: 0, hair: "bob", idle: "arms", top: 4, extra: "frames" },
  omar: { skin: 3, hair: "flat", idle: "stand", top: 2 },
  arjun: { skin: 3, hair: "turban", idle: "jacket", top: 3, extra: "beard" },
  rosa: { skin: 2, hair: "long", idle: "stand", top: 4 },
  june: { skin: 1, hair: "greyBun", idle: "wheelchair", top: 2, extra: "glasses" },
  walter: { skin: 4, hair: "greyShort", idle: "jacket", top: 1 },
} satisfies Record<string, Look>;
export type Name = keyof typeof CAST;
export const NAMES = Object.keys(CAST) as [Name, ...Name[]];

export const SKIN = ["#f6d0b8", "#e8b48c", "#c98d62", "#9a6240", "#6d4530"];

/** The poses in which the same pullover is drawn. Whoever wears it can move their hands. */
const PULLOVER = new Set<Pose>(["rest", "arms", "explain", "point"]);

/** The pose of someone who talks, in the clothes they came in. */
export const talkingPose = (name: Name, turn: number): Pose => {
  const { idle } = CAST[name];
  return PULLOVER.has(idle) ? (["explain", "point"] as const)[turn % 2]! : idle;
};

/** The colour someone wears in every scene of a theme, whatever its ground. */
export function topOf(s: Pick<Stage, "theme">, name: Name): string {
  const { accent, accent2, bg, ink } = paletteFor(s.theme, "base");
  const light = isDark(bg) ? ink : bg;
  const colors = [
    accent,
    accent2,
    mix(accent, light, 0.5),
    mix(accent2, light, 0.5),
    mix(accent, accent2, 0.5),
  ];
  let top = colors[CAST[name].top]!;
  // Folds are drawn in a dark line and must show.
  while (contrast(top, "#000000") < 3.2) top = mix(top, "#ffffff", 0.1);
  return top;
}

/** The colour of lines on someone: the darkest of the scene, or darker still where the skin asks for it. */
export function lineOn(skin: number, dark: string): string {
  let line = dark;
  for (let more = 0.1; contrast(line, SKIN[skin]!) < 2.2 && more <= 1; more += 0.1)
    line = mix(dark, "#000000", more);
  return line;
}

/** The middle of the figure and the ground under it, in the units of the drawings. */
const FIGURE: Record<Pose, { middle: number; feet: number }> = {
  stand: { middle: 480, feet: 2950 },
  jacket: { middle: 440, feet: 2870 },
  rest: { middle: 470, feet: 2985 },
  arms: { middle: 340, feet: 2910 },
  explain: { middle: 530, feet: 2960 },
  point: { middle: 560, feet: 2655 },
  walk: { middle: 430, feet: 2880 },
  wheelchair: { middle: 770, feet: 2405 },
};
/** How far the back or an elbow reaches behind the middle, whether they listen or talk, with the edge. */
const BACK = { stand: 425, jacket: 550, rest: 650, arms: 520, wheelchair: 965 };
export const backOf = (name: Name, size: number) => (BACK[CAST[name].idle] * size) / 2900;
/**
 * Where the upper body of someone who stands meets walking legs: how far down, from left to right,
 * and where the hips of the walking legs start there. Those are always 648 wide.
 */
const HIPS = {
  stand: { y: 1740, from: 233, to: 809, legs: 154 },
  jacket: { y: 1740, from: 235, to: 768, legs: 154 },
  rest: { y: 1740, from: 160, to: 813, legs: 154 },
  arms: { y: 1630, from: 105, to: 713, legs: 141 },
};
/** Where the neck bends. */
const NECK = { x: 560, y: 640 };

/** Where the face of an actor is, for bubbles: the top of the hair, and the mouth. */
export function faceAt(
  actor: Pick<Actor, "pose" | "flip" | "from">,
  x: number,
  y: number,
  size: number,
) {
  const { middle, feet } = FIGURE[actor.from ?? actor.pose];
  const at = (px: number, py: number) => ({
    x: x + ((px - middle) * size * (actor.flip ? -1 : 1)) / 2900,
    y: y + ((py - feet) * size) / 2900,
  });
  return { hair: at(520, -20), mouth: at(690, 480) };
}

type Step = number[];
const known = new Map<string, Step[]>();

/** The steps of a drawing in `people.json`, read once. */
function stepsOf(path: string): Step[] {
  let steps = known.get(path);
  if (steps) return steps;
  steps = [];
  let [x, y] = [0, 0];
  for (const [, kind, list] of path.matchAll(/([Mclz])([^Mclz]*)/g)) {
    const n = (list!.match(/-?\d+/g) ?? []).map(Number);
    if (kind === "M") [x, y] = [n[0]!, n[1]!];
    if (kind === "M" || kind === "z") steps.push(kind === "M" ? [x, y] : []);
    else {
      const size = kind === "c" ? 6 : 2;
      for (let i = 0; i < n.length; i += size) {
        const step = n.slice(i, i + size).map((v, k) => v + (k % 2 ? y : x));
        steps.push(kind === "c" ? step : [...step, 0, 0].slice(0, 3));
        [x, y] = step.slice(-2) as [number, number];
      }
    }
  }
  known.set(path, steps);
  return steps;
}

/** Adds a drawing to the path of the canvas. */
function outline(ctx: CanvasRenderingContext2D, path: string) {
  ctx.beginPath();
  for (const step of stepsOf(path)) {
    if (step.length === 6)
      ctx.bezierCurveTo(step[0]!, step[1]!, step[2]!, step[3]!, step[4]!, step[5]!);
    else if (step.length === 3) ctx.lineTo(step[0]!, step[1]!);
    else if (step.length === 2) ctx.moveTo(step[0]!, step[1]!);
    else ctx.closePath();
  }
}

export interface Actor {
  name: Name;
  pose: Pose;
  /** The pose they had before. The head stays where it was in that one. */
  from?: Pose;
  mood: Mood;
  /** The colour of the clothes. */
  top: string;
  /** Looks to the left. */
  flip?: boolean;
  /** How wide the mouth is open while talking, from 0 to 1. Not talking when missing. */
  talk?: number;
  /** Leans in or nods, from -1 to 1. */
  lean?: number;
  /** How far the figure sinks into the ground behind it, from 0 to 1. */
  faded?: number;
  /** Closed eyes, from 0 to 1. They blink by themselves when missing. */
  shut?: number;
}

/** Draws someone standing or sitting at a point on the ground. `size` is the height of someone who stands. */
export function person(
  s: Stage,
  land: Pick<Land, "light" | "dark" | "sky">,
  actor: Actor,
  x: number,
  y: number,
  size: number,
) {
  const { ctx, realMs } = s;
  const look: Look = CAST[actor.name];
  // Who walks keeps their own upper body and clothes. In a wheelchair they stay seated.
  const hips = actor.pose === "walk" ? HIPS[look.idle as keyof typeof HIPS] : undefined;
  const stance = (pose: Pose) => (look.idle === "wheelchair" ? look.idle : pose);
  const { middle, feet } = FIGURE[stance(actor.from ?? actor.pose)];
  const own = NAMES.indexOf(actor.name);
  const pose: Drawing = data.poses[hips ? look.idle : stance(actor.pose)];
  const hair: Drawing = data.hair[look.hair];
  const mood = data.moods[actor.mood];
  const seen = (color: string) => (actor.faded ? mix(color, land.sky, actor.faded) : color);
  const [paper, line] = [seen(land.light), seen(lineOn(look.skin, land.dark))];
  const colors: Record<string, string> = {
    skin: seen(SKIN[look.skin]!),
    top: seen(actor.top),
    light: paper,
    shoe: seen(mix(actor.top, land.dark, 0.35)),
    cloth: seen(mix(actor.top, land.light, 0.45)),
    grey: seen(mix(land.light, land.dark, 0.25)),
  };
  const scale = size / 2900;
  const breath = Math.sin(realMs / 620 + own * 2);

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(actor.flip ? -scale : scale, scale);
  ctx.rotate((actor.lean ?? 0) * 0.03);
  ctx.scale(1, 1 + breath * 0.004);
  ctx.translate(-middle, -feet);
  const paint = (path: string, color: string, rule: CanvasFillRule = "evenodd") => {
    if (!path) return;
    outline(ctx, path);
    ctx.fillStyle = color;
    ctx.fill(rule);
  };
  const draw = (part: Drawing) => {
    for (const [role, path] of part.fills)
      if (role !== "edge") paint(path!, colors[role!]!, "nonzero");
    paint(part.ink, line);
  };
  const tilt = () => {
    ctx.translate(NECK.x, NECK.y);
    ctx.rotate(
      noise(realMs / 1500, own) * 0.02 + (actor.talk ?? 0) * 0.025 + (actor.lean ?? 0) * 0.04,
    );
    ctx.translate(-NECK.x, -NECK.y);
  };
  const body = (each: (part: Drawing) => void) => {
    if (!hips) return each(pose);
    const { y: cut, from, to, legs } = hips;
    for (const upper of [false, true]) {
      ctx.save();
      ctx.beginPath();
      // The upper part reaches a little lower, so that no gap shows between them.
      ctx.rect(-3000, upper ? -3000 : cut, 6000, upper ? 3008 + cut : 3000);
      ctx.clip();
      if (!upper) {
        ctx.translate(from, 0);
        ctx.scale((to - from) / 648, 1);
        ctx.translate(-legs, 0);
      }
      each(upper ? pose : data.poses.walk);
      ctx.restore();
    }
  };
  if (isDark(land.sky)) {
    // Dark hair and lines need an edge on a dark ground, like a figure cut out of paper.
    ctx.strokeStyle = paper;
    ctx.lineWidth = 54;
    ctx.lineJoin = "round";
    // The outline of the whole figure, which is much less line than the ink.
    body((part) => {
      for (const [role, path] of part.fills)
        if (role === "skin" || role === "shoe" || role === "edge") {
          outline(ctx, path!);
          ctx.stroke();
        }
    });
    ctx.save();
    tilt();
    outline(ctx, hair.ink);
    ctx.stroke();
    ctx.restore();
  }
  body(draw);
  if (hips) {
    // Covers the seam between the two halves.
    ctx.fillStyle = line;
    ctx.fillRect(hips.from + 20, hips.y - 8, hips.to - hips.from - 40, 24);
  }
  tilt();
  draw(hair);
  const part = ({ light, ink }: { light: string; ink: string }) => {
    paint(light, paper);
    paint(ink, line);
  };
  part(mood.rest);
  if (mood.eyes.ink) {
    ctx.save();
    const shut = actor.shut ?? blink(realMs, own);
    ctx.translate(0, EYES);
    ctx.scale(1, 1 - shut * 0.88);
    ctx.translate(0, -EYES);
    part(mood.eyes);
    ctx.restore();
  }
  const open = actor.talk ?? 0;
  const [small, middling, laugh] = data.mouths;
  if (CHEERFUL.has(actor.mood)) {
    // The other mouths look frightened or cross under happy eyes, so theirs is a laugh, more or less open.
    const closed = actor.talk === undefined || (open < 0.12 && actor.mood !== "laughing");
    ctx.save();
    ctx.translate(0, SMILE);
    if (!closed) ctx.scale(1, lerp(0.5, 1, clamp01(open * 1.3)));
    ctx.translate(0, -SMILE);
    part(closed ? mood.mouth : laugh!);
    ctx.restore();
  } else part(open < 0.12 ? mood.mouth : open < 0.4 ? small! : middling!);
  if (look.extra) paint(data.extras[look.extra], line);
  ctx.restore();
}
const EYES = 330;
/** The upper edge of a laugh. */
const SMILE = 385;
const CHEERFUL = new Set<Mood>(["happy", "laughing", "in love"]);

/** Room around a figure of any pose, in the units of the drawings: from its feet up, and to its sides. */
const AROUND = { side: 1150, up: 3060, down: 90 };
const kept = new Map<string, CanvasImageSource>();

/**
 * Someone small in a crowd, drawn once and kept as a picture. They blink and breathe, but do not talk.
 * `ratio` is how many pixels of the canvas make one of the frame.
 */
export function bystander(
  s: Stage,
  land: Pick<Land, "light" | "dark" | "sky">,
  actor: Actor,
  x: number,
  y: number,
  size: number,
  ratio: number,
) {
  const own = NAMES.indexOf(actor.name);
  const shut = Math.round(blink(s.realMs, own));
  if (guessesWidths(s.ctx)) return person(s, land, { ...actor, shut }, x, y, size);
  const unit = size / 2900;
  const box = { x: AROUND.side * unit, y: AROUND.up * unit };
  const [w, h] = [box.x * 2, box.y + AROUND.down * unit];
  const key = JSON.stringify([actor, shut, land.light, land.dark, land.sky, size, ratio]);
  let picture = kept.get(key);
  if (!picture) {
    const canvas = newCanvas(s.ctx, w * ratio, h * ratio);
    const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
    ctx.scale(ratio, ratio);
    const still: Stage = Object.assign(Object.create(s), { ctx, realMs: 0 });
    person(still, land, { ...actor, shut }, box.x, box.y, size);
    picture = canvas;
    kept.set(key, picture);
    if (kept.size > 48) kept.delete(kept.keys().next().value!);
  }
  const breath = 1 + Math.sin(s.realMs / 620 + own * 2) * 0.004;
  s.ctx.drawImage(picture, x - box.x, y - box.y * breath, w, h * breath);
}

/** 1 while the eyes are closed: a short blink every few seconds, now and then two. */
function blink(ms: number, own: number): number {
  const every = 3100 + own * 137;
  const at = (ms + own * 900) % every;
  const twice = Math.floor((ms + own * 900) / every) % 3 === 1 ? 260 : 0;
  const one = (from: number) => clamp01(1 - Math.abs(at - from) / 80);
  return EASE.inOut(Math.max(one(1500), twice ? one(1500 + twice) : 0));
}

/**
 * The mouth while someone talks. The sound decides when there is one, up to `untilMs`.
 * Without it, it is a steady murmur for about as long as the words take.
 */
export function talking(
  s: Stage,
  fromMs: number,
  untilMs: number,
  line: string,
): number | undefined {
  const { realMs: at, speech } = s;
  if (at < fromMs || at > untilMs) return;
  if (speech?.loudness && speech.stepMs)
    return clamp01((speech.loudness[Math.floor(at / speech.stepMs)] ?? 0) * 1.3);
  if (speech?.words && !speech.words.some((w) => at >= w.startMs && at <= w.endMs)) return 0;
  if (speech?.words) return murmur(at);
  return at < fromMs + 600 + line.length * 62 ? murmur(at) : undefined;
}

function murmur(at: number): number {
  // Mouths change about eight times a second.
  const beat = Math.floor(at / 120);
  return clamp01(0.5 + noise(beat * 1.7, 5) * 0.7);
}

/** A soft patch on the ground, so that feet do not float. */
export function standing(s: Stage, dark: string, x: number, y: number, size: number) {
  const { ctx } = s;
  ctx.fillStyle = alpha(dark, 0.2);
  ctx.beginPath();
  ctx.ellipse(x, y, size * 0.2, size * 0.022, 0, 0, Math.PI * 2);
  ctx.fill();
}
