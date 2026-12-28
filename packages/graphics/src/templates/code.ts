import { cssFont, drawableText } from "@picassio/render/fonts";
import { characters } from "@picassio/render/lines";
import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, mix, readable } from "../color.ts";
import { clamp01, EASE, lerp } from "../ease.ts";
import { circle, fillBox, roundRect } from "../shapes.ts";
import { type Box, type Stage, split } from "../stage.ts";
import { cue, template, words } from "../template.ts";
import { text } from "../text.ts";

const Content = z
  .strictObject({
    title: words(40).optional().describe("a file name, or what it shows"),
    lines: z
      .array(z.string().max(64))
      .min(1)
      .max(12)
      .describe('on a command line, start each command with "$ ". Other lines are its output'),
    notes: z
      .array(
        z.strictObject({
          from: z.number().int().min(1).max(12),
          to: z.number().int().min(1).max(12).optional(),
          text: words(60),
          cue,
        }),
      )
      .max(4)
      .optional()
      .describe("explains lines, counted from 1"),
  })
  .refine(
    (c) => (c.notes ?? []).every(({ from, to = from }) => from <= to && to <= c.lines.length),
    {
      path: ["notes"],
      error:
        "a note points at lines that are not there. Count the lines from 1, and give `from` before `to`",
    },
  );
type Content = z.infer<typeof Content>;

const isCommand = (line: string) => line.startsWith("$ ");

export const code = template({
  id: "code",
  title: "Code",
  useFor: "Code or commands, typed line by line, with notes on certain lines.",
  variants: { editor: "a code window", terminal: "a command line" },
  content: Content,
  example: {
    title: "greet.js",
    lines: [
      "const names = ['Ada', 'Linus'];",
      "",
      "for (const name of names) {",
      "  // runs once for each name",
      "  console.log('Hello ' + name);",
      "}",
    ],
    notes: [
      { from: 1, text: "A list holds both names" },
      { from: 3, to: 6, text: "The loop greets each one" },
    ],
  },
  minMs: 2600,
  idealMs: (c) => Math.max(4500, 900 + 450 * c.lines.length + 2200 * (c.notes?.length ?? 0)),
  items: (c) => c.notes ?? [],
  suits: (c) => (c.lines.some(isCommand) ? ["terminal"] : ["editor"]),
  draw,
});

const TOKEN =
  /(\/\/.*|#(?!\w*[;{]).*|(?<=^|\s)--\s.*)|("[^"]*"?|'[^']*'?|`[^`]*`?)|\b(\d[\d._]*)\b|\b(abstract|and|as|async|await|break|case|catch|class|const|continue|def|default|do|elif|else|enum|except|export|extends|false|finally|fn|for|from|func|function|if|implements|import|in|interface|is|lambda|let|match|new|nil|None|not|null|or|package|pass|private|public|raise|return|select|self|SELECT|FROM|WHERE|static|struct|super|switch|this|throw|true|True|False|try|type|undefined|use|var|void|while|with|yield)\b/g;
const KINDS = ["comment", "string", "number", "keyword"] as const;
type Kind = (typeof KINDS)[number] | "plain";

/** Cuts a line into pieces for colouring. Good enough for any common language. */
export function tokens(line: string): { text: string; kind: Kind }[] {
  const found: { text: string; kind: Kind }[] = [];
  let last = 0;
  for (const match of line.matchAll(TOKEN)) {
    if (match.index > last) found.push({ text: line.slice(last, match.index), kind: "plain" });
    found.push({ text: match[0], kind: KINDS[match.slice(1).findIndex((g) => g !== undefined)]! });
    last = match.index + match[0].length;
  }
  if (last < line.length) found.push({ text: line.slice(last), kind: "plain" });
  return found;
}

/**
 * Each plain letter on its own. Fonts for code join pairs such as "fi" and "->" into one sign, which
 * can be narrower and move the rest of the line. What is not plain, such as Hindi, stays together,
 * and so does everything around Arabic and Hebrew, which run the other way.
 */
const apart = (text: string): string[] =>
  /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text)
    ? [text]
    : (text.match(/[ -~](?!\p{M})|(?:[^ -~]|[ -~](?=\p{M}))+/gu) ?? []);

/** Where a line starts anew when no more than `room` letters' widths fit beside each other. */
function breaksOf(line: string, room: number, width: (text: string) => number): number[] {
  const letters = characters(line);
  const breaks: number[] = [];
  let from = 0;
  while (width(letters.slice(from).join("")) > room - (from ? HANG : 0)) {
    let to = from + 1;
    while (width(letters.slice(from, to + 1).join("")) <= room - (from ? HANG : 0)) to++;
    // After a space, a comma or a slash where there is one, not in the middle of a word.
    const last = letters.slice(from, to).findLastIndex((letter) => /[\s,;/(]/.test(letter));
    if (last > (to - from) * 0.4) to = from + last + 1;
    breaks.push(to);
    from = to;
  }
  return breaks;
}
/** How far the rest of a broken line stands in, in widths of the font. */
const HANG = 1.2;

function draw(s: Stage, c: Content) {
  const { u, safe, ctx } = s;
  const notes = c.notes ?? [];
  const wide = s.shape === "wide";
  // Lines of code are wide and low, so a tall frame has room for artwork under them.
  backdrop(
    s,
    s.shape === "tall" ? { x: s.w * 0.1, y: s.h * 0.72, w: s.w * 0.8, h: s.h * 0.28 } : "plain",
  );
  const [window, side] = notes.length
    ? wide
      ? split(safe, "columns", [2.3, 1], 60 * u)
      : split(safe, "rows", [s.pick(1, 2.1, s.fitted ? 2.8 : 1.9), 1], 44 * u)
    : [safe, null];
  // Code sits on a dark or a pale screen, whichever stands out from the ground.
  const screen = s.on(s.ground === "alt" ? "base" : "alt");
  const { colors } = screen;
  const p = s.arrive(0, 620);
  const bar = 76 * u;
  const pad = 44 * u;
  const lines = c.lines.map((line) => drawableText(line.replaceAll("\t", "  ")));
  ctx.save();
  // Measured, because an emoji or a Chinese character is wider than a letter.
  const widthOf = (line: string) => {
    ctx.font = cssFont(line || "a", s.theme.fonts.mono.family, 500, 100, s.region);
    ctx.textRendering = "geometricPrecision";
    return apart(line).reduce((sum, part) => sum + ctx.measureText(part).width, 0) / 100;
  };
  const widest = Math.max(...["0".repeat(s.fitted ? 16 : 24), ...lines].map(widthOf));
  const across = window!.w - pad * 2 - (s.fitted ? 20 : 60) * u;
  const down = window!.h - bar - pad * 1.6;
  let size = Math.min(
    (s.fitted ? s.pick(72, 64, 64) : s.pick(54, 46, 44)) * u,
    across / widest,
    down / (lines.length * 1.55),
  );
  // Lines that would be too small to read on a phone go on in the next row instead.
  let breaks = lines.map((): number[] => []);
  if (s.fitted && size < 36 * u)
    for (let larger = 44 * u; larger > size * 1.1; larger -= 2 * u) {
      const broken = lines.map((line) => breaksOf(line, across / larger, widthOf));
      const all = broken.reduce((sum, at) => sum + at.length + 1, 0);
      if (all * 1.55 * larger > down) continue;
      size = larger;
      breaks = broken;
      break;
    }
  ctx.restore();
  /** The first row of each line, and the row after the last. */
  const rowOf = [0];
  for (const at of breaks) rowOf.push(rowOf.at(-1)! + at.length + 1);
  const rows = rowOf.at(-1)!;
  // Code is typed letter by letter, outside the text engine, so lint hears about small code here.
  if (size < 24 * u) {
    const line = lines.reduce((a, b) => (b.length > a.length ? b : a));
    s.records?.push({
      text: line,
      role: "label",
      size: size / u,
      minSize: 24,
      box: window!,
      ink: window!,
      color: colors.ink,
      on: colors.bg,
      opacity: s.staying,
      broken: false,
      prop: false,
    });
  }
  // Lines spread out where there is height to spare.
  const spread = (window!.h - bar - pad * 1.6) / (rows * size);
  const gap = size * Math.max(1.55, Math.min(s.pick(1.75, 2.3, 1.9), spread));
  const height = bar + pad * 1.6 + gap * rows;
  // With the note under it, a short piece of code stands in the middle of the frame.
  const spare = (window!.h - height) / 2;
  const box: Box = {
    ...window!,
    y: window!.y + (wide || s.fitted ? spare : 0) + (1 - p) * 90 * u,
    h: height,
  };
  ctx.save();
  ctx.globalAlpha *= clamp01(p * 2);
  const radius = Math.min(s.theme.shape.radius, 26) * u;
  fillBox(ctx, { ...box, x: box.x + 16 * u, y: box.y + 18 * u }, alpha(s.colors.ink, 0.2), radius);
  fillBox(ctx, box, colors.bg, radius);
  ctx.save();
  roundRect(ctx, box, radius);
  ctx.clip();
  fillBox(ctx, { ...box, h: bar }, colors.surface);
  ctx.restore();
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = [colors.accent, colors.accent2, colors.muted][i]!;
    circle(ctx, box.x + (44 + i * 36) * u, box.y + bar / 2, 10 * u);
    ctx.fill();
  }
  ctx.restore();
  if (c.title)
    text(
      screen,
      c.title,
      { x: box.x + 170 * u, y: box.y, w: box.w - 210 * u, h: bar },
      {
        role: "label",
        font: "mono",
        max: s.fitted ? 42 : 32,
        min: s.fitted ? 24 : 20,
        maxLines: 1,
        valign: "middle",
        color: colors.muted,
        on: colors.surface,
      },
      { at: 120, enter: "fade", prop: true },
    );

  // The code is what opens the clip, so a note may wait for its word.
  const noted = (i: number) => s.moment(i, notes.length, 700 + 330 * lines.length);
  // All the typing is done before the first note, or in half of the clip.
  const first = notes.length ? noted(0) : s.durationMs * 0.55;
  const start = s.after(350);
  const each = Math.min(600, Math.max(60, (first - start - 200) / lines.length));
  const now = notes.findLastIndex((_, i) => s.t >= noted(i));
  const note = notes[now];
  const noteAt = note ? noted(now) : 0;
  const spotlight = note ? s.grow(noteAt, 360) : 0;
  const top = box.y + bar + pad * 0.8;
  /** The row of a line, and between two rows on the way from one line to another. */
  const rowAt = (line: number) => {
    const before = Math.min(lines.length - 1, Math.floor(line));
    return lerp(rowOf[before]!, rowOf[before + 1]!, line - before);
  };
  if (note) {
    const [from, to] = range(note);
    const previous = now > 0 ? range(notes[now - 1]!) : [from, to];
    const slide = EASE.inOut(s.progress(noteAt - 100, 420));
    const a = lerp(previous[0]!, from, slide);
    const b = lerp(previous[1]!, to, slide);
    const lit = { x: box.x, y: top + rowAt(a) * gap, w: box.w, h: (rowAt(b + 1) - rowAt(a)) * gap };
    fillBox(ctx, lit, alpha(colors.accent, 0.22 * (now ? 1 : spotlight)));
    fillBox(ctx, { ...lit, w: 10 * u }, colors.accent);
  }
  const on = readable(colors.accent, [colors.bg]);
  const paint: Record<Kind, string> = {
    plain: colors.ink,
    comment: colors.muted,
    string: readable(colors.accent2, [colors.bg]),
    number: readable(mix(colors.accent, colors.accent2, 0.5), [colors.bg]),
    keyword: on,
  };
  const terminal = s.variant === "terminal";
  const left = box.x + pad;
  const pieces = (line: string): { text: string; kind: Kind }[] => {
    if (!terminal) return tokens(line);
    if (!isCommand(line)) return [{ text: line, kind: "comment" }];
    return [
      { text: "$ ", kind: "keyword" },
      { text: line.slice(2), kind: "plain" },
    ];
  };
  lines.forEach((line, i) => {
    const at = start + i * each;
    if (s.t < at) return;
    const typed = clamp01((s.t - at) / (each * 0.9));
    const length = characters(line).length;
    const shown = Math.ceil(length * typed);
    let baseline = top + rowOf[i]! * gap + gap * 0.5 + size * 0.34;
    const [from, to] = note ? range(note) : [0, lines.length];
    const dim = note && (i < from || i > to) ? 1 - 0.5 * spotlight : 1;
    ctx.save();
    ctx.font = cssFont(line || "a", s.theme.fonts.mono.family, 500, size, s.region);
    ctx.textRendering = "geometricPrecision";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    const first = baseline;
    let x = left;
    let right = left;
    let room = shown;
    let written = 0;
    for (const token of pieces(line)) {
      if (room <= 0) break;
      const letters = characters(token.text);
      ctx.fillStyle = alpha(paint[token.kind], dim);
      const cuts = breaks[i]!.map((at) => at - written).filter(
        (at) => at >= 0 && at < letters.length,
      );
      const ends = [...cuts, letters.length];
      let from = 0;
      for (const [k, end] of ends.entries()) {
        for (const part of apart(letters.slice(from, Math.min(end, room)).join(""))) {
          ctx.fillText(part, x, baseline);
          x += ctx.measureText(part).width;
        }
        right = Math.max(right, x);
        from = end;
        if (k === cuts.length || end >= room) break;
        x = left + HANG * size;
        baseline += gap;
      }
      room -= letters.length;
      written += letters.length;
    }
    const place = { x: left, y: first - size, w: right - left, h: baseline - first + size * 1.3 };
    if (shown)
      s.records?.push({
        text: line,
        role: "code",
        size: size / u,
        minSize: 24,
        box: place,
        ink: place,
        color: colors.ink,
        on: colors.bg,
        opacity: s.staying,
        broken: false,
        prop: true,
      });
    if (typed < 1 || (i === lines.length - 1 && Math.floor(s.realMs / 450) % 2)) {
      ctx.fillStyle = on;
      ctx.fillRect(x + size * 0.1, baseline - size * 0.8, size * 0.5, size);
    }
    ctx.restore();
  });
  if (side && note)
    text(
      s,
      note.text,
      // It follows the window, however few lines that has.
      wide
        ? side
        : { ...side, y: box.y + box.h + 56 * u, h: side.y + side.h - box.y - box.h - 56 * u },
      {
        role: "title",
        max: s.pick(84, 108, 72),
        min: 40,
        maxLines: 5,
        valign: wide ? "middle" : "top",
      },
      { at: noteAt + s.after(100) },
    );
}

/** First and last line of a note, counted from 0. */
const range = ({ from, to = from }: { from: number; to?: number }) => [from - 1, to - 1] as const;
