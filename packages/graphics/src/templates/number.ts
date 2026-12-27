import { z } from "zod";
import { backdrop, plate } from "../art.ts";
import { alpha, mix } from "../color.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { circle, fillBox, line } from "../shapes.ts";
import { type Box, type Stage, split } from "../stage.ts";
import { cue, figure, readingMs, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Content = z.strictObject({
  value: figure,
  /** The old value, when the point is a change. */
  from: figure.optional(),
  prefix: z.string().max(4).optional(),
  suffix: z.string().max(12).optional(),
  decimals: z.number().int().min(0).max(3).optional(),
  label: words(60),
  context: words(90).optional(),
  source: words(60).optional(),
  cue,
});
type Content = z.infer<typeof Content>;

export function formatNumber(value: number, decimals = 0): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    // No "-0" on the way up to zero.
    signDisplay: "negative",
  });
}

function decimalsOf({ value, decimals }: { value: number; decimals?: number }): number {
  if (decimals !== undefined) return decimals;
  const size = Math.abs(value);
  // A tiny figure keeps two digits of its own, because 0.00 would be wrong.
  if (size > 0 && size < 0.01) {
    const places = Math.min(12, 1 - Math.floor(Math.log10(size)));
    return size.toFixed(places).replace(/0+$/, "").length - 2;
  }
  return Math.min(2, (String(value).split(".")[1] ?? "").length);
}

/** Counts up and lands on the value. The room is set by the final figure, so nothing jumps. */
function countUp(s: Stage, c: Content, room: Box, align: "left" | "center", landsAt: number): Box {
  const decimals = decimalsOf(c);
  const show = (value: number) =>
    `${c.prefix ?? ""}${formatNumber(value, decimals)}${c.suffix ?? ""}`;
  const start = c.from ?? 0;
  const length = Math.max(500, Math.min(1500, landsAt - 100));
  const p = clamp01((s.realMs - (landsAt - length)) / length);
  const eased = EASE.out(p);
  const value = p >= 1 ? c.value : lerp(start, c.value, eased);
  const longest = [show(c.value), show(start)].sort((a, b) => b.length - a.length)[0]!;
  const options = { role: "hero", align, valign: "middle", max: 420, maxLines: 1 } as const;
  const final = text(s, longest, room, options, { at: Number.POSITIVE_INFINITY });
  const punch = 1 + 0.07 * Math.sin(Math.PI * clamp01((s.realMs - landsAt) / 260));
  const { ctx } = s;
  const cx = final.box.x + final.box.w / 2;
  const cy = final.box.y + final.box.h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(punch, punch);
  ctx.translate(-cx, -cy);
  text(s, show(value), room, { ...options, max: final.size / s.u, color: s.colors.accentText });
  ctx.restore();
  return final.box;
}

export const number = template({
  id: "number",
  title: "Number",
  useFor: "One figure that matters. It counts up and lands. Works over footage.",
  variants: {
    figure: "one enormous figure",
    dots: "a figure beside 100 dots, for a percentage",
    change: "old value struck out, new value stamped, needs `from`",
  },
  content: Content,
  example: {
    value: 68,
    from: 41,
    suffix: "%",
    label: "of the city now lives near a park",
    context: "Twenty years ago it was fewer than half",
    source: "City survey, 2025",
  },
  minMs: 2200,
  idealMs: (c) => Math.max(3000, readingMs(c)),
  items: (c) => [{ cue: c.cue }],
  suits: (c) => [
    ...(c.from !== undefined ? ["change"] : []),
    ...(c.suffix?.trim() === "%" && c.value >= 0 && c.value <= 100 ? ["dots"] : []),
    "figure",
  ],
  overlay: true,
  ownPlate: true,
  draw(s, c) {
    if (s.overlay) {
      onPlate(s, c);
      return;
    }
    const { u, colors, ctx } = s;
    const beside = s.variant !== "dots" && s.shape === "wide";
    const beneath = s.variant !== "dots" && s.shape === "tall";
    backdrop(
      s,
      beside
        ? { x: s.w * 0.66, y: s.h * 0.16, w: s.w * 0.32, h: s.h * 0.84 }
        : beneath
          ? { x: s.w * 0.1, y: s.h * 0.72, w: s.w * 0.8, h: s.h * 0.28 }
          : undefined,
    );
    const landsAt = landing(s);
    const sourceHeight = c.source ? 44 * u : 0;
    const safe = { ...s.safe, h: s.safe.h - sourceHeight };
    let words = beside
      ? { ...safe, w: safe.w * 0.62 }
      : beneath
        ? { ...safe, h: safe.h * 0.84 }
        : safe;
    let align: "left" | "center" = s.shape === "wide" ? "left" : "center";
    if (s.variant === "dots") {
      const [figureSide, dotSide] =
        s.shape === "wide"
          ? split(safe, "columns", [1.15, 1], 90 * u)
          : split(safe, "rows", [s.pick(1, 1, 1.2), 1], 44 * u);
      words = figureSide!;
      align = "left";
      hundredDots(s, dotSide!, c.value, landsAt);
    }
    if (c.source)
      text(
        s,
        `Source: ${c.source}`,
        {
          ...words,
          y: (s.variant === "dots" ? safe.y + safe.h : words.y + words.h) + 8 * u,
          h: 36 * u,
        },
        { role: "caption", align, color: colors.muted, maxLines: 1 },
        { at: landsAt + s.after(500), enter: "fade" },
      );

    const context = c.context ? 1 : 0;
    const old = s.variant === "change" && c.from !== undefined;
    const [top, big, label, below] = split(
      { ...words, y: words.y + words.h * 0.04, h: words.h * 0.92 },
      "rows",
      [old ? 0.9 : 0.001, 2.4, 1.15, context * 0.9 + 0.001],
      14 * u,
    );
    if (old) {
      const before = text(
        s,
        `${c.prefix ?? ""}${formatNumber(c.from!, decimalsOf({ value: c.from!, decimals: c.decimals }))}${c.suffix ?? ""}`,
        top!,
        { role: "title", align, valign: "bottom", maxLines: 1, color: colors.muted, max: 120 },
        { at: 60 },
      ).box;
      line(
        s,
        [
          { x: before.x - 16 * u, y: before.y + before.h * 0.6 },
          { x: before.x + before.w + 16 * u, y: before.y + before.h * 0.44 },
        ],
        { color: colors.accent, width: 11 * u, progress: s.grow(landsAt - 700, 300) },
      );
    }
    const box = countUp(s, c, big!, align, landsAt);
    const underline = s.grow(landsAt - 40, 520);
    fillBox(
      ctx,
      {
        x: box.x + (align === "center" ? (box.w * (1 - underline)) / 2 : 0),
        y: label!.y - 4 * u,
        w: box.w * underline,
        h: 9 * u,
      },
      colors.ink,
    );
    text(
      s,
      c.label,
      { ...label!, y: label!.y + 26 * u, h: label!.h - 20 * u },
      { role: "heading", align, maxLines: 2, max: 74, min: 36 },
      { at: 120, enter: "mask" },
    );
    if (c.context)
      text(
        s,
        c.context,
        below!,
        { role: "body", align, maxLines: 3, color: colors.muted },
        { at: landsAt + s.after(320), enter: "fade" },
      );
  },
});

/** When the count is done. */
const landing = (s: Stage) => Math.min(s.durationMs * 0.6, Math.max(700, s.beat(0, 1, 1200) + 120));

/** Over footage: the figure and its words on a solid block in the lower corner. */
function onPlate(s: Stage, c: Content) {
  backdrop(s);
  const { u, safe, colors } = s;
  const landsAt = landing(s);
  const pad = 44 * u;
  const room = { x: safe.x + pad, y: 0, w: safe.w * s.pick(0.46, 1, 0.8) - pad * 2, h: 190 * u };
  const label = { role: "heading", maxLines: 2, max: 58 } as const;
  const context = { role: "body", maxLines: 2, max: 42, color: colors.muted } as const;
  const labelled = layout(s, c.label, room, label).box;
  const explained = c.context ? layout(s, c.context, room, context).box : null;
  const bottom = safe.y + safe.h - pad;
  const contextTop = bottom - (explained ? explained.h : 0);
  const labelTop = contextTop - (explained ? 14 * u : 0) - labelled.h;
  const big = { ...room, h: 230 * u, y: labelTop - 236 * u };
  plate(s, room.x + room.w + pad, big.y - pad * 0.5, safe.y + safe.h);
  countUp(s, c, big, "left", landsAt);
  text(s, c.label, { ...room, y: labelTop }, label, { at: 200, enter: "mask" });
  if (c.context)
    text(s, c.context, { ...room, y: contextTop }, context, {
      at: landsAt + s.after(200),
      enter: "fade",
    });
}

/** Ten rows of ten. The part that counts fills in with the figure. */
function hundredDots(s: Stage, box: Box, value: number, landsAt: number) {
  const { ctx, colors } = s;
  const size = Math.min(box.w, box.h);
  const gap = size / 10;
  const x0 = box.x + (box.w - size) / 2;
  const y0 = box.y + (box.h - size) / 2;
  const filled = Math.round(value);
  const start = Math.max(150, landsAt - 1300);
  for (let i = 0; i < 100; i++) {
    const row = Math.floor(i / 10);
    const column = i % 10;
    const shown = s.arrive((row + column) * 16, 320);
    if (shown <= 0) continue;
    const mine = i < filled ? s.arrive(lerp(start, landsAt, i / Math.max(1, filled)), 260) : 0;
    const radius = gap * (0.25 + 0.15 * mine) * shown;
    ctx.fillStyle =
      mine > 0
        ? mix(mix(colors.bg, colors.muted, 0.4), colors.accent, clamp01(mine))
        : alpha(colors.muted, 0.4);
    circle(ctx, x0 + (column + 0.5) * gap, y0 + (row + 0.5) * gap, radius);
    ctx.fill();
  }
}
