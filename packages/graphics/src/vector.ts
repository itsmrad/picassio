import { FIGURE_NAMES, figureNamed } from "./figures.ts";
import { cut } from "./template.ts";

/** Reads a small part of SVG: shapes, groups, and our own marks for how they move. */

/** One line of a shape: where it starts, then curves of three points each. */
export interface Curve {
  start: [number, number];
  /** x1 y1 x2 y2 x y */
  bends: number[][];
  closed: boolean;
}

/** a b c d e f, as in SVG. */
export type Matrix = [number, number, number, number, number, number];

export interface Mark {
  tag: string;
  at: Record<string, string>;
  curves: Curve[];
  children: Mark[];
  text: string;
  /** The transform it was written with. */
  matrix: Matrix;
  /** Part of a figure that we drew, and not of what was written. */
  ours?: true;
}

export const STILL: Matrix = [1, 0, 0, 1, 0, 0];
export const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
export const through = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];
export const shift = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scale = (x: number, y = x): Matrix => [x, 0, 0, y, 0, 0];
export const turn = (degrees: number): Matrix => {
  const angle = (degrees * Math.PI) / 180;
  return [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
};
/** Does `m` around a point instead of around the corner of the page. */
export const around = (x: number, y: number, m: Matrix) =>
  times(times(shift(x, y), m), shift(-x, -y));

export const numbers = (text = "") =>
  (text.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? []).map(Number);

const SHAPES = ["path", "circle", "ellipse", "rect", "line", "polyline", "polygon"];
export const TAGS = ["g", ...SHAPES, "figure", "icon", "person", "text"];

/** The marks in a scene, or what is wrong with it in words that say what to change. */
export function readScene(source: string): { marks: Mark[]; problems: string[] } {
  const problems: string[] = [];
  const root: Mark = {
    tag: "g",
    at: {},
    curves: [],
    children: [],
    text: "",
    matrix: STILL,
  };
  const open = [root];
  const token =
    /<!--[\s\S]*?-->|<(\/?)([\w-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|</g;
  for (const [whole, close, tag, list = "", alone, text] of source.matchAll(token)) {
    if (whole.startsWith("<!--")) continue;
    const parent = open.at(-1)!;
    if (text !== undefined) {
      if (parent.tag === "text") parent.text += unescaped(text);
      else if (text.trim()) problems.push(`"${cut(text.trim())}" stands outside a text element`);
      continue;
    }
    if (!tag) {
      problems.push(
        'a < does not begin an element that can be read. Write attributes as name="value"',
      );
      continue;
    }
    if (tag === "svg") continue;
    if (close) {
      if (parent.tag !== tag || open.length === 1) problems.push(`</${cut(tag)}> closes nothing`);
      else open.pop();
      continue;
    }
    if (!TAGS.includes(tag)) {
      problems.push(`<${cut(tag)}> cannot be drawn. Use ${TAGS.join(", ")}`);
      // Its end would close nothing.
      if (!alone) open.push({ ...root, tag, children: [], at: {} });
      continue;
    }
    const at = Object.fromEntries(
      [...list.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, a, b]) => [
        name!,
        a ?? b ?? "",
      ]),
    );
    const mark: Mark = {
      tag,
      at,
      curves: SHAPES.includes(tag) ? curvesOf(tag, at) : [],
      children: [],
      text: "",
      matrix: matrixOf(at.transform),
    };
    if (SHAPES.includes(tag) && !mark.curves.length)
      problems.push(`<${tag}${at.id ? ` id="${cut(at.id)}"` : ""}> has no size or no path`);
    if (tag === "figure") fillIn(mark, problems);
    parent.children.push(mark);
    if (!alone) open.push(mark);
  }
  if (open.length > 1) problems.push(`<${cut(open.at(-1)!.tag)}> is never closed`);
  return { marks: root.children, problems: [...new Set(problems)] };
}

/** Turns `<figure name="whale" x y width>` into a group with all that it is made of. */
function fillIn(mark: Mark, problems: string[]) {
  const { name = "", then = "", fill = "", ...rest } = mark.at;
  const first = drawn(name, { ...rest, fill }, problems);
  mark.tag = "g";
  // The colour is that of one part and not of all.
  mark.at = rest;
  if (!first) return;
  mark.children = [first];
  if (!then) return;
  const [, step, next = ""] = /^\s*([\d.]+)\s+(\S+)\s*$/.exec(then) ?? [];
  if (!step) {
    problems.push(`then="${cut(then)}": write a step and a figure, such as "2 sleeper-awake"`);
    return;
  }
  const second = drawn(next, { ...rest, fill }, problems);
  if (!second) return;
  first.at = { out: `${step} swap` };
  second.at = { in: `${step} swap` };
  mark.children.push(second);
}

function drawn(name: string, at: Record<string, string>, problems: string[]): Mark | undefined {
  const { x, y, width, height, flip, fill } = at;
  const figure = figureNamed(name);
  if (!figure) {
    problems.push(
      `there is no figure "${cut(name)}". There are ${FIGURE_NAMES.join(", ")}. Or draw it yourself`,
    );
    return;
  }
  const [left = 0] = numbers(x);
  const [top = 0] = numbers(y);
  const [high] = numbers(height);
  const wide = numbers(width)[0] ?? (high ? (high * 400) / figure.high : 400);
  const size = wide / 400;
  const isFlipped = flip !== undefined && flip !== "false";
  return {
    ...{ tag: "g", at: {}, curves: [], text: "", ours: true },
    children: marksOf(figure.marks.replaceAll("@", fill || figure.color)),
    matrix: isFlipped ? [-size, 0, 0, size, left + wide, top] : [size, 0, 0, size, left, top],
  };
}

const known = new Map<string, Mark[]>();
function marksOf(source: string): Mark[] {
  let marks = known.get(source);
  if (!marks) {
    if (known.size > 100) known.clear();
    marks = readScene(source).marks.map(asOurs);
    known.set(source, marks);
  }
  return marks;
}
const asOurs = (mark: Mark): Mark => ({
  ...mark,
  ours: true,
  children: mark.children.map(asOurs),
});

const unescaped = (text: string) =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

function matrixOf(text = ""): Matrix {
  let m = STILL;
  for (const [, name, list] of text.matchAll(/(translate|scale|rotate)\s*\(([^)]*)\)/g)) {
    const [a = 0, b, c] = numbers(list);
    if (name === "translate") m = times(m, shift(a, b ?? 0));
    else if (name === "scale") m = times(m, scale(a, b ?? a));
    else m = times(m, around(b ?? 0, c ?? 0, turn(a)));
  }
  return m;
}

function curvesOf(tag: string, at: Record<string, string>): Curve[] {
  const n = (name: string) => numbers(at[name])[0] ?? 0;
  switch (tag) {
    case "path":
      return pathOf(at.d ?? "");
    case "circle":
      return n("r") > 0 ? [ellipse(n("cx"), n("cy"), n("r"), n("r"))] : [];
    case "ellipse":
      return n("rx") > 0 && n("ry") > 0 ? [ellipse(n("cx"), n("cy"), n("rx"), n("ry"))] : [];
    case "rect": {
      const [x, y, w, h] = [n("x"), n("y"), n("width"), n("height")];
      if (w <= 0 || h <= 0) return [];
      const r = Math.min(n("rx") || n("ry"), w / 2, h / 2);
      const corner = r > 0 ? (dx: number, dy: number) => `a${r},${r} 0 0 1 ${dx},${dy}` : () => "";
      return pathOf(
        `M${x + r},${y}h${w - 2 * r}${corner(r, r)}v${h - 2 * r}${corner(-r, r)}h${2 * r - w}${corner(-r, -r)}v${2 * r - h}${corner(r, -r)}z`,
      );
    }
    case "line":
      return pathOf(`M${n("x1")},${n("y1")}L${n("x2")},${n("y2")}`);
    default: {
      const list = numbers(at.points);
      return list.length < 4 ? [] : pathOf(`M${list.join(" ")}${tag === "polygon" ? "z" : ""}`);
    }
  }
}

const ellipse = (x: number, y: number, rx: number, ry: number) =>
  pathOf(`M${x - rx},${y}a${rx},${ry} 0 1 1 ${2 * rx},0a${rx},${ry} 0 1 1 ${-2 * rx},0z`)[0]!;

const SIZES: Record<string, number> = {
  m: 2,
  l: 2,
  h: 1,
  v: 1,
  c: 6,
  s: 4,
  q: 4,
  t: 2,
  a: 7,
  z: 0,
};

/** Every line and curve of a path as cubic curves, which can be moved and turned point by point. */
export function pathOf(d: string): Curve[] {
  const curves: Curve[] = [];
  let [x, y] = [0, 0];
  /** The last control point, which `s` and `t` mirror. */
  let bend: [number, number] | undefined;
  let bent = "";
  const add = (...to: number[]) => {
    // After `z` a line goes on from where that one started.
    if (!curves.length || curves.at(-1)!.closed)
      curves.push({ start: [x, y], bends: [], closed: false });
    curves.at(-1)!.bends.push(to);
    [x, y] = to.slice(-2) as [number, number];
  };
  const straight = (toX: number, toY: number) => add(x, y, toX, toY, toX, toY);
  for (const [, letter, list] of d.matchAll(/([mlhvcsqtaz])([^mlhvcsqtaz]*)/gi)) {
    const kind = letter!.toLowerCase();
    const size = SIZES[kind]!;
    const all = kind === "a" ? arcNumbers(list!) : numbers(list);
    if (kind === "z") {
      const last = curves.at(-1);
      if (last) {
        last.closed = true;
        [x, y] = last.start;
      }
      bent = "";
      continue;
    }
    for (let i = 0; i + size <= all.length; i += size) {
      const from = letter === kind ? [x, y] : [0, 0];
      const p = all.slice(i, i + size);
      const mirrored = (kinds: string): [number, number] =>
        bend && kinds.includes(bent) ? [2 * x - bend[0], 2 * y - bend[1]] : [x, y];
      if (kind === "h") straight(from[0]! + p[0]!, y);
      else if (kind === "v") straight(x, from[1]! + p[0]!);
      else if (kind === "a")
        for (const to of arc(x, y, p, from[0]! + p[5]!, from[1]! + p[6]!)) add(...to);
      else {
        const q = p.map((v, k) => v + from[k % 2]!);
        if (kind === "m" && !i) {
          [x, y] = [q[0]!, q[1]!];
          curves.push({ start: [x, y], bends: [], closed: false });
        } else if (kind === "m" || kind === "l") straight(q[0]!, q[1]!);
        else if (kind === "c") {
          bend = [q[2]!, q[3]!];
          add(...q);
        } else if (kind === "s") {
          const first = mirrored("cs");
          bend = [q[0]!, q[1]!];
          add(...first, ...q);
        } else {
          const middle: [number, number] = kind === "q" ? [q[0]!, q[1]!] : mirrored("qt");
          const [toX, toY] = q.slice(-2) as [number, number];
          bend = middle;
          add(
            x + (2 / 3) * (middle[0] - x),
            y + (2 / 3) * (middle[1] - y),
            toX + (2 / 3) * (middle[0] - toX),
            toY + (2 / 3) * (middle[1] - toY),
            toX,
            toY,
          );
        }
      }
      bent = kind;
    }
  }
  return curves.filter((c) => c.bends.length);
}

/** The two flags of an arc may be written without a space: `a5 5 0 01 10 10`. */
const arcNumbers = (list: string) =>
  [
    ...list.matchAll(
      /([-+.\de]+)[\s,]+([-+.\de]+)[\s,]+([-+.\de]+)[\s,]+([01])[\s,]*([01])[\s,]*([-+]?[\d.]+(?:e[-+]?\d+)?)[\s,]*([-+]?[\d.]+(?:e[-+]?\d+)?)/gi,
    ),
  ].flatMap((found) => found.slice(1).map(Number));

/** An arc of an ellipse as cubic curves, after the SVG standard. */
function arc(x: number, y: number, p: number[], toX: number, toY: number): number[][] {
  let [rx, ry] = [Math.abs(p[0]!), Math.abs(p[1]!)];
  if (!rx || !ry || (x === toX && y === toY)) return [[x, y, toX, toY, toX, toY]];
  const tilt = (p[2]! * Math.PI) / 180;
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const [hx, hy] = [(x - toX) / 2, (y - toY) / 2];
  const [ux, uy] = [cos * hx + sin * hy, cos * hy - sin * hx];
  // Radii that are too small to reach grow until they do.
  const grow = Math.sqrt(Math.max(1, (ux / rx) ** 2 + (uy / ry) ** 2));
  rx *= grow;
  ry *= grow;
  const under = (rx * uy) ** 2 + (ry * ux) ** 2;
  const k = (p[3] === p[4] ? -1 : 1) * Math.sqrt(Math.max(0, ((rx * ry) ** 2 - under) / under));
  const [mx, my] = [(k * rx * uy) / ry, (-k * ry * ux) / rx];
  const [cx, cy] = [cos * mx - sin * my + (x + toX) / 2, sin * mx + cos * my + (y + toY) / 2];
  const from = Math.atan2((uy - my) / ry, (ux - mx) / rx);
  let sweep = Math.atan2((-uy - my) / ry, (-ux - mx) / rx) - from;
  if (p[4] && sweep < 0) sweep += 2 * Math.PI;
  if (!p[4] && sweep > 0) sweep -= 2 * Math.PI;
  const parts = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const step = sweep / parts;
  const reach = (4 / 3) * Math.tan(step / 4);
  const place = (a: number, b: number) => [
    cx + cos * rx * a - sin * ry * b,
    cy + sin * rx * a + cos * ry * b,
  ];
  return Array.from({ length: parts }, (_, i) => {
    const [a, b] = [from + i * step, from + (i + 1) * step];
    return [
      ...place(Math.cos(a) - reach * Math.sin(a), Math.sin(a) + reach * Math.cos(a)),
      ...place(Math.cos(b) + reach * Math.sin(b), Math.sin(b) - reach * Math.cos(b)),
      ...place(Math.cos(b), Math.sin(b)),
    ];
  });
}

/** Points along a line, close enough to look round. */
export function pointsOn({ start, bends, closed }: Curve, each = 12) {
  const points = [{ x: start[0], y: start[1] }];
  for (const [x1, y1, x2, y2, x, y] of bends as [
    number,
    number,
    number,
    number,
    number,
    number,
  ][]) {
    const from = points.at(-1)!;
    const straight = from.x === x1 && from.y === y1 && x2 === x && y2 === y;
    for (let i = straight ? each : 1; i <= each; i++) {
      const t = i / each;
      const n = 1 - t;
      const at = (a: number, b: number, c: number, d: number) =>
        n ** 3 * a + 3 * n * n * t * b + 3 * n * t * t * c + t ** 3 * d;
      points.push({ x: at(from.x, x1, x2, x), y: at(from.y, y1, y2, y) });
    }
  }
  if (closed) points.push(points[0]!);
  return points;
}

/** The curves after a transform. */
export const moved = (curves: Curve[], m: Matrix): Curve[] =>
  curves.map(({ start, bends, closed }) => ({
    start: through(m, ...start),
    bends: bends.map((b) => [0, 2, 4].flatMap((i) => through(m, b[i]!, b[i + 1]!))),
    closed,
  }));

/** Adds curves to the path of the canvas. */
export function follow(ctx: CanvasRenderingContext2D, curves: Curve[]) {
  ctx.beginPath();
  for (const { start, bends, closed } of curves) {
    ctx.moveTo(...start);
    for (const b of bends) ctx.bezierCurveTo(b[0]!, b[1]!, b[2]!, b[3]!, b[4]!, b[5]!);
    if (closed) ctx.closePath();
  }
}
