import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, mix } from "../color.ts";
import { clamp01, EASE } from "../ease.ts";
import { circle, fillBox, roundRect } from "../shapes.ts";
import { type Box, type Stage, split } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { drawLayout, layout, text } from "../text.ts";

const Content = z.strictObject({
  name: words(24).describe("who the chat is with"),
  messages: z
    .array(z.strictObject({ from: z.enum(["me", "them"]), text: words(90), cue }))
    .min(2)
    .max(7),
});
type Content = z.infer<typeof Content>;

export const chat = template({
  id: "chat",
  title: "Chat",
  useFor: "A conversation in messages, for stories, jokes, and true events told in texts.",
  variants: { phone: "on a phone", open: "large bubbles without a phone" },
  content: Content,
  example: {
    name: "Grandma",
    messages: [
      { from: "me", text: "How long do I boil the eggs?" },
      { from: "them", text: "Until they are done." },
      { from: "me", text: "And how do I know when?" },
      { from: "them", text: "Your grandfather will complain." },
    ],
  },
  minMs: 2600,
  idealMs: (c) => Math.max(4000, readingMs(c) + 500 * c.messages.length),
  items: (c) => c.messages,
  draw(s, c) {
    if (s.variant === "open") open(s, c);
    else phone(s, c);
  },
});

function phone(s: Stage, c: Content) {
  const { u, ctx, safe, colors } = s;
  const wide = s.shape === "wide";
  backdrop(s, wide ? { x: s.w * 0.62, y: s.h * 0.1, w: s.w * 0.36, h: s.h * 0.85 } : undefined);
  const p = s.arrive(0, 700);
  // Wide frames show the top of a large phone: the bottom runs out of the picture.
  const w = s.pick(760, 900, 780) * u;
  const x = (s.w - w) / 2;
  const top = (s.shape === "tall" ? safe.y - 40 * u : 60 * u) + (1 - p) * s.h * 0.7;
  const h = s.shape === "tall" ? safe.h + 120 * u : s.h + 200 * u;
  const rim = 16 * u;
  const shell = { x, y: top, w, h };
  fillBox(ctx, { ...shell, x: x + 18 * u, y: top + 22 * u }, alpha("#000000", 0.18), 90 * u);
  fillBox(ctx, shell, colors.ink, 90 * u);
  const glass = { x: x + rim, y: top + rim, w: w - rim * 2, h: h - rim * 2 };
  const page = colors.surface;
  fillBox(ctx, glass, page, 76 * u);
  const bar = 150 * u;
  ctx.save();
  roundRect(ctx, glass, 76 * u);
  ctx.clip();
  const floor =
    s.shape === "tall"
      ? glass.y + glass.h - 30 * u
      : Math.min(s.h, safe.y + safe.h + (1 - p) * s.h);
  messages(
    s,
    c,
    {
      x: glass.x + 34 * u,
      y: glass.y + bar + 24 * u,
      w: glass.w - 68 * u,
      h: floor - glass.y - bar - 24 * u,
    },
    46,
    page,
  );
  fillBox(ctx, { ...glass, h: bar }, mix(page, colors.ink, 0.08));
  ctx.fillStyle = colors.accent;
  circle(ctx, glass.x + 92 * u, glass.y + bar * 0.55, 42 * u);
  ctx.fill();
  const initial = { x: glass.x + 50 * u, y: glass.y + bar * 0.55 - 42 * u, w: 84 * u, h: 84 * u };
  const quiet = { at: 0, enter: "none", prop: true } as const;
  text(
    s,
    [...c.name][0]!.toUpperCase(),
    initial,
    {
      role: "heading",
      max: 48,
      min: 20,
      align: "center",
      valign: "middle",
      maxLines: 1,
      color: colors.onAccent,
      on: colors.accent,
    },
    quiet,
  );
  text(
    s,
    c.name,
    { x: glass.x + 160 * u, y: glass.y + 24 * u, w: glass.w - 220 * u, h: bar - 34 * u },
    { role: "label", max: 44, min: 24, weight: 700, valign: "middle", maxLines: 1, on: page },
    quiet,
  );
  ctx.restore();
}

function open(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { safe, u, colors } = s;
  const [head, body] = split(safe, "rows", [0.11, 1], 20 * u);
  text(
    s,
    c.name,
    head!,
    { role: "heading", max: 54, maxLines: 1, valign: "middle", color: colors.muted },
    { at: 40, enter: "fade" },
  );
  messages(s, c, body!, s.pick(72, 62, 56), colors.bg, true);
}

/** Bubbles rise from below as they are sent, and push the older ones up and out. */
function messages(s: Stage, c: Content, room: Box, size: number, page: string, centred = false) {
  const { u, ctx, colors, theme } = s;
  const count = c.messages.length;
  const pad = 30 * u;
  const gap = 22 * u;
  const radius = theme.shape.radius < 4 ? 4 * u : 40 * u;
  const bubbles = c.messages.map((message) => {
    const mine = message.from === "me";
    const fill = mine ? colors.accent : mix(page, colors.ink, 0.13);
    const l = layout(
      s,
      message.text,
      { x: 0, y: 0, w: room.w * 0.8 - pad * 2, h: 420 * u },
      {
        role: "body",
        max: size,
        min: 30,
        maxLines: 5,
        weight: 500,
        color: mine ? colors.onAccent : s.textOn(fill),
        on: fill,
      },
    );
    return { mine, fill, l, w: l.box.w + pad * 2, h: l.box.h + pad * 1.3 };
  });
  // What scrolls this far up is behind the bar of the phone. Without a phone it fades away.
  const gone = room.y - 100 * u;
  const fade = (top: number) => (centred ? clamp01(1 + (top - room.y) / (80 * u)) : 1);
  // The other person is seen typing before each answer.
  const typing = (i: number) => (c.messages[i]!.from === "them" ? Math.min(700, i ? 700 : 250) : 0);
  let filled = 0;
  bubbles.forEach((bubble, i) => {
    const at = s.beat(i, count, 500);
    filled += (bubble.h + gap) * EASE.soft(s.progress(at - typing(i), 320));
  });
  // Without a phone around them, the messages take up the middle of the frame.
  const whole = bubbles.reduce((sum, bubble) => sum + bubble.h + gap, -gap);
  const spare = centred ? Math.max(0, room.h - whole) / 2 : 0;
  let y = room.y + spare + Math.min(0, room.h - spare - filled);
  bubbles.forEach(({ mine, fill, l, w, h }, i) => {
    const at = s.beat(i, count, 500);
    const from = at - typing(i);
    const here = y;
    y += (h + gap) * EASE.soft(s.progress(from, 320));
    if (s.t < from || here + h < gone || !fade(here)) return;
    const waiting = s.t < at;
    const p = s.arrive(waiting ? from : at, 380);
    const width = waiting ? 150 * u : w;
    const height = waiting ? 84 * u : h;
    const x = mine ? room.x + room.w - width : room.x;
    ctx.save();
    // It grows out of the corner it is spoken from.
    const cornerX = mine ? x + width : x;
    ctx.translate(cornerX, here + height);
    ctx.scale(0.6 + 0.4 * p, 0.6 + 0.4 * p);
    ctx.translate(-cornerX, -here - height);
    ctx.globalAlpha = Math.min(1, p * 2) * fade(here);
    ctx.beginPath();
    ctx.roundRect(x, here, width, height, [
      radius,
      radius,
      mine ? 8 * u : radius,
      mine ? radius : 8 * u,
    ]);
    ctx.fillStyle = fill;
    ctx.fill();
    if (waiting)
      for (let k = 0; k < 3; k++) {
        const hop = Math.max(0, Math.sin(s.realMs / 130 - k * 0.9));
        ctx.fillStyle = mix(fill, s.textOn(fill), 0.55);
        circle(ctx, x + (45 + k * 30) * u, here + height / 2 - hop * 10 * u, 9 * u);
        ctx.fill();
      }
    else {
      const visible = here > room.y - 10 * u && here + h < room.y + room.h + 10 * u;
      const dx = x + pad;
      const dy = here + pad * 0.65;
      // Lines that are gone are not drawn, and the rest of that bubble no longer counts as text.
      const cut = Math.max(0, Math.ceil((gone - dy) / l.lineHeight));
      drawLayout(
        s,
        {
          ...l,
          words: l.words
            .filter((word) => word.line >= cut)
            .map((word) => ({ ...word, x: word.x + dx, line: word.line - cut })),
          lines: l.lines.slice(cut).map((row) => ({ ...row, x: row.x + dx })),
          box: {
            ...l.box,
            x: l.box.x + dx,
            y: dy + cut * l.lineHeight,
            h: l.box.h - cut * l.lineHeight,
          },
        },
        { prop: !visible },
      );
    }
    ctx.restore();
  });
}
