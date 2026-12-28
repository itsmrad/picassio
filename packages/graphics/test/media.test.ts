import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, test } from "vitest";
import { picture } from "../scripts/samples.ts";
import {
  type DrawOptions,
  drawGraphic,
  type GraphicSpec,
  parseGraphic,
  textsIn,
} from "../src/index.ts";
import type { Box } from "../src/stage.ts";
import { initial } from "../src/template.ts";
import { tokens } from "../src/templates/code.ts";
import { context } from "./templates.ts";

const ARABIC = "متى ينضج البيض؟ لا أعرف.";
const WIDE = [960, 540] as const;
const TALL = [270, 480] as const;

function spec(template: string, variant: string, content: Record<string, unknown>, more = {}) {
  const parsed = parseGraphic({ template, variant, theme: "signal", content, seed: 1, ...more });
  if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
  return parsed.spec;
}

const at = (localMs: number, durationMs: number, [width, height]: readonly [number, number]) =>
  ({ localMs, durationMs, width, height, image: picture }) satisfies DrawOptions;

/** Draws one frame and keeps what was asked of the canvas. */
function watch(graphic: GraphicSpec, options: DrawOptions) {
  const { ctx } = context(options.width, options.height);
  const seen = {
    boxes: [] as Box[],
    circles: [] as { x: number; y: number }[],
    clips: [] as Box[],
    letters: [] as { text: string; x: number; width: number; direction: string }[],
    pictures: [] as number[][],
  };
  const spy = (name: string, note: (...args: number[]) => void) => {
    const target = ctx as unknown as Record<string, (...args: unknown[]) => unknown>;
    const real = target[name]!.bind(ctx);
    target[name] = (...args) => {
      note(...(args as number[]));
      return real(...args);
    };
  };
  const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
  spy("roundRect", (x, y, w, h) => seen.boxes.push(box(x!, y!, w!, h!)));
  spy("fillRect", (x, y, w, h) => seen.boxes.push(box(x!, y!, w!, h!)));
  spy("rect", (x, y, w, h) => seen.clips.push(box(x!, y!, w!, h!)));
  spy("arc", (x, y) => seen.circles.push({ x: x!, y: y! }));
  spy("drawImage", (_, ...rest) => seen.pictures.push(rest));
  spy("fillText", (text, x) => {
    const value = String(text);
    const { width } = ctx.measureText(value);
    seen.letters.push({ text: value, x: x!, width, direction: ctx.direction });
  });
  const texts = textsIn(ctx, graphic, options);
  return { ...seen, texts };
}

const holds = (a: Box, b: Box) =>
  a.x <= b.x + 1 && a.y <= b.y + 1 && a.x + a.w >= b.x + b.w - 1 && a.y + a.h >= b.y + b.h - 1;

describe("Arabic", () => {
  test("messages stay in their bubbles", () => {
    const messages = [
      { from: "me", text: ARABIC },
      { from: "them", text: ARABIC },
    ];
    for (const shape of [WIDE, TALL]) {
      const { texts, boxes, letters } = watch(
        spec("chat", "phone", { name: "Mona", messages }),
        at(5000, 6000, shape),
      );
      const said = texts.filter((r) => r.text === ARABIC);
      expect(said).toHaveLength(2);
      // The phone itself is wider than a bubble can be.
      const bubbles = boxes.filter((b) => b.w < shape[0] * 0.7 && b.h > 5);
      for (const { ink } of said) expect(bubbles.some((b) => holds(b, ink))).toBe(true);
      const words = letters.filter(({ text }) => /\p{Script=Arabic}/u.test(text));
      expect(new Set(words.map((w) => w.direction))).toEqual(new Set(["rtl"]));
      expect(letters.find((w) => w.text === "Mona")!.direction).toBe("ltr");
    }
  });

  test("words on a photo stay on their strip", () => {
    const content = { image: "example", title: ARABIC, note: ARABIC };
    for (const shape of [WIDE, TALL]) {
      const { texts, boxes } = watch(spec("photo", "full", content), at(5000, 6000, shape));
      const strips = boxes.filter((b) => b.h < shape[1] * 0.6);
      expect(texts).toHaveLength(2);
      for (const { ink } of texts) expect(strips.some((b) => holds(b, ink))).toBe(true);
    }
  });

  test("a name and a role stay on their block", () => {
    const content = { name: "منى حداد", role: "مهندسة جسور" };
    for (const shape of [WIDE, TALL])
      for (const variant of ["plate", "bar", "tab"]) {
        const { texts, clips } = watch(spec("lowerThird", variant, content), at(2500, 4000, shape));
        const blocks = clips.filter((b) => b.w < shape[0] * 0.9);
        expect(texts).toHaveLength(2);
        for (const { ink } of texts)
          expect(
            blocks.some((b) => holds(b, ink)),
            variant,
          ).toBe(true);
      }
  });

  test("the words of a button stay on it", () => {
    const content = { title: "شكرا", action: "اشترك الآن" };
    for (const shape of [WIDE, TALL])
      for (const variant of ["sign", "screens"]) {
        const graphic = spec("end", variant, content, { theme: "riso" });
        const { texts } = watch(graphic, at(3000, 6000, shape));
        const { ink, box } = texts.find((r) => r.text === content.action)!;
        // The button is as wide as its words, from the start of their room.
        expect(ink.x, variant).toBeCloseTo(box.x);
      }
  });

  test("the two labels of a comparison stand at their own ends", () => {
    const side = (label: string) => ({ image: "example", label });
    const content = { before: side("قبل"), after: side("بعد") };
    // The change rests half way here, and shows both.
    const { texts } = watch(spec("beforeAfter", "wipe", content), at(3600, 6000, WIDE));
    const ink = (label: string) => texts.find((r) => r.text === label)!.ink;
    expect(ink("بعد").x + ink("بعد").w).toBeLessThan(WIDE[0] / 2);
    expect(ink("قبل").x).toBeGreaterThan(WIDE[0] / 2);
  });

  test("a name in Latin letters keeps the order of its words", () => {
    // It has one line, so the places of all its words can be compared.
    const { letters } = watch(
      spec("lowerThird", "bar", { name: "زرنا North Bay أمس" }),
      at(2500, 4000, WIDE),
    );
    const x = (word: string) => letters.find((w) => w.text === word)!.x;
    expect(x("North")).toBeLessThan(x("Bay"));
    expect(x("Bay")).toBeLessThan(x("زرنا"));
    expect(x("أمس")).toBeLessThan(x("North"));
  });

  test("a chat of short words is mirrored, whoever writes them", () => {
    const messages = ["كم؟", "لا", "هل", "لا"].map((text, i) => ({
      from: i % 2 ? "them" : "me",
      text,
    }));
    const graphic = spec("chat", "phone", { name: "مي", messages }, { theme: "riso" });
    // The artwork is drawn first, in the corner where lines end.
    expect(watch(graphic, at(5000, 6000, TALL)).circles[0]!.x).toBeLessThan(TALL[0] / 2);
  });

  test("a photo id or an English cue does not change where words stand", () => {
    const places = (unread: object) => {
      const events = ["قبل", "بعد"].map((text) => ({ when: "عام", text, ...unread }));
      return watch(spec("timeline", "journey", { events }), at(2500, 6000, WIDE)).letters;
    };
    expect(places({ image: "a-long-id-of-a-photo-in-latin-letters" })).toEqual(
      places({ image: "7" }),
    );
    expect(places({ cue: 'they say "before" and after' })).toEqual(places({}));
  });
});

describe("callouts", () => {
  const marks = [
    { x: 0.1, y: 0.5, text: "The door" },
    { x: 0.95, y: 0.9, text: "The boat" },
  ];

  test("a mark points at its own part of the photo, also when the frame cuts the photo", () => {
    for (const shape of [WIDE, TALL])
      for (const variant of ["labels", "tour"])
        for (const [i, localMs] of [2500, 7900].entries()) {
          const { pictures, circles } = watch(
            spec("callouts", variant, { image: "example", marks }),
            at(localMs, 8000, shape),
          );
          const [sx, sy, sw, sh, x, y, w, h] = pictures[0]!;
          const { width, height } = picture("example")!;
          const spot = {
            x: x! + ((marks[i]!.x * width - sx!) / sw!) * w!,
            y: y! + ((marks[i]!.y * height - sy!) / sh!) * h!,
          };
          const where = `${variant} ${shape} mark ${i}`;
          expect(spot.x, where).toBeGreaterThan(0);
          expect(spot.x, where).toBeLessThan(shape[0]);
          const near = circles.some((c) => Math.hypot(c.x - spot.x, c.y - spot.y) < 1);
          expect(near, where).toBe(true);
        }
  });

  test("a label waits for the camera in one place", () => {
    const many = [0.1, 0.8, 0.3, 0.95].map((x, i) => ({ x, y: 1 - x, text: `Part ${i}` }));
    const graphic = spec("callouts", "tour", { image: "example", marks: many });
    const places = new Map<string, Set<string>>();
    for (let ms = 0; ms < 10_000; ms += 50)
      for (const { text, box } of watch(graphic, at(ms, 10_000, WIDE)).texts)
        places.set(text, (places.get(text) ?? new Set()).add(`${box.x} ${box.y}`));
    expect(places.size).toBe(4);
    for (const [text, spots] of places) expect(spots.size, text).toBe(1);
  });
});

test("the second photo fills the frame for the last second, however short the clip", () => {
  const side = (label: string) => ({ image: "example", label });
  const content = { before: side("Then"), after: side("Now") };
  for (const durationMs of [2200, 2600, 3500, 6000])
    for (const beats of [undefined, [0, durationMs - 700]]) {
      const graphic = spec("beforeAfter", "wipe", content, { beats });
      const shown = watch(graphic, at(durationMs - 990, durationMs, WIDE));
      const widest = Math.max(...shown.clips.slice(1).map((clip) => clip.w));
      expect(widest, `${durationMs} ${beats}`).toBeGreaterThanOrEqual(WIDE[0]);
      const early = watch(graphic, at(100, durationMs, WIDE)).clips.slice(1);
      expect(early.every((clip) => clip.w < WIDE[0])).toBe(true);
    }
});

describe("code", () => {
  test("only commands get a dollar sign", () => {
    const lines = ["$ git status", "On branch main", "", "$ npm test", "12 tests passed"];
    const graphic = spec("code", "terminal", { lines });
    const { letters } = watch(graphic, at(5500, 6000, WIDE));
    expect(letters.map(({ text }) => text).join("")).toBe(lines.join(""));
  });

  test("every letter stands in its column, whatever the font would join", () => {
    const line = 'if (first !== last) it.filter((a) => a->flow <- "affine");';
    const { letters } = watch(spec("code", "editor", { lines: [line] }), at(5500, 6000, WIDE));
    const [{ x: left, width: column }] = letters as [(typeof letters)[0]];
    let place = 0;
    for (const { text, x } of letters) {
      expect(x, line.slice(0, place + 1)).toBeCloseTo(left + place * column, 3);
      place += text.length;
    }
    expect(place).toBe(line.length);
  });

  test("letters that belong together stay together", () => {
    // No single letter exists for x with this accent, so the two reach the canvas as they are.
    const lines = ["// नमस्ते दुनिया", "// x\u0302", "// متى 12 ينضج"];
    const { letters } = watch(spec("code", "editor", { lines }), at(5500, 6000, WIDE));
    const drawn = letters.map(({ text }) => text);
    expect(drawn).toEqual(expect.arrayContaining(["नमस्ते", "दुनिया", "x\u0302", lines[2]]));
  });

  test("a note waits for its word, and until then the code is typed", () => {
    const lines = ["let sum = 0;", "for (const item of items) {", "  sum += item;", "}"];
    const notes = [
      { from: 1, text: "Start at zero" },
      { from: 3, text: "Add each one" },
    ];
    const shown = (localMs: number, more = {}) => {
      const graphic = spec("code", "editor", { lines, notes }, more);
      const { texts, letters } = watch(graphic, at(localMs, 9000, WIDE));
      const typed = letters.reduce((sum, { text }) => sum + text.length, 0);
      return { typed, noted: texts.some(({ text }) => text === "Start at zero") };
    };
    // Without cues there is still time to read some of the code.
    expect(shown(1000).noted).toBe(false);
    expect(shown(700).typed).toBeLessThan(lines.join("").length * 0.75);
    expect(shown(2600).noted).toBe(true);
    const late = { beats: [5000, 7000] };
    expect(shown(4500, late).noted).toBe(false);
    expect(shown(6000, late).noted).toBe(true);
  });

  test("a note on a line that is not there is refused", () => {
    const parse = (from: number, to?: number) =>
      parseGraphic({
        template: "code",
        theme: "riso",
        content: { lines: ["a", "b"], notes: [{ from, to, text: "Look" }] },
      });
    expect(parse(9)).toMatchObject({ problems: [expect.stringMatching(/lines that are not/)] });
    expect(parse(2, 1).ok).toBe(false);
    expect(parse(1, 2).ok).toBe(true);
  });

  test("two minus signs are a comment only after a space", () => {
    const kinds = (line: string) => tokens(line).map(({ kind }) => kind);
    expect(kinds("i--; return i")).not.toContain("comment");
    expect(kinds("i-- return i")).not.toContain("comment");
    expect(kinds("SELECT 1 -- the first")).toContain("comment");
    expect(kinds("-- the first")).toEqual(["comment"]);
  });

  test("wide characters stay in the window", () => {
    for (const line of ["🎉".repeat(22), "漢字".repeat(20)]) {
      const { letters } = watch(spec("code", "editor", { lines: [line] }), at(5500, 6000, TALL));
      const end = Math.max(...letters.map(({ x, width }) => x + width));
      expect(end).toBeLessThan(TALL[0] * 0.895);
    }
  });

  test("the window leaves with its words", () => {
    const { canvas, ctx } = context(...WIDE);
    drawGraphic(ctx, spec("code", "editor", { lines: ["a", "b", "c"] }), at(5999, 6000, WIDE));
    const middle = canvas.getContext("2d").getImageData(WIDE[0] / 2, WIDE[1] / 2, 1, 1).data;
    for (const part of [...middle].slice(0, 3)) expect(part).toBeGreaterThan(245);
  });
});

test("a face shows the first letter of a name", () => {
  expect(["*Ana* Ruiz", "élodie", "@7up", "🦊"].map(initial)).toEqual(["A", "É", "7", "🦊"]);
});

test("the photos that lie still look the same, whichever frame is drawn first", () => {
  const photos = Array.from({ length: 5 }, () => ({ image: "example" }));
  const frame = (seed: number, localMs: number) => {
    const { canvas, ctx } = context(480, 270);
    drawGraphic(ctx, spec("album", "pile", { photos }, { seed }), at(localMs, 8000, [480, 270]));
    return canvas.toBuffer("image/png");
  };
  const first = frame(1, 7000);
  // Enough other piles to push the first one out.
  for (let seed = 2; seed < 8; seed++) for (const ms of [3000, 5000, 7000]) frame(seed, ms);
  for (const ms of [2000, 4000, 5000]) frame(1, ms);
  expect(frame(1, 7000).equals(first)).toBe(true);
});

test("a callout stands on the same side whatever size its photo was read at", () => {
  const content = { image: "x", marks: [{ x: 0.49, y: 0.68, text: "The hull was patched twice" }] };
  const graphic = spec("callouts", "tour", content);
  const placeWith = (width: number, height: number) => {
    const photo = { source: createCanvas(width, height) as never, width, height };
    const options = { localMs: 3000, durationMs: 4200, width: 1920, height: 1080 };
    const { ctx } = context(480, 270);
    const texts = textsIn(ctx, graphic, { ...options, image: () => photo });
    return Math.round(texts.find((text) => text.role === "body")!.box.x);
  };
  // A phone photo as the preview has it, and at the size the export reads it.
  expect(placeWith(4032, 3024)).toBe(placeWith(1920, 1440));
});

test("code is measured and drawn without rounding its letters", () => {
  const graphic = spec("code", "editor", { lines: ["const names = ['Ada', 'Linus'];"] });
  const { ctx } = context(...WIDE);
  const modes = new Set<string>();
  for (const name of ["fillText", "measureText"] as const) {
    const real = ctx[name].bind(ctx) as (...args: unknown[]) => never;
    ctx[name] = (...args: unknown[]) => {
      modes.add(ctx.textRendering);
      return real(...args);
    };
  }
  drawGraphic(ctx, graphic, at(3500, 4000, WIDE));
  expect([...modes]).toEqual(["geometricPrecision"]);
});
