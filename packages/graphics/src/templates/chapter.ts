import { z } from "zod";
import { backdrop } from "../art.ts";
import { mix } from "../color.ts";
import { EASE, lerp } from "../ease.ts";
import { circle, fillBox, line } from "../shapes.ts";
import { inset, type Stage, split } from "../stage.ts";
import { readingMs, template, words } from "../template.ts";
import { drawLayout, layout, type Motion, stacked, type TextLayout, text } from "../text.ts";

const Content = z
  .strictObject({
    number: z.number().int().min(0).max(99),
    /** How many chapters there are. */
    of: z.number().int().min(2).max(12).optional(),
    title: words(48),
    note: words(80).optional(),
  })
  .refine((c) => !c.of || (c.number > 0 && c.number <= c.of), {
    path: ["number"],
    error: "use a number from 1 up to the number of chapters",
  });
type Content = z.infer<typeof Content>;

export const chapter = template({
  id: "chapter",
  title: "Chapter",
  useFor: "The start of a new part, with its number.",
  variants: {
    shutter: "the number fills the frame, then lifts away to show the title",
    split: "number on a colour block, title beside it",
    track: "a line of chapters with this one marked, needs `of`",
  },
  content: Content,
  example: {
    number: 2,
    of: 5,
    title: "The winter nobody planned for",
    note: "How one frozen harbour changed the price of bread",
  },
  minMs: 1800,
  idealMs: (c) => Math.max(3000, 900 + readingMs(c)),
  suits: (c) => (c.of ? ["track", "shutter"] : ["shutter", "split"]),
  draw(s, c) {
    if (s.variant === "split") beside(s, c);
    else if (s.variant === "track" && c.of) track(s, c, c.of);
    else shutter(s, c);
  },
});

function shutter(s: Stage, c: Content) {
  const { safe, u, ctx } = s;
  backdrop(s);
  const lift = EASE.inOut(s.progress(680, 620));
  const strip = s.pick(0.3, s.phone ? 0.34 : 0.32, 0.32) * s.h;
  const height = lerp(s.h, strip, lift);
  const front = s.on(s.ground === "accent" ? "base" : "accent");
  const words = { x: safe.x, y: strip + 50 * u, w: safe.w, h: safe.y + safe.h - strip - 50 * u };
  const [head, note] = split(words, "rows", [1, c.note ? 0.42 : 0.001], 22 * u);
  text(
    s,
    c.title,
    head!,
    {
      role: "hero",
      max: s.fitted ? s.pick(260, 230, 210) : s.pick(190, 170, 150),
      min: 72,
      maxLines: 4,
      valign: c.note ? "bottom" : "middle",
    },
    { at: 900 * s.theme.motion.tempo, enter: "mask" },
  );
  if (c.note)
    text(
      s,
      c.note,
      note!,
      { role: "body", maxLines: 3, color: s.colors.muted },
      { at: s.after(1250), enter: "fade" },
    );
  fillBox(ctx, { x: 0, y: 0, w: s.w, h: height }, front.colors.bg);
  // The number shrinks with the shutter and ends at its left.
  const pad = lerp(safe.y, 34 * u, lift);
  const digits = s.phone
    ? { ...safe, h: lerp(safe.h, strip - safe.y - 24 * u, lift) }
    : {
        x: safe.x,
        y: s.shape === "tall" ? lerp(safe.y, strip * 0.3, lift) : pad,
        w: safe.w,
        h: s.shape === "tall" ? lerp(safe.h, strip * 0.62, lift) : height - pad * 2,
      };
  ctx.save();
  text(
    front,
    String(c.number),
    digits,
    {
      role: "hero",
      max: s.pick(860, 900, 760),
      maxLines: 1,
      valign: "middle",
      color: front.colors.ink,
    },
    { at: 0, enter: "mask", length: 420, prop: true },
  );
  ctx.restore();
  // The other chapters, as marks on the right of the strip.
  const count = c.of ?? 0;
  const apart = s.phone ? Math.min(44 * u, (safe.w * 0.56) / count) : 44 * u;
  for (let i = 0; i < count; i++) {
    const shown = s.arrive(s.after(1150 + i * 50), 360);
    const color =
      i === c.number - 1 ? front.colors.ink : mix(front.colors.bg, front.colors.ink, 0.28);
    const x = safe.x + safe.w - (count - i - 0.5) * apart;
    fillBox(
      ctx,
      { x: x - 9 * u, y: digits.y + digits.h / 2 - 34 * u * shown, w: 18 * u, h: 68 * u * shown },
      color,
    );
  }
}

function beside(s: Stage, c: Content) {
  const { u, ctx, safe } = s;
  backdrop(s);
  const front = s.on(s.ground === "accent" ? "alt" : "accent");
  const wide = s.shape === "wide";
  const slide = s.grow(0, 720);
  const size = wide ? s.w * 0.4 : s.h * (s.phone ? 0.34 : 0.4);
  const block = wide
    ? { x: 0, y: s.h * (1 - slide), w: size, h: s.h }
    : { x: -s.w * (1 - slide), y: 0, w: s.w, h: size };
  fillBox(ctx, block, front.colors.bg);
  text(
    front,
    String(c.number),
    wide
      ? inset(
          { x: 0, y: 0, w: size, h: s.captions ? safe.y + safe.h : s.h },
          s.fitted ? safe.x : 50 * u,
          50 * u,
        )
      : { x: safe.x, y: safe.y, w: safe.w, h: size - safe.y },
    {
      role: "hero",
      max: 780,
      maxLines: 1,
      align: "center",
      valign: "middle",
      color: front.colors.ink,
    },
    { at: s.after(260), enter: "mask" },
  );
  const words = wide
    ? { x: size + 90 * u, y: safe.y, w: safe.x + safe.w - size - 90 * u, h: safe.h }
    : { x: safe.x, y: size + 60 * u, w: safe.w, h: safe.y + safe.h - size - 60 * u };
  const [head, note] = split(words, "rows", [1, c.note ? (wide ? 0.6 : 0.4) : 0.001], 40 * u);
  const title = text(
    s,
    c.title,
    head!,
    {
      role: "title",
      max: s.fitted ? s.pick(190, 190, 170) : s.pick(140, 150, 120),
      maxLines: 4,
      valign: wide && c.note ? "bottom" : wide ? "middle" : "top",
    },
    { at: s.after(420) },
  );
  const y = title.box.y + title.box.h + 26 * u;
  line(
    s,
    [
      { x: words.x, y },
      { x: words.x + 150 * u, y },
    ],
    {
      color: s.colors.accent,
      width: 10 * u,
      progress: s.grow(s.after(760), 420),
      cap: "butt",
    },
  );
  if (c.note)
    text(
      s,
      c.note,
      { ...note!, y: y + 34 * u, h: words.y + words.h - y - 34 * u },
      { role: "body", maxLines: 3, color: s.colors.muted },
      { at: s.after(900), enter: "fade" },
    );
}

function track(s: Stage, c: Content, count: number) {
  backdrop(s);
  const { safe, u, colors, ctx } = s;
  const now = c.number;
  const [rail, body] = split(safe, "rows", [s.pick(0.24, 0.16), 1], 30 * u);
  const y = rail!.y + rail!.h * 0.5;
  const left = rail!.x + 20 * u;
  const step = (rail!.w - 40 * u) / (count - 1);
  const travel = EASE.inOut(s.progress(s.after(200), 760));
  const at = lerp(Math.max(0, now - 2), now - 1, travel);
  line(
    s,
    [
      { x: left, y },
      { x: left + step * (count - 1), y },
    ],
    {
      color: mix(colors.bg, colors.muted, 0.5),
      width: 8 * u,
      progress: s.grow(0, 700),
    },
  );
  line(
    s,
    [
      { x: left, y },
      { x: left + step * at, y },
    ],
    {
      color: colors.accent,
      width: 14 * u,
      progress: s.grow(120, 420),
    },
  );
  for (let i = 0; i < count; i++) {
    const shown = s.arrive(i * 45, 380);
    const near = Math.max(0, 1 - Math.abs(i - at));
    ctx.fillStyle = i <= at + 0.01 ? colors.accent : mix(colors.bg, colors.muted, 0.6);
    circle(ctx, left + step * i, y, (16 + 26 * near) * u * shown);
    ctx.fill();
  }
  // The words set off while the line is still moving: the frame is not to stand empty.
  const land = s.after(560);
  const [label, title, note] = split(body!, "rows", [0.17, 1, c.note ? 0.4 : 0.001], 20 * u);
  if (s.fitted) {
    const words: [TextLayout, Motion][] = [
      [
        layout(s, `${c.number} / ${count}`, label!, {
          role: "heading",
          maxLines: 1,
          color: colors.accentText,
        }),
        { at: land, enter: "mask" },
      ],
      [
        layout(s, c.title, title!, {
          role: "hero",
          max: s.pick(260, 230, 210),
          min: 72,
          maxLines: 4,
        }),
        { at: land + s.after(120) },
      ],
    ];
    if (c.note)
      words.push([
        layout(s, c.note, note!, { role: "body", maxLines: 3, color: colors.muted }),
        { at: land + s.after(520), enter: "fade" },
      ]);
    stacked(
      words.map(([l]) => l),
      body!,
      24 * u,
    ).forEach((l, i) => {
      drawLayout(s, l, words[i]![1]);
    });
    return;
  }
  text(
    s,
    `${c.number} / ${count}`,
    label!,
    { role: "heading", maxLines: 1, valign: "bottom", color: colors.accentText },
    { at: land, enter: "mask" },
  );
  text(
    s,
    c.title,
    title!,
    { role: "hero", max: s.pick(200, 180, 150), min: 72, maxLines: 4, valign: "top" },
    { at: land + s.after(120) },
  );
  if (c.note)
    text(
      s,
      c.note,
      note!,
      { role: "body", maxLines: 3, color: colors.muted },
      { at: land + s.after(520), enter: "fade" },
    );
}
