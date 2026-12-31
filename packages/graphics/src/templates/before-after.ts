import { z } from "zod";
import { backdrop } from "../art.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { photo, photoPrint } from "../photos.ts";
import { circle, fillBox, line } from "../shapes.ts";
import { type Box, inset, type Stage, split } from "../stage.ts";
import { cue, photoId, Spot, template, words } from "../template.ts";
import { layout, text } from "../text.ts";

const Side = z.strictObject({ image: photoId, label: words(22), focus: Spot.optional(), cue });
const Content = z.strictObject({ before: Side, after: Side });
type Content = z.infer<typeof Content>;

export const beforeAfter = template({
  id: "beforeAfter",
  title: "Before and after",
  useFor: "Two photos of the same thing at different times.",
  variants: {
    wipe: "a line sweeps across and turns one into the other",
    pair: "two prints next to each other",
  },
  content: Content,
  example: {
    before: { image: "example", label: "1987" },
    after: { image: "example", label: "Today" },
  },
  minMs: 2600,
  idealMs: () => 5500,
  items: (c) => [c.before, c.after],
  draw(s, c) {
    if (s.variant === "pair") pair(s, c);
    else wipe(s, c);
  },
});

/** When the second photo comes: as the narrator says it, else a third of the way in, as if one more followed. */
const change = (s: Stage) => s.beat(1, 3, 200);

/** A label on a strip of colour, at the left or the right end of the room. */
function tag(
  s: Stage,
  label: string,
  room: Box,
  side: "left" | "right",
  at: number,
  loud: boolean,
) {
  const { u, colors } = s;
  const fill = loud ? colors.accent : colors.surface;
  const pad = 26 * u;
  const words = inset(room, pad, 0);
  const options = {
    role: "heading",
    max: 68,
    min: 34,
    maxLines: s.fitted && s.shape !== "wide" ? 2 : 1,
    align: side,
    keepAlign: true,
    valign: "middle",
    color: loud ? colors.onAccent : colors.ink,
    on: fill,
  } as const;
  const { box } = layout(s, label, words, options);
  const plate = inset(box, -pad, -14 * u);
  const w = plate.w * s.grow(at, 380);
  fillBox(s.ctx, { ...plate, x: side === "left" ? plate.x : plate.x + plate.w - w, w }, fill);
  text(s, label, words, options, { at: at + s.after(160), enter: "fade" });
}

function wipe(s: Stage, c: Content) {
  const { ctx, u, safe, colors } = s;
  const frame = { x: 0, y: 0, w: s.w, h: s.h };
  // Both photos move as one, so the change is all that is seen.
  const zoom: [number, number] = [1.02, 1.1];
  fillBox(ctx, frame, colors.surface);
  photo(s, s.image(c.before.image), frame, { zoom, focus: c.before.focus });
  // The second photo fills the frame for at least the last second, however short the clip is.
  const end = s.durationMs - 1000;
  const from = Math.max(0, Math.min(Math.max(1000, change(s)), end - 1200));
  const room = Math.max(1, end - from);
  const first = Math.min(1500, room * 0.45);
  const second = Math.min(900, room * 0.3);
  const pause = Math.min(Math.max(300, (s.durationMs - from) * 0.25), room - first - second);
  const p = EASE.inOut(clamp01((s.realMs - from) / first));
  // It rests half way, where both can be compared.
  const rest = lerp(0, 0.5, p);
  const finish = EASE.inOut(clamp01((s.realMs - from - first - pause) / second));
  const x = s.w * lerp(rest, 1.02, finish);
  if (x > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, x, s.h);
    ctx.clip();
    fillBox(ctx, frame, colors.surface);
    photo(s, s.image(c.after.image), frame, { zoom, focus: c.after.focus });
    ctx.restore();
  }
  const row = { ...safe, y: safe.y + safe.h - 110 * u, h: 110 * u };
  // Two long names have no room beside each other in a narrow frame, so the first stands above.
  const long = c.before.label.length + c.after.label.length > 20;
  const above = s.fitted && s.shape !== "wide" && long ? { ...row, y: row.y - 124 * u } : row;
  if (finish < 0.6) tag(s, c.before.label, above, "right", s.after(250), false);
  if (p > 0.55) tag(s, c.after.label, row, "left", from + first * 0.57, true);
  if (p > 0 && x < s.w) {
    line(
      s,
      [
        { x, y: 0 },
        { x, y: s.h },
      ],
      { color: colors.surface, width: 10 * u, rough: 0 },
    );
    ctx.fillStyle = colors.surface;
    circle(ctx, x, s.h * 0.46, 46 * u);
    ctx.fill();
    for (const way of [-1, 1])
      line(
        s,
        [
          { x: x + way * 12 * u, y: s.h * 0.46 - 14 * u },
          { x: x + way * 26 * u, y: s.h * 0.46 },
          { x: x + way * 12 * u, y: s.h * 0.46 + 14 * u },
        ],
        { color: colors.ink, width: 7 * u, rough: 0 },
      );
  }
}

function pair(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { safe, u } = s;
  const cells = split(safe, s.shape === "tall" ? "rows" : "columns", [1, 1], 60 * u);
  [c.before, c.after].forEach((side, i) => {
    const cell = cells[i]!;
    const at = i ? Math.max(700, change(s)) : 0;
    const label = 110 * u;
    if (s.t < at) return;
    photoPrint(
      s,
      s.image(side.image),
      { ...cell, h: cell.h - label - 14 * u },
      {
        at,
        tilt: i ? 1.5 : -1.5,
        move: { focus: side.focus },
      },
    );
    tag(
      s,
      side.label,
      { ...cell, y: cell.y + cell.h - label, h: label },
      "left",
      at + s.after(320),
      i === 1,
    );
  });
}
