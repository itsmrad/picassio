import { z } from "zod";
import { backdrop, leave } from "../art.ts";
import { mix } from "../color.ts";
import { badge, Icon } from "../icons.ts";
import { fillBox, line, panel } from "../shapes.ts";
import { inset, type Stage, split } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { text } from "../text.ts";

const Side = z.strictObject({ name: words(20), icon: Icon.optional() });
const Content = z.strictObject({
  left: Side,
  right: Side,
  rows: z
    .array(z.strictObject({ label: words(22), left: words(24), right: words(24), cue }))
    .min(1)
    .max(4),
  winner: z.enum(["left", "right"]).optional(),
});
type Content = z.infer<typeof Content>;

export const compare = template({
  id: "compare",
  title: "Compare",
  useFor: "Two things against each other, point by point.",
  variants: {
    clash: "two halves of the frame slam together",
    table: "a calm table with ruled lines",
  },
  content: Content,
  example: {
    left: { name: "Night train", icon: "train-front" },
    right: { name: "Short flight", icon: "plane" },
    rows: [
      { label: "Door to door", left: "11 hours", right: "6 hours" },
      { label: "Carbon", left: "14 kg", right: "182 kg" },
      { label: "Sleep", left: "A real bed", right: "None" },
    ],
    winner: "left",
  },
  minMs: 2600,
  idealMs: (c) => Math.max(4000, readingMs(c)),
  items: (c) => c.rows,
  draw(s, c) {
    if (s.variant === "table") table(s, c);
    else clash(s, c);
  },
});

/** When the better side is shown: after the last row has been read. */
const verdictAt = (s: Stage, c: Content) =>
  Math.min(s.durationMs - 700, s.beat(c.rows.length - 1, c.rows.length, 900) + 1000);

function clash(s: Stage, c: Content) {
  const { u, ctx, safe } = s;
  const grounds =
    s.ground === "accent" ? (["accent", "base"] as const) : (["base", "accent"] as const);
  const sides = [s.on(s.overlay ? "base" : grounds[0]), s.on(grounds[1])];
  const p = s.arrive(0, 520);
  const count = c.rows.length;
  const wide = s.shape === "wide";
  const verdict = c.winner ? s.grow(verdictAt(s, c), 500) : 0;
  const win = c.winner === "left" ? 1 : c.winner === "right" ? -1 : 0;
  // Both sides are laid out for the narrower half, so the seam never moves over words.
  const lean = Math.abs(win) * s.w * 0.05;
  const middle = s.w / 2 + win * verdict * lean;
  if (!s.overlay) fillBox(ctx, { x: 0, y: 0, w: s.w, h: s.h }, sides[0]!.colors.bg);
  const settle = Math.min(1, p);
  fillBox(ctx, { x: -s.w * (1 - settle), y: 0, w: middle, h: s.h }, sides[0]!.colors.bg);
  fillBox(
    ctx,
    { x: s.w - (s.w - middle) * settle, y: 0, w: s.w - middle, h: s.h },
    sides[1]!.colors.bg,
  );
  leave(s);

  const top = safe.h * s.pick(0.33, 0.27, 0.3);
  const bodies = split(
    { ...safe, y: safe.y + top, h: safe.h - top },
    "rows",
    c.rows.map(() => 1),
  );
  const gap = 34 * u;
  ([c.left, c.right] as const).forEach((side, k) => {
    const stage = sides[k]!;
    const { colors } = stage;
    const half =
      k === 0
        ? { x: safe.x, y: safe.y, w: s.w / 2 - lean - safe.x - gap, h: top }
        : {
            x: s.w / 2 + lean + gap,
            y: safe.y,
            w: safe.x + safe.w - s.w / 2 - lean - gap,
            h: top,
          };
    // Each side keeps to the middle of the half it has now.
    ctx.save();
    ctx.translate((middle - s.w / 2 + (k ? -lean : lean)) / 2, 0);
    const cx = half.x + half.w / 2;
    const radius = Math.min(top * 0.27, 84 * u);
    if (side.icon)
      badge(stage, side.icon, { x: cx, y: half.y + radius }, radius, {
        from: s.after(300 + k * 120),
      });
    const words = side.icon
      ? { ...half, y: half.y + radius * 2 + 14 * u, h: top - radius * 2 - 54 * u }
      : { ...half, h: top - 20 * u };
    text(
      stage,
      side.name,
      words,
      {
        role: "title",
        max: s.pick(96, 72, 76),
        min: 40,
        align: "center",
        valign: "middle",
        maxLines: 2,
      },
      { at: s.after(340 + k * 120), enter: "mask" },
    );
    c.rows.forEach((row, i) => {
      const at = s.beat(i, count, 900);
      if (s.t < at) return;
      const box = bodies[i]!;
      const label = Math.min(58 * u, box.h * 0.34);
      const lost = win && win > 0 === (k === 1) ? verdict : 0;
      const focus = s.attention(i, count, 900);
      text(
        stage,
        k === 0 ? row.left : row.right,
        wide
          ? { x: half.x + (k ? 190 * u : 0), y: box.y, w: half.w - 190 * u, h: box.h - 14 * u }
          : { x: half.x, y: box.y + label + 8 * u, w: half.w, h: box.h - label - 18 * u },
        {
          role: "heading",
          max: s.pick(104, 64, 64),
          min: 34,
          align: "center",
          valign: "middle",
          maxLines: 2,
          color: mix(mix(colors.muted, colors.ink, focus), colors.muted, lost),
        },
        { at: at + s.after(100 + k * 140), enter: k ? "slide" : "mask" },
      );
    });
    ctx.restore();
  });
  // One label for both sides, across the seam.
  const chip = s.on("alt");
  ctx.translate(middle - s.w / 2, 0);
  c.rows.forEach((row, i) => {
    const at = s.beat(i, count, 900);
    const grown = s.grow(at, 380);
    if (grown <= 0) return;
    const box = bodies[i]!;
    const h = Math.min((wide ? 76 : 58) * u, box.h * (wide ? 0.5 : 0.34));
    const y = wide ? box.y + (box.h - 14 * u - h) / 2 : box.y;
    const w = Math.min(safe.w * 0.62, 400 * u);
    const area = { x: s.w / 2 - (w / 2) * grown, y, w: w * grown, h };
    fillBox(ctx, area, chip.colors.bg, Math.min(s.theme.shape.radius, 28) * u);
    text(
      chip,
      row.label,
      { x: s.w / 2 - w / 2 + 14 * u, y, w: w - 28 * u, h },
      {
        role: "label",
        max: 50,
        maxLines: 1,
        align: "center",
        valign: "middle",
        on: chip.colors.bg,
      },
      { at: at + s.after(130), enter: "fade" },
    );
  });
}

function table(s: Stage, c: Content) {
  backdrop(s);
  const { u, colors, safe } = s;
  const count = c.rows.length;
  const wide = s.shape === "wide";
  const [head, body] = split(safe, "rows", [s.pick(0.3, 0.2, 0.26), 1], 14 * u);
  const columns = (box: typeof safe) =>
    wide ? split(box, "columns", [0.8, 1, 1], 40 * u) : split(box, "columns", [1, 1], 30 * u);
  const verdict = c.winner ? s.grow(verdictAt(s, c), 500) : 0;
  const cells = columns(head!).slice(wide ? 1 : 0);
  if (verdict > 0) {
    const cell = cells[c.winner === "left" ? 0 : 1]!;
    const area = inset({ ...cell, h: safe.h }, -14 * u, 0);
    panel(s, { ...area, h: area.h * verdict }, colors.surface);
  }
  ([c.left, c.right] as const).forEach((side, k) => {
    const cell = cells[k]!;
    const at = s.after(60 + k * 140);
    const radius = Math.min(cell.h * 0.24, 62 * u);
    if (side.icon)
      badge(s, side.icon, { x: cell.x + radius, y: cell.y + radius + 10 * u }, radius, {
        from: at,
      });
    const used = side.icon ? radius * 2 + 20 * u : 0;
    text(
      s,
      side.name,
      { ...cell, y: cell.y + used, h: cell.h - used - 10 * u },
      { role: "title", max: s.pick(92, 76, 74), min: 40, maxLines: 2, valign: "bottom" },
      { at: at + 120, enter: "mask" },
    );
  });
  const rows = split(
    body!,
    "rows",
    c.rows.map(() => 1),
  );
  c.rows.forEach((row, i) => {
    const at = s.beat(i, count, 900);
    if (s.t < at) return;
    const box = rows[i]!;
    const focus = s.attention(i, count, 900);
    line(
      s,
      [
        { x: box.x, y: box.y + 4 * u },
        { x: box.x + box.w, y: box.y + 4 * u },
      ],
      {
        color: mix(colors.muted, colors.accent, focus),
        width: 5 * u,
        progress: s.grow(at, 520),
        cap: "butt",
      },
    );
    const inside = { ...box, y: box.y + 14 * u, h: box.h - 18 * u };
    const labelHeight = wide ? 0 : Math.min(46 * u, inside.h * 0.32);
    const parts = columns({ ...inside, y: inside.y + labelHeight, h: inside.h - labelHeight });
    text(
      s,
      row.label,
      wide ? parts[0]! : { ...inside, h: labelHeight },
      {
        role: "label",
        max: wide ? 46 : 36,
        maxLines: wide ? 2 : 1,
        valign: "middle",
        color: colors.muted,
      },
      { at: at + 60, enter: "fade" },
    );
    [row.left, row.right].forEach((value, k) => {
      const won = c.winner === (k ? "right" : "left") ? verdict : 0;
      text(
        s,
        value,
        parts[wide ? k + 1 : k]!,
        {
          role: "heading",
          max: s.pick(88, 66, 62),
          min: 34,
          maxLines: 2,
          valign: "middle",
          color: mix(mix(colors.muted, colors.ink, focus), colors.accentText, won),
        },
        { at: at + s.after(120 + k * 120), enter: "mask" },
      );
    });
  });
}
