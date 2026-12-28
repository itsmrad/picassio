import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha } from "../color.ts";
import { badge, Icon } from "../icons.ts";
import { fillBox, line, panel, roundedPoints } from "../shapes.ts";
import { type Box, inset, type Stage, split } from "../stage.ts";
import { readingMs, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Content = z.strictObject({
  title: words(44),
  /** What to do next, on a button. */
  action: words(28).optional(),
  icon: Icon.optional(),
  handle: words(40).optional(),
});
type Content = z.infer<typeof Content>;

export const end = template({
  id: "end",
  title: "End card",
  useFor: "The last seconds: a closing line and one thing to do next.",
  variants: {
    sign: "a closing line beside the theme's artwork",
    screens: "empty frames where a site can lay the next videos",
  },
  content: Content,
  example: {
    title: "Next week: the river *fights back*",
    action: "Follow the series",
    icon: "bell",
    handle: "New episode every Friday",
  },
  minMs: 2000,
  idealMs: (c) => Math.max(5000, readingMs(c)),
  draw(s, c) {
    if (s.variant === "screens") screens(s, c);
    else sign(s, c);
  },
});

export function button(
  s: Stage,
  label: string,
  name: Content["icon"],
  room: Box,
  at: number,
  max = 50,
) {
  const { u, colors, ctx } = s;
  const h = Math.min(room.h, max * 2.4 * u);
  const pad = 40 * u;
  const lead = name ? h * 0.95 : pad;
  const words = { x: room.x + lead, y: room.y, w: room.w - lead - pad, h };
  const options = {
    role: "label",
    max,
    weight: 700,
    maxLines: 1,
    keepAlign: true,
    valign: "middle",
    color: colors.onAccent,
    on: colors.accent,
  } as const;
  const l = layout(s, label, words, options);
  const grown = s.arrive(at, 480);
  if (grown <= 0) return;
  // One press, late in the clip, shows that it is a button.
  const press = Math.sin(Math.PI * s.progress(Math.max(at + 900, s.durationMs * 0.6), 380));
  const box = { x: room.x, y: room.y, w: (lead + l.box.w + pad) * Math.min(1, grown), h };
  const cx = box.x + box.w / 2;
  const cy = box.y + h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1 - 0.06 * press, 1 - 0.06 * press);
  ctx.translate(-cx, -cy);
  panel(s, box, colors.accent);
  if (name)
    badge(s, name, { x: box.x + h / 2, y: cy }, h * 0.34, {
      from: at + s.after(120),
      fill: colors.onAccent,
      color: colors.accent,
    });
  text(s, label, words, options, { at: at + s.after(200), enter: "fade" });
  ctx.restore();
}

function sign(s: Stage, c: Content) {
  const { safe, u, colors } = s;
  const wide = s.shape === "wide";
  backdrop(
    s,
    wide
      ? { x: s.w * 0.62, y: s.h * 0.08, w: s.w * 0.36, h: s.h * 0.86 }
      : { x: s.w * 0.1, y: s.h * 0.74, w: s.w * 0.86, h: s.h * 0.26 },
  );
  const room = wide ? { ...safe, w: safe.w * 0.6 } : { ...safe, h: safe.h * s.pick(1, 0.82, 0.68) };
  const [title, action, handle] = split(
    room,
    "rows",
    [1, c.action ? 0.26 : 0.001, c.handle ? 0.14 : 0.001],
    26 * u,
  );
  text(
    s,
    c.title,
    title!,
    { role: "hero", max: s.pick(170, 160, 120), min: 72, maxLines: 5, valign: "bottom" },
    { at: 80 },
  );
  if (c.action) button(s, c.action, c.icon, { ...action!, y: action!.y + 10 * u }, s.after(700));
  if (c.handle)
    text(
      s,
      c.handle,
      handle!,
      { role: "label", maxLines: 1, valign: "middle", color: colors.muted },
      { at: s.after(1000), enter: "fade" },
    );
}

function screens(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { safe, u, colors, ctx } = s;
  const wide = s.shape === "wide";
  const [words, frames] = wide
    ? split(safe, "columns", [0.8, 1], 90 * u)
    : split(safe, "rows", [0.72, 1], 50 * u);
  const slots = split(frames!, "rows", [1, 1], 44 * u).map((slot) => {
    const w = Math.min(slot.w, (slot.h * 16) / 9);
    const h = (w * 9) / 16;
    return { x: slot.x + (slot.w - w) / 2, y: slot.y + (slot.h - h) / 2, w, h };
  });
  slots.forEach((slot, i) => {
    const at = s.after(260 + i * 180);
    const p = s.grow(at, 760);
    if (p <= 0) return;
    fillBox(ctx, slot, alpha(colors.ink, 0.1 * p), s.theme.shape.radius * u);
    line(s, roundedPoints(inset(slot, 4 * u), s.theme.shape.radius * u), {
      color: i ? colors.accent2 : colors.accent,
      width: 10 * u,
      progress: p,
    });
  });
  const [title, action, handle] = split(
    words!,
    "rows",
    [1, c.action ? 0.32 : 0.001, c.handle ? 0.16 : 0.001],
    24 * u,
  );
  text(
    s,
    c.title,
    title!,
    { role: "title", max: s.pick(128, 120, 84), min: 48, maxLines: 5, valign: "bottom" },
    { at: 80 },
  );
  if (c.action) button(s, c.action, c.icon, action!, s.after(800));
  if (c.handle)
    text(
      s,
      c.handle,
      handle!,
      { role: "label", maxLines: 1, valign: "middle", color: colors.muted },
      { at: s.after(1100), enter: "fade" },
    );
}
