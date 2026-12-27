import { newCanvas } from "@picassio/render/layers";
import { z } from "zod";
import { backdrop } from "../art.ts";
import { PRINT_MS, photoPrint } from "../photos.ts";
import { type Box, inset, type Picture, type Stage, split } from "../stage.ts";
import { cue, photoId, readingMs, Spot, template, words } from "../template.ts";
import { guessesWidths, text } from "../text.ts";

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
  variants: { pile: "prints dropped on a table, one on top of the other" },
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
  draw: pile,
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
  const prints = c.photos.map((each, i) => {
    const at = s.beat(i, count, 150);
    const tilt = (i % 2 ? 1 : -1) * (1.5 + next() * 4);
    const w = table!.w * 0.9;
    const h = Math.min(table!.h * 0.92, w * s.pick(0.8, 1, 0.8));
    const x = table!.x + (table!.w - w) * next();
    const y = table!.y + (table!.h - h) * next();
    // A print holds still once the next one lies on it.
    const untilMs = i < count - 1 ? s.beat(i + 1, count, 150) : undefined;
    const move = { focus: each.focus, untilMs };
    return { at, room: { x, y, w, h }, tilt, move, picture: s.image(each.image) };
  });
  const lay = (stage: Stage, some: typeof prints) => {
    for (const { picture, room, ...how } of some) photoPrint(stage, picture, room, how);
  };
  const landed = prints.filter(({ at }) => s.t >= at + s.after(PRINT_MS)).length;
  const still = Math.max(0, landed - 1);
  if (still) resting(s, inset(table!, -80 * u), prints.slice(0, still), lay);
  lay(s, prints.slice(still));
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

interface Pile<P> {
  key: string;
  prints: P[];
  canvas: CanvasImageSource;
}
const piles: Pile<{ picture: Picture | null }>[] = [];

/** Prints that lie still are drawn once and kept as one picture: a turned photo is slow to draw. */
function resting<P extends { picture: Picture | null }>(
  s: Stage,
  area: Box,
  prints: P[],
  lay: (s: Stage, prints: P[]) => void,
) {
  if (guessesWidths(s.ctx)) return;
  const at = s.ctx.getTransform();
  // A little sharper than needed, so that the slow push of the camera never asks for a new one.
  const scale = Math.ceil(Math.hypot(at.a, at.b) * 10 + 0.5) / 10;
  const places = prints.map((print) => ({ ...print, picture: null }));
  const key = JSON.stringify([area, scale, s.theme, s.colors, places]);
  const same = (pile: (typeof piles)[0]) =>
    pile.key === key &&
    pile.prints.every((p, i) => p.picture?.source === prints[i]!.picture?.source);
  let pile = piles.find(same);
  if (!pile) {
    const canvas = newCanvas(s.ctx, area.w * scale, area.h * scale);
    const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
    ctx.scale(scale, scale);
    ctx.translate(-area.x, -area.y);
    lay(s.onto(ctx), prints);
    pile = { key, prints, canvas };
    piles.push(pile);
    if (piles.length > 3) piles.shift();
  }
  s.ctx.drawImage(pile.canvas, area.x, area.y, area.w, area.h);
}
