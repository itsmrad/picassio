/** Takes SVG path data apart. */

export type Point = [number, number];
/** One outline: a start and then curves, each with two handles and an end. */
export interface Loop {
  start: Point;
  curves: [Point, Point, Point][];
  /** It ends where it starts. */
  closed?: boolean;
}

const NUMBER = /[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/g;

/** The numbers of an arc command. Its two flags may be written with nothing between them. */
const arcNumbers = (text: string) =>
  [
    ...text.matchAll(
      new RegExp(
        `(${NUMBER.source})[ ,]*(${NUMBER.source})[ ,]*(${NUMBER.source})[ ,]*([01])[ ,]*([01])[ ,]*(${NUMBER.source})[ ,]*(${NUMBER.source})`,
        "g",
      ),
    ),
  ].flatMap((match) => match.slice(1).map(Number));

/** An arc of an ellipse as curves of at most a quarter turn. */
function arc(from: Point, [rx, ry, turn, large, sweep]: number[], to: Point) {
  const tilt = (turn! * Math.PI) / 180;
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const x = cos * dx + sin * dy;
  const y = cos * dy - sin * dx;
  const grow = Math.max(1, Math.sqrt((x / rx!) ** 2 + (y / ry!) ** 2));
  const [a, b] = [rx! * grow, ry! * grow];
  const rest = (a * b) ** 2 / ((a * y) ** 2 + (b * x) ** 2) - 1;
  const side = Math.sqrt(Math.max(0, rest)) * (large === sweep ? -1 : 1);
  const [cx, cy] = [(side * a * y) / b, (-side * b * x) / a];
  const start = Math.atan2((y - cy) / b, (x - cx) / a);
  let angle = Math.atan2((-y - cy) / b, (-x - cx) / a) - start;
  if (sweep && angle < 0) angle += 2 * Math.PI;
  if (!sweep && angle > 0) angle -= 2 * Math.PI;
  const place = (px: number, py: number): Point => [
    cos * (cx + a * px) - sin * (cy + b * py) + (from[0] + to[0]) / 2,
    sin * (cx + a * px) + cos * (cy + b * py) + (from[1] + to[1]) / 2,
  ];
  const parts = Math.ceil(Math.abs(angle) / (Math.PI / 2) - 1e-6) || 1;
  const pull = (4 / 3) * Math.tan(angle / parts / 4);
  return Array.from({ length: parts }, (_, i): [Point, Point, Point] => {
    const [p, q] = [start + (angle * i) / parts, start + (angle * (i + 1)) / parts];
    return [
      place(Math.cos(p) - pull * Math.sin(p), Math.sin(p) + pull * Math.cos(p)),
      place(Math.cos(q) + pull * Math.sin(q), Math.sin(q) - pull * Math.cos(q)),
      place(Math.cos(q), Math.sin(q)),
    ];
  });
}

/** Reads path data into loops of curves. */
export function loopsOf(d: string, dx = 0, dy = 0): Loop[] {
  const loops: Loop[] = [];
  let at: Point = [0, 0];
  let handle: Point = [0, 0];
  /** The middle handle of the last quadratic curve, which "t" mirrors. */
  let mirrored: Point | undefined;
  let loop: Loop | undefined;
  const curve = (a: Point, b: Point, end: Point) => {
    if (!loop) {
      loop = { start: at, curves: [] };
      loops.push(loop);
    }
    loop.curves.push([a, b, end]);
    [handle, at] = [b, end];
  };
  for (const [, letter, rest] of d.matchAll(/([a-df-zA-DF-Z])([^a-df-zA-DF-Z]*)/g)) {
    const small = letter === letter!.toLowerCase();
    const n =
      letter!.toLowerCase() === "a"
        ? arcNumbers(rest!)
        : [...rest!.matchAll(NUMBER)].map(([text]) => Number(text));
    const size = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }[
      letter!.toLowerCase()
    ];
    if (size === undefined) throw new Error(`path command ${letter} is not supported`);
    if (size === 0) {
      if (loop) {
        at = loop.start;
        loop.closed = true;
      }
      loop = undefined;
      continue;
    }
    if (!/[qt]/i.test(letter!)) mirrored = undefined;
    for (let i = 0; i < n.length; i += size) {
      const p = (k: number): Point =>
        small ? [n[i + k]! + at[0], n[i + k + 1]! + at[1]] : [n[i + k]!, n[i + k + 1]!];
      const straight = (end: Point) => curve(at, end, end);
      switch (letter!.toLowerCase()) {
        case "m":
          if (i) straight(p(0));
          else {
            at = small ? p(0) : [n[0]!, n[1]!];
            loop = undefined;
          }
          break;
        case "l":
          straight(p(0));
          break;
        case "h":
          straight([small ? at[0] + n[i]! : n[i]!, at[1]]);
          break;
        case "v":
          straight([at[0], small ? at[1] + n[i]! : n[i]!]);
          break;
        case "c":
          curve(p(0), p(2), p(4));
          break;
        case "s":
          curve([2 * at[0] - handle[0], 2 * at[1] - handle[1]], p(0), p(2));
          break;
        case "a":
          for (const part of arc(at, n.slice(i, i + 5), p(5))) curve(...part);
          break;
        case "t":
        case "q": {
          const smooth = letter!.toLowerCase() === "t";
          const from = at;
          const back = mirrored ?? at;
          const mid: Point = smooth ? [2 * at[0] - back[0], 2 * at[1] - back[1]] : p(0);
          const end = p(smooth ? 0 : 2);
          const pull = (a: Point): Point => [
            a[0] + ((mid[0] - a[0]) * 2) / 3,
            a[1] + ((mid[1] - a[1]) * 2) / 3,
          ];
          curve(pull(from), pull(end), end);
          mirrored = mid;
        }
      }
    }
  }
  const move = ([x, y]: Point): Point => [x + dx, y + dy];
  return loops.map(({ start, curves, closed }) => ({
    closed,
    start: move(start),
    curves: curves.map(([a, b, c]) => [move(a), move(b), move(c)]),
  }));
}
