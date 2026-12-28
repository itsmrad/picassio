import { cssFont } from "@picassio/render/fonts";
import { onLayer, scaleOf, stamp } from "@picassio/render/layers";
import { isUnspaced } from "@picassio/render/lines";
import { z } from "zod";
import { backdrop } from "../art.ts";
import { alpha, mix } from "../color.ts";
import { plain, timesOf } from "../cues.ts";
import { clamp01, EASE, lerp, overshoot } from "../ease.ts";
import { exposed } from "../exposure.ts";
import { photo } from "../photos.ts";
import { fillBox, roundRect } from "../shapes.ts";
import type { Box, Picture, Stage } from "../stage.ts";
import { cue, photoId, readingMs, template, words } from "../template.ts";
import {
  baseline,
  drawEmphasis,
  guessesWidths,
  layout,
  type PlacedWord,
  RTL,
  record,
  type TextLayout,
  wordColor,
} from "../text.ts";
import type { Ground } from "../theme.ts";

const Content = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        text: words(60),
        image: photoId.optional(),
        cue,
      }),
    )
    .min(1)
    .max(6)
    .describe(
      "short lines that follow each other. Repeat words from one line in the next: they stay and slide to their new place. With an image, write _ where the picture stands in the line",
    ),
});
type Content = z.infer<typeof Content>;

export const sentence = template({
  id: "sentence",
  title: "Moving sentence",
  useFor:
    "The narrator's own words, each as it is said. Lines turn into each other, and a photo can stand inside a line and open to the whole frame. For an opening, a turn, or a line to remember.",
  variants: {
    centre: "big, in the middle",
    corner: "very big, built up from the lower corner",
    window: "a line with an image is cut out of the page, with the photo behind its letters",
  },
  content: Content,
  example: {
    lines: [
      { text: "Every river starts small" },
      { text: "Every river ends *wide*" },
      { text: "The *patient* ones move mountains" },
    ],
  },
  minMs: 1500,
  idealMs: (c) => Math.max(2400, readingMs(c) + 2200 * c.lines.filter((l) => l.image).length),
  // Without a cue the first words of a line are one, for they are what the narrator says.
  items: (c) =>
    c.lines.map((l) => ({
      cue: l.cue ?? l.text.replaceAll("*", "").split(/\s+/).filter(notSlot).slice(0, 3).join(" "),
    })),
  suits: (c) =>
    c.lines.some((l) => l.image && l.text.length <= 14)
      ? ["window"]
      : c.lines.some((l) => l.image)
        ? ["centre"]
        : ["centre", "corner"],
  overlay: true,
  voiced: true,
  since: 2,
  draw(s, c) {
    draw(s, planOf(s, c));
  },
});

const notSlot = (word: string) => word !== "_";
/** Letters nobody writes, as wide as the picture that stands in their place. */
const SLOT = "MWM";

/** The words that both lines have must weigh something: sliding a lone "a" across is only noise. */
const SHARED_LETTERS = 3;
/** Words that go away start this long before the new line. */
const LEAVE_MS = 190;
const TRAVEL_MS = 480;
/** The line makes room before the word is there. */
const ROOM_MS = 120;
const EDGE_MS = 560;
const OPEN_MS = 720;
/** A photo that fills the frame for less than this is not worth opening. */
const SEEN_MS = 450;

interface Token {
  word: PlacedWord;
  /** When it arrives, or null for a word that was in the line before. */
  bornAt: number | null;
  /** Where the same word stood in the line before. */
  from?: { x: number; y: number; size: number };
  /** The picture stands here. */
  slot: boolean;
  /** The next line has it too. */
  stays: boolean;
}

interface Line {
  text: string;
  layout: TextLayout;
  tokens: Token[];
  from: number;
  /** The next line starts, or the clip ends. */
  until: number;
  /** All words are there. */
  said: number;
  ground: Ground;
  /** A new ground comes in with this line. */
  turns: boolean;
  /** Its words go away before the next line, and are not wiped away by it. */
  leaves: boolean;
  picture?: Picture | null;
  /** The letters are holes in the page. */
  cutOut: boolean;
  opensAt: number;
}

function planOf(s: Stage, c: Content): Line[] {
  const corner = s.variant === "corner";
  const { safe } = s;
  const room = corner ? { ...safe, w: safe.w * s.pick(0.86, 1) } : safe;
  const cutOut = c.lines.map((line) => !!line.image && s.variant === "window" && !s.overlay);
  const texts = c.lines.map((line, i) => {
    if (!line.image || cutOut[i]) return line.text.split(/\s+/).filter(notSlot).join(" ");
    const parts = line.text.split(/\s+/);
    if (!parts.includes("_")) parts.push("_");
    return parts.map((word) => (notSlot(word) ? word : SLOT)).join(" ");
  });
  const place = (text: string, max: number) =>
    layout(s, text, room, {
      role: "hero",
      max,
      min: 60,
      align: corner ? "left" : "center",
      valign: corner ? "bottom" : "middle",
      maxLines: s.pick(3, 6, 5),
    });
  const largest = corner ? s.pick(340, 300, 250) : s.pick(300, 300, 250);
  const smallest = Math.min(...texts.map((text) => place(text, largest).size / s.u));
  // Short lines may be larger, but not so much that every change is a zoom.
  const layouts = texts.map((text, i) =>
    cutOut[i] ? place(text, 460) : place(text, Math.min(largest, smallest * 1.7)),
  );

  const count = c.lines.length;
  const starts = c.lines.map((_, i) =>
    i ? s.beat(i, count, 200) : Math.min(s.beat(0, count, 40), 40),
  );
  const order: Ground[] = ["base", "accent", "alt"];
  let ground = s.ground;
  const lines: Line[] = [];
  c.lines.forEach((line, i) => {
    const from = starts[i]!;
    const until = starts[i + 1] ?? s.durationMs;
    const old = lines[i - 1];
    const covered = !!old && old.opensAt < Number.POSITIVE_INFINITY;
    const own = layouts[i]!;
    const isSlot = (word: PlacedWord) => !!line.image && !cutOut[i] && isSlotText(word.text);
    const kept: Map<PlacedWord, PlacedWord> =
      old && !covered && !cutOut[i] && !old.cutOut ? shared(old.layout, own) : new Map();
    const born = bornTimes(s, own.words, kept, i ? from + 130 : from, until, i === 0);
    const tokens = own.words.map((word, k): Token => {
      const before = kept.get(word);
      const y = before && baseline(old!.layout, before.line);
      return {
        word,
        bornAt: born[k]!,
        from: before && { x: before.x, y: y!, size: old!.layout.size },
        slot: isSlot(word),
        stays: false,
      };
    });
    const arrived = born.map((at) => (at === null ? from + s.after(TRAVEL_MS) : at + s.after(400)));
    const said = Math.max(from, ...arrived);
    const turns = !!old && !s.overlay && (kept.size === 0 || covered || (i === count - 1 && i > 0));
    if (turns) ground = order[(order.indexOf(ground) + 1) % order.length]!;
    if (old) {
      const carried = new Set(kept.values());
      for (const token of old.tokens) token.stays = carried.has(token.word);
      old.leaves = !covered && (kept.size > 0 || !turns);
    }
    const opensAt = Math.max(said + 250, until - 2400);
    const opens = !!line.image && until - opensAt - s.after(OPEN_MS) >= SEEN_MS;
    lines.push({
      text: line.text,
      layout: { ...own, source: line.text },
      tokens,
      from,
      until,
      said,
      ground,
      turns,
      leaves: false,
      picture: line.image ? s.image(line.image) : undefined,
      cutOut: cutOut[i]!,
      opensAt: opens ? opensAt : Number.POSITIVE_INFINITY,
    });
  });
  return lines;
}

const isSlotText = (text: string) => text.toUpperCase() === SLOT;

/** Words of a line that were in the line before, in the same order: the longest such row of words. */
function shared(before: TextLayout, now: TextLayout): Map<PlacedWord, PlacedWord> {
  const [a, b] = [before.words, now.words];
  const same = (i: number, k: number) => {
    const key = plain(a[i]!.text);
    return key !== "" && !isSlotText(a[i]!.text) && key === plain(b[k]!.text);
  };
  const best = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let k = b.length - 1; k >= 0; k--)
      best[i]![k] = same(i, k)
        ? best[i + 1]![k + 1]! + 1
        : Math.max(best[i + 1]![k]!, best[i]![k + 1]!);
  const found = new Map<PlacedWord, PlacedWord>();
  for (let i = 0, k = 0; i < a.length && k < b.length; ) {
    if (same(i, k)) found.set(b[k++]!, a[i++]!);
    else if (best[i + 1]![k]! >= best[i]![k + 1]!) i++;
    else k++;
  }
  const letters = [...found.keys()].map((word) => word.text).join("");
  return letters.length >= SHARED_LETTERS || isUnspaced(letters) ? found : new Map();
}

/** When each word arrives: as it is said, or else at an even pace. null for words that are there. */
function bornTimes(
  s: Stage,
  all: PlacedWord[],
  kept: Map<PlacedWord, PlacedWord>,
  from: number,
  until: number,
  opens: boolean,
): (number | null)[] {
  const last = Math.max(from, until - 900);
  const spoken = timesOf(
    all.map((word) => word.text),
    s.speech?.words ?? [],
    from - 130,
    until,
  );
  const fresh = all.filter((word) => !kept.has(word)).length;
  const step = Math.min(230, (last - from) / Math.max(1, fresh));
  let count = 0;
  let previous = from - 60;
  return all.map((word, k) => {
    if (kept.has(word)) return null;
    // A word lands on its sound, so it leaves a little earlier.
    const wanted = spoken ? spoken[k]! - 90 : from + step * count;
    // Nobody looks at an empty frame until the voice starts.
    const at = opens && !count ? from : Math.max(previous + 60, Math.min(wanted, last));
    count++;
    previous = at;
    return at;
  });
}

interface Pose {
  x: number;
  y: number;
  width: number;
  size: number;
  /** How far below its place, in line heights. */
  drop: number;
  scale: number;
  shown: number;
  /** Only seen inside its row. */
  masked: boolean;
}

/** Where the words of a line are now. The line makes room for each one as it comes. */
function posesOf(s: Stage, line: Line): Pose[] {
  const { layout: l, tokens } = line;
  const xOf = (i: number) => tokens[i]!.word.x;
  const widthOf = (i: number) => tokens[i]!.word.width;
  const bornOf = (i: number) => tokens[i]!.bornAt ?? Number.NEGATIVE_INFINITY;
  // The first word of an empty line has nobody to make room.
  const alone = tokens.some((t) => t.bornAt === null) ? -1 : tokens.findIndex((t) => !t.slot);
  const there = tokens.map(({ bornAt }, i) =>
    bornAt === null || i === alone ? 1 : s.grow(bornAt - ROOM_MS, 400),
  );
  const rows = l.lines.map((_, r) =>
    tokens.flatMap((t, i) => (t.word.line === r ? [i] : [])).sort((a, b) => xOf(a) - xOf(b)),
  );
  const rowShown = rows.map((row) => Math.max(0, ...row.map((i) => there[i]!)));
  // The first word of a row comes in where it stands. Only the rows above move for it.
  for (const row of rows) {
    const first = row.reduce((a, b) => (bornOf(b) < bornOf(a) ? b : a), row[0]!);
    if (!tokens[first]!.slot) there[first] = 1;
  }
  const total = rowShown.reduce((sum, p) => sum + p, 0) * l.lineHeight;
  let top = l.box.y + (l.box.h - total) * (l.options.valign === "bottom" ? 1 : 0.5);
  const poses: Pose[] = [];
  rows.forEach((row, r) => {
    const gaps = row.map((i, k) => (k ? xOf(i) - xOf(row[k - 1]!) - widthOf(row[k - 1]!) : 0));
    const wide = row.reduce((sum, i, k) => sum + (widthOf(i) + gaps[k]!) * there[i]!, 0);
    const full = l.lines[r]!;
    const spare = full.width - wide;
    const centred = l.options.align === "center";
    let x = full.x + (centred ? spare / 2 : RTL.test(l.source) ? spare : 0);
    row.forEach((i, k) => {
      const token = tokens[i]!;
      x += gaps[k]! * there[i]!;
      const place = { x, y: top + l.lineHeight / 2 + l.size * 0.35, size: l.size };
      const width = token.word.width * there[i]!;
      x += width;
      poses[i] = {
        ...(token.from ? between(token.from, place, s.grow(line.from, TRAVEL_MS)) : place),
        width,
        ...movementOf(s, token, line),
      };
    });
    top += l.lineHeight * rowShown[r]!;
  });
  return poses;
}

type Place = NonNullable<Token["from"]>;
const between = (a: Place, b: Place, p: number): Place => ({
  x: lerp(a.x, b.x, p),
  y: lerp(a.y, b.y, p),
  size: lerp(a.size, b.size, p),
});

/** How a word comes in and goes away, in the way of the theme. */
function movementOf(s: Stage, { bornAt, stays }: Token, line: Line) {
  const still = { drop: 0, scale: 1, shown: 1, masked: false };
  if (line.leaves && !stays) {
    const gone = clamp01((s.t - line.until + LEAVE_MS) / LEAVE_MS);
    if (gone > 0) return { ...still, drop: -1.05 * gone ** 3, masked: true };
  }
  if (bornAt === null) return still;
  const p = s.progress(bornAt, 520);
  if (p <= 0) return { ...still, shown: 0 };
  if (p >= 1) return still;
  const style = s.enterStyle();
  if (style === "pop" || style === "stamp") {
    const lively = s.theme.motion.ease === "spring" ? 0.09 : 0.06;
    const size = overshoot(p, lively);
    return { ...still, scale: 0.55 + 0.45 * size, drop: 0.2 * (1 - size), shown: clamp01(p * 5) };
  }
  if (style === "fade")
    return { ...still, drop: 0.22 * (1 - EASE.settle(p)), shown: EASE.soft(clamp01(p * 1.4)) };
  return { ...still, drop: 1.05 * (1 - EASE.settle(p)), masked: true };
}

function draw(s: Stage, lines: Line[]) {
  const now = Math.max(
    0,
    lines.findLastIndex((line) => s.t >= line.from),
  );
  const line = lines[now]!;
  const old = lines[now - 1];
  const { ctx } = s;
  const stage = s.on(line.ground);
  const edge = line.turns ? EASE.inOut(s.progress(line.from, EDGE_MS)) : 1;
  if (old && edge < 1) {
    // Words that both lines have are drawn on both sides, each in the ink of its own ground.
    const both = old.tokens.some((token) => token.stays);
    ctx.save();
    drawLine(s.on(old.ground), both ? line : old);
    ctx.restore();
  }
  if (old && !line.turns && old.opensAt < s.t) {
    ctx.save();
    ctx.globalAlpha *= 1 - s.progress(line.from, 220);
    drawPhoto(s, old, { x: 0, y: 0, w: s.w, h: s.h });
    ctx.restore();
  }
  ctx.save();
  if (edge < 1) sideOf(s, edge, now % 2 === 1);
  drawLine(stage, line);
  ctx.restore();
  if (opening(s, line) < 0.3) record(stage, line.layout, stage.colors.ink, {}, 1);
}

/** Lets only the part show that a slanted edge has passed. */
function sideOf(s: Stage, p: number, sideways: boolean) {
  const { ctx, w, h } = s;
  const lean = Math.min(w, h) * 0.14;
  ctx.beginPath();
  if (sideways) {
    const x = (w + lean) * p;
    const points = [0, 0, x, 0, x - lean, h, 0, h];
    for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i]!, points[i + 1]!);
  } else {
    const y = h - (h + lean) * p;
    const points = [0, h, 0, y + lean, w, y, w, h];
    for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i]!, points[i + 1]!);
  }
  ctx.closePath();
  ctx.clip();
}

const opening = (s: Stage, line: Line) => EASE.inOut(s.progress(line.opensAt, OPEN_MS));

function drawLine(s: Stage, line: Line) {
  if (line.cutOut) return drawCutOut(s, line);
  backdrop(s);
  const { ctx } = s;
  const open = opening(s, line);
  if (open < 1) {
    ctx.save();
    drawWords(s, line);
    ctx.restore();
  }
  const slot = line.tokens.findIndex((token) => token.slot);
  if (slot < 0) return;
  const { x, y, width, size } = posesOf(s, line)[slot]!;
  if (width <= 1) return;
  const place = { x, y: y - size * 0.8, w: width, h: size * 0.88 };
  const whole = { x: 0, y: 0, w: s.w, h: s.h };
  const box = {
    x: lerp(place.x, whole.x, open),
    y: lerp(place.y, whole.y, open),
    w: lerp(place.w, whole.w, open),
    h: lerp(place.h, whole.h, open),
  };
  const radius = Math.min(s.theme.shape.radius * s.u, size * 0.22) * (1 - open);
  ctx.save();
  if (radius > 0.5) {
    roundRect(ctx, box, radius);
    ctx.clip();
  }
  drawPhoto(s, line, box);
  ctx.restore();
}

/** Under a photo with see-through parts there is still a page. */
function drawPhoto(s: Stage, line: Line, box: Box) {
  fillBox(s.ctx, box, s.colors.bg);
  photo(s, line.picture ?? null, box, { zoom: [1.03, 1.14] });
}

function drawWords(s: Stage, line: Line, holes = false) {
  const { ctx, colors } = s;
  const { layout: l, tokens } = line;
  ctx.font = cssFont(l.source, l.font.family, l.font.weight, l.size, s.region);
  ctx.letterSpacing = `${l.font.tracking * l.size}px`;
  ctx.textRendering = "geometricPrecision";
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.direction = RTL.test(l.source) ? "rtl" : "ltr";
  const goes = line.until < s.durationMs ? s.progress(line.until - 340, 170) : 0;
  const stress = holes ? 0 : Math.min(s.grow(line.said, 420), 1 - goes);
  const marked = l.words.some((word) => word.strong);
  if (marked) drawEmphasis(s, l, stress, 1, "under");
  // A blurred word asks for the same moments as its neighbours.
  const moments = new Map<number, Pose[]>();
  const poseAt = (stage: Stage, i: number) => {
    let all = moments.get(stage.t);
    if (!all) {
      all = posesOf(stage, line);
      moments.set(stage.t, all);
    }
    const pose = all[i]!;
    return pose.shown > 0 ? pose : null;
  };
  tokens.forEach(({ word, bornAt, slot }, i) => {
    if (slot) return;
    const cooled = bornAt === null ? 1 : s.progress(bornAt + 260, 420);
    const base = mix(colors.accentText, colors.ink, cooled);
    const color = holes ? "#000000" : wordColor(s, word, base, stress);
    exposed(
      s,
      (stage) => poseAt(stage, i),
      (a, b) =>
        Math.hypot(b.x - a.x, b.y - a.y + (b.drop - a.drop) * l.lineHeight) +
        Math.abs(b.scale * b.size - a.scale * a.size) * (word.width / l.size),
      (pose, share) => {
        const { x, y, size, drop, scale, shown, masked } = pose;
        ctx.save();
        if (masked) {
          ctx.beginPath();
          ctx.rect(x - size, y - size, word.width + size * 2, size * 1.34);
          ctx.clip();
        }
        const grown = (size / l.size) * scale;
        const middle = (word.width * size) / l.size / 2;
        const rise = size * 0.35;
        ctx.translate(x + middle, y - rise + drop * l.lineHeight);
        ctx.scale(grown, grown);
        const at = [-word.width / 2, l.size * 0.35] as const;
        if (word.strong && stress > 0 && s.theme.emphasis === "offset") {
          const shift = l.size * 0.055 * stress;
          const ink = s.ground === "accent" ? colors.surface : colors.accent2;
          ctx.fillStyle = alpha(ink, shown * share);
          ctx.fillText(word.text, at[0] + shift, at[1] + shift);
        }
        ctx.fillStyle =
          word.strong && s.theme.emphasis === "offset"
            ? alpha(mix(base, colors.accentText, stress), shown * share)
            : alpha(color, shown * share);
        ctx.fillText(word.text, ...at);
        ctx.restore();
      },
    );
  });
  if (marked) drawEmphasis(s, l, stress, 1, "over");
}

/** The page has holes in the shape of the words, with the photo behind. Then it opens at the words. */
function drawCutOut(s: Stage, line: Line) {
  backdrop(s, "plain");
  const { ctx } = s;
  // Lint draws on a canvas without pixels.
  if (guessesWidths(ctx)) return;
  const whole = { x: 0, y: 0, w: s.w, h: s.h };
  const open = opening(s, line);
  drawPhoto(s, line, whole);
  // Until the page opens, the photo is darker or lighter, so that the letters are easy to read.
  fillBox(ctx, whole, alpha(s.colors.ink, 0.42 * (1 - open)));
  if (open >= 1) return;
  const { layout: l } = line;
  const middle = l.box.y + l.box.h / 2;
  onLayer(
    ctx,
    (layer) => {
      const page = s.onto(layer as CanvasRenderingContext2D);
      fillBox(page.ctx, { x: -s.w, y: -s.h, w: s.w * 3, h: s.h * 3 }, s.colors.bg);
      layer.globalCompositeOperation = "destination-out";
      drawWords(page, line, true);
    },
    (page) => {
      if (!open) return stamp(ctx, page, ctx.globalAlpha);
      for (const way of [-1, 1]) {
        const shift = way * open * (way < 0 ? middle : s.h - middle) * 1.05;
        ctx.save();
        ctx.beginPath();
        ctx.rect(-s.w, way < 0 ? middle + shift - s.h * 2 : middle + shift, s.w * 3, s.h * 2);
        ctx.clip();
        stamp(ctx, page, ctx.globalAlpha, "source-over", 0, shift * scaleOf(ctx));
        ctx.restore();
      }
    },
  );
}
