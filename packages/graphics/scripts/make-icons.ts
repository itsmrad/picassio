/**
 * Writes src/icons.json: the icons graphics may use, as plain points, so they can be drawn on by hand
 * in any look. Run it again after changing the names: npx tsx scripts/make-icons.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { svgPathProperties } from "svg-path-properties";

const NAMES =
  `anchor apple archive award baby banknote battery bed bell bird bomb bone book book-open bot brain
briefcase brush bug building bus cake calendar camera car cat chart-bar chart-line chart-pie check
circle circle-check clipboard clock cloud cloud-rain code coffee cog coins compass cookie cpu
credit-card crown database dna dog door-open droplet dumbbell earth egg eye face-angry face-grinning
face-neutral face-slightly-frowning face-slightly-smiling factory feather film fingerprint-pattern fish
flag flame flask-conical flower folder footprints fuel gamepad-2 gavel gem ghost gift glasses globe
graduation-cap grape hammer hand hand-heart handshake headphones heart heart-pulse hospital hourglass
house image key lamp landmark laptop leaf library lightbulb link lock magnet mail map map-pin medal
megaphone message-circle mic microscope milk monitor moon mountain mouse navigation network newspaper
package palette paperclip pause pen pencil percent person person-cycling person-running
person-swimming person-walking phone piggy-bank pill pizza plane play plug plus puzzle question-mark radio
receipt recycle refrigerator road rocket route ruler sailboat satellite scale school scissors search send
server settings shield ship shirt shopping-bag shopping-cart skull smartphone snowflake sofa sparkles
speaker sprout star stethoscope store sun sunrise sword syringe target telescope tent test-tube
thermometer thumbs-down thumbs-up ticket timer tractor train-front trash tree-deciduous tree-pine trees
trending-down trending-up triangle-exclamation-point trophy truck tv umbrella upload user users utensils video
volume-2 wallet wand warehouse watch waves-horizontal wheat wifi wind wine wrench x zap`.split(
    /\s+/,
  );
/** Plainer names than the ones in the package. */
const RENAMED: Record<string, string> = {
  "eighth-notes": "music",
  "fingerprint-pattern": "fingerprint",
  "question-mark": "question",
  "triangle-exclamation-point": "warning",
  "waves-horizontal": "waves",
  "face-grinning": "face-happy",
  "face-slightly-smiling": "face-smiling",
  "face-slightly-frowning": "face-sad",
};

type Attributes = Record<string, string>;
type Point = [number, number];

const folder = dirname(createRequire(import.meta.url).resolve("lucide-static/package.json"));
const nodes: Record<string, [string, Attributes][]> = JSON.parse(
  readFileSync(join(folder, "icon-nodes.json"), "utf8"),
);

function asPath(tag: string, a: Attributes): string {
  const n = (key: string) => Number(a[key] ?? 0);
  if (tag === "path") return a.d!;
  if (tag === "line") return `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`;
  if (tag === "polyline") return `M${a.points}`;
  if (tag === "polygon") return `M${a.points}Z`;
  if (tag === "circle" || tag === "ellipse") {
    const rx = n(tag === "circle" ? "r" : "rx");
    const ry = n(tag === "circle" ? "r" : "ry");
    return `M${n("cx") - rx} ${n("cy")}a${rx} ${ry} 0 1 1 ${rx * 2} 0a${rx} ${ry} 0 1 1 ${-rx * 2} 0`;
  }
  if (tag === "rect") {
    const r = n("rx") || n("ry");
    const w = n("width");
    const h = n("height");
    const corner = (x: number, y: number) => (r ? `a${r} ${r} 0 0 1 ${x} ${y}` : "");
    return `M${n("x") + r} ${n("y")}h${w - 2 * r}${corner(r, r)}v${h - 2 * r}${corner(-r, r)}h${2 * r - w}${corner(-r, -r)}v${2 * r - h}${corner(r, -r)}`;
  }
  throw new Error(`cannot read <${tag}>`);
}

/** Drops points that lie on the line between their neighbours. */
function simplify(points: Point[], tolerance: number): Point[] {
  const [a, b] = [points[0]!, points.at(-1)!];
  let far = 0;
  let at = 0;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  points.forEach(([x, y], i) => {
    const away =
      length < 1e-6
        ? Math.hypot(x - a[0], y - a[1])
        : Math.abs((b[0] - a[0]) * (a[1] - y) - (a[0] - x) * (b[1] - a[1])) / length;
    if (away > far) [far, at] = [away, i];
  });
  if (far <= tolerance) return [a, b];
  return [
    ...simplify(points.slice(0, at + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(at), tolerance),
  ];
}

function strokes(name: string): Point[][] {
  const found: Point[][] = [];
  for (const [tag, attributes] of nodes[name] ?? []) {
    let stroke: Point[] = [];
    for (const part of new svgPathProperties(asPath(tag, attributes)).getParts()) {
      const last = stroke.at(-1);
      if (!last || Math.hypot(last[0] - part.start.x, last[1] - part.start.y) > 1e-3) {
        if (stroke.length) found.push(stroke);
        stroke = [[part.start.x, part.start.y]];
      }
      const steps = Math.max(1, Math.ceil(part.length / 0.25));
      for (let i = 1; i <= steps; i++) {
        const p = part.getPointAtLength((part.length * i) / steps);
        stroke.push([p.x, p.y]);
      }
    }
    if (stroke.length) found.push(stroke);
  }
  return found.map((points) => simplify(points, 0.025));
}

const icons: Record<string, string> = {};
for (const name of [...NAMES, "eighth-notes"]) {
  const drawn = strokes(name);
  if (!drawn.length) throw new Error(`no icon called ${name}`);
  icons[RENAMED[name] ?? name] = drawn
    .map((stroke) =>
      stroke.map(([x, y]) => `${Math.round(x * 50)},${Math.round(y * 50)}`).join(" "),
    )
    .join("|");
}
const sorted = Object.fromEntries(Object.entries(icons).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(
  new URL("../src/icons.json", import.meta.url),
  `${JSON.stringify(sorted, null, 2)}\n`,
);
console.log(`${Object.keys(sorted).length} icons`);
