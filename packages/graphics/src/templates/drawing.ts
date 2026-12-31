import { onLayer, stamp } from "@picassio/render/layers";
import { z } from "zod";
import {
  ACTS,
  type Act,
  acted,
  type Facing,
  flickers,
  INS,
  LOOPS,
  looped,
  OUTS,
  travelled,
  weighted,
} from "../acting.ts";
import { backdrop } from "../art.ts";
import { alpha, mix, readable } from "../color.ts";
import { timesOf } from "../cues.ts";
import { clamp01, EASE, lerp, noise, overshoot, random } from "../ease.ts";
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
  <figure name x y width flip fill> is a thing drawn already, well made and alive: x y is its top left corner, it faces left and flip turns it, fill changes its main colour, and then="2 sleeper-awake" makes it another figure in the same place at step 2. Prefer these for everything they can show, large, 400 to 900 wide, and draw around them: ${FIGURE_LIST}.
  Also <icon name x y size fill> for small signs, <text x y size fill text-anchor> for a label of 1 to 3 words beside the thing it names, size 44 or more, and <person name x y size mood asleep flip transform>, x y at the feet, size the height, 700 or more when they matter: names ${NAMES.join(" ")}; moods ${MOODS.join(" ")}.
  Movement, on any element or g: in="2 pop" comes at step 2 (2.5 is half way to step 3): ${INS.join(" ")}. out="4 scatter": ${OUTS.join(" ")}. gather and scatter need a g with many parts. go="2 200,-50 1.4 15; 3 0,0" moves by x,y, then scale, then degrees. loop="float": ${LOOPS.join(" ")}. act="2 lunge; 3 gasp" is what it does on the spot: ${ACTS.join(" ")}. into="3 id" turns it into the thing with that id, which is not there before. follow="id" goes along with that thing, such as a rider. clip="id" shows a g only inside that shape`,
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
              on: z
                .string()
                .max(40)
                .optional()
                .describe("the id of what it follows, in place of x y"),
            })
            .partial({ x: true, y: true })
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
  acts: Move[];
  loop?: string;
  /** What it becomes, and in that one, what it was. */
  into?: Move;
  was?: Part;
  follow?: string;
  facing: Facing;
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

const intoOf = (value = ""): Move | undefined => {
  const found = /^\s*([\d.]+)\s+#?(\S+)\s*$/.exec(value);
  return found ? { step: Number(found[1]), how: found[2]! } : undefined;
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
      if (mark.ours) return found;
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
      acts: (mark.at.act ?? "")
        .split(";")
        .filter((act) => act.trim())
        .flatMap((act) => {
          const found = moveOf("in", act);
          if (found && (ACTS as string[]).includes(found.how)) return [found];
          wrong(mark, `act="${cut(act.trim())}": write a step and one of ${ACTS.join(", ")}`);
          return [];
        }),
      loop: mark.at.loop,
      into: intoOf(mark.at.into),
      follow: mark.at.follow?.replace(/^#/, ""),
      facing: mark.at.flip !== undefined && mark.at.flip !== "false" ? 1 : -1,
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
  for (const { mark, into, follow } of all) {
    if (into && !ids.has(into.how))
      wrong(mark, `into="${cut(into.how)}": write a step and the id of what it becomes`);
    if (follow && !ids.has(follow)) wrong(mark, `follow="${cut(follow)}": nothing has that id`);
    const next = all.find((p) => into && p.mark.at.id === into.how);
    if (next && !next.in) next.in = { step: into!.step, how: "fade" };
  }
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
    [p.in, p.out, p.into, ...p.go, ...p.acts].some(
      (m) => m && (m.step < 1 || (m === p.in && m.step >= last)),
    ),
  );
  if (late)
    found.push(
      `<${late.mark.tag}${late.in ? ` in="${late.in.step} ${late.in.how}"` : ""}> comes at a step that is not there. The steps are 1 to ${steps.length}`,
    );
  steps.forEach((step, i) => {
    const now = (move?: { step: number }) => !!move && Math.floor(move.step) === i + 1;
    const changes = all.some((p) => [p.in, p.out, p.into, ...p.go, ...p.acts].some(now));
    // An empty step is one that a person has just added in the form.
    if (
      i &&
      !changes &&
      !step.look &&
      !step.sky &&
      Object.values(step).some((v) => v !== undefined)
    )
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
const now1 = (p: Part) => [p.in, ...p.go, ...p.acts].some((m) => m && Math.floor(m.step) === 1);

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

/** When something happens that was written as "2" or "2.5". `begins` are the times of the steps and the end. */
function timeOf(step: number, begins: number[]): number {
  const last = begins.length - 1;
  // What opens the picture is under way in its first frame, and that frame is not empty.
  if (step === 1) return -HEAD_START_MS;
  // What is to happen after the last step never does.
  if (step >= last + 1) return Number.POSITIVE_INFINITY;
  const i = Math.min(last, Math.floor(step)) - 1;
  return lerp(begins[i]!, begins[i + 1]!, step - Math.floor(step));
}

/** What can be heard: a thing lands, bursts, pops up, or rushes by. */
export interface Hit {
  atMs: number;
  kind: "land" | "burst" | "pop" | "rush";
}
const HEARD: Record<string, [Hit["kind"], number]> = {
  ...{ slam: ["land", 230], down: ["land", 260], jump: ["land", 720], fall: ["rush", 100] },
  ...{ burst: ["burst", 110], pop: ["pop", 60], become: ["pop", 200], shrink: ["pop", 0] },
  ...{ swim: ["rush", 0], fly: ["rush", 0], dive: ["rush", 0], lunge: ["rush", 150] },
  ...{ left: ["rush", 0], right: ["rush", 0], up: ["rush", 0], scatter: ["rush", 0] },
};
export function hitsOf(c: Content, durationMs: number, beats?: number[]): Hit[] {
  const begins = stepsOf(c, durationMs, beats);
  return everyPart(scene(c.scene).parts)
    .filter(({ mark }) => !mark.ours)
    .flatMap((p) => [
      ...[p.in, p.out, ...p.acts].flatMap((move) => {
        const heard = move && HEARD[move.how];
        return heard ? [{ kind: heard[0], atMs: timeOf(move.step, begins) + heard[1] }] : [];
      }),
      ...p.go
        .filter((goal) => Math.hypot(goal.x, goal.y) > 150)
        .map((goal) => ({ kind: "rush" as const, atMs: timeOf(goal.step, begins) + 120 })),
    ])
    .filter(({ atMs }) => atMs >= 0 && atMs < durationMs - 200)
    .sort((a, b) => a.atMs - b.atMs);
}

interface Look {
  x: number;
  y: number;
  zoom: number;
  /** What the camera goes along with. */
  on?: Part;
}
interface Shot extends Look {
  at: number;
  /** A cut to it, and no movement of the camera. */
  isCut?: boolean;
}
const WIDE: Look = { x: PAGE / 2, y: PAGE / 2, zoom: 1 };
const CLOSEST = 1.9;
/** No framing stays longer than this. */
const LONGEST_SHOT_MS = 1900;

const inside = (at: number, zoom: number) => {
  const half = PAGE / 2 / Math.max(1, zoom);
  return Math.min(PAGE - half, Math.max(half, at));
};

/** Close to what changes in step `i`, or nothing where that is as large as the page. */
function closeTo(all: Part[], i: number): Look | undefined {
  const now = (move?: { step: number }) => !!move && Math.floor(move.step) === i + 1;
  const changing = all.filter((p) => p.box && [p.in, p.out, p.into, ...p.go, ...p.acts].some(now));
  const goes = changing.filter((p) => p.go.some(now));
  const [only] = goes;
  const box = goes.length === 1 ? only!.box : union(changing.map((p) => p.box));
  if (!box) return;
  const zoom = Math.min(CLOSEST, 720 / Math.max(box.w, 1), 640 / Math.max(box.h, 1));
  if (zoom < 1.15) return;
  const look: Look = {
    x: inside(box.x + box.w / 2, zoom),
    y: inside(box.y + box.h / 2, zoom),
    zoom,
    ...(goes.length === 1 && { on: only }),
  };
  // A label that would be cut through keeps the camera away.
  const half = PAGE / 2 / zoom;
  const isCut = all.some(({ mark, box: b, in: from, out }) => {
    if (mark.tag !== "text" || !b) return false;
    if ((from && from.step >= i + 2) || (out && out.step < i + 1)) return false;
    const [left, right] = [look.x - half, look.x + half];
    return (b.x < left && b.x + b.w > left) || (b.x < right && b.x + b.w > right);
  });
  return isCut ? undefined : look;
}

/** Where the camera is, one framing after the other and never the same twice. */
export function shotsOf(c: Content, begins: number[]): Shot[] {
  const all = everyPart(scene(c.scene).parts);
  const shots: Shot[] = [];
  c.steps.forEach(({ look }, i) => {
    const on = look?.on ? all.find((p) => p.id === look.on) : undefined;
    const close = closeTo(all, i);
    const asked = look && {
      x: look.x ?? (on?.box ? on.box.x + on.box.w / 2 : PAGE / 2),
      y: look.y ?? (on?.box ? on.box.y + on.box.h / 2 : PAGE / 2),
      zoom: look.zoom,
      ...(on && { on }),
    };
    const wasWide = (shots.at(-1)?.zoom ?? 1.2) < 1.15;
    const first = asked ?? (wasWide && close ? close : WIDE);
    const other =
      first.zoom < 1.15
        ? (close ?? { ...WIDE, x: inside(first.x, 1.3), y: 470, zoom: 1.3 })
        : first.zoom > 1.6
          ? WIDE
          : { ...first, zoom: first.zoom * 1.4 };
    const length = begins[i + 1]! - begins[i]!;
    const count = Math.max(1, Math.min(4, Math.round(length / LONGEST_SHOT_MS)));
    for (let k = 0; k < count; k++)
      shots.push({
        ...(k % 2 ? other : first),
        at: begins[i]! + (length * k) / count,
        ...(k && { isCut: true }),
      });
  });
  return shots;
}

function cameraAt(pen: Pen, shots: Shot[]): Look {
  const { s } = pen;
  const now = Math.max(
    0,
    shots.findLastIndex((shot) => s.realMs >= shot.at),
  );
  const placeOf = (k: number): Look => {
    const shot = shots[k]!;
    // It pushes in and draws back in turn, so that no framing stands still.
    const share = clamp01((s.realMs - shot.at) / 2600);
    const zoom = shot.zoom * (k % 2 ? 1.09 - 0.09 * share : 1 + 0.09 * share);
    if (!shot.on?.box) return { x: shot.x, y: shot.y, zoom };
    const { box } = shot.on;
    const [x, y] = through(motionOf(pen, shot.on).own, box.x + box.w / 2, box.y + box.h / 2);
    return { x: inside(x, zoom), y: inside(y, zoom), zoom };
  };
  const here = placeOf(now);
  const shot = shots[now]!;
  if (!now) {
    // It begins closer and draws back, so that the first frame moves already.
    return {
      ...here,
      zoom: here.zoom * (1 + 0.2 * (1 - EASE.out(clamp01((s.realMs + 150) / 1300)))),
    };
  }
  if (shot.isCut) return here;
  const p = overshoot(clamp01((s.realMs - shot.at) / 520), 0.03);
  const from = placeOf(now - 1);
  return {
    x: lerp(from.x, here.x, p),
    y: lerp(from.y, here.y, p),
    zoom: lerp(from.zoom, here.zoom, p),
  };
}

/** The ground shakes a little when something heavy lands or bursts. */
function shaken({ s, when }: Pen, all: Part[]): [number, number] {
  let much = 0;
  for (const { in: from, out, acts } of all) {
    const hits = [
      from?.how === "slam" ? when(from.step) + 230 : undefined,
      from?.how === "down" ? when(from.step) + 260 : undefined,
      out?.how === "burst" ? when(out.step) + 120 : undefined,
      ...acts.map((act) => (act.how === "jump" ? when(act.step) + 720 : undefined)),
    ];
    for (const hit of hits) {
      const since = s.realMs - (hit ?? Number.POSITIVE_INFINITY);
      if (since >= 0 && since < 420) much = Math.max(much, Math.exp(-since / 110));
    }
  }
  return much
    ? [noise(s.realMs / 30, 5) * 20 * much, noise(s.realMs / 30, 17) * 24 * much]
    : [0, 0];
}

function draw(stage: Stage, c: Content) {
  // It stays whole until the next clip covers it. An emptied picture would be a hole between two.
  const s: Stage = Object.assign(Object.create(stage), { staying: 1 });
  backdrop(s, "plain");
  const { u, safe } = s;
  const begins = stepsOf(c, s.durationMs, s.beats);
  const now = begins.findLastIndex((begin, i) => i < c.steps.length && s.t >= begin);
  const when = (step: number) => timeOf(step, begins);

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

  const { parts } = scene(c.scene);
  const all = everyPart(parts);
  const pen: Pen = {
    s,
    when,
    colorOf,
    land: { ...land, sky },
    byId: new Map(all.map((p) => [p.id, p])),
  };
  const { x, y, zoom } = cameraAt(pen, shotsOf(c, begins));
  const [shakeX, shakeY] = shaken(pen, all);
  const middle = PAGE / 2;
  const camera = times(times(shift(middle + shakeX, middle + shakeY), scale(zoom)), shift(-x, -y));
  const view = times(place, camera);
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
      : [room.y + room.h * 0.8, room.y + room.h + lerp(30, 170, clamp01((zoom - 1.05) * 3)) * u];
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

interface Motion {
  own: Matrix;
  shown: number;
  drawn: number;
  spread: number;
  /** How far it is in bursting, where it does. */
  burst?: number;
}
const GONE: Motion = { own: STILL, shown: 0, drawn: 1, spread: 0 };

/** Where a thing is now, next to where it was drawn. */
function motionOf(pen: Pen, part: Part, depth = 0): Motion {
  const { s, when } = pen;
  const { index, facing } = part;
  const box = part.box ?? { x: 500, y: 500, w: 0, h: 0 };
  const centre = [box.x + box.w / 2, box.y + box.h / 2] as const;
  const foot = [centre[0], box.y + box.h] as const;
  const now: Motion = { own: STILL, shown: 1, drawn: 1, spread: 0 };
  const then = (m: Matrix) => {
    now.own = times(m, now.own);
  };
  if (part.loop) then(looped(part.loop, s.realMs, index, box, facing));
  if (part.loop === "twinkle") now.shown *= 0.62 + 0.38 * Math.sin((s.realMs + index * 377) / 330);
  for (const { step, how } of part.acts) {
    const since = s.realMs - when(step);
    then(acted(how as Act, since, box, facing));
    now.shown *= flickers(how as Act, since);
  }

  if (part.in?.how === "swap") {
    if (s.t < when(part.in.step)) return GONE;
  } else if (part.in) {
    const { how, step } = part.in;
    // What crosses the picture has done part of its way when the film begins.
    const ahead = step === 1 && (how === "swim" || how === "fly") ? 450 : 0;
    const from = when(step) + Math.min(700, part.turn * 85) - ahead;
    if (s.t < from) return GONE;
    const arrived = s.arrive(from, 560);
    const grown = s.grow(from, 620);
    const seen = clamp01((s.t - from) / 150);
    if (how === "pop") then(around(...centre, scale(Math.max(0.001, lerp(0.25, 1, arrived)))));
    if (how === "grow")
      then(around(...foot, scale(lerp(0.7, 1, arrived), Math.max(0.001, lerp(0.02, 1, arrived)))));
    if (how === "up" || how === "down") then(shift(0, (1 - arrived) * (how === "up" ? 300 : -300)));
    if (how === "left" || how === "right")
      then(shift((1 - arrived) * (how === "left" ? -420 : 420), 0));
    if (how === "draw") now.drawn = s.grow(from, 1000);
    if (how === "gather") now.spread = 1 - grown;
    if (how === "swim" || how === "fly") {
      const p = clamp01((s.t - from) / (how === "swim" ? 2400 : 1100));
      then(travelled(how, 1 - EASE.settle(p), box, facing, false));
    }
    if (how === "slam") {
      const p = clamp01((s.t - from) / 230);
      then(around(...centre, scale(lerp(2.6, 1, p * p))));
      then(acted("squash", s.t - from - 230, box, facing));
    }
    if (how === "become" && part.was?.box && box.w && box.h) {
      const p = clamp01((s.t - from) / 620);
      const before = placeAfter(part.was, step);
      const left = 1 - overshoot(p, 0.08);
      then(
        around(...centre, scale(lerp(1, before.w / box.w, left), lerp(1, before.h / box.h, left))),
      );
      then(
        shift(
          (before.x + before.w / 2 - centre[0]) * left,
          (before.y + before.h / 2 - centre[1]) * left,
        ),
      );
      now.shown *= clamp01((p - 0.12) / 0.2);
    } else now.shown *= how === "fade" ? grown : how === "draw" ? 1 : seen;
  }

  let [x, y, size, degrees] = [0, 0, 1, 0];
  let tilt = 0;
  for (const goal of part.go) {
    const raw = clamp01((s.realMs - when(goal.step)) / s.after(850));
    const p = weighted(raw);
    const [dx, dy] = [goal.x - x, goal.y - y];
    const far = Math.hypot(dx, dy);
    const flying = Math.sin(clamp01((raw - 0.15) / 0.7) * Math.PI);
    // It goes in a bow and leans into it.
    [x, y] = [lerp(x, goal.x, p), lerp(y, goal.y, p) - flying * Math.min(110, Math.abs(dx) * 0.2)];
    tilt += flying * Math.max(-12, Math.min(12, (dx / Math.max(1, far)) * far * 0.03));
    [size, degrees] = [lerp(size, goal.size, p), lerp(degrees, goal.turn, p)];
  }
  if (size !== 1 || degrees || tilt)
    then(around(...centre, times(turn(degrees + tilt), scale(Math.max(0.001, size)))));
  if (x || y) then(shift(x, y));

  if (part.into) {
    const p = clamp01((s.t - when(part.into.step)) / 620);
    const next = pen.byId.get(part.into.how)?.box;
    if (p > 0.4) return GONE;
    if (p > 0 && next && box.w && box.h) {
      const before = placeAfter(part, part.into.step);
      const way = overshoot(p, 0.08);
      const at = [before.x + before.w / 2, before.y + before.h / 2] as const;
      then(around(...at, scale(lerp(1, next.w / before.w, way), lerp(1, next.h / before.h, way))));
      then(shift((next.x + next.w / 2 - at[0]) * way, (next.y + next.h / 2 - at[1]) * way));
      now.shown *= 1 - clamp01((p - 0.2) / 0.2);
    }
  }
  if (part.out?.how === "swap") {
    if (s.t >= when(part.out.step)) return GONE;
  } else if (part.out) {
    const { how, step } = part.out;
    const lasts = { scatter: 1500, burst: 760, swim: 1100, fly: 1000, dive: 950 }[how] ?? 620;
    const p = clamp01((s.t - when(step)) / s.after(lasts));
    if (p >= 1) return GONE;
    if (how === "shrink") then(around(...centre, scale(Math.max(0.001, 1 - EASE.in(p)))));
    if (how === "fall") {
      then(around(...centre, turn(p * 24)));
      then(shift(0, -Math.sin(Math.min(1, p * 3) * Math.PI) * 40 + EASE.in(p) * 700));
    }
    if (how === "up") then(shift(0, -EASE.in(p) * 500));
    if (how === "left" || how === "right")
      then(shift(EASE.in(p) * (how === "left" ? -1100 : 1100), 0));
    if (how === "swim" || how === "fly" || how === "dive")
      then(travelled(how, how === "dive" ? p : p ** 1.7, box, facing, true));
    if (how === "burst") {
      const swell = 0.16;
      if (p < swell) then(around(...centre, scale(1 + 0.22 * (p / swell))));
      else if (p > 0) Object.assign(now, { burst: (p - swell) / (1 - swell) });
    } else {
      if (how === "scatter") now.spread = Math.max(now.spread, EASE.soft(p));
      const flies = how === "scatter" ? part.children.length > 0 : ["swim", "dive"].includes(how);
      now.shown *= flies ? 1 : 1 - p ** 2;
    }
  }
  // Two that follow each other would never end.
  const leader = depth < 3 && part.follow ? pen.byId.get(part.follow) : undefined;
  if (leader) then(motionOf(pen, leader, depth + 1).own);
  return now;
}

/** Where a thing has gone by the time a step begins. */
function placeAfter({ box, go }: Part, step: number): Box {
  const goal = go.findLast((g) => g.step < step);
  if (!goal || !box) return box ?? { x: 500, y: 500, w: 1, h: 1 };
  const [w, h] = [box.w * goal.size, box.h * goal.size];
  return {
    x: box.x + goal.x + (box.w - w) / 2,
    y: box.y + goal.y + (box.h - h) / 2,
    w,
    h,
  };
}

/** The colour that a thing has most likely, for the drops when it bursts. */
const colorIn = ({ mark, children }: Part): string | undefined =>
  shownColor(mark.at.fill) ?? children.map(colorIn).find(Boolean);

/** Drops fly off and a ring grows where something burst. */
function drops(pen: Pen, part: Part, view: Matrix, p: number) {
  const { ctx } = pen.s;
  const { box } = part;
  if (!box) return;
  const chance = random(part.index * 97 + 5);
  const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
  const far = Math.max(140, Math.hypot(box.w, box.h) * 0.62);
  const large = Math.sqrt(Math.abs(view[0] * view[3] - view[1] * view[2]));
  const out = EASE.out(p);
  ctx.save();
  ctx.globalAlpha *= 1 - p ** 2;
  ctx.fillStyle = pen.colorOf(colorIn(part) ?? "accent");
  for (let i = 0; i < 22; i++) {
    const angle = (i / 22) * Math.PI * 2 + chance() * 0.5;
    const away = far * (0.45 + chance() * 0.75) * out;
    const [px, py] = through(
      view,
      x + Math.cos(angle) * away,
      y + Math.sin(angle) * away + 260 * p * p,
    );
    ctx.beginPath();
    ctx.arc(px, py, (8 + chance() * 22) * (1 - p * 0.7) * large, 0, Math.PI * 2);
    ctx.fill();
  }
  const [cx, cy] = through(view, x, y);
  ctx.strokeStyle = pen.land.light;
  ctx.lineWidth = 26 * (1 - p) * large;
  ctx.beginPath();
  ctx.arc(cx, cy, far * (0.3 + 0.75 * out) * large, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function paint(pen: Pen, part: Part, view: Matrix, above: Style, opacity: number, apart = 0) {
  const { s } = pen;
  const { mark, index } = part;
  const box = part.box ?? { x: 500, y: 500, w: 0, h: 0 };
  const motion = motionOf(pen, part);
  const { drawn, spread } = motion;
  let { own } = motion;
  let shown = motion.shown * opacity * Math.max(0, Math.min(1, at(mark, "opacity", 1)));
  if (apart > 0) {
    const chance = random(index * 131 + 7);
    const angle = chance() * Math.PI * 2;
    const far = FLIGHT * (0.45 + chance() * 0.55) * apart;
    const about = turn((chance() - 0.5) * 200 * apart);
    own = times(own, around(box.x + box.w / 2, box.y + box.h / 2, about));
    own = times(shift(Math.cos(angle) * far, Math.sin(angle) * far * 0.8 - 90 * apart), own);
    shown *= 1 - apart ** 2;
  }
  if (motion.burst !== undefined) {
    drops(pen, part, times(view, own), motion.burst);
    return;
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
