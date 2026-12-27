import { z } from "zod";
import { backdrop } from "../art.ts";
import { photo, photoPrint } from "../photos.ts";
import { fillBox } from "../shapes.ts";
import { inset, type Stage, split } from "../stage.ts";
import { cue, photoId, readingMs, Spot, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Content = z.strictObject({
  heading: words(44).optional(),
  photos: z
    .array(
      z.strictObject({
        image: photoId,
        caption: words(44).optional(),
        focus: Spot.optional(),
        cue,
      }),
    )
    .min(2)
    .max(6),
});
type Content = z.infer<typeof Content>;

export const album = template({
  id: "album",
  title: "Photos",
  useFor: "2 to 6 photos in one clip, one after another.",
  variants: {
    pile: "prints dropped on a table, one on top of the other",
    wall: "all photos fill the frame side by side",
  },
  content: Content,
  example: {
    heading: "What the diver found",
    photos: [
      { image: "example", caption: "A bronze bell" },
      { image: "example", caption: "Plates, still stacked" },
      { image: "example", caption: "One leather shoe" },
    ],
  },
  minMs: 2400,
  idealMs: (c) => Math.max(1600 * c.photos.length, readingMs(c)),
  items: (c) => c.photos,
  suits: (c) => (c.photos.length > 4 ? ["pile"] : ["pile", "wall"]),
  draw(s, c) {
    if (s.variant === "wall") wall(s, c);
    else pile(s, c);
  },
});

function pile(s: Stage, c: Content) {
  backdrop(s);
  const { safe, u, colors } = s;
  const count = c.photos.length;
  const wide = s.shape === "wide";
  const captions = c.photos.some((p) => p.caption);
  const [table, words] = wide
    ? split(safe, "columns", c.heading || captions ? [1.35, 1] : [1, 0.001], 90 * u)
    : split(safe, "rows", c.heading || captions ? [1.7, 1] : [1, 0.001], 50 * u);
  const next = s.random("pile");
  c.photos.forEach((each, i) => {
    const at = s.beat(i, count, 150);
    const tilt = (i % 2 ? 1 : -1) * (1.5 + next() * 4);
    const w = table!.w * 0.9;
    const h = Math.min(table!.h * 0.92, w * 0.8);
    const x = table!.x + (table!.w - w) * next();
    const y = table!.y + (table!.h - h) * next();
    if (s.t < at) return;
    photoPrint(s, s.image(each.image), { x, y, w, h }, { at, tilt, move: { focus: each.focus } });
  });
  const now = Math.max(0, s.current(count, 150));
  const [head, foot] = split(words!, "rows", c.heading ? [1, 0.9] : [0.001, 1], 30 * u);
  if (c.heading)
    text(
      s,
      c.heading,
      head!,
      {
        role: "title",
        max: s.pick(120, 100, 80),
        min: 48,
        maxLines: wide ? 4 : 2,
        valign: wide ? "bottom" : "top",
      },
      { at: 80 },
    );
  const caption = c.photos[now]!.caption;
  if (caption)
    text(
      s,
      caption,
      foot!,
      { role: "body", max: 60, maxLines: 3, color: c.heading ? colors.muted : colors.ink },
      { at: s.beat(now, count, 150) + s.after(260), enter: "mask" },
    );
}

function wall(s: Stage, c: Content) {
  const { safe, u, colors, ctx } = s;
  backdrop(s, "plain");
  const count = c.photos.length;
  const wide = s.shape === "wide";
  const gap = 12 * u;
  const frame = { x: 0, y: 0, w: s.w, h: s.h };
  const square = s.shape === "square" && count === 4;
  const cells = square
    ? split(frame, "rows", [1, 1], gap).flatMap((row) => split(row, "columns", [1, 1], gap))
    : split(
        frame,
        wide || (s.shape === "square" && count < 4) ? "columns" : "rows",
        c.photos.map(() => 1),
        gap,
      );
  c.photos.forEach((each, i) => {
    const cell = cells[i]!;
    const at = s.beat(i, count, 100);
    const p = s.grow(at, 620);
    if (p <= 0) return;
    ctx.save();
    ctx.beginPath();
    // Each photo opens from its own middle.
    if (cell.h > cell.w) ctx.rect(cell.x, cell.y + (cell.h * (1 - p)) / 2, cell.w, cell.h * p);
    else ctx.rect(cell.x + (cell.w * (1 - p)) / 2, cell.y, cell.w * p, cell.h);
    ctx.clip();
    photo(s, s.image(each.image), cell, { focus: each.focus, zoom: [1.22, 1.04] });
    ctx.restore();
    if (!each.caption) return;
    const left = Math.max(cell.x, safe.x - 20 * u) + 26 * u;
    const right = Math.min(cell.x + cell.w, safe.x + safe.w + 20 * u) - 26 * u;
    const bottom = Math.min(cell.y + cell.h - 26 * u, safe.y + safe.h);
    const room = { x: left + 18 * u, y: bottom - 130 * u, w: right - left - 36 * u, h: 110 * u };
    const options = {
      role: "label",
      max: 42,
      min: 26,
      maxLines: 2,
      valign: "bottom",
      weight: 600,
      on: colors.surface,
    } as const;
    const l = layout(s, each.caption, room, options);
    const plate = inset(l.box, -18 * u, -12 * u);
    fillBox(ctx, { ...plate, w: plate.w * s.grow(at + s.after(320), 360) }, colors.surface);
    text(s, each.caption, room, options, { at: at + s.after(460), enter: "fade" });
  });
  if (!c.heading) return;
  const room = { x: safe.x + 26 * u, y: safe.y + 14 * u, w: safe.w * 0.8, h: 200 * u };
  const options = {
    role: "heading",
    max: 68,
    min: 42,
    maxLines: 2,
    color: colors.onAccent,
    on: colors.accent,
  } as const;
  const plate = inset(layout(s, c.heading, room, options).box, -26 * u, -14 * u);
  fillBox(ctx, { ...plate, w: plate.w * s.grow(200, 460) }, colors.accent);
  text(s, c.heading, room, options, { at: 380, enter: "fade" });
}
