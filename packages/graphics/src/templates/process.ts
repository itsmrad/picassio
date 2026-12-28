import { z } from "zod";
import { backdrop } from "../art.ts";
import { follow } from "../camera.ts";
import { mix, readable } from "../color.ts";
import { commonSize } from "../data.ts";
import { lerp } from "../ease.ts";
import { badge, Icon } from "../icons.ts";
import { arcPoints, circle, curvePoints, line, type Point, trim } from "../shapes.ts";
import { type Stage, split } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { type TextOptions, text } from "../text.ts";

const Content = z.strictObject({
  heading: words(50).optional(),
  steps: z
    .array(z.strictObject({ text: words(36), icon: Icon.optional(), cue }))
    .min(2)
    .max(6),
});
type Content = z.infer<typeof Content>;

export const process = template({
  id: "process",
  title: "Process",
  useFor: "How something works or is done, step after step, joined by arrows.",
  variants: {
    flow: "a road that winds from step to step",
    cycle: "steps around a circle, for something that repeats",
  },
  content: Content,
  example: {
    heading: "Where rain comes from",
    steps: [
      { text: "The sun warms the sea", icon: "sun" },
      { text: "Water rises as vapour", icon: "waves" },
      { text: "It cools into cloud", icon: "cloud" },
      { text: "Rain runs back to the sea", icon: "cloud-rain" },
    ],
  },
  minMs: 2800,
  idealMs: (c) => Math.max(4000, readingMs(c)),
  items: (c) => c.steps,
  suits: (c) => (c.steps.length > 2 ? ["flow", "cycle"] : ["flow"]),
  draw(s, c) {
    if (s.variant === "cycle") cycle(s, c);
    else flow(s, c);
  },
});

/** A step without an icon shows its number instead. */
function mark(
  s: Stage,
  c: Content,
  i: number,
  at: Point,
  radius: number,
  from: number,
  fill: string,
) {
  const step = c.steps[i]!;
  const color = fill === s.pale ? readable(s.colors.muted, [fill]) : s.textOn(fill);
  if (step.icon) return badge(s, step.icon, at, radius, { from, fill, color });
  const r = radius * s.arrive(from, 420);
  s.ctx.fillStyle = fill;
  circle(s.ctx, at.x, at.y, r);
  s.ctx.fill();
  text(
    s,
    String(i + 1),
    { x: at.x - radius, y: at.y - radius, w: radius * 2, h: radius * 2 },
    {
      role: "title",
      max: (radius * 1.15) / s.u,
      min: 20,
      maxLines: 1,
      align: "center",
      valign: "middle",
      color,
      on: fill,
    },
    { at: from + s.after(120), enter: "fade" },
  );
}

/** A road that winds from step to step. In wide frames the camera travels along it. */
function flow(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { u, colors, safe } = s;
  const count = c.steps.length;
  const wide = s.shape === "wide";
  const headHeight = c.heading
    ? safe.h * (s.fitted ? s.pick(0.18, 0.18, 0.2) : s.pick(0.2, 0.15, 0.17))
    : 0;
  if (c.heading)
    text(
      s,
      c.heading,
      { ...safe, h: headHeight },
      {
        role: "title",
        max: s.fitted ? s.pick(120, 110, 100) : s.pick(88, 88, 76),
        maxLines: 2,
        valign: s.fitted ? "top" : s.pick("top", "middle"),
      },
      { at: 60 },
    );
  const body = { ...safe, y: safe.y + headHeight, h: safe.h - headHeight };
  const lanes = split(body, wide ? "columns" : "rows", Array(count).fill(1), wide ? 24 * u : 0);
  const largest = (s.fitted && !wide ? 104 : 84) * u;
  const radius = wide
    ? Math.min(lanes[0]!.w * 0.28, largest)
    : Math.min(lanes[0]!.h * 0.34, largest);
  // Steps take turns above and below the road, or left and right of it.
  const stops = lanes.map((lane, i) => {
    const side = i % 2 ? 1 : -1;
    const at = wide
      ? { x: lane.x + lane.w / 2, y: body.y + body.h * (0.5 + side * 0.08) }
      : { x: lane.x + radius * 1.4 + side * radius * 0.3, y: lane.y + lane.h / 2 };
    return { ...at, x: s.along({ ...at, w: 0, h: 0 }).x };
  });
  const beats = c.steps.map((_, i) => s.beat(i, count, 700));
  // The closer the camera, the less height is left for the words.
  const zoom = s.fitted ? 1.16 : 1.32;
  // It bobs half as much as the road, so that the words above it never climb into the heading.
  const calm = stops.map((stop) => ({ x: stop.x, y: (stop.y + body.y + body.h / 2) / 2 }));
  const away = wide
    ? follow(s, beats, calm, { zoom, goal: { x: s.w / 2, y: body.y + body.h / 2 } })
    : 1;

  const road = stops.slice(1).map((to, i) => {
    const from = stops[i]!;
    const half = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    return wide
      ? curvePoints(from, { x: half.x, y: from.y }, { x: half.x, y: to.y }, to)
      : curvePoints(from, { x: from.x, y: half.y }, { x: to.x, y: half.y }, to);
  });
  const width = Math.min(40 * u, radius * 0.5);
  road.forEach((points, i) => {
    line(s, points, {
      color: mix(colors.bg, colors.muted, 0.28),
      width,
      progress: s.grow(i * 120, 600),
    });
  });
  road.forEach((points, i) => {
    const progress = s.grow(beats[i + 1]! - 330, 460);
    line(s, points, { color: colors.accent, width, progress });
    if (progress < 1) return;
    // Chevrons run along the road, so the direction is never in doubt.
    for (let k = 0; k < 2; k++) {
      const { tip, angle } = trim(points, (s.realMs / 2600 + k / 2) % 1);
      const arm = (turn: number) => ({
        x: tip.x + Math.cos(angle + turn) * width * 0.34,
        y: tip.y + Math.sin(angle + turn) * width * 0.34,
      });
      line(s, [arm(2.3), tip, arm(-2.3)], {
        color: colors.onAccent,
        width: width * 0.14,
        rough: 0,
      });
    }
  });

  const near = radius * 1.1 + 22 * u;
  const beside = s.fitted ? radius * 2.8 + 28 * u : radius * 3.2;
  // Low enough to stay in the frame, and off the heading, while the camera is close.
  const high = body.h * (0.5 / zoom - 0.04) - near;
  const roomOf = (i: number) => {
    const lane = lanes[i]!;
    const stop = stops[i]!;
    return wide
      ? {
          x: stop.x - lane.w / 2,
          y: i % 2 ? stop.y + near : stop.y - near - high,
          w: lane.w,
          h: high,
        }
      : s.along({ x: lane.x + beside, y: lane.y + 8 * u, w: lane.w - beside, h: lane.h - 16 * u });
  };
  const said: TextOptions = {
    role: "heading",
    max: wide ? 60 : s.pick(60, 66, 56),
    min: 32,
    maxLines: wide ? 5 : 3,
  };
  if (s.fitted)
    said.max = commonSize(
      s,
      c.steps.map((step, i) => [step.text, roomOf(i)]),
      { ...said, max: s.pick(100, 104, 96) },
    );

  c.steps.forEach((step, i) => {
    const at = beats[i]!;
    const stop = stops[i]!;
    const place = Math.min(at, s.place(i));
    if (s.t >= place) mark(s, c, i, stop, radius * 0.9, place, s.pale);
    if (s.t < at) return;
    const focus = s.attention(i, count, 700);
    const size = radius * (0.9 + 0.2 * focus);
    mark(s, c, i, stop, size, at, mix(mix(colors.bg, colors.muted, 0.8), colors.accent, focus));
    const above = i % 2 === 0;
    text(
      s,
      step.text,
      roomOf(i),
      {
        ...said,
        align: wide ? "center" : "left",
        valign: wide ? (above ? "bottom" : "top") : "middle",
        color: mix(colors.muted, colors.ink, focus),
      },
      // While the camera is close, words cut by the edge of the frame would only distract.
      { at: at + s.after(200), opacity: lerp(focus ** 3, 1, away) },
    );
  });
}

function cycle(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { u, colors, safe } = s;
  const count = c.steps.length;
  const wide = s.shape === "wide";
  const [words, ringBox] = wide
    ? split(safe, "columns", [1, 1.05], 70 * u)
    : (split(safe, "rows", [s.fitted ? 1.3 : 1.5, 1], 40 * u).reverse() as [
        typeof safe,
        typeof safe,
      ]);
  const size = Math.min(ringBox!.w, ringBox!.h);
  const cx = ringBox!.x + ringBox!.w / 2;
  const cy = ringBox!.y + ringBox!.h / 2;
  const turn = (Math.PI * 2) / count;
  // Small enough to leave a third of the way between two steps for the arrow.
  const radius = Math.min(size * 0.15, 96 * u, size * 0.42 * Math.sin(turn / 3) * 0.8);
  const ring = size / 2 - radius * 1.12;
  const angle = (i: number) => -Math.PI / 2 + (i / count) * Math.PI * 2;
  const now = Math.max(0, s.current(count));
  const gap = Math.min((radius * 1.35) / ring, turn / 3);
  for (let i = 0; i < count; i++) {
    line(s, arcPoints(cx, cy, ring, angle(i) + gap, angle(i + 1) - gap), {
      color: s.pale,
      width: 11 * u,
      progress: s.grow(s.place(i), 500),
    });
    const next = i + 1 < count ? s.beat(i + 1, count) : s.beat(count - 1, count) + 700;
    line(s, arcPoints(cx, cy, ring, angle(i) + gap, angle(i + 1) - gap), {
      color: colors.accent,
      width: 11 * u,
      progress: s.grow(next - s.after(420), 520),
      arrow: true,
    });
  }
  c.steps.forEach((_, i) => {
    const at = s.beat(i, count);
    const here = { x: cx + Math.cos(angle(i)) * ring, y: cy + Math.sin(angle(i)) * ring };
    const place = Math.min(at, s.place(i));
    if (s.t >= place) mark(s, c, i, here, radius * 0.86, place, s.pale);
    if (s.t < at) return;
    const focus = s.attention(i, count);
    mark(
      s,
      c,
      i,
      here,
      radius * (0.86 + 0.18 * focus),
      at,
      mix(colors.muted, colors.accent, focus),
    );
  });
  const [head, body] = split(
    words!,
    "rows",
    [c.heading ? (s.fitted ? s.pick(0.5, 0.55) : 0.34) : 0.001, 1],
    26 * u,
  );
  const start = now ? s.beat(now, count) : Math.min(200, s.beat(0, count));
  if (c.heading)
    text(
      s,
      c.heading,
      head!,
      { role: "heading", maxLines: 2, valign: "bottom", color: colors.muted },
      { at: 60 },
    );
  text(
    s,
    c.steps[now]!.text,
    body!,
    {
      role: "title",
      max: s.fitted ? s.pick(200, 150, 130) : s.pick(132, 108, 84),
      maxLines: 4,
      valign: s.fitted && wide && !c.heading ? "middle" : "top",
    },
    { at: start + s.after(100) },
  );
}
