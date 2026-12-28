import { contrast } from "./color.ts";
import type { Box, TextRecord } from "./stage.ts";
import WIDTHS from "./widths.json" with { type: "json" };

/** A canvas that draws nothing but knows how wide text is, so lint needs no fonts and no pixels. */
export function measuringCanvas(): CanvasRenderingContext2D {
  let font = "";
  let spacing = 0;
  const measure = (text: string) => {
    const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
    const family = /"([^"]+)"/.exec(font)?.[1] ?? "";
    const table = (WIDTHS as Record<string, number[]>)[family] ?? WIDTHS["Libre Franklin"];
    let width = 0;
    for (const char of text) {
      const code = char.codePointAt(0)!;
      if (code >= 32 && code < 127) width += table[code - 32]! / 1000;
      else if (/\p{M}/u.test(char)) width += 0.12;
      else width += code > 0x2e80 ? 1 : 0.62;
      width += spacing / size;
    }
    return { width: width * size };
  };
  const nothing = () => gradient;
  const gradient = { addColorStop() {} };
  return new Proxy({ guessesWidths: true } as unknown as CanvasRenderingContext2D, {
    get: (_, key) => (key === "measureText" ? measure : nothing),
    set: (_, key, value) => {
      if (key === "font") font = value;
      if (key === "letterSpacing") spacing = Number.parseFloat(value);
      return true;
    },
  });
}

/** Finds which field of the content a drawn text came from. */
function pathOf(content: unknown, text: string, path = "content"): string | null {
  if (typeof content === "string") return plain(content) === text ? path : null;
  if (content && typeof content === "object")
    for (const [key, value] of Object.entries(content)) {
      const found = pathOf(value, text, `${path}.${key}`);
      if (found) return found;
    }
  return null;
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** A figure on a chart is taken in at a glance, and may be counting up. */
const isFigure = (text: string) => /^[^\p{L}\d]{0,4}\d[\d.,]*\s?\S{0,8}$/u.test(text);
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export interface Sample {
  atMs: number;
  records: TextRecord[];
}

const plain = (text: string) => text.replaceAll("*", "").replace(/\s+/g, " ").trim();
const textsOf = (value: unknown): string[] =>
  typeof value === "string"
    ? [plain(value)]
    : value && typeof value === "object"
      ? Object.entries(value).flatMap(([name, part]) => (name === "cue" ? [] : textsOf(part)))
      : [];

/**
 * When a clip that opens with nothing but its heading shows its first item, or null when it opens well.
 * Without items, any text will do.
 */
export function emptyUntil(opening: Sample, later: Sample[], items: unknown[]): number | null {
  const wanted = new Set(textsOf(items));
  const shows = ({ records }: Sample) => {
    const seen = new Set(records.filter((r) => r.opacity > 0.5).map((r) => r.text));
    // The scales of a chart and code being typed are something to look at too.
    if (seen.size > 3 || records.some((r) => r.role === "code")) return true;
    return [...seen].some((text) => !wanted.size || wanted.has(text));
  };
  if (shows(opening)) return null;
  return later.find((sample) => sample.atMs > opening.atMs && shows(sample))?.atMs ?? null;
}

/** Reads what each sampled frame drew and says, in plain words, what a viewer would trip over. */
export function judge(
  samples: Sample[],
  content: unknown,
  frame: { width: number; height: number; durationMs: number; safe: Box },
): string[] {
  const problems = new Map<string, string>();
  const report = (key: string, message: string) => {
    if (!problems.has(key)) problems.set(key, message);
  };
  const seen = new Map<string, number>();
  // Text shows up somewhere between two samples.
  const between = samples.length > 1 ? samples[1]!.atMs - samples[0]!.atMs : 0;
  const faint = new Map<string, number>();

  for (const { atMs, records } of samples) {
    const visible = records.filter((r) => r.opacity > 0.5);
    for (const r of visible) {
      const path = pathOf(content, r.text);
      const name = path ?? `content: "${r.text}"`;
      if (!r.prop && r.role !== "caption" && !isFigure(r.text) && !seen.has(r.text))
        seen.set(r.text, atMs - between / 2);
      if (r.size < r.minSize * 0.985 && !r.prop) {
        const fits = Math.max(1, Math.floor(r.text.length * (r.size / r.minSize) ** 1.6));
        // Nobody can cut "$100" or "Year 1" any further.
        const advice =
          fits < 8
            ? "too small to read. Use fewer items or choose another variant"
            : `too long to read at this size. Cut it from ${r.text.length} to about ${fits} characters`;
        report(`${name} size`, `${name}: ${advice}`);
      }
      if (r.broken && !r.prop)
        report(`${name} broken`, `${name}: a long word is cut in two. Use a shorter word`);
      const { safe } = frame;
      const slack = Math.min(frame.width, frame.height) * 0.012;
      if (
        !r.prop &&
        (r.ink.x < safe.x - slack ||
          r.ink.y < safe.y - slack ||
          r.ink.x + r.ink.w > safe.x + safe.w + slack ||
          r.ink.y + r.ink.h > safe.y + safe.h + slack)
      )
        report(
          `${name} safe`,
          `${name}: runs outside the safe area. Shorten it or choose another variant`,
        );
      const ratio = contrast(r.color, r.on);
      const needed = r.size >= 56 ? 3 : 4.5;
      const low = ratio < needed - 0.05 ? (faint.get(r.text) ?? 0) + 1 : 0;
      faint.set(r.text, low);
      // Once may be a colour on its way to another.
      if (low > 1)
        report(
          `${r.color} ${r.on}`,
          `theme: ${r.color} text on ${r.on} is hard to read (${ratio.toFixed(1)} to 1, needs ${needed}). Change one of the colours`,
        );
    }
    visible.forEach((a, i) => {
      for (const b of visible.slice(i + 1)) {
        if (a.prop || b.prop || a.text === b.text) continue;
        const smaller = Math.min(a.ink.w * a.ink.h, b.ink.w * b.ink.h);
        if (overlap(a.ink, b.ink) > smaller * 0.08)
          report(
            `${a.text}|${b.text}`,
            `"${a.text}" and "${b.text}" overlap. Shorten one or choose another variant`,
          );
      }
    });
    const words = visible
      .filter((r) => !r.prop && !isFigure(r.text))
      .reduce((sum, r) => sum + countWords(r.text), 0);
    const limit = frame.width > frame.height ? 46 : 38;
    if (words > limit)
      report(
        "density",
        `content: ${words} words are on screen at once, at most ${limit} can be followed. Cut words or split this into two clips`,
      );
  }

  // People read one text after another, about three words a second.
  let clock = 0;
  for (const [text, atMs] of [...seen].sort((a, b) => a[1] - b[1]))
    clock = Math.max(clock, atMs) + 280 * countWords(text);
  const needed = clock + 400;
  if (needed > frame.durationMs + 900)
    report(
      "speed",
      `durationMs: too fast to read. The words need about ${seconds(needed)}, the clip lasts ${seconds(frame.durationMs)}. Make it longer or cut words`,
    );
  return [...problems.values()];
}
