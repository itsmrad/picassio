import { z } from "zod";
import { backdrop } from "../art.ts";
import { mix } from "../color.ts";
import { badge, Icon } from "../icons.ts";
import { photoPrint } from "../photos.ts";
import { fillBox } from "../shapes.ts";
import { type Stage, split } from "../stage.ts";
import { cue, photoId, readingMs, template, words } from "../template.ts";
import { drawLayout, layout, stacked, text } from "../text.ts";
import type { Ground } from "../theme.ts";

const Content = z.strictObject({
  heading: words(44),
  items: z
    .array(
      z.strictObject({
        name: words(26),
        detail: words(50).optional(),
        icon: Icon.optional(),
        image: photoId.optional(),
        cue,
      }),
    )
    .min(3)
    .max(7)
    .describe("in the order they are told: last place first, winner last"),
});
type Content = z.infer<typeof Content>;

export const rank = template({
  id: "rank",
  title: "Countdown",
  useFor: "A top list that counts down to number one.",
  variants: {
    countdown: "each place fills the frame",
    board: "a board that fills up from the bottom",
  },
  content: Content,
  example: {
    heading: "Animals that *never* drink",
    items: [
      { name: "Koala", detail: "Its water comes from leaves", icon: "leaf" },
      { name: "Desert tortoise", detail: "One rainstorm lasts a year", icon: "cloud-rain" },
      { name: "Kangaroo rat", detail: "Makes water out of dry seeds", icon: "wheat" },
    ],
  },
  minMs: 3000,
  idealMs: (c) => Math.max(4500, readingMs(c)),
  items: (c) => c.items,
  suits: (c) => (c.items.some((item) => item.image) ? ["countdown"] : ["countdown", "board"]),
  draw(s, c) {
    if (s.variant === "board") board(s, c);
    else countdown(s, c);
  },
});

function countdown(s: Stage, c: Content) {
  const count = c.items.length;
  const now = Math.max(0, s.current(count));
  const last = now === count - 1;
  const at = now ? s.beat(now, count) : Math.min(150, s.beat(0, count));
  // Number one gets the bright ground.
  const special: Ground = s.ground === "accent" ? "alt" : "accent";
  const swap = last && !s.overlay ? s.grow(at, 380) : 0;
  const stage = swap > 0 ? s.on(special) : s;
  const { ctx, u, safe } = s;
  if (swap < 1) backdrop(s, "plain");
  if (swap > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, s.h * (1 - swap), s.w, s.h * swap);
    ctx.clip();
    backdrop(stage, "plain");
    ctx.restore();
  }
  const { colors } = stage;
  const item = c.items[now]!;
  const [head, body] = split(
    safe,
    "rows",
    [s.fitted ? s.pick(0.14, 0.17, 0.17) : s.pick(0.12, 0.1, 0.11), 1],
    26 * u,
  );
  text(
    stage,
    c.heading,
    head!,
    {
      role: "heading",
      max: s.fitted ? 76 : 54,
      min: 38,
      maxLines: s.fitted ? s.pick(1, 2) : 1,
      color: colors.muted,
      valign: s.fitted ? "top" : "middle",
    },
    { at: 40, enter: "fade" },
  );
  const wide = s.shape === "wide";
  const picture = item.image ? s.image(item.image) : null;
  const visual = Boolean(picture || item.icon);
  const parts = wide
    ? split(body!, "columns", visual ? [0.62, 1.2, 0.85] : [0.62, 1.6, 0.001], 60 * u)
    : split(body!, "rows", visual ? [0.8, 0.8, 0.7] : [1, 0.9, 0.001], 24 * u);
  const [place, words, side] = parts as [typeof safe, typeof safe, typeof safe];
  text(
    stage,
    String(count - now),
    place,
    {
      role: "hero",
      max: s.pick(700, 560, 380),
      maxLines: 1,
      valign: wide ? "middle" : "bottom",
      color: colors.accentText,
    },
    { at, enter: "mask", length: 420 },
  );
  const [name, detail] = split(words, "rows", [1.2, item.detail ? 0.8 : 0.001], 20 * u);
  text(
    stage,
    item.name,
    name!,
    {
      role: "hero",
      max: s.fitted ? s.pick(230, 220, 190) : s.pick(150, 140, 110),
      min: 60,
      maxLines: 3,
      valign: wide ? (item.detail ? "bottom" : "middle") : "top",
    },
    { at: at + s.after(140) },
  );
  if (item.detail)
    text(
      stage,
      item.detail,
      detail!,
      { role: "body", max: s.fitted ? 64 : 56, maxLines: 3, color: colors.muted },
      { at: at + s.after(420), enter: "fade" },
    );
  if (picture) photoPrint(stage, picture, side, { at: at + 100, tilt: now % 2 ? 2.4 : -2.4 });
  else if (item.icon) {
    const radius = Math.min(side.w, side.h) * 0.46;
    badge(
      stage,
      item.icon,
      { x: wide ? side.x + side.w / 2 : side.x + radius, y: side.y + side.h / 2 },
      radius,
      { from: at + 100 },
    );
  }
}

function board(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { u, colors, safe, ctx } = s;
  const count = c.items.length;
  const [head, body] = split(safe, "rows", [s.pick(0.2, s.phone ? 0.19 : 0.15, 0.18), 1], 24 * u);
  text(
    s,
    c.heading,
    head!,
    { role: "title", max: s.fitted ? 120 : 92, maxLines: 2, valign: "middle" },
    { at: 60 },
  );
  const lanes = split(
    body!,
    "rows",
    c.items.map(() => 1),
    14 * u,
  );
  const radius = Math.min(s.theme.shape.radius, 24) * u;
  // Beside the name in a wide frame, below it in a narrow one with room for both.
  const beside = s.shape === "wide" || (s.fitted && lanes[0]!.h < 130 * u);
  c.items.forEach((item, i) => {
    const lane = lanes[count - 1 - i]!;
    const at = s.beat(i, count);
    // Empty places wait, so everyone sees what is still to come.
    fillBox(
      ctx,
      { ...lane, w: lane.w * s.grow(i * 40, 500) },
      mix(colors.bg, colors.surface, 0.8),
      radius,
    );
    const p = s.arrive(at, 520);
    const first = i === count - 1;
    const number = Math.min(lane.h * 1.25, 190 * u);
    const focus = s.attention(i, count);
    const fill = first ? colors.accent : mix(colors.surface, colors.muted, 0.12 + 0.12 * focus);
    if (p > 0) fillBox(ctx, { ...lane, w: lane.w * Math.min(1, p) }, fill, radius);
    const shown = s.t >= at;
    text(
      s,
      String(count - i),
      { x: lane.x + 26 * u, y: lane.y, w: number - 26 * u, h: lane.h },
      {
        role: "title",
        max: 110,
        min: 30,
        maxLines: 1,
        valign: "middle",
        color: shown ? s.textOn(fill) : colors.muted,
        on: shown ? fill : mix(colors.bg, colors.surface, 0.8),
      },
      { at: 120 + i * 40, enter: "fade" },
    );
    if (!shown) return;
    const ink = s.textOn(fill);
    const words = {
      x: lane.x + number,
      y: lane.y + 8 * u,
      w: lane.w - number - 30 * u,
      h: lane.h - 16 * u,
    };
    if (s.fitted && !beside) {
      const on = { color: ink, on: fill };
      const named = layout(
        s,
        item.name,
        { ...words, h: words.h * (item.detail ? 0.56 : 1) },
        { ...on, role: "heading", max: 90, min: 30, maxLines: 1 },
      );
      const said = item.detail
        ? layout(
            s,
            item.detail,
            { ...words, h: words.h * 0.4 },
            { ...on, role: "label", min: 24, maxLines: 2 },
          )
        : null;
      const [top, below] = stacked(said ? [named, said] : [named], words, 4 * u);
      drawLayout(s, top!, { at: at + s.after(160), enter: "mask" });
      if (below) drawLayout(s, below, { at: at + s.after(320), enter: "fade" });
      return;
    }
    const [name, detail] = item.detail
      ? beside
        ? split(words, "columns", [s.shape === "wide" ? 1 : 0.8, 1], 40 * u)
        : split(words, "rows", [1.15, 1])
      : [words, words];
    text(
      s,
      item.name,
      name!,
      {
        role: "heading",
        max: s.fitted ? 90 : 70,
        min: 30,
        maxLines: beside ? 2 : 1,
        valign: item.detail && !beside ? "bottom" : "middle",
        color: ink,
        on: fill,
      },
      { at: at + s.after(160), enter: "mask" },
    );
    if (item.detail)
      text(
        s,
        item.detail,
        detail!,
        {
          role: "label",
          max: 48,
          min: 24,
          maxLines: 2,
          valign: beside ? "middle" : "top",
          color: ink,
          on: fill,
        },
        { at: at + s.after(320), enter: "fade" },
      );
  });
}
