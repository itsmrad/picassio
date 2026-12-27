import { z } from "zod";
import { backdrop } from "../art.ts";
import { photo as drawPhoto, type Move, photoPrint } from "../photos.ts";
import { fillBox } from "../shapes.ts";
import { type Box, inset, type Stage, split } from "../stage.ts";
import { photoId, readingMs, Spot, template, words } from "../template.ts";
import { drawLayout, layout } from "../text.ts";

const Content = z.strictObject({
  image: photoId,
  title: words(44).optional(),
  note: words(80).optional(),
  focus: Spot.optional().describe("the part to move toward"),
});
type Content = z.infer<typeof Content>;

export const photo = template({
  id: "photo",
  title: "Photo",
  useFor: "One photo that moves slowly, with a few words.",
  variants: {
    full: "the photo fills the frame, words on a strip",
    print: "a printed photo on the page, words beside it",
    panel: "photo and a block of colour share the frame",
  },
  content: Content,
  example: {
    image: "example",
    title: "The harbour before the wall",
    note: "Summer of 1931, from the roof of the fish market",
  },
  minMs: 1800,
  idealMs: (c) => Math.max(4000, readingMs(c)),
  suits: (c) => (c.title || c.note ? ["full", "print", "panel"] : ["full", "print"]),
  draw(s, c) {
    if (s.variant === "print") print(s, c);
    else if (s.variant === "panel") panel(s, c);
    else full(s, c);
  },
});

const moveOf = (s: Stage, c: Content): Move => ({
  // Half of all photos pull back instead of pushing in, so a row of them has rhythm.
  zoom: s.seed % 2 && !c.focus ? [1.2, 1.03] : [1.03, 1.24],
  focus: c.focus,
  pan: c.focus ? 0 : s.seed % 3 ? 0.4 : -0.4,
});

function caption(s: Stage, c: Content, room: Box, valign: "top" | "middle") {
  const { u, colors } = s;
  // The note keeps a third of the room, so a long title cannot squeeze it.
  const above = { ...room, h: room.h * (c.note ? 0.6 : 1) };
  const title = layout(s, c.title ?? "", above, {
    role: "title",
    max: s.pick(120, 112, 96),
    min: 48,
    maxLines: 4,
  });
  const used = c.title ? title.box.h + 28 * u : 0;
  const note = layout(
    s,
    c.note ?? "",
    { ...room, y: room.y + used, h: Math.max(60 * u, room.h - used) },
    { role: "body", max: 54, maxLines: 5, color: c.title ? colors.muted : colors.ink },
  );
  const height = used + (c.note ? note.box.h : 0);
  const shift = valign === "middle" ? Math.max(0, (room.h - height) / 2) : 0;
  const lower = <L extends typeof title>(l: L): L => ({
    ...l,
    box: { ...l.box, y: l.box.y + shift },
  });
  if (c.title) drawLayout(s, lower(title), { at: s.after(420) });
  if (c.note) drawLayout(s, lower(note), { at: s.after(c.title ? 850 : 420), enter: "fade" });
}

function full(s: Stage, c: Content) {
  const { u, colors, safe, ctx } = s;
  const frame = { x: 0, y: 0, w: s.w, h: s.h };
  // A picture with see-through parts must not show what is under the graphic.
  fillBox(ctx, frame, colors.surface);
  drawPhoto(s, s.image(c.image), frame, moveOf(s, c));
  if (!c.title && !c.note) return;
  const pad = 26 * u;
  const width = safe.w * s.pick(0.62, 1, 1) - pad * 2;
  const bottom = safe.y + safe.h;
  const note = c.note
    ? layout(s, c.note, s.along({ x: safe.x + pad, y: 0, w: width, h: 190 * u }), {
        role: "body",
        max: 46,
        maxLines: 3,
        on: colors.surface,
      })
    : null;
  const title = c.title
    ? layout(
        s,
        c.title,
        s.along({ x: safe.x + pad, y: 0, w: width, h: s.pick(300, 380, 260) * u }),
        {
          role: "title",
          max: s.pick(104, 104, 88),
          min: 48,
          maxLines: 3,
          color: colors.onAccent,
          on: colors.accent,
        },
      )
    : null;
  let y = bottom;
  // Two strips, one on top of the other, cut to the length of their lines.
  const strip = (l: NonNullable<typeof note>, fill: string, at: number) => {
    const h = l.box.h + pad * 1.2;
    y -= h;
    const box = { x: l.box.x - pad, y, w: l.box.w + pad * 2, h };
    const w = box.w * s.grow(at, 460);
    fillBox(ctx, { ...box, x: s.rtl ? box.x + box.w - w : box.x, w }, fill);
    const move = y + pad * 0.6 - l.box.y;
    drawLayout(
      s,
      { ...l, box: { ...l.box, y: l.box.y + move } },
      { at: at + s.after(160), enter: "mask" },
    );
  };
  if (note) strip(note, colors.surface, s.after(title ? 700 : 350));
  if (title) strip(title, colors.accent, s.after(300));
}

function print(s: Stage, c: Content) {
  backdrop(s);
  const { safe, u } = s;
  const alone = !c.title && !c.note;
  const wide = s.shape === "wide";
  const [picture, words] = alone
    ? [inset(safe, wide ? safe.w * 0.12 : 0, 0), null]
    : wide
      ? split(safe, "columns", [1.5, 1], 90 * u)
      : split(safe, "rows", [s.pick(1, 1.35, 1.5), 1], 60 * u);
  photoPrint(s, s.image(c.image), picture!, { tilt: s.seed % 2 ? 1.8 : -1.8, move: moveOf(s, c) });
  if (words) caption(s, c, words, wide ? "middle" : "top");
}

function panel(s: Stage, c: Content) {
  const { safe, u, ctx } = s;
  const wide = s.shape === "wide";
  const front = s.on(s.ground === "accent" ? "base" : s.ground === "none" ? "base" : "accent");
  // Captions take the foot of the panel, so it grows to keep its room for words.
  const foot = s.h - safe.y - safe.h;
  const size = wide ? s.w * 0.4 : Math.max(s.h * s.pick(0.4, 0.5, 0.42), foot + s.h * 0.27);
  const p = s.grow(0, 760);
  fillBox(ctx, { x: 0, y: 0, w: s.w, h: s.h }, front.colors.bg);
  drawPhoto(
    s,
    s.image(c.image),
    wide ? { x: size, y: 0, w: s.w - size, h: s.h } : { x: 0, y: 0, w: s.w, h: s.h - size },
    moveOf(s, c),
  );
  // The colour starts over the whole frame and opens like a door.
  const cover = wide ? s.w - (s.w - size) * p : s.h - (s.h - size) * p;
  fillBox(
    ctx,
    wide ? { x: 0, y: 0, w: cover, h: s.h } : { x: 0, y: s.h - cover, w: s.w, h: cover },
    front.colors.bg,
  );
  const words = wide
    ? { x: safe.x, y: safe.y, w: size - safe.x - 70 * u, h: safe.h }
    : { x: safe.x, y: s.h - size + 60 * u, w: safe.w, h: safe.y + safe.h - (s.h - size) - 60 * u };
  caption(front, c, words, wide ? "middle" : "top");
}
