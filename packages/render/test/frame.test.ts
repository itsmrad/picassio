import { createCanvas } from "@napi-rs/canvas";
import {
  applyOps,
  CaptionLook,
  captionLook,
  Op,
  type ProjectDoc,
  SAFE,
  TextStyle,
} from "@picassio/core";
import { describe, expect, it, vi } from "vitest";
import { pageAt } from "../src/captions.ts";
import { FONTS } from "../src/fonts.ts";
import {
  breakLines,
  type Ctx,
  clipBox,
  contrast,
  drawFrame,
  fontsUsed,
  missingFonts,
  type Picture,
  picturesAt,
  textOn,
} from "../src/index.ts";
import { layoutText, layoutWords } from "../src/layout.ts";
import { registerFonts } from "../src/node.ts";
import { render } from "./node.ts";
import { caption, captionStyle, project, text, video } from "./scenes.ts";

registerFonts();
const ctx = createCanvas(16, 16).getContext("2d") as unknown as Ctx;
const HD = { width: 1920, height: 1080 };
const pixel = (canvas: ReturnType<typeof render>, x: number, y: number) => [
  ...canvas.getContext("2d").getImageData(x, y, 1, 1).data,
];

describe("picturesAt", () => {
  const doc = project({
    trk_main: [
      video("a", { durationMs: 1000, inMs: 500, speed: 2 }),
      video("b", { startMs: 1000, transitionIn: { type: "crossfade", durationMs: 400 } }),
    ],
  });
  const at = (timeMs: number) => picturesAt(doc, timeMs).map((p) => [p.clip.assetId, p.sourceMs]);

  it("asks for both clips in a transition, the first one past its end", () => {
    expect(at(900)).toEqual([["a", 2300]]);
    expect(at(1100)).toEqual([
      ["a", 2700],
      ["b", 100],
    ]);
    expect(at(1400)).toEqual([["b", 400]]);
  });

  it("is exactly what drawFrame asks for", () => {
    for (const timeMs of [0, 1100, 3000]) {
      const asked = new Map<string, number>();
      drawFrame(ctx, doc, timeMs, {
        picture(clip, sourceMs) {
          asked.set(clip.assetId, sourceMs);
          return null;
        },
      });
      expect(asked).toEqual(new Map(at(timeMs) as Array<[string, number]>));
    }
  });

  it("includes the images inside a graphic", () => {
    const graphic = {
      template: "title",
      theme: "riso",
      content: { title: "Hello", image: "logo" },
    };
    const clip = { type: "graphic", id: "g", startMs: 0, durationMs: 3000, graphic } as const;
    const withGraphic = project({ trk_overlay: [clip] });
    expect(picturesAt(withGraphic, 500).map((p) => p.clip.assetId)).toEqual(["logo"]);
    const families = fontsUsed(withGraphic).map((font) => font.family);
    expect(families).toEqual(expect.arrayContaining(["Bricolage Grotesque", "Figtree"]));
  });

  it("stops at the last frame when the file ends", () => {
    const end = project({
      trk_main: [
        video("a", { durationMs: 1000, inMs: 59_000 }),
        video("b", { startMs: 1000, transitionIn: { type: "wipe", durationMs: 900 } }),
      ],
    });
    expect(picturesAt(end, 1500)[0]!.sourceMs).toBeCloseTo(60_000 - 1000 / 30);
  });
});

describe("text", () => {
  const style = (extra: Partial<TextStyle> = {}) => TextStyle.parse({ size: 0.1, ...extra });

  it("keeps every line inside the allowed width, whatever is typed", () => {
    const samples = [
      "A perfectly ordinary title that needs a few lines to fit",
      "https://example.com/a/very/long/address/without/any/spaces/that/cannot/wrap/at/all/really",
      "यह एक लंबा हिन्दी शीर्षक है जिसे कई पंक्तियों में बाँटना होगा",
      "อักษรไทยเขียนติดกันโดยไม่มีช่องว่างระหว่างคำ",
    ];
    for (const sample of samples) {
      const layout = layoutText(ctx, sample, style({ maxWidth: 0.4 }), HD);
      expect(layout.width, sample).toBeLessThanOrEqual(0.4 * HD.width + 1);
      expect(layout.words.map((w) => w.text).join("")).toBe(sample.replace(/\s/g, ""));
    }
  });

  it("does not leave one word alone on the last line", () => {
    const measure = (s: string) => s.length;
    expect(breakLines("one two three four five", 19, measure)).toEqual([
      "one two three",
      "four five",
    ]);
  });

  it("puts right-to-left words from the right, with a Latin phrase still readable", () => {
    const words = ["مرحبا", "New", "York", "اليوم"];
    const x = layoutWords(ctx, words, style(), HD).words.map((w) => w.x);
    expect(x[0]).toBeGreaterThan(x[2]!);
    expect(x[2]).toBeGreaterThan(x[1]!);
    expect(x[1]).toBeGreaterThan(x[3]!);
  });

  it("keeps a number inside the Latin phrase it belongs to", () => {
    const words = ["اشتر", "iPhone", "17", "Pro", "الآن"];
    const placed = layoutWords(ctx, words, style({ size: 0.05 }), HD).words;
    const fromLeft = placed.toSorted((a, b) => a.x - b.x).map((w) => w.text);
    expect(fromLeft).toEqual(["الآن", "iPhone", "17", "Pro", "اشتر"]);
  });

  it("remembers which word each piece of a broken word came from", () => {
    const { words } = layoutWords(ctx, ["go", "a".repeat(200), "now"], style(), HD);
    expect(words.length).toBeGreaterThan(3);
    expect([...new Set(words.map((w) => w.index))]).toEqual([0, 1, 2]);
    expect(words.at(-1)).toMatchObject({ text: "now", index: 2 });
  });

  it("does not let the outline show through letters that are fading", () => {
    const title = (opacity: number, extra = {}) =>
      project(
        {
          trk_overlay: [
            text("I", {
              style: { size: 0.8, weight: 900, stroke: { color: "#000000", width: 0.05 } },
              transform: { opacity },
              ...extra,
            }),
          ],
        },
        { background: "#808080" },
      );
    const middle = (doc: ReturnType<typeof title>, timeMs: number) =>
      pixel(render(doc, timeMs), 480, 270)[0]!;
    expect(middle(title(1), 1000)).toBe(255);
    // Halfway between grey and white. With the black outline under it, it would be 160.
    expect(middle(title(0.5), 1000)).toBeCloseTo(191, -0.5);
    expect(middle(title(1, { animateIn: "fade" }), 225)).toBeCloseTo(191, -0.5);
    // "words" fades each word by itself.
    const partly = middle(title(1, { animateIn: "words" }), 60);
    expect(partly).toBeGreaterThan(135);
  });

  it("shows all of a word that is still fading in", () => {
    const doc = project({
      trk_overlay: [
        text("Ẫjgỹ", {
          style: {
            size: 0.2,
            italic: true,
            shadow: true,
            stroke: { color: "#ff0000", width: 0.16 },
          },
          transform: { rotation: 30, scale: 1.5 },
          animateIn: "words",
        }),
      ],
    });
    // Nearly there, on its own layer, and there. Small, because it still moves by part of a pixel.
    const [fading, solid] = [415, 1000].map((timeMs) => {
      const small = createCanvas(120, 68);
      const ctx = small.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(render(doc, timeMs), 0, 0, 120, 68);
      return small.data();
    });
    const off = solid!.map((value, i) => Math.abs(value - fading![i]!));
    expect(Math.max(...off)).toBeGreaterThan(0);
    expect(Math.max(...off)).toBeLessThan(40);
  });

  it("picks a text colour that can be read on a box", () => {
    expect(textOn("#ffd84d")).toBe("#000000");
    expect(textOn("#1b2a6b")).toBe("#ffffff");
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21);
  });
});

describe("captions", () => {
  it("shows long captions in even groups", () => {
    const { words } = caption("a b c d e f") as {
      words: Array<{ text: string; startMs: number; endMs: number }>;
    };
    const shown = (timeMs: number) =>
      pageAt(words, 5, timeMs)
        .map((w) => w.text)
        .join("");
    expect(shown(0)).toBe("abc");
    expect(shown(1499)).toBe("abc");
    expect(shown(1500)).toBe("def");
    expect(shown(9000)).toBe("def");
  });

  it("stay on the canvas when placed at its very edge", () => {
    const doc = project({ trk_captions: [caption("hello there")] }, { background: "#000000" }, [
      captionStyle({ y: 1, highlight: "none", text: { size: 0.1 } }),
    ]);
    const frame = render(doc, 100);
    const { data } = frame.getContext("2d").getImageData(0, frame.height - 14, frame.width, 14);
    expect(data.some((v, i) => i % 4 === 0 && v > 0)).toBe(false);
  });
});

it("draws the same frame every time, in any order", () => {
  const doc = project({
    trk_main: [video("a", { color: { grain: 0.5, blur: 10 } })],
    trk_overlay: [text("Hello there", { animateIn: "words", style: { shadow: true } })],
  });
  const first = render(doc, 200).toBuffer("image/png");
  render(doc, 4000);
  expect(render(doc, 200).toBuffer("image/png").equals(first)).toBe(true);
});

it("a see-through background does not build up when a frame is drawn again", () => {
  const doc = project({}, { background: "#ff000080" });
  const canvas = createCanvas(16, 9);
  const draw = () => {
    drawFrame(canvas.getContext("2d") as unknown as Ctx, doc, 0, { picture: () => null });
    return pixel(canvas, 4, 4);
  };
  expect(draw()).toEqual(draw());
});

it("fills the sides of tall footage only when asked to", () => {
  const plain = project({ trk_main: [video("tall")] }, { background: "#000000" });
  const filled = project({ trk_main: [video("tall", { transform: { backdrop: "blur" } })] });
  expect(pixel(render(plain, 0), 20, 200)).toEqual([0, 0, 0, 255]);
  expect(pixel(render(filled, 0), 20, 200)[2]).toBeGreaterThan(20);
});

it("animates opacity between keyframes", () => {
  const doc = project({
    trk_main: [
      video("a", {
        transform: {
          keyframes: {
            opacity: [
              { atMs: 1000, value: 0 },
              { atMs: 2000, value: 1, ease: "linear" },
            ],
          },
        },
      }),
    ],
  });
  expect(pixel(render(doc, 500), 10, 10)).toEqual([0, 0, 0, 255]);
  const half = pixel(render(doc, 1500), 10, 10)[2]!;
  const full = pixel(render(doc, 2500), 10, 10)[2]!;
  expect(half / full).toBeCloseTo(0.5, 1);
});

it("tints a small video without colouring what is around it", () => {
  const doc = project(
    { trk_main: [video("a", { color: { temperature: 1 }, transform: { scale: 0.5001 } })] },
    { background: "#ffffff" },
  );
  const frame = render(doc, 0);
  for (let x = 0; x < frame.width; x++) {
    const [r, g, b] = pixel(frame, x, 270);
    // Around the video everything is white; a tinted edge would be yellow.
    if (x < 238 || x > 721) expect([r, g, b], `at ${x}`).toEqual([255, 255, 255]);
  }
  const beside = pixel(frame, 239, 270);
  expect(Math.min(...beside)).toBeGreaterThan(200);
});

it("uses Inter for letters a design lacks, and names what no font has", () => {
  const families = (content: string) =>
    fontsUsed(project({ trk_overlay: [text(content, { style: { font: "Anton" } })] })).map(
      (f) => f.family,
    );
  expect(families("Plain title, 100%")).toEqual(["Anton"]);
  expect(families("Привет")).toEqual(["Anton", "Inter"]);
  expect(families("Done \u2713")).toEqual(["Anton", "Inter"]);
  expect(families("\u266a la la")).toContain("Noto Sans Symbols");

  const doc = project({ trk_overlay: [text("Hello 世界", { id: "t" })] });
  expect(missingFonts(doc)).toEqual([{ clipId: "t", language: "Chinese", characters: "世界" }]);
  const languages = ["こんにちは", "안녕"].map(
    (t) => missingFonts(project({ trk_overlay: [text(t)] }))[0]!.language,
  );
  expect(languages).toEqual(["Japanese", "Korean"]);
  const fine = "Hi, ¿qué? Привет नमस्ते। தமிழ் مرحبا، ไทย שלום 👩‍💻🇮🇳 1️⃣ ♪ ✓ ₹";
  expect(missingFonts(project({ trk_overlay: [text(fine)] }))).toEqual([]);
  // Left out rather than drawn as empty boxes.
  const words = layoutText(ctx, "Hello 世界", TextStyle.parse({}), HD).words.map((w) => w.text);
  expect(words.join("")).toBe("Hello");
});

it("lists only the fonts a project needs", () => {
  const doc = project({ trk_captions: [caption("नमस्ते world 🚀")] }, {}, [
    captionStyle({ text: { font: "Poppins", weight: 900 } }),
  ]);
  expect(fontsUsed(doc).map((f) => f.family)).toEqual([
    "Poppins Black",
    "Noto Sans Devanagari",
    "Noto Color Emoji",
  ]);
});

describe("graphics", () => {
  const clip = {
    type: "graphic",
    id: "g",
    startMs: 0,
    durationMs: 6000,
    graphic: {
      template: "list",
      theme: "riso",
      content: { heading: "Pets", items: [{ text: "Cat" }, { text: "Dog" }, { text: "Fish" }] },
    },
  } as const;
  const frame = (doc: ProjectDoc, timeMs: number) => Buffer.from(render(doc, timeMs, 480).data());

  it("look the same before and after a split and a trim", () => {
    const whole = project({ trk_overlay: [clip] });
    const cut = applyOps(
      whole,
      [
        { type: "clip.split", clipId: "g", atMs: 3000, newClipId: "h" },
        { type: "clip.trim", clipId: "h", edge: "end", toMs: 5000 },
      ].map((op) => Op.parse(op)),
    );
    for (const timeMs of [1500, 2966, 3000, 4500])
      expect(frame(cut, timeMs).equals(frame(whole, timeMs)), `${timeMs}`).toBe(true);
  });

  const title = {
    ...clip,
    graphic: { template: "title", theme: "signal", content: { title: "One" } },
  };
  const sample = (doc: ProjectDoc, timeMs: number, media: Picture | null = null) => {
    const canvas = createCanvas(480, 270);
    drawFrame(canvas.getContext("2d") as unknown as Ctx, doc, timeMs, { picture: () => media });
    return canvas;
  };

  it("stay in full until a clip that comes in over them is there", () => {
    const next = (transitionIn: object | null, startMs = 6000) =>
      project({
        trk_main: [title, { ...title, id: "h", startMs, durationMs: 4000, transitionIn } as never],
      });
    const slide = { type: "slideLeft", durationMs: 1000 };
    const words = (doc: ProjectDoc, timeMs: number) =>
      new Set(
        sample(doc, timeMs)
          .data()
          .filter((_, i) => i % 4 === 0),
      ).size > 20;
    expect(words(next(slide), 5990)).toBe(true);
    expect(words(next(slide), 6020)).toBe(true);
    expect(words(next(null), 5999)).toBe(false);
    expect(words(next(slide, 7000), 5999)).toBe(false);
  });

  it("change colour without touching the footage beside them", () => {
    const moved = {
      ...title,
      color: { vignette: 1, temperature: 0.8 },
      transform: { x: 0.1, y: 0.1, scale: 1.3 },
    };
    const footage = createCanvas(16, 9);
    const paint = footage.getContext("2d");
    paint.fillStyle = "#3c7ab4";
    paint.fillRect(0, 0, 16, 9);
    const image = footage as unknown as CanvasImageSource;
    const media = { image, width: 16, height: 9, opaque: true };
    const canvas = sample(
      project({ trk_main: [video("a")], trk_overlay: [moved as never] }),
      3000,
      media,
    );
    expect(pixel(canvas, 475, 265)).toEqual([0x3c, 0x7a, 0xb4, 255]);
  });

  it("keep their picture at a cut when the second half gets longer", () => {
    const whole = project({ trk_overlay: [clip] });
    const longer = applyOps(
      whole,
      [
        { type: "clip.split", clipId: "g", atMs: 3000, newClipId: "h" },
        { type: "clip.trim", clipId: "h", edge: "end", toMs: 9000 },
      ].map((op) => Op.parse(op)),
    );
    for (const timeMs of [2966, 3000, 4500])
      expect(frame(longer, timeMs).equals(frame(whole, timeMs)), `${timeMs}`).toBe(true);
    // The words are there until the new end.
    expect(frame(longer, 8000).equals(frame(longer, 5500))).toBe(false);
    expect(frame(longer, 8000).equals(frame(longer, 8999))).toBe(false);
  });

  it("keep a name bar until the clip ends, or for a clip that comes in over it", () => {
    const content = { name: "Mira", role: "Engineer" };
    const bar = { ...clip, graphic: { template: "lowerThird", theme: "riso", content } };
    const empty = sample(project({}), 0).data();
    const drawn = (doc: ProjectDoc, timeMs: number) => !sample(doc, timeMs).data().equals(empty);
    const longer = applyOps(
      project({ trk_main: [bar as never] }),
      [
        { type: "clip.split", clipId: "g", atMs: 3000, newClipId: "h" },
        { type: "clip.trim", clipId: "h", edge: "end", toMs: 9000 },
      ].map((op) => Op.parse(op)),
    );
    expect([5900, 7500, 8600].map((timeMs) => drawn(longer, timeMs))).toEqual([true, true, true]);
    const slide = { type: "slideLeft", durationMs: 1000 };
    const next = { ...bar, id: "h", startMs: 6000, transitionIn: slide };
    const before = (clips: object[]) => sample(project({ trk_main: clips as never }), 5990).data();
    const still = sample(project({ trk_main: [bar as never] }), 5000).data();
    expect(before([bar, next]).equals(still)).toBe(true);
    expect(before([bar]).equals(still)).toBe(false);
  });

  it("fade in as one picture", () => {
    const fading = {
      ...clip,
      durationMs: 4000,
      transitionIn: { type: "crossfade", durationMs: 1000 },
    };
    const at = (doc: ProjectDoc, timeMs: number) => {
      const canvas = createCanvas(480, 270);
      drawFrame(canvas.getContext("2d") as unknown as Ctx, doc, timeMs, { picture: () => null });
      return canvas.data();
    };
    const under = { ...clip, id: "u", graphic: { ...clip.graphic, theme: "signal" } };
    const doc = project({
      trk_main: [under],
      trk_overlay: [{ ...fading, startMs: 3000 } as never],
    });
    const [before, after] = [
      at(project({ trk_main: [under] }), 3500),
      at(project({ trk_overlay: [{ ...clip, startMs: 3000, durationMs: 4000 }] }), 3500),
    ];
    const mixed = at(doc, 3500);
    const wrong = mixed.filter((value, i) => Math.abs(value - (before[i]! + after[i]!) / 2) > 3);
    expect(wrong.length).toBe(0);
  });

  it("make room for captions, all through the clip", () => {
    const words = caption("hello there", { startMs: 5000, durationMs: 900 });
    const without = project({ trk_overlay: [clip] });
    const withCaptions = project({ trk_overlay: [clip], trk_captions: [words] });
    expect(frame(withCaptions, 4000).equals(frame(without, 4000))).toBe(false);
    // What a clip once saved about captions does not matter. They may have come or gone since.
    const saved = (captions: boolean) => ({ ...clip, graphic: { ...clip.graphic, captions } });
    const added = project({ trk_overlay: [saved(false)], trk_captions: [words] });
    expect(frame(added, 4000).equals(frame(withCaptions, 4000))).toBe(true);
    const removed = project({ trk_overlay: [saved(true)] });
    expect(frame(removed, 4000).equals(frame(without, 4000))).toBe(true);
  });
});

it("draws signs a design lacks with another font", () => {
  const doc = project({ trk_overlay: [text("2 × 3 ± 1 §", { style: { font: "Poppins" } })] });
  expect(fontsUsed(doc).map((f) => f.family)).toEqual(["Poppins Bold", "Inter"]);
});

describe("a picture that fills the frame", () => {
  /** Plain colours. The right half of "b" is see-through. */
  const plain = (color: string, opaque: boolean): Picture => {
    const canvas = createCanvas(64, 36);
    const c = canvas.getContext("2d");
    c.fillStyle = color;
    c.fillRect(0, 0, opaque ? 64 : 32, 36);
    return { image: canvas as unknown as CanvasImageSource, width: 64, height: 36, opaque };
  };
  const draw = (doc: ProjectDoc, timeMs: number, pictures: Record<string, Picture>) => {
    const canvas = createCanvas(320, 180);
    const target = canvas.getContext("2d");
    const drawImage = vi.spyOn(target, "drawImage");
    drawFrame(target as unknown as Ctx, doc, timeMs, {
      picture: (clip) => pictures[clip.assetId]!,
    });
    const images = Object.values(pictures).map((p) => p.image);
    const direct = drawImage.mock.calls.filter(([i]) => images.includes(i as never)).length;
    return { left: pixel(canvas, 80, 90), right: pixel(canvas, 315, 5), direct };
  };
  const crossfade = project({
    trk_main: [
      video("a", { durationMs: 1000 }),
      video("b", { startMs: 1000, transitionIn: { type: "crossfade", durationMs: 1000 } }),
    ],
  });
  const near = (color: number[], wanted: number[]) =>
    color.forEach((value, i) => {
      expect(Math.abs(value - wanted[i]!)).toBeLessThanOrEqual(2);
    });

  it("crossfades straight onto the frame when it is solid", () => {
    const pictures = { a: plain("#c80000", true), b: plain("#0000c8", true) };
    const { left, direct } = draw(crossfade, 1500, pictures);
    near(left, [100, 0, 100, 255]);
    expect(direct).toBe(2);
  });

  it("lets the clip before fade away behind its see-through parts", () => {
    const pictures = { a: plain("#c80000", true), b: plain("#0000c8", false) };
    const { left, right, direct } = draw(crossfade, 1500, pictures);
    near(left, [100, 0, 100, 255]);
    near(right, [100, 0, 0, 255]);
    expect(direct).toBe(0);
  });

  it("does not colour what shows through it", () => {
    const color = { temperature: 0.8, vignette: 1, grain: 1 };
    const doc = project({ trk_main: [video("a")], trk_overlay: [video("b", { color })] });
    const { right } = draw(doc, 0, { a: plain("#14355a", true), b: plain("#0000c8", false) });
    near(right, [0x14, 0x35, 0x5a, 255]);
  });

  it("is treated as see-through when nobody said", () => {
    const { opaque, ...unknown } = plain("#0000c8", true);
    expect(draw(crossfade, 1500, { a: plain("#c80000", true), b: unknown }).direct).toBe(0);
  });
});

it.each(
  CaptionLook.options.flatMap((look) => ["water", "गरम"].map((word) => [look, word] as const)),
)("keeps two lines of %s captions clear of what phone apps show: %s", (look, word) => {
  const canvas = { width: 1080, height: 1920 };
  const style = captionStyle({ ...captionLook({ canvas }, look), wordsPerCue: 12 });
  const boxOf = (count: number) => {
    const words = Array(count).fill(word).join(" ");
    const doc = project({ trk_captions: [caption(words)] }, canvas, [style]);
    const [clip] = doc.tracks.find((t) => t.id === "trk_captions")!.clips;
    return clipBox(ctx, doc, clip!, 300)!;
  };
  const counts = Array.from({ length: 12 }, (_, i) => i + 1);
  const box = counts.map(boxOf).find(({ height }) => height > boxOf(1).height * 1.2)!;
  expect(box.y + box.height / 2).toBeLessThanOrEqual(SAFE.bottom * canvas.height + 1);
  expect(box.x + box.width / 2).toBeLessThanOrEqual(SAFE.right * canvas.width + 1);
});

// A font file with one weight must say 900 inside, or the Node canvas draws it fatter from 600 on.
it.each(FONTS.map((font) => [font.family, font] as const))("%s gets no faked bold", (_, font) => {
  const letters = ["A", "अ", "அ", "అ", "ಅ", "അ", "অ", "અ", "ਅ", "ଅ", "ا", "א", "ก", "♪", "😀"];
  const letter = letters.find((l) => font.script?.test(l) ?? true)!;
  const inkAt = (weight: number) => {
    const canvas = createCanvas(200, 200);
    const ctx = canvas.getContext("2d");
    ctx.font = `${weight} 100px "${font.family}"`;
    ctx.fillText(letter, 20, 140);
    return ctx.getImageData(0, 0, 200, 200).data.reduce((sum, v, i) => sum + (i % 4 === 3 ? v : 0));
  };
  expect(inkAt(599)).toBeGreaterThan(0);
  expect(inkAt(600) / inkAt(599)).toBeLessThan(1.05);
});
