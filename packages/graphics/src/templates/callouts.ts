import { z } from "zod";
import { alpha, mix } from "../color.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { photo } from "../photos.ts";
import { type Crop, circle, coverImage, fillBox, line, type Point, spotIn } from "../shapes.ts";
import { type Box, inset, type Stage } from "../stage.ts";
import { cue, photoId, readingMs, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Content = z.strictObject({
  image: photoId,
  marks: z
    .array(
      z.strictObject({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        text: words(40),
        cue,
      }),
    )
    .min(1)
    .max(5)
    .describe("places on the photo: 0,0 is the top left, 1,1 the bottom right"),
});

export const callouts = template({
  id: "callouts",
  title: "Callouts",
  useFor: "Pointing at parts of a photo, screenshot, or product.",
  variants: {
    tour: "the camera moves in on each part in turn",
    labels: "the whole photo with labels on lines",
  },
  content: Content,
  example: {
    image: "example",
    marks: [
      { x: 0.24, y: 0.42, text: "Salt eats the paint here first" },
      { x: 0.7, y: 0.66, text: "The hull was patched twice" },
    ],
  },
  minMs: 2400,
  idealMs: (c) => Math.max(1500 + 2400 * c.marks.length, readingMs(c)),
  items: (c) => c.marks,
  draw(s, c) {
    const { ctx, u, safe, colors } = s;
    const count = c.marks.length;
    const frame = { x: 0, y: 0, w: s.w, h: s.h };
    const picture = s.image(c.image);
    const tour = s.variant === "tour";
    // Every part gets the same time, the last one too.
    const start = (i: number) => s.beat(i, count + 1, 700);
    let crop: Crop = { zoom: 1.02 };
    if (tour)
      c.marks.forEach((mark, i) => {
        const p = EASE.inOut(clamp01((s.realMs - start(i) + 500) / 1000));
        crop = {
          zoom: lerp(crop.zoom!, 1.75, p),
          focusX: lerp(crop.focusX ?? 0.5, mark.x, p),
          focusY: lerp(crop.focusY ?? 0.5, mark.y, p),
        };
      });
    fillBox(ctx, frame, colors.surface);
    if (picture) coverImage(ctx, picture, frame, crop);
    else photo(s, null, frame);
    const stand = picture ?? { source: ctx.canvas, width: 4, height: 3 };
    const now = c.marks.findLastIndex((_, i) => s.t >= start(i));
    const taken: Box[] = [];
    c.marks.forEach((mark, i) => {
      const at = start(i);
      const spot = spotIn(stand, frame, crop, mark);
      const here = {
        x: Math.max(safe.x, Math.min(safe.x + safe.w, spot.x)),
        y: Math.max(safe.y, Math.min(safe.y + safe.h, spot.y)),
      };
      const label = place(s, mark.text, here, taken);
      taken.push(label.plate);
      if (s.t < at || (tour && i !== now)) return;
      const p = s.arrive(at, 480);
      // The others step back while one is talked about, and return for a final look.
      const focus =
        i === count - 1
          ? 1
          : Math.max(1 - s.grow(start(i + 1), 350), s.grow(start(count - 1) + 1400, 500));
      ring(s, here, at, p);
      line(s, [here, label.anchor], {
        color: colors.accent,
        width: 7 * u,
        progress: s.grow(at + s.after(180), 320),
        rough: 0.4,
      });
      const fill = mix(colors.surface, colors.accent, focus);
      const { plate } = label;
      const grown = s.grow(at + s.after(380), 380);
      fillBox(ctx, { ...plate, w: plate.w * grown }, fill, Math.min(s.theme.shape.radius, 20) * u);
      text(
        s,
        mark.text,
        label.room,
        { ...label.options, color: s.textOn(fill), on: fill },
        { at: at + s.after(520), enter: "fade" },
      );
    });
  },
});

function ring(s: Stage, at: Point, from: number, p: number) {
  const { ctx, colors, u } = s;
  const pulse = 1 + 0.12 * Math.sin((s.realMs - from) / 260);
  ctx.fillStyle = alpha(colors.accent, 0.28);
  circle(ctx, at.x, at.y, 44 * u * p * pulse);
  ctx.fill();
  ctx.fillStyle = colors.accent;
  circle(ctx, at.x, at.y, 17 * u * p);
  ctx.fill();
  ctx.strokeStyle = colors.surface;
  ctx.lineWidth = 6 * u;
  ctx.stroke();
}

/** Puts a label toward the roomier side of the frame, clear of the others. */
function place(s: Stage, value: string, at: Point, taken: Box[]) {
  const { u, safe } = s;
  const pad = 26 * u;
  const width = safe.w * s.pick(0.34, 0.74, 0.6);
  const options = { role: "body", max: 54, min: 34, maxLines: 3, weight: 600 } as const;
  const size = layout(s, value, { x: 0, y: 0, w: width, h: 230 * u }, options).box;
  const w = size.w + pad * 2 + 4 * u;
  const h = size.h + pad * 1.4;
  const down = at.y < safe.y + safe.h * 0.55 ? 1 : -1;
  const right = at.x < safe.x + safe.w * 0.5 ? 1 : -1;
  const reach = 110 * u;
  const fits = [
    [right, down],
    [right, -down],
    [-right, down],
    [-right, -down],
  ].map(([dx, dy]) => {
    const x = dx! > 0 ? at.x + reach * 0.5 : at.x - reach * 0.5 - w;
    const y = dy! > 0 ? at.y + reach : at.y - reach - h;
    return {
      x: Math.max(safe.x, Math.min(safe.x + safe.w - w, x)),
      y: Math.max(safe.y, Math.min(safe.y + safe.h - h, y)),
      w,
      h,
    };
  });
  const clear = (b: Box) =>
    !taken.some((t) => b.x < t.x + t.w && t.x < b.x + b.w && b.y < t.y + t.h && t.y < b.y + b.h) &&
    !(
      at.x > b.x - 30 * u &&
      at.x < b.x + b.w + 30 * u &&
      at.y > b.y - 30 * u &&
      at.y < b.y + b.h + 30 * u
    );
  const plate = fits.find(clear) ?? fits[0]!;
  const anchor = {
    x: Math.max(plate.x + 20 * u, Math.min(plate.x + plate.w - 20 * u, at.x)),
    y: plate.y > at.y ? plate.y + 4 * u : plate.y + plate.h - 4 * u,
  };
  const inside = inset(plate, pad, pad * 0.7);
  return {
    plate,
    anchor,
    room: { ...inside, w: inside.w + 4 * u },
    options: { ...options, max: 54 },
  };
}
