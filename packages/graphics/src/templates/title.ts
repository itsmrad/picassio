import { z } from "zod";
import { backdrop } from "../art.ts";
import { coverImage, fillBox } from "../shapes.ts";
import { type Box, inset, type Stage } from "../stage.ts";
import { readingMs, template, words } from "../template.ts";
import { drawLayout, landing, layout } from "../text.ts";

const Content = z.strictObject({
  kicker: words(28).optional(),
  title: words(60),
  subtitle: words(90).optional(),
  image: z.string().max(64).optional(),
});
type Content = z.infer<typeof Content>;

/** Kicker, title, and subtitle as one block, placed as a whole inside `room`. */
function stack(
  s: Stage,
  c: Content,
  room: Box,
  align: "left" | "center",
  max: number,
  on?: string,
) {
  const gap = 26 * s.u;
  const kicker = c.kicker
    ? layout(
        s,
        c.kicker,
        { ...room, h: 60 * s.u },
        { role: "label", align, maxLines: 1, weight: 700, on },
      )
    : null;
  const subtitle = c.subtitle
    ? layout(s, c.subtitle, { ...room, h: room.h * 0.28 }, { role: "body", align, maxLines: 3, on })
    : null;
  const used = (kicker ? kicker.box.h + gap : 0) + (subtitle ? subtitle.box.h + gap * 1.2 : 0);
  const title = layout(
    s,
    c.title,
    { ...room, h: room.h - used },
    { role: "title", align, max, maxLines: s.pick(4, 6, 5), on },
  );
  return { kicker, title, subtitle, gap, height: title.box.h + used };
}

function drawStack(s: Stage, block: ReturnType<typeof stack>, top: number, accentBar: boolean) {
  const { kicker, title, subtitle, gap } = block;
  let y = top;
  const place = (l: typeof title, at: number) => {
    const moved = { ...l, box: { ...l.box, y: at }, room: { ...l.room, y: at, h: l.box.h } };
    y = at + l.box.h;
    return moved;
  };
  if (kicker) {
    const moved = place(kicker, y);
    if (accentBar) {
      const width = 54 * s.u * s.grow(0, 500);
      const centred = kicker.options.align === "center";
      const x = centred ? kicker.box.x + kicker.box.w / 2 - width / 2 : kicker.box.x;
      fillBox(s.ctx, { x, y: moved.box.y - 26 * s.u, w: width, h: 10 * s.u }, s.colors.accent);
    }
    drawLayout(s, moved, { at: 40, enter: "wipe" });
    y += gap;
  }
  const at = s.after(kicker ? 160 : 60);
  const enter = s.enterStyle();
  drawLayout(s, place(title, y), { at, enter, by: enter === "pop" ? "word" : "line" });
  if (subtitle)
    drawLayout(s, place(subtitle, y + gap * 1.2), {
      at: at + landing(s, title, { enter }) + s.after(60),
      enter: "fade",
    });
}

export const title = template({
  id: "title",
  title: "Title",
  useFor: "Open a video or a big idea. Stress one phrase with *stars*.",
  variants: {
    side: "text on one side, artwork on the other",
    poster: "huge centred words",
    plate: "words on a solid block over the artwork or a photo",
  },
  content: Content,
  example: {
    kicker: "The long way home",
    title: "Why every river *bends*",
    subtitle: "A pebble, a fallen tree, and ten thousand years of patience",
  },
  minMs: 2000,
  idealMs: (c) => Math.max(2600, readingMs(c)),
  suits: (c) =>
    c.image ? ["plate"] : c.title.length <= 34 ? ["side", "poster", "plate"] : ["side", "plate"],
  overlay: true,
  draw(s, c) {
    const { safe, u } = s;
    if (s.variant === "poster" || s.overlay) {
      backdrop(s);
      const block = stack(s, c, safe, "center", s.pick(250, 230, 220));
      drawStack(s, block, safe.y + (safe.h - block.height) / 2, true);
      return;
    }
    if (s.variant === "plate") {
      const picture = s.image(c.image);
      backdrop(s, { x: s.w * 0.1, y: s.h * 0.04, w: s.w * 0.8, h: s.h * s.pick(0.96, 0.62, 0.7) });
      if (picture)
        coverImage(
          s.ctx,
          picture,
          { x: 0, y: 0, w: s.w, h: s.h },
          {
            zoom: 1.02 + (0.07 * s.realMs) / s.durationMs,
          },
        );
      const pad = 46 * u;
      const room = { ...safe, w: safe.w * s.pick(0.62, 1, 0.94) };
      const block = stack(
        s,
        c,
        inset({ ...room, h: safe.h * 0.62 }, pad),
        "left",
        s.pick(120, 118),
      );
      const height = block.height + pad * 2;
      const top = safe.y + safe.h - height;
      // It reaches the bottom of the frame, except in tall video, where apps cover that part.
      const plate = { x: room.x, y: top, w: room.w, h: s.pick(s.h - top, height, s.h - top) };
      const p = s.grow(0, 520);
      fillBox(s.ctx, { ...plate, x: 0, w: (plate.x + plate.w) * p }, s.colors.bg);
      fillBox(
        s.ctx,
        { x: 0, y: plate.y - 12 * u, w: (plate.x + plate.w) * p, h: 12 * u },
        s.colors.accent,
      );
      drawStack(s, block, plate.y + pad, false);
      return;
    }
    const wide = s.shape === "wide";
    const text = wide
      ? { ...safe, w: safe.w * 0.56 }
      : { ...safe, h: safe.h * s.pick(1, 0.6, 0.5) };
    backdrop(
      s,
      wide
        ? { x: s.w * 0.62, y: s.h * 0.14, w: s.w * 0.36, h: s.h * 0.86 }
        : {
            x: s.w * 0.08,
            y: s.h * s.pick(0, 0.58, 0.66),
            w: s.w * 0.84,
            h: s.h * s.pick(0, 0.42, 0.34),
          },
    );
    const block = stack(s, c, text, "left", s.pick(150, 150, 130));
    drawStack(s, block, wide ? text.y + (text.h - block.height) / 2 : text.y + 30 * u, true);
  },
});
