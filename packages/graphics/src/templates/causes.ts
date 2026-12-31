import { z } from "zod";
import { backdrop } from "../art.ts";
import { mix } from "../color.ts";
import { commonSize } from "../data.ts";
import { badge, Icon } from "../icons.ts";
import { curvePoints, line, panel } from "../shapes.ts";
import { inset, type Stage, split } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { type TextOptions, text } from "../text.ts";

const Content = z.strictObject({
  center: z.strictObject({ text: words(40), icon: Icon.optional(), cue }),
  parts: z
    .array(z.strictObject({ text: words(34), icon: Icon.optional(), cue }))
    .min(2)
    .max(5),
  /** `in`: the parts lead to the centre. `out`: the centre leads to the parts. */
  flow: z.enum(["in", "out"]).default("in"),
});
type Content = z.infer<typeof Content>;

export const causes = template({
  id: "causes",
  title: "Causes and effects",
  useFor: "Why something happened (flow in), or everything it led to (flow out).",
  variants: { lines: "curved lines join the parts to one big result" },
  content: Content,
  example: {
    center: { text: "The city *floods*", icon: "waves" },
    parts: [
      { text: "Three days of rain", icon: "cloud-rain" },
      { text: "Drains full of leaves", icon: "leaf" },
      { text: "Concrete where the marsh was", icon: "building" },
    ],
    flow: "in",
  },
  minMs: 2800,
  idealMs: (c) => Math.max(4000, 700 + readingMs(c)),
  items: (c) => (c.flow === "in" ? [...c.parts, c.center] : c.parts),
  draw: lines,
});

function lines(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { u, colors, safe } = s;
  const count = c.parts.length;
  const wide = s.shape === "wide";
  const inward = c.flow === "in";
  // The result is where the eye ends for `in`, and where it starts for `out`.
  const boxes = wide
    ? split(safe, "columns", inward ? [1, 0.92] : [0.92, 1], 210 * u)
    : split(safe, "rows", inward ? [1.5, 1] : [1, 1.5], 120 * u);
  const [parts, center] = inward ? [boxes[0]!, boxes[1]!] : [boxes[1]!, boxes[0]!];
  const front = s.on(s.ground === "accent" ? "alt" : "accent");
  // Everything that leads to the result comes first, so the result is the last thing to arrive.
  const beats = inward ? count + 1 : count;
  const resultAt = inward ? s.beat(count, beats) : 80;
  const rows = split(
    parts,
    "rows",
    c.parts.map(() => 1),
    22 * u,
  );
  const hub = wide
    ? { x: inward ? center.x : center.x + center.w, y: center.y + center.h / 2 }
    : { x: center.x + center.w / 2, y: inward ? center.y : center.y + center.h };
  const iconRadius = Math.min(rows[0]!.h * 0.32, 66 * u);
  const cardWidth = wide ? parts.w : parts.w * 0.94;
  const lead = (i: number) => (c.parts[i]!.icon ? 28 * u + iconRadius * 2 + 28 * u : 34 * u);
  const said: TextOptions = {
    role: "body",
    max: s.pick(56, 54, 48),
    weight: 600,
    valign: "middle",
    maxLines: 3,
  };
  if (s.fitted)
    said.max = commonSize(
      s,
      c.parts.map((part, i) => [
        part.text,
        { ...rows[i]!, w: cardWidth - lead(i) - 24 * u, h: rows[i]!.h - 20 * u },
      ]),
      { ...said, max: s.pick(110, 96, 84) },
    );
  rows.forEach((row, i) => {
    const at = s.beat(i, beats);
    // In tall frames cards step sideways, which leaves the lines a clear way down.
    const end = wide
      ? { x: inward ? row.x + row.w : row.x, y: row.y + row.h / 2 }
      : { x: row.x + row.w * 0.94, y: row.y + row.h / 2 };
    const p = inward ? s.grow(at + s.after(320), 620) : s.grow(at - s.after(420), 520);
    const bend = 150 * u;
    const path = wide
      ? inward
        ? curvePoints(
            end,
            { x: end.x + bend, y: end.y },
            { x: hub.x - bend, y: hub.y },
            { x: hub.x - 16 * u, y: hub.y },
          )
        : curvePoints(
            hub,
            { x: hub.x + bend, y: hub.y },
            { x: end.x - bend, y: end.y },
            { x: end.x - 14 * u, y: end.y },
          )
      : inward
        ? [
            end,
            { x: end.x + 26 * u, y: end.y },
            { x: end.x + 26 * u, y: hub.y - 56 * u },
            { x: hub.x, y: hub.y - 56 * u },
            { x: hub.x, y: hub.y - 12 * u },
          ]
        : [
            { x: hub.x, y: hub.y },
            { x: hub.x, y: hub.y + 56 * u },
            { x: end.x + 26 * u, y: hub.y + 56 * u },
            { x: end.x + 26 * u, y: end.y },
            { x: end.x + 4 * u, y: end.y },
          ];
    line(s, path, {
      color: colors.accent,
      width: 9 * u,
      progress: p,
      arrow: !inward || i === count - 1,
    });
    if (s.t < at) return;
    const focus = s.attention(i, beats);
    const width = cardWidth;
    const grown = s.arrive(at, 440);
    const from = wide === inward ? -1 : 1;
    const card = { x: row.x + from * (1 - grown) * 70 * u, y: row.y, w: width, h: row.h };
    panel(s, card, colors.surface);
    const part = c.parts[i]!;
    const left = lead(i);
    if (part.icon)
      badge(s, part.icon, { x: card.x + 28 * u + iconRadius, y: row.y + row.h / 2 }, iconRadius, {
        from: at + 60,
        fill: mix(colors.muted, colors.accent, focus),
      });
    text(
      s,
      part.text,
      { x: card.x + left, y: row.y + 10 * u, w: width - left - 24 * u, h: row.h - 20 * u },
      {
        ...said,
        color: mix(colors.muted, colors.ink, focus),
        on: colors.surface,
      },
      { at: at + s.after(120) },
    );
  });
  const p = s.arrive(resultAt, 560);
  if (p <= 0) return;
  const size = 0.8 + 0.2 * p;
  const plate = inset(center, (center.w * (1 - size)) / 2, (center.h * (1 - size)) / 2);
  panel(s, plate, front.colors.bg);
  const pad = 40 * u;
  const hasIcon = c.center.icon !== undefined;
  const radius = Math.min(center.w, center.h) * s.pick(0.17, 0.2, 0.2);
  if (c.center.icon) {
    const at = wide
      ? { x: center.x + center.w / 2, y: center.y + center.h * 0.26 }
      : { x: center.x + pad + radius, y: center.y + center.h / 2 };
    badge(front, c.center.icon, at, radius, { from: resultAt + s.after(160) });
  }
  const words = !hasIcon
    ? inset(center, pad)
    : wide
      ? {
          x: center.x + pad,
          y: center.y + center.h * 0.46,
          w: center.w - pad * 2,
          h: center.h * 0.48,
        }
      : {
          x: center.x + pad * 1.8 + radius * 2,
          y: center.y + pad * 0.5,
          w: center.w - pad * 2.8 - radius * 2,
          h: center.h - pad,
        };
  text(
    front,
    c.center.text,
    words,
    {
      role: "title",
      max: s.fitted ? s.pick(200, 150, 130) : s.pick(116, 104, 80),
      min: 44,
      maxLines: 4,
      valign: "middle",
      align: wide || !hasIcon ? "center" : "left",
    },
    { at: resultAt + s.after(220) },
  );
}
