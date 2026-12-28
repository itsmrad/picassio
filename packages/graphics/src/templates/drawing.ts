import { onLayer, stamp } from "@picassio/render/layers";
import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, mix, readable } from "../color.ts";
import { timesOf } from "../cues.ts";
import { clamp01, EASE, lerp, noise, random } from "../ease.ts";
import { FIGURE_LIST } from "../figures.ts";
import { ICON_NAMES, type IconName, icon, nearest } from "../icons.ts";
import { MOODS, type Mood, NAMES, type Name, person, topOf } from "../people.ts";
import { landOf } from "../scenery.ts";
import { line, type Point } from "../shapes.ts";
import type { Box, Stage } from "../stage.ts";
import { cue, cut, template, words } from "../template.ts";
import { drawLayout, guessesWidths, layout, text } from "../text.ts";
import {
  around,
  type Curve,
  follow,
  type Mark,
  type Matrix,
  moved,
  numbers,
  pointsOn,
  readScene,
  STILL,
  scale,
  shift,
  through,
  times,
  turn,
} from "../vector.ts";

/** The assistant draws on a page this wide and high. */
const PAGE = 1000;
const TOKENS = ["bg", "surface", "ink", "muted", "accent", "accent2", "light", "dark"] as const;
const COLOR = new RegExp(
  `^(?:none|(?:${TOKENS.join("|")})(?:-light|-dark|-pale)?|#[0-9a-f]{6})$`,
  "i",
);
/** More than this, and a picture falls out of the look of the film. */
const OWN_COLORS = 24;
const INS = ["pop", "draw", "grow", "fade", "up", "down", "left", "right", "gather"] as const;
const OUTS = ["fade", "shrink", "fall", "up", "left", "right", "scatter"] as const;
const LOOPS = [
  ...["float", "sway", "breathe", "pulse", "spin", "twinkle", "drift", "shake", "flow"],
] as const;
const MOST_MARKS = 260;

const Color = z
  .string()
  .regex(COLOR, `use none, #rrggbb, or ${TOKENS.join(", ")} with -light, -dark, or -pale`);

const Content = z
  .strictObject({
    scene: z
      .string()
      .min(20)
      .max(16_000)
      .describe(
        `your own picture of what is said, in SVG elements without the svg tag: g, path, circle, ellipse, rect, line, polyline, polygon, with fill, stroke, stroke-width, opacity, transform. The page is 1000 wide and 1000 high, and all that matters is on it, large, from 60 to 940. A phone shows more below: let the ground go down to 1900 and put something in front there, such as grass, a rug, or waves. Sideways ground goes from -700 to 1700. Above 0 stand the words: only sky there, and the sky is never a rect, it is sky in steps. Colours: ${TOKENS.join(" ")}, each also with -light, -dark, -pale, such as accent-dark; or at most ${OWN_COLORS} of your own as #rrggbb.
  <figure name x y width flip fill> is a thing drawn already, well made and alive: x y is its top left corner, it faces left and flip turns it, fill changes its main colour. Prefer these for everything they can show, large, 400 to 900 wide, and draw around them: ${FIGURE_LIST}.
  Also <icon name x y size fill> for small signs, <text x y size fill text-anchor> for a label of 1 to 3 words beside the thing it names, size 44 or more, and <person name x y size mood asleep flip transform>, x y at the feet, size the height, 700 or more when they matter: names ${NAMES.join(" ")}; moods ${MOODS.join(" ")}.
  Movement, on any element or g: in="2 pop" comes at step 2 (2.5 is half way to step 3): ${INS.join(" ")}. out="4 scatter": ${OUTS.join(" ")}. gather and scatter need a g with many parts. go="2 200,-50 1.4 15; 3 0,0" moves by x,y, then scale, then degrees. loop="float": ${LOOPS.join(" ")}. clip="id" shows a g only inside that shape`,
      ),
    steps: z
      .array(
        z.strictObject({
          say: words(60).optional().describe("the words above the picture, 2 to 9 of them"),
          cue,
          sky: Color.optional().describe("what is behind everything from here on"),
          look: z
            .strictObject({
              x: z.number().min(0).max(PAGE),
              y: z.number().min(0).max(PAGE),
              zoom: z.number().min(0.6).max(4),
            })
            .optional()
            .describe(
              "where the camera goes: 500 500 1 is all of it, zoom 2.5 on an eye or a hand is a close shot. Without any look it goes close to what changes in every second step",
            ),
        }),
      )
      .min(1)
      .max(8)
      .describe(
        "the moments of the clip, 2 to 5 seconds each. In each one something in the picture has to change",
      ),
  })
  .superRefine((content, ctx) => {
    for (const message of faults(content))
      ctx.addIssue({ code: "custom", path: ["scene"], message });
  });
type Content = z.infer<typeof Content>;

interface Move {
  step: number;
  how: string;
}
interface Goal {
  step: number;
  x: number;
  y: number;
  size: number;
  turn: number;
}
/** A mark with everything about it that does not change from frame to frame. */
interface Part {
  mark: Mark;
  id?: string;
  children: Part[];
  /** From its own numbers to the page. */
  page: Matrix;
  box: Box | null;
  in?: Move;
  out?: Move;
  go: Goal[];
  loop?: string;
  clip?: string;
  /** Its number among all, for chance and for movements that must not keep step. */
  index: number;
  /** Its place among those that come at the same step. */
  turn: number;
}

const read = new Map<string, { parts: Part[]; problems: string[] }>();

function scene(source: string) {
  let known = read.get(source);
  if (!known) {
    if (read.size > 60) read.clear();
    known = prepare(source);
    read.set(source, known);
  }
  return known;
}

/** Other names that people and models use for the ways to come and go. */
const ALSO: Record<string, string> = {
  ...{ drop: "down", rise: "up", slide: "left", appear: "fade", show: "fade", zoom: "pop" },
  ...{ scale: "pop", bounce: "pop", vanish: "fade", hide: "fade", disappear: "fade" },
};
const moveOf = (name: "in" | "out", value: string | undefined): Move | undefined => {
  const found = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(value ?? "");
  if (!found) return;
  const said = found[2]!.toLowerCase() || "fade";
  const how = name === "out" && said === "drop" ? "fall" : (ALSO[said] ?? said);
  // What pops in shrinks when it goes.
  return { step: Number(found[1]), how: name === "out" && how === "pop" ? "shrink" : how };
};

const union = (boxes: (Box | null)[]): Box | null =>
  boxes.reduce<Box | null>((a, b) => {
    if (!a || !b) return a ?? b;
    const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
    return {
      x,
      y,
      w: Math.max(a.x + a.w, b.x + b.w) - x,
      h: Math.max(a.y + a.h, b.y + b.h) - y,
    };
  }, null);

const boxOf = (points: Point[]): Box | null => {
  if (!points.length) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

const at = (mark: Mark, name: string, usual = 0) => numbers(mark.at[name])[0] ?? usual;

function prepare(source: string) {
  const { marks, problems } = readScene(source);
  const own = new Set<string>();
  const ids = new Set<string>();
  const turns = new Map<number, number>();
  let count = 0;
  let written = 0;
  const wrong = (mark: Mark, what: string) =>
    problems.push(`<${mark.tag}${mark.at.id ? ` id="${cut(mark.at.id)}"` : ""}> ${what}`);

  const visit = (mark: Mark, page: Matrix): Part => {
    const here = times(page, mark.matrix);
    if (!mark.ours) written++;
    for (const name of ["fill", "stroke"]) {
      const color = mark.at[name];
      if (color === undefined) continue;
      if (!COLOR.test(color))
        wrong(
          mark,
          `${name}="${cut(color)}": use none, #rrggbb, or ${TOKENS.join(", ")} with -light, -dark, or -pale`,
        );
      else if (color.startsWith("#") && !mark.ours) own.add(color.toLowerCase());
    }
    if (mark.at.id) ids.add(mark.at.id);
    if (mark.tag === "icon" && !ICON_NAMES.includes(mark.at.name as IconName))
      wrong(
        mark,
        `has no icon called "${cut(mark.at.name ?? "")}". Close to it: ${nearest(mark.at.name ?? "", ICON_NAMES).join(", ")}. Or draw it yourself`,
      );
    if (mark.tag === "person" && !NAMES.includes(mark.at.name as Name))
      wrong(mark, `needs one of these names: ${NAMES.join(", ")}`);
    if (mark.at.mood && !MOODS.includes(mark.at.mood as Mood))
      wrong(mark, `mood="${cut(mark.at.mood)}": use ${MOODS.join(", ")}`);
    const move = (name: "in" | "out", hows: readonly string[]) => {
      const found = moveOf(name, mark.at[name]);
      if (mark.at[name] !== undefined && (!found || !hows.includes(found.how)))
        wrong(
          mark,
          `${name}="${cut(mark.at[name])}": write a step and one of ${hows.join(", ")}, such as ${name}="2 ${hows[0]}"`,
        );
      return found;
    };
    if (mark.at.loop && !(LOOPS as readonly string[]).includes(mark.at.loop))
      wrong(mark, `loop="${cut(mark.at.loop)}": use one of ${LOOPS.join(", ")}`);
    const part: Part = {
      mark,
      id: mark.at.id,
      children: [],
      page: here,
      box: null,
      in: move("in", INS),
      out: move("out", OUTS),
      go: (mark.at.go ?? "")
        .split(";")
        .filter((goal) => goal.trim())
        .map((goal) => {
          const [step = 1, x = 0, y = 0, size = 1, degrees = 0] = numbers(goal);
          return { step, x, y, size, turn: degrees };
        }),
      loop: mark.at.loop,
      clip: mark.at.clip?.replace(/^url\(#|^#|\)$/g, ""),
      index: count++,
      turn: 0,
    };
    if (part.in) {
      part.turn = turns.get(part.in.step) ?? 0;
      turns.set(part.in.step, part.turn + 1);
    }
    part.children = mark.children.map((child) => visit(child, here));
    part.box = union([ownBox(mark, here), ...part.children.map((child) => child.box)]);
    return part;
  };
  const parts = marks.map((mark) => visit(mark, STILL));
  if (written > MOST_MARKS || count > MOST_MARKS * 3)
    problems.push(`it has ${written} elements. Use at most ${MOST_MARKS}, and at most 20 figures`);
  if (own.size > OWN_COLORS)
    problems.push(
      `it has ${own.size} colours of its own. Use at most ${OWN_COLORS}, and ${TOKENS.join(", ")} for the rest`,
    );
  const all = everyPart(parts);
  for (const { mark, clip } of all)
    if (clip && !ids.has(clip)) wrong(mark, `clip="${cut(clip)}": nothing has that id`);
  return { parts, problems };
}

const everyPart = (parts: Part[]): Part[] => parts.flatMap((p) => [p, ...everyPart(p.children)]);

function ownBox(mark: Mark, page: Matrix): Box | null {
  const corners = (x: number, y: number, w: number, h: number) =>
    boxOf(
      [
        [x, y],
        [x + w, y],
        [x, y + h],
        [x + w, y + h],
      ].map(([a, b]) => {
        const [px, py] = through(page, a!, b!);
        return { x: px, y: py };
      }),
    );
  const size = at(mark, "size", 100);
  const [x, y] = [at(mark, "x"), at(mark, "y")];
  if (mark.tag === "icon") return corners(x, y, size, size);
  if (mark.tag === "person") return corners(x - size * 0.16, y - size, size * 0.32, size);
  if (mark.tag === "text") return corners(x - size, y - size, size * 2, size);
  return boxOf(moved(mark.curves, page).flatMap((c) => pointsOn(c, 6)));
}

/** What makes this content no moving picture. */
function faults({ scene: source, steps }: { scene: string; steps: Content["steps"] }): string[] {
  const { parts, problems } = scene(source);
  if (problems.length) return problems.slice(0, 8);
  const all = everyPart(parts);
  const found: string[] = [];
  const last = steps.length + 1;
  const late = all.find((p) =>
    [p.in, p.out, ...p.go].some((m) => m && (m.step < 1 || (m === p.in && m.step >= last))),
  );
  if (late)
    found.push(
      `<${late.mark.tag}${late.in ? ` in="${late.in.step} ${late.in.how}"` : ""}> comes at a step that is not there. The steps are 1 to ${steps.length}`,
    );
  steps.forEach((step, i) => {
    const now = (move?: { step: number }) => !!move && Math.floor(move.step) === i + 1;
    const changes = all.some((p) => now(p.in) || now(p.out) || p.go.some(now));
    if (i && !changes && !step.look && !step.sky)
      found.push(
        `nothing in the picture changes at step ${i + 1}${step.say ? ` ("${cut(step.say)}")` : ""}. Bring in, move, or take away what is said there`,
      );
  });
  if (!all.some((p) => p.loop || now1(p)))
    found.push('nothing moves in step 1. Add an in="1 ..." or a loop');
  const seen = union(all.map((p) => p.box));
  if (seen && (seen.w < 450 || seen.h < 350))
    found.push(
      `the picture covers only ${Math.round(seen.w)} by ${Math.round(seen.h)} of the page. Draw it larger, about 800 by 800`,
    );
  return found.slice(0, 8);
}
const now1 = (p: Part) => [p.in, ...p.go].some((m) => m && Math.floor(m.step) === 1);

const sayMs = (say = "") => Math.max(2300, 1000 + say.split(/\s+/).filter(Boolean).length * 330);

export const drawing = template({
  id: "drawing",
  title: "Drawing",
  useFor:
    "A picture that you draw and move yourself, made for exactly this sentence: a sleeping head whose dream drifts off, a heart that pumps, a whale beside a bus. The best choice whenever something can be shown. Use it for most of an explainer.",
  variants: { page: "words above, the picture below" },
  content: Content,
  example: {
    scene: `<rect x="-700" y="760" width="2400" height="1200" fill="accent2-dark"/>
<g in="1 up"><circle cx="500" cy="560" r="190" fill="accent" loop="breathe"/></g>
<g loop="sway"><path d="M500 760 C480 640 520 560 500 430" fill="none" stroke="ink" stroke-width="22" in="1 draw"/>
<path d="M500 560 C400 560 330 500 320 400 C430 400 500 460 500 560Z" fill="accent2" in="2 pop"/>
<path d="M500 500 C600 500 670 430 680 330 C570 330 500 400 500 500Z" fill="accent2-light" in="2.4 pop"/></g>`,
    steps: [{ say: "It starts in the *dark*" }, { say: "Then it finds the light" }],
  },
  minMs: 1800,
  idealMs: (c) => c.steps.reduce((sum, step) => sum + sayMs(step.say), 500),
  items: (c) => c.steps,
  voiced: true,
  since: 2,
  draw,
});

/** When each step begins, and when the last one is over. */
export function stepsOf({ steps }: Content, durationMs: number, beats?: number[]): number[] {
  const all = steps.reduce((sum, step) => sum + sayMs(step.say), 0);
  let passed = 0;
  const begins = steps.map((step, i) => {
    const said = beats?.[i];
    const begin = said === undefined ? (passed / all) * durationMs : Math.max(0, said - 120);
    passed += sayMs(step.say);
    // The first one is there at once, whatever is said.
    return i ? Math.min(begin, durationMs - 700) : 0;
  });
  return [...begins, durationMs];
}

const HEAD_START_MS = 380;

interface Look {
  x: number;
  y: number;
  zoom: number;
}
const WIDE: Look = { x: PAGE / 2, y: PAGE / 2, zoom: 1 };
const CLOSEST = 1.9;

/**
 * Where the camera is in each step. Where nobody said it, every second step goes close to what changes,
 * so that no two shots after each other have the same size.
 */
export function looksOf(c: Content): Look[] {
  const all = everyPart(scene(c.scene).parts);
  return c.steps.map(({ look }, i) => {
    if (look) return look;
    if (i % 2 === 0 || c.steps.some((step) => step.look)) return WIDE;
    const now = (move?: { step: number }) => !!move && Math.floor(move.step) === i + 1;
    const box = union(
      all.flatMap((p) => {
        const goal = p.go.find(now);
        if (!p.box || !(now(p.in) || now(p.out) || goal)) return [];
        return goal ? [p.box, { ...p.box, x: p.box.x + goal.x, y: p.box.y + goal.y }] : [p.box];
      }),
    );
    if (!box) return WIDE;
    const zoom = Math.min(CLOSEST, 720 / Math.max(box.w, 1), 640 / Math.max(box.h, 1));
    if (zoom < 1.15) return WIDE;
    const half = PAGE / 2 / zoom;
    const inside = (at: number) => Math.min(PAGE - half, Math.max(half, at));
    const near = { x: inside(box.x + box.w / 2), y: inside(box.y + box.h / 2), zoom };
    // A label that would be cut through keeps the camera away.
    const isCut = all.some(({ mark, box: b, in: from, out }) => {
      if (mark.tag !== "text" || !b) return false;
      if ((from && from.step >= i + 2) || (out && out.step < i + 1)) return false;
      const [left, right] = [near.x - half, near.x + half];
      return (b.x < left && b.x + b.w > left) || (b.x < right && b.x + b.w > right);
    });
    return isCut ? WIDE : near;
  });
}

function draw(stage: Stage, c: Content) {
  // It stays whole until the next clip covers it. An emptied picture would be a hole between two.
  const s: Stage = Object.assign(Object.create(stage), { staying: 1 });
  backdrop(s, "plain");
  const { u, safe } = s;
  const begins = stepsOf(c, s.durationMs, s.beats);
  const now = begins.findLastIndex((begin, i) => i < c.steps.length && s.t >= begin);
  const when = (step: number) => {
    // What opens the picture is under way in its first frame, and that frame is not empty.
    if (step === 1) return -HEAD_START_MS;
    // What is to happen after the last step never does.
    if (step >= c.steps.length + 1) return Number.POSITIVE_INFINITY;
    const i = Math.min(c.steps.length, Math.floor(step)) - 1;
    return lerp(begins[i]!, begins[i + 1]!, step - Math.floor(step));
  };

  const land = landOf(s, "meadow");
  const colorOf = (name: string): string => {
    if (name.startsWith("#")) return name;
    const [token, tint] = name.split("-") as [(typeof TOKENS)[number], string?];
    const base = token === "light" || token === "dark" ? land[token] : s.colors[token];
    if (tint === "light") return mix(base, land.light, 0.38);
    if (tint === "dark") return mix(base, land.dark, 0.38);
    return tint ? mix(base, s.colors.bg, 0.65) : base;
  };
  const skyAt = (i: number) => {
    const from = c.steps.findLast((step, k) => k <= i && step.sky && step.sky !== "none");
    return from ? colorOf(from.sky!) : s.colors.bg;
  };
  /** What the words stand on: a wall or a sky that was drawn as a rectangle counts too. */
  const behindAt = (i: number) => {
    const walls = everyPart(scene(c.scene).parts).filter(
      ({ mark, box, in: from, out }) =>
        mark.tag === "rect" &&
        box &&
        shownColor(mark.at.fill) &&
        at(mark, "opacity", 1) > 0.8 &&
        box.x <= 60 &&
        box.x + box.w >= PAGE - 60 &&
        box.y <= -150 &&
        box.y + box.h >= 0 &&
        (!from || from.step < i + 2) &&
        (!out || out.step >= i + 2),
    );
    const wall = walls.at(-1)?.mark.at.fill;
    return wall ? colorOf(wall) : skyAt(i);
  };
  const sky = now ? mix(skyAt(now - 1), skyAt(now), s.grow(begins[now]!, 700)) : skyAt(0);
  if (!s.overlay && sky !== s.colors.bg) {
    s.ctx.fillStyle = sky;
    s.ctx.fillRect(0, -60 * u, s.w, s.h + 120 * u);
  }

  // The page under the words, or beside them in a wide frame.
  const speaks = c.steps.some((step) => step.say);
  const wide = s.shape === "wide";
  const head = speaks && !wide ? safe.h * s.pick(0, 0.2, 0.24) : 0;
  const size = wide ? (safe.h * 1.06) / PAGE : Math.min(s.w, safe.h - head + 60 * u) / PAGE;
  const left = wide && speaks ? s.w * 0.985 - PAGE * size : (s.w - PAGE * size) / 2;
  const top = safe.y + head + (safe.h - head - PAGE * size) / 2 + (head ? 20 * u : 0);
  const place = times(shift(left, top), scale(size));
  if (!s.overlay && !guessesWidths(s.ctx)) {
    // A light behind the picture, so that no ground is flat.
    const [x, y] = [left + (PAGE * size) / 2, top + PAGE * size * 0.45];
    const light = s.ctx.createRadialGradient(x, y, 0, x, y, PAGE * size * 0.95);
    const glow = mix(sky, land.light, 0.16);
    light.addColorStop(0, glow);
    light.addColorStop(1, alpha(glow, 0));
    s.ctx.fillStyle = light;
    s.ctx.fillRect(0, -60 * u, s.w, s.h + 120 * u);
  }

  // The camera goes from look to look, and always creeps in a little.
  const looks = looksOf(c);
  let { x, y, zoom } = looks[0]!;
  // It begins closer and draws back, so that the first frame moves already.
  zoom *= 1 + 0.16 * (1 - EASE.out(clamp01((s.realMs + 200) / s.after(1500))));
  looks.forEach((look, i) => {
    if (!i) return;
    const p = EASE.inOut(clamp01((s.realMs - begins[i]! + 120) / s.after(850)));
    [x, y, zoom] = [lerp(x, look.x, p), lerp(y, look.y, p), lerp(zoom, look.zoom, p)];
  });
  zoom *= 1 + (0.05 * s.realMs) / Math.max(6000, s.durationMs);
  const middle = PAGE / 2;
  const camera = times(times(shift(middle, middle), scale(zoom)), shift(-x, -y));

  const view = times(place, camera);
  const { parts } = scene(c.scene);
  const pen: Pen = {
    s,
    when,
    colorOf,
    land: { ...land, sky },
    byId: new Map(everyPart(parts).map((p) => [p.id, p])),
  };
  for (const part of parts)
    paint(pen, part, view, { fill: undefined, stroke: undefined, width: 8 }, 1);

  if (!speaks) return;
  const room = wide
    ? { ...safe, w: Math.max(safe.w * 0.3, left - safe.x + PAGE * size * 0.04) }
    : { ...safe, h: head };
  if (!s.overlay && !guessesWidths(s.ctx)) {
    // What reaches up behind the words fades there.
    const behind = now
      ? mix(behindAt(now - 1), behindAt(now), s.grow(begins[now]!, 500))
      : behindAt(0);
    const [from, to] = wide
      ? [room.x + room.w * 0.9, room.x + room.w * 1.12]
      : [room.y + room.h * 0.8, room.y + room.h + 30 * u];
    const fade = wide
      ? s.ctx.createLinearGradient(from, 0, to, 0)
      : s.ctx.createLinearGradient(0, from, 0, to);
    fade.addColorStop(0, alpha(behind, 0.93));
    fade.addColorStop(1, alpha(behind, 0));
    s.ctx.fillStyle = fade;
    if (wide) s.ctx.fillRect(0, -60 * u, to, s.h + 120 * u);
    else s.ctx.fillRect(0, -60 * u, s.w, to + 60 * u);
  }
  const said = c.steps.flatMap((step, i) => (step.say ? [{ say: step.say, i }] : []));
  said.forEach(({ say, i }, k) => {
    const begin = begins[i]!;
    const end = said[k + 1] ? begins[said[k + 1]!.i]! : Number.POSITIVE_INFINITY;
    const opacity = 1 - clamp01((s.t - end + 170) / 170);
    if (s.t < begin || opacity <= 0) return;
    const behind = behindAt(i);
    const ink = s.textOn(behind);
    const colors = {
      ...s.colors,
      bg: behind,
      ink,
      accentText: readable(s.colors.accent, [behind], 3.1),
    };
    const over: Stage = Object.assign(Object.create(s), { colors });
    const block = layout(over, say, room, {
      role: "title",
      max: s.pick(120, 112, 92),
      min: 56,
      maxLines: s.pick(5, 3, 3),
      align: wide ? "left" : "center",
      valign: "middle",
      color: ink,
      on: behind,
    });
    const spoken = s.speech?.words;
    const wordTimes =
      spoken &&
      (timesOf(
        block.words.map((w) => w.text),
        spoken,
        begin,
        end,
      ) ??
        undefined);
    drawLayout(over, block, {
      // The first words stand there from the first frame, which is also the cover of the video.
      at: i ? begin + 40 : -1500,
      by: "word",
      stagger: 55,
      opacity,
      ...(i && wordTimes && { wordTimes }),
    });
  });
}

interface Pen {
  s: Stage;
  when(step: number): number;
  colorOf(name: string): string;
  land: { light: string; dark: string; sky: string };
  byId: Map<string | undefined, Part>;
}
interface Style {
  fill?: string;
  stroke?: string;
  width: number;
}

/** How far each part of a group flies when it falls apart. */
const FLIGHT = 420;

function paint(pen: Pen, part: Part, view: Matrix, above: Style, opacity: number, apart = 0) {
  const { s, when } = pen;
  const { mark, index } = part;
  const box = part.box ?? { x: 500, y: 500, w: 0, h: 0 };
  const centre = [box.x + box.w / 2, box.y + box.h / 2] as const;
  const foot = [centre[0], box.y + box.h] as const;
  let own = STILL;
  let shown = opacity * Math.max(0, Math.min(1, at(mark, "opacity", 1)));
  let drawn = 1;
  let spread = 0;
  const then = (m: Matrix) => {
    own = times(m, own);
  };

  if (apart > 0) {
    const chance = random(index * 131 + 7);
    const angle = chance() * Math.PI * 2;
    const far = FLIGHT * (0.45 + chance() * 0.55) * apart;
    then(around(...centre, turn((chance() - 0.5) * 200 * apart)));
    then(shift(Math.cos(angle) * far, Math.sin(angle) * far * 0.8 - 90 * apart));
    shown *= 1 - apart ** 2;
  }
  const { loop } = part;
  const beat = s.realMs + index * 377;
  if (loop === "float") then(shift(noise(index) * 4, Math.sin(beat / 560) * 13));
  if (loop === "sway") then(around(...foot, turn(Math.sin(beat / 640) * 4.5)));
  if (loop === "breathe")
    then(around(...foot, scale(1 + Math.sin(beat / 700) * 0.018, 1 + Math.sin(beat / 700) * 0.04)));
  if (loop === "pulse") {
    const p = (s.realMs % 1000) / 1000;
    then(around(...centre, scale(1 + 0.1 * Math.exp(-7 * p) * Math.sin(p * Math.PI * 4))));
  }
  if (loop === "spin") then(around(...centre, turn((s.realMs / 6000) * 360)));
  if (loop === "drift") then(shift(Math.sin(beat / 2600) * 60, Math.sin(beat / 1700) * 12));
  if (loop === "shake")
    then(shift(noise(s.realMs / 55, index) * 8, noise(s.realMs / 55, index + 9) * 8));
  if (loop === "twinkle") shown *= 0.62 + 0.38 * Math.sin(beat / 330);

  if (part.in) {
    const from = when(part.in.step) + Math.min(700, part.turn * 85);
    if (s.t < from) return;
    const arrived = s.arrive(from, 560);
    const grown = s.grow(from, 620);
    const seen = clamp01((s.t - from) / 150);
    const { how } = part.in;
    if (how === "pop") then(around(...centre, scale(Math.max(0.001, lerp(0.25, 1, arrived)))));
    if (how === "grow")
      then(around(...foot, scale(lerp(0.7, 1, arrived), Math.max(0.001, lerp(0.02, 1, arrived)))));
    if (how === "up" || how === "down") then(shift(0, (1 - arrived) * (how === "up" ? 300 : -300)));
    if (how === "left" || how === "right")
      then(shift((1 - arrived) * (how === "left" ? -420 : 420), 0));
    if (how === "draw") drawn = s.grow(from, 1000);
    if (how === "gather") spread = 1 - grown;
    shown *= how === "fade" ? grown : how === "draw" ? 1 : seen;
  }
  let [x, y, size, degrees] = [0, 0, 1, 0];
  for (const goal of part.go) {
    const p = EASE.inOut(clamp01((s.realMs - when(goal.step)) / s.after(900)));
    [x, y] = [lerp(x, goal.x, p), lerp(y, goal.y, p)];
    [size, degrees] = [lerp(size, goal.size, p), lerp(degrees, goal.turn, p)];
  }
  if (size !== 1 || degrees)
    then(around(...centre, times(turn(degrees), scale(Math.max(0.001, size)))));
  if (x || y) then(shift(x, y));
  if (part.out) {
    const p = clamp01(
      (s.t - when(part.out.step)) / s.after(part.out.how === "scatter" ? 1500 : 620),
    );
    if (p >= 1) return;
    const { how } = part.out;
    if (how === "shrink") then(around(...centre, scale(Math.max(0.001, 1 - EASE.in(p)))));
    if (how === "fall") {
      then(around(...centre, turn(p * 24)));
      then(shift(0, EASE.in(p) * 700));
    }
    if (how === "up") then(shift(0, -EASE.in(p) * 500));
    if (how === "left" || how === "right")
      then(shift(EASE.in(p) * (how === "left" ? -1100 : 1100), 0));
    if (how === "scatter") spread = Math.max(spread, EASE.soft(p));
    shown *= how === "scatter" && part.children.length ? 1 : 1 - p ** 2;
  }
  if (shown <= 0.004) return;

  const here = times(view, own);
  const style: Style = {
    fill: mark.at.fill ?? above.fill,
    stroke: mark.at.stroke ?? above.stroke,
    width: at(mark, "stroke-width", above.width),
  };
  const { ctx } = s;
  const inside = part.clip ? pen.byId.get(part.clip) : undefined;
  const all = (stage: Stage, alpha: number) => {
    const to = { ...pen, s: stage };
    stage.ctx.save();
    if (inside) {
      follow(stage.ctx, moved(inside.mark.curves, times(here, inside.page)));
      stage.ctx.clip();
    }
    outlineOf(to, part, here, style, alpha, drawn);
    for (const child of part.children) paint(to, child, here, style, alpha, spread);
    stage.ctx.restore();
  };
  // Things that fade together fade as one, so that none is seen through another.
  if (shown < 0.99 && part.children.length > 1 && !spread && !guessesWidths(ctx))
    onLayer(
      ctx,
      (layer) => all(s.onto(layer as CanvasRenderingContext2D), 1),
      (picture) => stamp(ctx, picture, ctx.globalAlpha * shown),
    );
  else all(s, shown);
}

/** Draws the shape of one mark, without what is in it. */
function outlineOf(
  pen: Pen,
  part: Part,
  here: Matrix,
  style: Style,
  opacity: number,
  drawn: number,
) {
  const { s, colorOf, land } = pen;
  const { ctx } = s;
  const { mark } = part;
  const to = times(here, part.page);
  const large = Math.sqrt(Math.abs(to[0] * to[3] - to[1] * to[2]));
  ctx.save();
  ctx.globalAlpha *= opacity;
  if (mark.tag === "icon") {
    const [x, y] = through(to, at(mark, "x"), at(mark, "y"));
    const size = at(mark, "size", 100) * large;
    const color = colorOf(shownColor(style.stroke) ?? shownColor(style.fill) ?? "ink");
    icon(s, mark.at.name as IconName, { x, y, w: size, h: size }, { color, progress: drawn });
  } else if (mark.tag === "person") {
    const name = mark.at.name as Name;
    const [x, y] = through(to, at(mark, "x"), at(mark, "y"));
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(to[1], to[0]));
    const asleep = mark.at.asleep !== undefined && mark.at.asleep !== "false";
    person(
      s,
      land,
      {
        name,
        pose: poseOf(name),
        mood: (mark.at.mood as Mood) ?? "serious",
        top: style.fill && style.fill !== "none" ? colorOf(style.fill) : topOf(s, name),
        flip: mark.at.flip !== undefined && mark.at.flip !== "false",
        ...(asleep && { shut: 1 }),
      },
      0,
      0,
      at(mark, "size", 600) * large,
    );
  } else if (mark.tag === "text")
    label(s, mark, to, large, colorOf(shownColor(style.fill) ?? "ink"), land.sky);
  else if (mark.curves.length)
    shape(s, mark, moved(mark.curves, to), style, large, colorOf, drawn, part);
  ctx.restore();
}

const shownColor = (name?: string) => (name && name !== "none" ? name : undefined);

const poseOf = (name: Name) => (name === "june" ? "wheelchair" : "rest");

function shape(
  s: Stage,
  mark: Mark,
  curves: Curve[],
  style: Style,
  large: number,
  colorOf: Pen["colorOf"],
  drawn: number,
  { loop }: Part,
) {
  const { ctx } = s;
  const stroke = shownColor(style.stroke);
  const fill = style.fill ?? (stroke ? "none" : "ink");
  const open = mark.tag === "line" || mark.tag === "polyline";
  if (fill !== "none" && !open) {
    ctx.save();
    // A line is drawn first, and then its colour comes in.
    ctx.globalAlpha *= stroke ? clamp01(drawn * 2.2 - 1.2) : clamp01(drawn * 1.6);
    ctx.fillStyle = colorOf(fill);
    follow(ctx, curves);
    ctx.fill(mark.at["fill-rule"] === "evenodd" ? "evenodd" : "nonzero");
    ctx.restore();
  }
  const color = stroke ?? (open ? "ink" : undefined);
  if (!color) return;
  const width = style.width * large;
  const dash = numbers(mark.at["stroke-dasharray"] ?? (loop === "flow" ? "26 30" : ""));
  if (drawn < 1 && !dash.length) {
    for (const curve of curves)
      line(s, pointsOn(curve), { color: colorOf(color), width, progress: drawn, rough: 0 });
    return;
  }
  ctx.strokeStyle = colorOf(color);
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (dash.length) {
    ctx.globalAlpha *= clamp01(drawn * 3);
    ctx.setLineDash(dash.map((d) => d * large));
    if (loop === "flow") ctx.lineDashOffset = (-s.realMs / 9) * large;
  }
  follow(ctx, curves);
  ctx.stroke();
}

function label(s: Stage, mark: Mark, to: Matrix, large: number, color: string, on: string) {
  const value = mark.text.trim();
  if (!value) return;
  const [x, y] = through(to, at(mark, "x"), at(mark, "y"));
  const size = at(mark, "size", at(mark, "font-size", 48)) * large;
  const anchor = mark.at["text-anchor"];
  const wide = Math.min(s.w * 0.94, size * 0.75 * value.length + size * 2);
  const from = anchor === "middle" ? x - wide / 2 : anchor === "end" ? x - wide : x;
  text(
    s,
    value,
    { x: from, y: y - size * 1.05, w: wide, h: size * 1.4 },
    {
      role: "label",
      font: "display",
      max: size / s.u,
      min: 26,
      maxLines: 1,
      align: anchor === "middle" ? "center" : anchor === "end" ? "right" : "left",
      color,
      on,
    },
    { prop: true },
  );
}
