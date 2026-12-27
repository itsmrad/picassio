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

const Content = z.strictObject({
  title: words(40).optional().describe("a file name, or what it shows"),
  lines: z.array(z.string().max(64)).min(1).max(12),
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
});
type Content = z.infer<typeof Content>;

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
  draw,
});

const TOKEN =
  /(\/\/.*|#(?!\w*[;{]).*|--\s.*)|("[^"]*"?|'[^']*'?|`[^`]*`?)|\b(\d[\d._]*)\b|\b(abstract|and|as|async|await|break|case|catch|class|const|continue|def|default|do|elif|else|enum|except|export|extends|false|finally|fn|for|from|func|function|if|implements|import|in|interface|is|lambda|let|match|new|nil|None|not|null|or|package|pass|private|public|raise|return|select|self|SELECT|FROM|WHERE|static|struct|super|switch|this|throw|true|True|False|try|type|undefined|use|var|void|while|with|yield)\b/g;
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

function draw(s: Stage, c: Content) {
  backdrop(s, "plain");
  const { u, safe, ctx } = s;
  const notes = c.notes ?? [];
  const wide = s.shape === "wide";
  const [window, side] = notes.length
    ? wide
      ? split(safe, "columns", [2.3, 1], 60 * u)
      : split(safe, "rows", [s.pick(1, 2.1, 1.9), 1], 44 * u)
    : [safe, null];
  // Code sits on a dark or a pale screen, whichever stands out from the ground.
  const screen = s.on(s.ground === "alt" ? "base" : "alt");
  const { colors } = screen;
  const p = s.arrive(0, 620);
  const bar = 76 * u;
  const pad = 44 * u;
  const lines = c.lines.map((line) => drawableText(line.replaceAll("\t", "  ")));
  const rows = lines.length;
  const longest = Math.max(24, ...lines.map((line) => characters(line).length));
  ctx.font = cssFont("a", s.theme.fonts.mono.family, 500, 100);
  const advance = ctx.measureText("0").width / 100;
  const size = Math.min(
    s.pick(54, 46, 44) * u,
    (window!.w - pad * 2 - 60 * u) / (longest * advance),
    (window!.h - bar - pad * 1.6) / (rows * 1.55),
  );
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
  const gap = size * 1.55;
  const height = bar + pad * 1.6 + gap * rows;
  const box: Box = {
    ...window!,
    y: window!.y + (wide ? (window!.h - height) / 2 : 0) + (1 - p) * 90 * u,
    h: height,
  };
  ctx.save();
  ctx.globalAlpha = clamp01(p * 2);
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
        max: 32,
        min: 20,
        maxLines: 1,
        valign: "middle",
        color: colors.muted,
        on: colors.surface,
      },
      { at: 120, enter: "fade", prop: true },
    );

  // All the typing is done before the first note, or in half of the clip.
  const first = notes.length ? s.beat(0, notes.length, 700 + 330 * rows) : s.durationMs * 0.55;
  const start = s.after(350);
  const each = Math.min(600, Math.max(60, (first - start - 200) / rows));
  const now = s.current(notes.length, 700 + 330 * rows);
  const note = notes[now];
  const noteAt = note ? s.beat(now, notes.length, 700 + 330 * rows) : 0;
  const spotlight = note ? s.grow(noteAt, 360) : 0;
  const top = box.y + bar + pad * 0.8;
  if (note) {
    const [from, to] = range(note, rows);
    const previous = now > 0 ? range(notes[now - 1]!, rows) : [from, to];
    const slide = EASE.inOut(s.progress(noteAt - 100, 420));
    const a = lerp(previous[0]!, from, slide);
    const b = lerp(previous[1]!, to, slide);
    const lit = { x: box.x, y: top + a * gap, w: box.w, h: (b - a + 1) * gap };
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
  const left = box.x + pad + (terminal ? size * advance * 2 : 0);
  lines.forEach((line, i) => {
    const at = start + i * each;
    if (s.t < at) return;
    const typed = clamp01((s.t - at) / (each * 0.9));
    const length = characters(line).length;
    const shown = Math.ceil(length * typed);
    const baseline = top + i * gap + gap * 0.5 + size * 0.34;
    const [from, to] = note ? range(note, rows) : [0, rows];
    const dim = note && (i < from || i > to) ? 1 - 0.5 * spotlight : 1;
    ctx.save();
    ctx.font = cssFont(line || "a", s.theme.fonts.mono.family, 500, size);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    if (terminal && line && !line.startsWith(" ")) {
      ctx.fillStyle = alpha(on, dim);
      ctx.fillText("$", box.x + pad, baseline);
    }
    let x = left;
    let room = shown;
    for (const token of terminal ? [{ text: line, kind: "plain" as Kind }] : tokens(line)) {
      if (room <= 0) break;
      const letters = characters(token.text);
      const part = letters.slice(0, room).join("");
      ctx.fillStyle = alpha(paint[token.kind], dim);
      ctx.fillText(part, x, baseline);
      x += ctx.measureText(part).width;
      room -= letters.length;
    }
    if (typed < 1 || (i === rows - 1 && Math.floor(s.realMs / 450) % 2)) {
      ctx.fillStyle = on;
      ctx.fillRect(x + size * 0.1, baseline - size * 0.8, size * 0.5, size);
    }
    ctx.restore();
  });
  if (side && note)
    text(
      s,
      note.text,
      side,
      {
        role: "title",
        max: s.pick(84, 84, 64),
        min: 40,
        maxLines: 5,
        valign: wide ? "middle" : "top",
      },
      { at: noteAt + s.after(100) },
    );
}

/** First and last line of a note, counted from 0 and kept inside the code. */
function range(note: { from: number; to?: number }, rows: number): [number, number] {
  const from = Math.min(rows, note.from) - 1;
  return [from, Math.max(from, Math.min(rows, note.to ?? note.from) - 1)];
}
