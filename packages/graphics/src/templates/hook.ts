import { z } from "zod";
import { backdrop } from "../art.ts";
import { fillBox } from "../shapes.ts";
import type { Stage } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { drawLayout, layout, text } from "../text.ts";
import type { Ground } from "../theme.ts";

const Content = z.strictObject({
  phrases: z
    .array(z.strictObject({ text: words(28), cue }))
    .min(1)
    .max(6)
    .describe("one sentence cut into short pieces"),
});
type Content = z.infer<typeof Content>;

export const hook = template({
  id: "hook",
  title: "Hook",
  useFor: "The first seconds: one sentence in huge type, piece by piece, in time with the voice.",
  variants: {
    punch: "each piece fills the frame, the colours flip on every cut",
    stack: "pieces pile up into a poster",
    build: "the whole sentence waits in grey and lights up as it is said",
  },
  content: Content,
  example: {
    phrases: [{ text: "This tiny seed" }, { text: "outlived" }, { text: "six empires" }],
  },
  minMs: 1500,
  idealMs: (c) => Math.max(2200, readingMs(c)),
  items: (c) => c.phrases,
  overlay: true,
  draw(s, c) {
    if (s.variant === "stack") stack(s, c);
    else if (s.variant === "build") build(s, c);
    else punch(s, c);
  },
});

function punch(s: Stage, c: Content) {
  const count = c.phrases.length;
  const now = Math.max(0, s.current(count, 0));
  const order: Ground[] = s.overlay ? ["none"] : ["base", "accent", "alt"];
  const start = order.indexOf(s.ground);
  const groundOf = (i: number) => order[(Math.max(0, start) + i) % order.length]!;
  const at = now ? s.beat(now, count, 0) : 0;
  // The new colour is wiped in over the last one, from a new side each time.
  const cut = now ? s.grow(at, 260) : 1;
  const stage = s.on(groundOf(now));
  if (cut < 1 && !s.overlay) backdrop(s.on(groundOf(now - 1)));
  const { ctx, safe, u } = s;
  ctx.save();
  if (cut < 1 && !s.overlay) {
    ctx.beginPath();
    if (now % 2) ctx.rect(0, s.h * (1 - cut), s.w, s.h * cut);
    else ctx.rect(0, 0, s.w * cut, s.h);
    ctx.clip();
  }
  backdrop(stage);
  const room = { x: safe.x + safe.w * 0.02, y: safe.y, w: safe.w * 0.96, h: safe.h };
  text(
    stage,
    c.phrases[now]!.text,
    room,
    {
      role: "hero",
      max: s.pick(400, 330, 300),
      min: 90,
      align: now % 3 === 1 ? "left" : "center",
      valign: "middle",
      maxLines: s.pick(3, 5, 4),
    },
    { at: at + 20, enter: now % 2 ? "stamp" : "mask", by: "word", stagger: 70 },
  );
  ctx.restore();
  if (count > 1 && !s.overlay)
    fillBox(
      ctx,
      { x: 0, y: s.h - 12 * u, w: (s.w * s.realMs) / s.durationMs, h: 12 * u },
      stage.colors.accent,
    );
}

/** Every piece as wide as the poster, so short words come out enormous. */
function stack(s: Stage, c: Content) {
  backdrop(s);
  const { safe, u, colors } = s;
  const count = c.phrases.length;
  const gap = 10 * u;
  const options = {
    role: "hero",
    max: 460,
    min: 60,
    maxLines: s.fitted && s.shape !== "wide" ? (count > 3 ? 1 : 2) : s.pick(1, 2, 1),
    align: "left",
  } as const;
  const natural = c.phrases.map((phrase) =>
    layout(s, phrase.text, { ...safe, h: safe.h * s.pick(0.62, 0.4, 0.5) }, options),
  );
  // The tail of a "p" stays clear of the band under the last piece.
  const tail = s.fitted && count > 1 ? (natural.at(-2)!.size ?? 0) * 0.14 : 0;
  const total = natural.reduce((sum, l) => sum + l.box.h, 0) + gap * (count - 1) + tail;
  const shrink = Math.min(1, safe.h / total);
  let y = safe.y + (safe.h - total * shrink) / 2;
  natural.forEach((l, i) => {
    const h = l.box.h * shrink;
    if (i === count - 1) y += tail * shrink;
    const box = { x: safe.x, y, w: safe.w, h };
    y += h + gap * shrink;
    const at = s.beat(i, count, 0);
    if (s.t < at) return;
    const last = i === count - 1 && count > 1;
    const fitted = layout(s, c.phrases[i]!.text, box, { ...options, max: (l.size * shrink) / u });
    const plate = last && !s.overlay;
    if (plate)
      fillBox(
        s.ctx,
        {
          x: 0,
          y: box.y - gap / 2,
          w: s.w * s.grow(at, 340),
          h: h * (s.fitted ? 1.14 : 1.08) + gap,
        },
        colors.accent,
      );
    drawLayout(
      s,
      {
        ...fitted,
        options: {
          ...fitted.options,
          color: plate ? colors.onAccent : colors.ink,
          on: plate ? colors.accent : colors.bg,
        },
      },
      { at: at + (plate ? 80 : 0), enter: i % 2 ? "slide" : "mask", by: "word" },
    );
  });
}

function build(s: Stage, c: Content) {
  backdrop(s);
  const { safe } = s;
  const count = c.phrases.length;
  const sentence = c.phrases.map((phrase) => phrase.text).join(" ");
  const l = layout(s, sentence, safe, {
    role: "title",
    max: s.pick(250, 215, 190),
    valign: "middle",
    maxLines: s.pick(5, 9, 7),
  });
  // Each piece's words light up one after another from its own beat.
  const counts = c.phrases.map(
    (phrase) => layout(s, phrase.text, safe, { role: "title" }).words.length,
  );
  const wordTimes = c.phrases.flatMap((_, i) => {
    const from = s.beat(i, count, 200);
    const to = i < count - 1 ? s.beat(i + 1, count, 200) : from + 280 * counts[i]!;
    const step = Math.min(300, (to - from) / Math.max(1, counts[i]!));
    return Array.from({ length: counts[i]! }, (_, k) => from + step * k);
  });
  drawLayout(s, l, { wordTimes });
}
