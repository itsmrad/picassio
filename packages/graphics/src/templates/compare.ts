import { z } from "zod";
import { backdrop, leave } from "../art.ts";
import { mix } from "../color.ts";
import { commonSize, sameSize } from "../data.ts";
import { badge, Icon } from "../icons.ts";
import { fillBox, panel } from "../shapes.ts";
import { type Box, inset, type Stage, split } from "../stage.ts";
import { cue, readingMs, template, words } from "../template.ts";
import { layout, type TextOptions, text } from "../text.ts";
import { isJoinedScript } from "../type.ts";

const Side = z.strictObject({ name: words(20), icon: Icon.optional() });
const Content = z.strictObject({
  left: Side,
  right: Side,
  rows: z
    .array(z.strictObject({ label: words(22), left: words(24), right: words(24), cue }))
    .min(1)
    .max(4),
  winner: z.enum(["left", "right"]).optional(),
});
type Content = z.infer<typeof Content>;

export const compare = template({
  id: "compare",
  title: "Compare",
  useFor: "Two things against each other, point by point.",
  variants: {
    clash: "two halves of the frame slam together",
    table: "a calm grid, one tile for each answer",
  },
  content: Content,
  example: {
    left: { name: "Night train", icon: "train-front" },
    right: { name: "Short flight", icon: "plane" },
    rows: [
      { label: "Door to door", left: "11 hours", right: "6 hours" },
      { label: "Carbon", left: "14 kg", right: "182 kg" },
      { label: "Sleep", left: "A real bed", right: "None" },
    ],
    winner: "left",
  },
  minMs: 2600,
  idealMs: (c) => Math.max(4000, readingMs(c)),
  items: (c) => c.rows,
  thin: thinRows,
  draw(s, c) {
    if (s.variant === "table") table(s, c);
    else clash(s, c);
  },
});

const wordsIn = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** An answer has to say more than the name above it: "Giant" under "Giant ball" does not. */
function thinRows(c: Content): string[] {
  const problems = c.rows.flatMap((row, i) =>
    (["left", "right"] as const)
      .filter((side) => {
        const name = wordsIn(c[side].name);
        const answer = wordsIn(row[side]);
        return answer.length > 0 && answer.every((word) => name.includes(word));
      })
      .map(
        (side) =>
          `content.rows.${i}.${side}: "${row[side]}" only repeats the name "${c[side].name}". Give a figure or a fact, or leave this row out`,
      ),
  );
  const [only, second] = c.rows;
  if (only && !second && !/\p{N}/u.test(only.left + only.right))
    problems.push(
      "content.rows: one row without a figure is not a comparison. Add a second row, or use another template",
    );
  return problems;
}

/** When the better side is shown: after the last row has been read. */
const verdictAt = (s: Stage, c: Content) =>
  Math.min(s.durationMs - 700, s.moment(c.rows.length - 1, c.rows.length, 900) + 1000);

const sidesOf = (c: Content) => [c.left, c.right] as const;
const NAME: TextOptions = { role: "title", min: 40, valign: "middle", maxLines: 2 };

/** The name of a side, with its icon beside it, or above it where there is no room beside. */
function heading(s: Stage, side: Content["left"], room: Box, size: number, at: number) {
  const { u } = s;
  const cx = room.x + room.w / 2;
  if (!side.icon) {
    text(s, side.name, room, { ...NAME, max: size, align: "center" }, { at, enter: "mask" });
    return;
  }
  const { box, radius, beside } = nameRoom(s, room);
  const name = layout(s, side.name, box, { ...NAME, max: size, align: beside ? "left" : "center" });
  const gap = 26 * u;
  const left = cx - (radius * 2 + gap + name.box.w) / 2;
  const centre = beside
    ? { x: left + radius, y: room.y + room.h / 2 }
    : { x: cx, y: room.y + radius };
  badge(s, side.icon, beside && s.rtl ? { ...centre, x: cx * 2 - centre.x } : centre, radius, {
    from: at - s.after(40),
  });
  const x = s.rtl ? left : left + radius * 2 + gap;
  text(
    s,
    side.name,
    beside ? { ...box, x, w: name.box.w * 1.03 } : box,
    { ...NAME, max: size, align: beside ? "left" : "center" },
    { at, enter: "mask" },
  );
}

function nameRoom(s: Stage, room: Box) {
  const { u } = s;
  const beside = s.shape === "wide";
  const radius = Math.min(room.h * (beside ? 0.42 : s.fitted ? 0.25 : 0.29), 84 * u);
  const box = beside
    ? { ...room, w: room.w - radius * 2 - 26 * u }
    : { ...room, y: room.y + radius * 2 + 14 * u, h: room.h - radius * 2 - 14 * u };
  return { beside, radius, box };
}

/** One size for both names. */
const nameSize = (s: Stage, c: Content, rooms: Box[], max: number) =>
  sameSize(
    s,
    sidesOf(c).map((side, k) => [side.name, side.icon ? nameRoom(s, rooms[k]!).box : rooms[k]!]),
    { ...NAME, max },
  );

const VALUE: TextOptions = { role: "heading", min: 34, align: "center", valign: "middle" };

/** One size for all answers: on one line where that stays large, so that "11 hours" is not torn apart. */
function answerSize(s: Stage, c: Content, max: number, boxOf: (k: number, i: number) => Box) {
  const answers = c.rows.flatMap(({ left, right }, i): [string, Box][] =>
    [left, right].map((value, k) => [value, boxOf(k, i)]),
  );
  const sizeOn = (maxLines: number) => commonSize(s, answers, { ...VALUE, max, maxLines });
  const single = sizeOn(1);
  return single >= 60 ? single : sizeOn(2);
}

/** In a row of short answers they may be larger than the size that suits all, but not by much. */
const rowSize = (
  s: Stage,
  row: Content["rows"][number],
  size: number,
  boxOf: (k: number) => Box,
) =>
  s.fitted
    ? sameSize(
        s,
        [row.left, row.right].map((value, k) => [value, boxOf(k)]),
        { ...VALUE, max: size * 1.5, min: Math.min(size, 34), maxLines: 1 },
      )
    : size;

/** An answer a little too long gets a little smaller. Only a much longer one needs a second line. */
function answerLook(s: Stage, value: string, box: Box, max: number): TextOptions {
  const single = { ...VALUE, max, maxLines: 1 };
  const enough = max * (s.fitted ? 0.85 : 0.7);
  return sameSize(s, [[value, box]], single) >= enough ? single : { ...single, maxLines: 2 };
}

function clash(s: Stage, c: Content) {
  const { u, ctx, safe } = s;
  const grounds =
    s.ground === "accent" ? (["accent", "base"] as const) : (["base", "accent"] as const);
  const sides = [s.on(s.overlay ? "base" : grounds[0]), s.on(grounds[1])];
  const count = c.rows.length;
  const wide = s.shape === "wide";
  const verdict = c.winner ? s.grow(verdictAt(s, c), 500) : 0;
  const win = c.winner === "left" ? 1 : c.winner === "right" ? -1 : 0;
  // Both sides are laid out for the narrower half, so the seam never moves over words.
  const lean = Math.abs(win) * s.w * 0.05;
  const middle = s.w / 2 + win * verdict * lean;
  if (!s.overlay) fillBox(ctx, { x: 0, y: 0, w: s.w, h: s.h }, sides[0]!.colors.bg);
  const settle = Math.min(1, s.arrive(0, 520));
  fillBox(ctx, { x: -s.w * (1 - settle), y: 0, w: middle, h: s.h }, sides[0]!.colors.bg);
  fillBox(
    ctx,
    { x: s.w - (s.w - middle) * settle, y: 0, w: s.w - middle, h: s.h },
    sides[1]!.colors.bg,
  );
  leave(s);

  const icons = c.left.icon || c.right.icon;
  const top = safe.h * (s.fitted ? s.pick(0.24, icons ? 0.33 : 0.2) : s.pick(0.24, 0.27, 0.28));
  const bodies = split(
    { ...safe, y: safe.y + top, h: safe.h - top },
    "rows",
    c.rows.map(() => 1),
  );
  const gap = 34 * u;
  const edge = Math.max(safe.x, s.w - safe.x - safe.w);
  const halfWidth = s.w / 2 - lean - edge - gap;
  const halves = [edge, s.w / 2 + lean + gap].map((x) => ({
    x,
    y: safe.y,
    w: halfWidth,
    h: top - 28 * u,
  }));
  // The buttons of a phone app take more of the right side than of the left.
  if (s.phone) Object.assign(halves[0]!, { x: safe.x, w: s.w / 2 - lean - gap - safe.x });

  // One label for both sides, across the seam. It is there before its answers are.
  const names: TextOptions = {
    role: "label",
    max: 58,
    maxLines: 1,
    align: "center",
    valign: "middle",
  };
  const row = bodies[0]!.h;
  const chipHeight = Math.min((wide ? 100 : 84) * u, row * (wide ? 0.5 : 0.34));
  const chipWidth = Math.min(safe.w * 0.62, (s.fitted && wide ? 520 : 440) * u);
  // The dots under some Arabic letters need room inside the chip.
  const dots = c.rows.some((row) => isJoinedScript(row.label)) ? chipHeight * 0.16 : 0;
  const chipText = { x: 0, y: 0, w: chipWidth - 32 * u, h: chipHeight - dots };
  names.max = sameSize(
    s,
    c.rows.map(({ label }) => [label, chipText]),
    names,
  );

  const cell = (k: number, i: number): Box => {
    const { x, w } = halves[k]!;
    const { y, h } = bodies[i]!;
    const taken = chipWidth / 2 - gap + (s.fitted ? 44 * u + lean / 2 : 24 * u);
    return wide
      ? { x: x + (k ? taken : 0), y, w: w - taken, h }
      : { x, y: y + 14 * u + chipHeight, w, h: h - chipHeight - 18 * u };
  };
  const nameMax = nameSize(s, c, halves, s.fitted ? s.pick(130, 110, 104) : s.pick(96, 76, 72));
  const size = answerSize(s, c, s.fitted ? s.pick(180, 160, 150) : s.pick(170, 130, 120), (k, i) =>
    inset(cell(k, i), 0, 10 * u),
  );
  sidesOf(c).forEach((side, k) => {
    const stage = sides[k]!;
    const { colors } = stage;
    // A rule above each row, out to the edge of the frame.
    c.rows.forEach((_, i) => {
      const w = (k ? s.w - middle : middle) * s.grow(260 + i * 90, 600);
      const x = k ? middle : middle - w;
      fillBox(ctx, { x, y: bodies[i]!.y, w, h: 3 * u }, mix(colors.bg, colors.ink, 0.2));
    });
    // Each side keeps to the middle of the half it has now.
    ctx.save();
    ctx.translate((middle - s.w / 2 + (k ? -lean : lean)) / 2, 0);
    heading(stage, side, halves[k]!, nameMax, s.after(340 + k * 120));
    c.rows.forEach((row, i) => {
      const at = s.moment(i, count, 900);
      if (s.t < at) return;
      const lost = win && win > 0 === (k === 1) ? verdict : 0;
      const focus = s.attention(i, count, 900);
      const value = k === 0 ? row.left : row.right;
      const max = Math.max(
        size,
        rowSize(s, row, size, (side) => cell(side, i)),
      );
      text(
        stage,
        value,
        cell(k, i),
        {
          ...answerLook(stage, value, cell(k, i), max),
          color: mix(mix(colors.muted, colors.ink, focus), colors.muted, lost),
        },
        { at: at + s.after(100 + k * 140), enter: k ? "slide" : "mask" },
      );
    });
    ctx.restore();
  });
  const chip = s.on("alt");
  ctx.translate(middle - s.w / 2, 0);
  c.rows.forEach(({ label }, i) => {
    const at = s.after(420 + i * 110);
    const grown = s.grow(at, 380);
    if (grown <= 0) return;
    const box = bodies[i]!;
    const y = wide ? box.y + (box.h - chipHeight) / 2 : box.y + 14 * u;
    const area = { x: (s.w - chipWidth * grown) / 2, y, w: chipWidth * grown, h: chipHeight };
    fillBox(ctx, area, chip.colors.bg, Math.min(s.theme.shape.radius, 28) * u);
    text(
      chip,
      label,
      { ...chipText, x: (s.w - chipText.w) / 2, y },
      { ...names, on: chip.colors.bg },
      { at: at + s.after(130), enter: "fade" },
    );
  });
}

function table(s: Stage, c: Content) {
  backdrop(s);
  const { u, colors, safe } = s;
  const count = c.rows.length;
  const wide = s.shape === "wide";
  const gap = 20 * u;
  const [head, body] = split(
    safe,
    "rows",
    [
      s.fitted && (c.left.icon || c.right.icon)
        ? s.pick(0.22, 0.36, 0.38)
        : s.pick(0.22, 0.24, 0.3),
      1,
    ],
    s.pick(20, s.fitted ? 24 : 40, 28) * u,
  );
  const rows = split(
    body!,
    "rows",
    c.rows.map(() => 1),
    gap,
  );
  const names: TextOptions = {
    role: "label",
    max: wide ? 68 : 56,
    min: 30,
    maxLines: wide ? 2 : 1,
    valign: "middle",
    align: s.rtl ? "right" : "left",
    keepAlign: true,
    weight: 600,
  };
  // Beside the answers in a wide frame, above them in a narrow one.
  const above = wide ? 0 : Math.min(74 * u, rows[0]!.h * 0.36);
  // The tile below would cover the dots under some Arabic letters.
  const dots = c.rows.some((row) => isJoinedScript(row.label)) ? above * 0.12 : 0;
  const nameBox = (row: Box) => (wide ? { ...row, w: safe.w * 0.27 } : { ...row, h: above - dots });
  names.max = commonSize(
    s,
    c.rows.map(({ label }, i) => [label, nameBox(rows[i]!)]),
    names,
  );
  const beside = wide
    ? Math.max(...c.rows.map(({ label }, i) => layout(s, label, nameBox(rows[i]!), names).box.w)) +
      44 * u
    : 0;
  const columns = (row: Box) =>
    split(s.along({ ...row, x: row.x + beside, w: row.w - beside }, safe), "columns", [1, 1], gap);
  const tile = (row: Box, k: number) => {
    const box = columns(row)[k]!;
    return { ...box, y: box.y + above, h: box.h - above };
  };
  const heads = columns(head!);
  const nameMax = nameSize(s, c, heads, s.fitted ? s.pick(130, 110, 104) : s.pick(96, 76, 72));
  const size = answerSize(s, c, s.fitted ? s.pick(170, 140, 130) : s.pick(150, 116, 104), (k, i) =>
    inset(tile(rows[i]!, k), 26 * u, 14 * u),
  );
  sidesOf(c).forEach((side, k) => {
    heading(s, side, heads[k]!, nameMax, s.after(120 + k * 140));
  });
  c.rows.forEach((row, i) => {
    const at = s.moment(i, count, 900);
    const focus = s.t < at ? 0 : s.attention(i, count, 900);
    text(
      s,
      row.label,
      s.along(nameBox(rows[i]!), safe),
      { ...names, color: mix(colors.muted, colors.ink, focus) },
      { at: s.after(200 + i * 90), enter: "fade" },
    );
    const spaceOf = (k: number) => inset(tile(rows[i]!, k), 26 * u, 14 * u);
    const max = Math.max(size, rowSize(s, row, size, spaceOf));
    [row.left, row.right].forEach((value, k) => {
      const box = tile(rows[i]!, k);
      const won =
        c.winner === (k ? "right" : "left") ? s.grow(verdictAt(s, c) + s.after(i * 90), 380) : 0;
      const fill = mix(colors.surface, colors.accent, won);
      const shown = s.grow(120 + i * 90 + k * 60, 420);
      if (shown > 0) panel(s, { ...box, h: box.h * shown }, fill);
      if (s.t < at) return;
      const space = spaceOf(k);
      text(
        s,
        value,
        space,
        {
          ...answerLook(s, value, space, max),
          on: fill,
          color: mix(mix(colors.muted, colors.ink, focus), colors.onAccent, won),
        },
        { at: at + s.after(60 + k * 120), enter: "mask" },
      );
    });
  });
}
