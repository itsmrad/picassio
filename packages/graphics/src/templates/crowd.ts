import { z } from "zod";
import { backdrop } from "../art.ts";
import { mix, readable } from "../color.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { bystander, CAST, MOODS, NAMES, standing } from "../people.ts";
import { distance, landOf, PLACES, prop, weather } from "../scenery.ts";
import type { Stage } from "../stage.ts";
import { readingMs, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Content = z
  .strictObject({
    headline: words(60).describe(
      "says the figure in words, such as *3 in 10* adults have no savings",
    ),
    count: z.int().min(1).max(10),
    of: z.int().min(2).max(10),
    note: words(60).optional(),
    mood: z.enum(MOODS).optional().describe("how the counted people feel"),
    place: z.enum(PLACES).optional(),
  })
  .refine((c) => c.count <= c.of, { error: "`count` must not be more than `of`", path: ["count"] });
type Content = z.infer<typeof Content>;

export const crowd = template({
  id: "crowd",
  title: "Crowd",
  useFor:
    "A share of people, shown with 2 to 10 drawn people standing together: 1 in 4, 3 in 10. Use it when a figure is about people.",
  variants: {
    step: "the counted ones step forward, the others fade",
    leave: "the counted ones walk away: people who quit, moved, or were lost",
  },
  content: Content,
  example: {
    headline: "*3 in 10* adults have no savings at all",
    count: 3,
    of: 10,
    mood: "worried",
    note: "One broken fridge is a crisis",
  },
  minMs: 3000,
  idealMs: (c) => Math.max(4500, readingMs(c)),
  suits: () => ["step"],
  ground: "alt",
  draw,
});

function draw(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { ctx, w, h, u, safe, colors } = s;
  const land = landOf(s, c.place ?? "meadow");
  const horizon = h * s.pick(0.66, 0.58, 0.6);
  distance(s, land, {
    along: s.realMs * 0.008 * u,
    horizon,
    sun: { x: w * s.pick(0.84, 0.76, 0.8), y: horizon - s.pick(330, 200, 190) * u },
  });
  ctx.fillStyle = land.ground;
  ctx.fillRect(0, horizon + 40 * u, w, h);
  for (let i = 0; i < 10; i++) prop(s, land, i, w * (i * 0.12 - 0.04), horizon + 56 * u, 170 * u);

  const from = s.after(900);
  const pace = Math.min(260, (s.durationMs * 0.3) / c.count);
  const ink = readable(colors.ink, [land.sky]);
  const wide = s.pick(safe.w * 0.7, safe.w, safe.w);
  const area = { x: safe.x, y: safe.y, w: wide, h: s.pick(220, 330, 230) * u };
  const options = { role: "title", max: s.pick(110, 116, 100), min: 50, maxLines: 3 } as const;
  const head = s.along({ ...area });
  const box = layout(s, c.headline, head, options).box;
  text(s, c.headline, head, { ...options, color: ink, on: land.sky }, { at: 80 });
  if (c.note)
    text(
      s,
      c.note,
      { ...head, y: box.y + box.h + 18 * u, h: 60 * u },
      { role: "body", max: 46, min: 30, maxLines: 1, color: ink, on: land.sky },
      { at: from + pace * c.count, enter: "fade" },
    );

  // One row in a wide frame. In the others the ones behind look over the shoulders of the first.
  const rows = s.shape === "wide" || c.of < 5 ? 1 : 2;
  const front = Math.ceil(c.of / rows);
  const room = safe.w * 0.98;
  const floor = Math.min(h * 0.955, safe.y + safe.h + s.pick(70, 110, 110) * u);
  const said = box.y + box.h + (c.note ? 90 : 30) * u;
  const size = Math.min(
    h * s.pick(0.56, 0.4, 0.5),
    (room / front) * 3.4,
    (floor - said) / (1.04 + (rows - 1) * 0.3),
  );
  const step = Math.min(room / front, size * 0.42);
  const quiet = EASE.inOut(clamp01((s.realMs - from) / 700));
  const leaving = s.variant === "leave";
  // The cast starts somewhere else in every scene.
  const shift = s.seed * 5;

  const order = Array.from({ length: c.of }, (_, i) => i).sort(
    (a, b) => Math.floor(b / front) - Math.floor(a / front),
  );
  const behind = mix(land.sky, land.ground, 0.5);
  const at = ctx.getTransform();
  // A little sharper than needed, so that the slow push of the camera never asks for a new one.
  const ratio = Math.ceil(Math.hypot(at.a, at.b) * 10 + 0.5) / 10;
  for (const i of order) {
    const back = Math.floor(i / front);
    const inRow = back ? c.of - front : front;
    const k = i % front;
    const place = (k - (inRow - 1) / 2) * step;
    // Those who leave stand on the side they walk to.
    const counted = leaving ? c.of - 1 - i < c.count : i < c.count;
    const turn = leaving ? c.of - 1 - i : i;
    const since = s.realMs - from - turn * pace;
    const go = counted ? clamp01(since / 420) : 0;
    const name = NAMES[(i + shift) % NAMES.length]!;
    const arrive = EASE.back(clamp01((s.realMs - i * 45) / 520));
    const away = leaving && counted ? Math.max(0, since) * 0.42 * u : 0;
    const x = w / 2 + (s.rtl ? -1 : 1) * place + (s.rtl ? -1 : 1) * away;
    const y = floor - back * size * 0.3 + (leaving ? 0 : EASE.out(go) * 26 * u);
    const hop =
      Math.sin(go * Math.PI) * 34 * u + (away ? Math.abs(Math.sin(since / 130)) * 9 * u : 0);
    if (x < -size * 0.4 || x > w + size * 0.4) continue;
    const idle = CAST[name].idle;
    const walks = away > 0 && idle !== "wheelchair";
    const grown = lerp(0.3, 1, arrive) * (1 + (leaving ? 0 : 0.05 * EASE.out(go)));
    standing(s, land.dark, x, y, size);
    const show = (faded: number) =>
      bystander(
        s,
        { ...land, sky: behind },
        {
          name,
          pose: walks ? "walk" : idle,
          mood: counted && since > 0 ? (c.mood ?? "serious") : i % 3 ? "happy" : "serious",
          top: counted || leaving ? colors.accent : land.leaf,
          flip: s.rtl !== (!counted && i % 2 === 1),
          faded,
        },
        0,
        0,
        size,
        ratio,
      );
    ctx.save();
    ctx.translate(x, y - hop);
    ctx.scale(grown, grown);
    const quieter = counted || leaving ? 0 : quiet;
    if (quieter > 0) show(0.62);
    ctx.globalAlpha *= 1 - quieter;
    if (quieter < 1) show(0);
    ctx.restore();
  }
  weather(s, land, 0);
}
